"""Operator-only manual homework intake with an optional verified publisher."""
import argparse
import json
import os
from pathlib import Path
import sys

if __package__:
    from .homework_publish import PRIVATE_CONFIG, classify_public_file
    from .homework_state import ContentRegistry, StateStore, SyncLock, SyncRoot
else:
    from homework_publish import PRIVATE_CONFIG, classify_public_file
    from homework_state import ContentRegistry, StateStore, SyncLock, SyncRoot


DEFAULT_ROOT = Path.home() / 'Documents' / 'ZZM-Manual-Upload-Sync'


def _result(status, sha256, **fields):
    result = dict(status=status, sha256=sha256, content_uploaded_bytes=0,
                  upload_verified=False, manifest_published=False)
    result.update(fields)
    return result


def submit(path: Path, name: str, subject: str, root: SyncRoot, private_markers: set[str],
           publisher_factory=None) -> dict:
    lock = SyncLock(root)
    try:
        if lock.acquire().status != 'acquired':
            return _result('rejected', None, reason='locked')
        state = StateStore(root)
        registry = ContentRegistry(root, state)
        outcome = registry.intake(Path(path), name, subject, None, True,
                                  validate=lambda candidate: classify_public_file(
                                      candidate, private_markers, logical_name=name).allowed)
        sha256 = outcome.sha256
        if outcome.status == 'skipped_duplicate_content':
            return _result('duplicate', sha256)
        if outcome.status != 'download_completed':
            return _result('rejected', sha256, reason=outcome.status)
        if publisher_factory is None:
            return _result('received_pending_publish', sha256,
                           publish_blocked='atomic_manifest_write_not_available')
        publisher = publisher_factory(state, lock)
        catalog = publisher.baseline_catalog()
        publication = publisher.publish(catalog)
        uploaded = state.load().content_records[sha256].upload_state == 'uploaded'
        if publication.status == 'failed':
            return _result('publish_failed', sha256, upload_verified=uploaded,
                           content_uploaded_bytes=publication.content_uploaded_bytes,
                           failure=publication.failure or 'publication_failed')
        if publication.status == 'unchanged':
            return _result('already_published', sha256, upload_verified=uploaded,
                           manifest_published=True, fingerprint=publication.fingerprint)
        return _result('published', sha256, upload_verified=uploaded,
                       content_uploaded_bytes=publication.content_uploaded_bytes,
                       manifest_published=True, fingerprint=publication.fingerprint)
    finally:
        lock.release()


def _configured_publisher(state, lock, private_markers, operator_token):
    if __package__:
        from .blob_publisher import BlobPublisher
    else:
        from blob_publisher import BlobPublisher
    signed_origins = json.loads(os.environ.get('MANUAL_UPLOAD_SIGNED_ORIGINS', '[]'))
    if not isinstance(signed_origins, list) or not all(isinstance(item, str) for item in signed_origins):
        raise ValueError('invalid signed origins')
    return BlobPublisher.for_edgeone(
        state,
        baseline_manifest=Path(os.environ.get('MANUAL_UPLOAD_BASELINE',
            Path(__file__).resolve().parents[1] / 'docs' / 'homework' / 'files.json')),
        base_url=os.environ.get('MANUAL_UPLOAD_BASE_URL', ''),
        deployment_id=os.environ.get('MANUAL_UPLOAD_DEPLOYMENT_ID', ''),
        project_id=os.environ.get('MANUAL_UPLOAD_PROJECT_ID', ''),
        acceptance_path=Path(os.environ.get('MANUAL_UPLOAD_ACCEPTANCE', '')),
        rollout_path=Path(os.environ.get('MANUAL_UPLOAD_ROLLOUT', '')),
        cas_acceptance_path=Path(os.environ.get('MANUAL_UPLOAD_CAS_ACCEPTANCE', '')),
        sync_key=operator_token,
        signed_origins=set(signed_origins),
        private_markers=private_markers,
        scan_complete=True,
        lock=lock,
    )


def _markers(path: Path) -> set[str]:
    try:
        value = json.loads(path.read_text(encoding='utf-8'))
        if isinstance(value, list) and all(isinstance(item, str) and item.strip() for item in value):
            return {item.strip() for item in value}
    except (OSError, ValueError):
        pass
    return set()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('path', type=Path)
    parser.add_argument('--root', type=Path, default=DEFAULT_ROOT)
    parser.add_argument('--name', required=True)
    parser.add_argument('--subject', required=True)
    parser.add_argument('--markers', type=Path, default=PRIVATE_CONFIG)
    parser.add_argument('--publish', action='store_true')
    args = parser.parse_args()
    try:
        markers = _markers(args.markers)
        publisher_factory = None
        if args.publish:
            operator_token = sys.stdin.readline(16384).rstrip('\r\n')
            if not operator_token or any(c.isspace() for c in operator_token):
                raise ValueError('operator token unavailable')
            publisher_factory = lambda state, lock: _configured_publisher(
                state, lock, markers, operator_token)
        result = submit(args.path, args.name, args.subject, SyncRoot(args.root), markers, publisher_factory)
    except Exception:
        result = _result('rejected', None, reason='submit_failed')
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0 if result['status'] in ('published', 'already_published', 'duplicate', 'received_pending_publish') else 1


if __name__ == '__main__':
    raise SystemExit(main())
