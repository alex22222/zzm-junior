"""Idempotent Blob publication using a caller-held SyncLock and approved baseline."""

from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
import unicodedata
from collections import Counter
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Protocol
from urllib.parse import parse_qs, urlsplit

if __package__:
    from .edgeone_blob_client import BlobObjectStore, EdgeOneBlobClient, ManifestVersion, UploadGrant, _urllib_transport
    from .homework_publish import Catalog, _timestamp, build_catalog, check_candidate
    from .homework_state import ContentRecord, FileEntry, StateStore, SyncLock, semantic_fingerprint
    from .http_manifest_cas import HttpManifestCAS
else:
    from edgeone_blob_client import BlobObjectStore, EdgeOneBlobClient, ManifestVersion, UploadGrant, _urllib_transport
    from homework_publish import Catalog, _timestamp, build_catalog, check_candidate
    from homework_state import ContentRecord, FileEntry, StateStore, SyncLock, semantic_fingerprint
    from http_manifest_cas import HttpManifestCAS


MIME_TYPES = {
    '.txt': 'text/plain', '.pdf': 'application/pdf',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}
UNVERIFIED = 'transfer_finished_unverified'
HEX_SHA = re.compile(r'[a-f0-9]{64}')


@dataclass(frozen=True)
class PublishResult:
    status: str
    content_uploaded_bytes: int
    metadata_bytes: int
    deployment_id: str
    fingerprint: str | None
    failure: str | None = None


@dataclass(frozen=True)
class RollbackResult:
    status: str
    fingerprint: str | None
    failure: str | None = None


class _Stop(RuntimeError):
    """A fixed diagnostic code; never include a file name, URL or transport error."""


class _UploadStore(BlobObjectStore, Protocol):
    def put_signed(self, grant: UploadGrant, content: bytes, content_type: str) -> None: ...


class ManifestCAS(Protocol):
    """Strong read and atomic pointer update; revision=None means create iff absent."""
    def read_manifest_version(self) -> ManifestVersion: ...

    def compare_and_put_manifest(self, path: Path, expected_revision: str | None) -> int: ...


def _held_lock(state: StateStore, lock: SyncLock) -> None:
    if type(lock) is not SyncLock or lock.root.path != state.root.path:
        raise _Stop('sync_lock_required')
    handle = lock._handle
    if handle is None or handle.closed or not os.path.samestat(
        os.fstat(handle.fileno()), (state.root.state / 'sync.lock').stat(follow_symlinks=False)
    ):
        raise _Stop('sync_lock_required')


def _sha(value):
    return isinstance(value, str) and HEX_SHA.fullmatch(value) is not None


def _origin(url: str) -> str:
    if not isinstance(url, str) or any(ord(c) <= 32 or ord(c) == 127 or c == '\\' for c in url):
        raise _Stop('invalid_https_origin')
    parsed = urlsplit(url)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.fragment:
        raise _Stop('invalid_https_origin')
    return f'https://{parsed.netloc.lower()}'


def _manifest_fingerprint(payload: dict) -> str:
    files = [FileEntry(row['name'], row['subject'], row['updated_at'], row['sha256'], row['url'])
             for row in payload['files']]
    if any(not _sha(row.sha256) for row in files):
        raise _Stop('invalid_manifest')
    return semantic_fingerprint(files, payload['counts'])


def _encode(payload) -> bytes:
    return json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf-8')


def _private_write(path: Path, payload: dict) -> None:
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(_encode(payload))
            stream.flush()
            os.fsync(stream.fileno())
        temporary.replace(path)
        fd = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def _load(path: Path) -> dict:
    payload = json.loads(path.read_text(encoding='utf-8'))
    if not isinstance(payload, dict):
        raise _Stop('invalid_json_record')
    return payload


def _verify_task1_evidence(acceptance: dict, rollout: dict, origin: str,
                           project_id: str, deployment_id: str) -> None:
    """The passed synthetic report and its control-plane record must describe this target."""
    try:
        target = acceptance['standard_metadata']
        versions = acceptance['deployments_before_and_after']
        recovery, alias = acceptance['recovery'], acceptance['alias_round']
        first = acceptance['first_upload']
        valid = (
            acceptance['passed'] is True and rollout['passed'] is True and acceptance['project'] == project_id
            and target['status'] == 200 and target['scheme'] == 'https'
            and target['port'] is None and target['path_type'] == 'object_api'
            and f'https://{target["host"]}' == origin == rollout['configured_public_origin']
            and rollout['project'] == project_id and rollout['active_deployment_after'] == deployment_id
            and rollout['deployment_ids_after'] == versions and versions[0] == deployment_id
            and rollout['deployment_calls'] == 1
            and first['object_put_count'] == 1 and first['object_bytes'] > 0
            and all(report['object_put_count'] == report['object_bytes'] == 0
                    and report['download']['bytes'] == first['object_bytes'] and _sha(report['download']['sha256'])
                    for report in (recovery, alias))
            and recovery['download'] == alias['download']
            and len(acceptance['manifest_updates']) >= 2
            and all(_sha(report['downloaded_sha256']) and report['object'] == recovery['download']
                    for report in acceptance['manifest_updates'])
        )
    except (KeyError, IndexError, TypeError, ValueError):
        valid = False
    if not valid:
        raise _Stop('task1_evidence_mismatch')


def _verify_cas_acceptance(acceptance: dict) -> None:
    valid = (
        acceptance.get('accepted') is True and acceptance.get('stage') == 'complete'
        and acceptance.get('identity_verified') is True
        and acceptance.get('first_race') == '200/409' and acceptance.get('update_race') == '200/409'
        and acceptance.get('history_rows') == 4 and acceptance.get('expiry_denied') is True
        and acceptance.get('unauthenticated_denied') is True and acceptance.get('revoke_verified') is True
        and acceptance.get('signout_confirmed') is True and acceptance.get('cleanup_state') == 'cleaned'
        and acceptance.get('objects_cleaned') is True and acceptance.get('object_uploads') == 0
    )
    if not valid:
        raise _Stop('cas_acceptance_mismatch')


class BlobPublisher:
    """Use `for_edgeone` with local acceptance evidence for real HTTP.

    `publish` takes a baseline or local projection from Task 4. It never sends
    the caller's payload directly: it rebuilds after verifying canonical bytes.
    The caller owns the run lock and must ensure the scan finished completely.
    """

    def __init__(self, store: _UploadStore, state: StateStore, *, baseline_manifest: Path,
                 base_url: str, deployment_id: str, private_markers: set[str],
                 lock: SyncLock, manifest_store: ManifestCAS,
                 signed_origins: set[str], scan_complete: bool = False):
        self.store = store
        self.state = state
        self.baseline_manifest = baseline_manifest
        self.base_url = _origin(base_url)
        hostname = urlsplit(self.base_url).hostname
        if (base_url.rstrip('/') != self.base_url or not deployment_id
                or not (hostname.endswith('.test') or hostname == 'learn.spaceflag.site')):
            raise _Stop('invalid_publisher_target')
        if isinstance(store, EdgeOneBlobClient) and store.base_url != self.base_url:
            raise _Stop('edgeone_target_or_transport_not_approved')
        self.deployment_id = deployment_id
        self.lock = lock
        self.manifest_store = manifest_store
        self.private_markers = set(private_markers)
        self.scan_complete = scan_complete
        self.signed_origins = {_origin(url) for url in signed_origins}
        if not self.signed_origins or any(url.rstrip('/') not in self.signed_origins for url in signed_origins):
            raise _Stop('invalid_signed_upload_origin')
        self.history = state.root.state / 'published-manifests'
        self.history_snapshot = self.history / 'approved-baseline.json'
        self.rollback_hold = self.history / 'rollback-hold.json'

    @classmethod
    def for_edgeone(cls, state: StateStore, *, baseline_manifest: Path, base_url: str,
                    deployment_id: str, project_id: str, acceptance_path: Path, rollout_path: Path,
                    cas_acceptance_path: Path, sync_key: str, signed_origins: set[str],
                    private_markers: set[str], scan_complete: bool, lock: SyncLock):
        _held_lock(state, lock)
        if (not sync_key or not signed_origins or not project_id or not deployment_id
                or not private_markers or scan_complete is not True
                or base_url.rstrip('/') != _origin(base_url)
                or any(url.rstrip('/') != _origin(url) for url in signed_origins)):
            raise _Stop('publisher_configuration_incomplete')
        try:
            _verify_task1_evidence(_load(acceptance_path), _load(rollout_path), _origin(base_url),
                                   project_id, deployment_id)
            _verify_cas_acceptance(_load(cas_acceptance_path))
        except _Stop:
            raise
        except Exception:
            raise _Stop('publisher_evidence_unreadable') from None

        store = EdgeOneBlobClient(base_url, sync_key=sync_key)
        manifest_store = HttpManifestCAS.for_operator(sync_key, base_url)
        return cls(store, state, baseline_manifest=baseline_manifest, base_url=base_url,
                   deployment_id=deployment_id, private_markers=private_markers, lock=lock,
                   manifest_store=manifest_store, signed_origins=signed_origins,
                   scan_complete=scan_complete)

    def _require_scan(self):
        if self.scan_complete is not True or not self.private_markers or any(
            not isinstance(marker, str) or not marker.strip() for marker in self.private_markers
        ):
            raise _Stop('privacy_or_scan_not_ready')

    def _require_publication(self):
        _held_lock(self.state, self.lock)
        if self.rollback_hold.exists() or self.rollback_hold.is_symlink():
            raise _Stop('publication_paused_after_rollback')
        self._require_scan()

    def baseline_catalog(self) -> Catalog:
        """Return the frozen historical baseline without reopening its original source."""
        _held_lock(self.state, self.lock)
        self._require_scan()
        return self._baseline()

    def _baseline(self) -> Catalog:
        self.history.mkdir(mode=0o700, exist_ok=True)
        if self.history_snapshot.resolve() != self.history_snapshot.absolute():
            raise _Stop('unsafe_manifest_archive')
        if self.history_snapshot.exists():
            saved = _load(self.history_snapshot)
            payload = saved['catalog']
            if (hashlib.sha256(_encode(payload)).hexdigest() != saved['digest']
                    or _manifest_fingerprint(payload) != payload['fingerprint']):
                raise _Stop('approved_baseline_changed')
            baseline = Catalog(**payload)
        else:
            if not self.baseline_manifest.is_file():
                raise _Stop('approved_baseline_missing')
            baseline = self._catalog([], {})
            if len(baseline.files) == 77:
                payload = baseline.to_dict()
                _private_write(self.history_snapshot, dict(catalog=payload,
                                                          digest=hashlib.sha256(_encode(payload)).hexdigest()))
        if len(baseline.files) != 77:
            raise _Stop('approved_baseline_count_mismatch')
        return baseline

    def _catalog(self, entries, records, status=None, baseline=None):
        return build_catalog(self.state.root.completed, entries, self.baseline_manifest,
                             records=records, private_markers=self.private_markers, status=status,
                             frozen_history=baseline)

    def _candidate(self, entry: FileEntry, record: ContentRecord):
        decision = check_candidate(self.state.root.completed, entry, record, self.private_markers)
        units = len(entry.name.encode('utf-16-le')) // 2
        if (not decision.allowed or record.upload_state not in ('download_completed', 'uploaded', UNVERIFIED)
                or record.idempotency_key != entry.sha256 or units > 180
                or unicodedata.normalize('NFC', entry.name) != entry.name):
            raise _Stop('candidate_not_ready')
        _timestamp(entry.updated_at)
        return decision.subject

    def _change(self, entry: FileEntry, record: ContentRecord, status: str, url: str | None):
        def apply(state):
            if state.content_records.get(entry.sha256) != record or entry not in state.file_entries:
                raise _Stop('candidate_state_changed')
            updated = replace(record, upload_state=status, object_url=url)
            state.content_records[entry.sha256] = updated
            state.file_entries[state.file_entries.index(entry)] = replace(entry, url=url)
            return updated

        return self.state.update(apply)

    def _verify_object_bytes(self, entry: FileEntry, size: int, metadata) -> None:
        if metadata is None:
            raise _Stop('object_not_confirmed')
        parts = urlsplit(metadata.url)
        params = parse_qs(parts.query, strict_parsing=True, keep_blank_values=True)
        if (metadata.key != f'objects/{entry.sha256}/{entry.name}' or not metadata.etag
                or _origin(metadata.url) != self.base_url or parts.path != '/api/homework/objects'
                or params != {'sha256': [entry.sha256], 'name': [entry.name]}):
            raise _Stop('unexpected_object_metadata')
        with tempfile.TemporaryDirectory(prefix='homework-verify-') as temporary:
            download = Path(temporary) / 'object'
            self.store.download_object(metadata.url, download)
            if download.is_symlink() or not download.is_file() or download.stat().st_size != size:
                raise _Stop('public_size_mismatch')
            with download.open('rb') as stream:
                if hashlib.file_digest(stream, 'sha256').hexdigest() != entry.sha256:
                    raise _Stop('public_hash_mismatch')

    def _verify(self, entry: FileEntry, record: ContentRecord, metadata) -> ContentRecord:
        self._verify_object_bytes(entry, record.size, metadata)
        self._candidate(entry, record)
        if record.upload_state == 'uploaded' and record.object_url == entry.url == metadata.url:
            return record
        return self._change(entry, record, 'uploaded', metadata.url)

    def verify_and_mark_uploaded(self, sha256: str, expected_size: int) -> ContentRecord:
        self._require_publication()
        try:
            state = self.state.load()
            record = state.content_records[sha256]
            entry, = (row for row in state.file_entries if row.sha256 == sha256)
            if record.size != expected_size:
                raise _Stop('local_size_mismatch')
            self._candidate(entry, record)
            return self._verify(entry, record, self.store.query_object(sha256))
        except _Stop:
            raise
        except Exception:
            raise _Stop('object_verification_failed') from None

    def _sync_object(self, entry: FileEntry, record: ContentRecord, account):
        sha256 = entry.sha256
        metadata = self.store.query_object(sha256)
        if metadata is not None:
            return self._verify(entry, record, metadata)
        if record.upload_state != 'download_completed':
            raise _Stop('previous_transfer_not_confirmed')
        path = self.state.root.completed / sha256 / entry.name
        content = path.read_bytes()
        if len(content) != record.size or hashlib.sha256(content).hexdigest() != sha256:
            raise _Stop('candidate_changed_before_upload')
        content_type = MIME_TYPES[path.suffix.lower()]
        grant = self.store.create_upload_grant(sha256, entry.name, record.size, content_type)
        if grant.status == 'exists' and grant.uploadUrl is None:
            return self._verify(entry, record, self.store.query_object(sha256))
        if (grant.status != 'upload_required' or grant.key != f'objects/{sha256}/{entry.name}'
                or not grant.uploadUrl or not urlsplit(grant.uploadUrl).query):
            raise _Stop('invalid_upload_grant')
        signed_origin = _origin(grant.uploadUrl)
        if signed_origin not in self.signed_origins:
            raise _Stop('unapproved_signed_upload_origin')
        # Persist intent before PUT. With an ambiguous transport failure, even
        # a subsequent 404 must not authorize a second transfer automatically.
        record = self._change(entry, record, UNVERIFIED, None)
        entry = replace(entry, url=None)
        self.store.put_signed(grant, content, content_type)
        account(len(content))
        return self._verify(entry, record, self.store.query_object(sha256))

    def _history_path(self, fingerprint: str) -> Path:
        if not _sha(fingerprint):
            raise _Stop('invalid_manifest_fingerprint')
        path = self.history / f'{fingerprint}.json'
        if path.resolve() != path.absolute():
            raise _Stop('unsafe_manifest_archive')
        return path

    def _archived(self, fingerprint: str) -> dict:
        result = _load(self._history_path(fingerprint))
        if result['fingerprint'] != fingerprint or _manifest_fingerprint(result) != fingerprint:
            raise _Stop('manifest_archive_mismatch')
        return result

    def _archive(self, payload: dict) -> dict:
        self.history.mkdir(mode=0o700, exist_ok=True)
        path = self._history_path(payload['fingerprint'])
        if path.exists():
            previous = self._archived(payload['fingerprint'])
            if previous['files'] != payload['files'] or previous['counts'] != payload['counts']:
                raise _Stop('same_fingerprint_different_manifest')
            return previous
        _private_write(path, payload)
        return payload

    def _version(self) -> ManifestVersion:
        version = self.manifest_store.read_manifest_version()
        if version.payload is None:
            if version.revision is not None:
                raise _Stop('inconsistent_manifest_revision')
        elif not isinstance(version.payload, dict) or not isinstance(version.revision, str) or not version.revision:
            raise _Stop('inconsistent_manifest_revision')
        return version

    def _current(self, baseline: dict) -> ManifestVersion:
        version = self._version()
        current = version.payload
        if current is None:
            return version
        fingerprint = current.get('fingerprint')
        if not _sha(fingerprint) or _manifest_fingerprint(current) != fingerprint:
            raise _Stop('unrecognized_remote_manifest')
        if not self._history_path(fingerprint).exists() or self._archived(fingerprint) != current:
            raise _Stop('unrecognized_remote_manifest')
        historical = Counter(map(_encode, baseline['files']))
        if historical - Counter(map(_encode, current['files'])):
            raise _Stop('remote_manifest_missing_history')
        return version

    def _put(self, payload: dict, before: ManifestVersion) -> int:
        path = self._history_path(payload['fingerprint'])
        try:
            size = self.manifest_store.compare_and_put_manifest(path, before.revision)
        except Exception:
            # Re-read only. Never silently retry a stale conditional write.
            after = self._version()
            if after.payload == payload and after.revision != before.revision:
                return path.stat().st_size
            raise _Stop('conditional_manifest_write_unconfirmed') from None
        if type(size) is not int or size != path.stat().st_size:
            raise _Stop('unexpected_manifest_receipt')
        after = self._version()
        if after.payload != payload or after.revision == before.revision:
            raise _Stop('manifest_readback_mismatch')
        return size

    def publish(self, catalog: Catalog) -> PublishResult:
        uploaded_bytes = 0
        fingerprint = None

        def account(size):
            nonlocal uploaded_bytes
            uploaded_bytes += size

        try:
            self._require_publication()
            baseline = self._baseline()
            state = self.state.load()
            historical = {row['sha256'] for row in baseline.files}
            candidates = []
            seen = set()
            active_names = set()
            for entry in state.file_entries:
                if entry.sha256 in historical:
                    continue
                record = state.content_records.get(entry.sha256)
                if record is None or entry.sha256 in seen:
                    raise _Stop('candidate_inventory_incomplete')
                subject = self._candidate(entry, record)
                active_names.add((subject, entry.name))
                candidates.append((entry, record))
                seen.add(entry.sha256)
            registered_names = {entry.name for entry in state.file_entries}
            if any(sha not in historical and sha not in seen and record.first_name not in registered_names
                   for sha, record in state.content_records.items()):
                raise _Stop('candidate_inventory_incomplete')
            if catalog.fingerprint != baseline.fingerprint:
                projection = self._catalog(state.file_entries, state.content_records, state.status, baseline)
                if catalog.fingerprint != projection.fingerprint:
                    raise _Stop('stale_catalog_projection')
            baseline_payload = self._archive(baseline.to_dict())
            before = self._current(baseline_payload)
            current = before.payload
            if current is not None:
                if any((row['subject'], row['name']) not in active_names
                       or row['sha256'] not in state.content_records for row in current['files']
                       if row['sha256'] not in historical):
                    raise _Stop('published_candidate_inventory_incomplete')
            for entry, record in candidates:
                self._sync_object(entry, record, account)
            state = self.state.load()
            desired = self._catalog(state.file_entries, state.content_records, state.status, baseline)
            if (desired.skipped_private_count or {row['sha256'] for row in desired.files} != historical | seen
                    or Counter(map(_encode, baseline.files)) - Counter(map(_encode, desired.files))):
                raise _Stop('catalog_scan_incomplete')
            payload = self._archive(desired.to_dict())
            fingerprint = payload['fingerprint']
            if current == payload:
                return PublishResult('unchanged', uploaded_bytes, 0, self.deployment_id, fingerprint)
            metadata_bytes = self._put(payload, before)
            return PublishResult('metadata_updated', uploaded_bytes, metadata_bytes, self.deployment_id, fingerprint)
        except Exception as error:
            reason = str(error) if isinstance(error, _Stop) else 'publication_failed'
            return PublishResult('failed', uploaded_bytes, 0, self.deployment_id, fingerprint, reason)

    def rollback(self, previous_manifest_fingerprint: str) -> RollbackResult:
        try:
            _held_lock(self.state, self.lock)
            self._require_scan()
            baseline = self._archive(self._baseline().to_dict())
            target = self._archived(previous_manifest_fingerprint)
            if Counter(map(_encode, baseline['files'])) - Counter(map(_encode, target['files'])):
                raise _Stop('rollback_missing_history')
            # Durable hold isolates the completed candidate inventory from any
            # next publish, even if rollback fails or this process crashes.
            _private_write(self.rollback_hold, {'target': previous_manifest_fingerprint})
            before = self._current(baseline)
            if before.payload == target:
                return RollbackResult('unchanged', previous_manifest_fingerprint)
            if before.payload is None:
                raise _Stop('no_current_manifest_to_rollback')
            historical_hashes = {row['sha256'] for row in baseline['files']}
            for row in target['files']:
                if row['sha256'] in historical_hashes:
                    continue
                entry = FileEntry(row['name'], row['subject'], row['updated_at'], row['sha256'], row['url'])
                metadata = self.store.query_object(entry.sha256)
                if metadata is None or metadata.url != entry.url:
                    raise _Stop('rollback_object_unavailable')
                self._verify_object_bytes(entry, row['size'], metadata)
            self._put(target, before)
            return RollbackResult('metadata_updated', previous_manifest_fingerprint)
        except Exception as error:
            reason = str(error) if isinstance(error, _Stop) else 'rollback_failed'
            return RollbackResult('failed', None, reason)
