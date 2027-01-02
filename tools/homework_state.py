"""Local state for explicitly staged homework downloads; no network access."""

import fcntl
import hashlib
import json
import os
import shutil
import stat
import tempfile
import time
import unicodedata
import uuid
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path


DEFAULT_ROOT = Path.home() / 'Documents' / 'ZZM-DingTalk-Sync'
STATE_FILES = ('content_records', 'file_entries', 'sync_status')


@dataclass(frozen=True)
class ContentRecord:
    sha256: str
    first_name: str
    local_path: str
    size: int
    object_url: str | None
    upload_state: str
    idempotency_key: str


@dataclass(frozen=True)
class FileEntry:
    name: str
    subject: str
    updated_at: str | None
    sha256: str
    url: str | None


@dataclass
class SyncState:
    content_records: dict[str, ContentRecord]
    file_entries: list[FileEntry]
    status: dict


@dataclass(frozen=True)
class IntakeResult:
    status: str
    sha256: str | None
    entry: FileEntry | None


@dataclass(frozen=True)
class RecoveryReport:
    replayed_state: bool
    quarantined: tuple[Path, ...]


@dataclass(frozen=True)
class LockResult:
    status: str


class SyncRoot:
    _directories = ('incoming', 'completed', 'quarantine', 'staging', 'state', 'logs', 'private')

    def __init__(self, path: Path = DEFAULT_ROOT):
        self.path = Path(os.path.abspath(path))
        for name in self._directories:
            setattr(self, name, self.path / name)

    def ensure(self):
        if self.path.resolve() != self.path:
            raise ValueError('sync root must not traverse a symlink')
        self.path.mkdir(mode=0o700, parents=True, exist_ok=True)
        root_info = _private_directory(self.path)
        for name in self._directories:
            directory = getattr(self, name)
            directory.mkdir(mode=0o700, exist_ok=True)
            if _private_directory(directory).st_dev != root_info.st_dev:
                raise ValueError('sync directories must be local to the same filesystem')


def _private_directory(path):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError('sync directory must be user-owned, private, and not a symlink')
    return info


class SyncLock:
    """Hold one instance around the entire run, including recovery and intake."""

    def __init__(self, root: SyncRoot):
        self.root = root
        self._handle = None

    def acquire(self):
        if self._handle is not None:
            raise RuntimeError('lock already held by this instance')
        self.root.ensure()
        fd = os.open(self.root.state / 'sync.lock', os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
        handle = os.fdopen(fd, 'a')
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            handle.close()
            return LockResult('skipped_locked')
        except BaseException:
            handle.close()
            raise
        self._handle = handle
        return LockResult('acquired')

    def release(self):
        if self._handle is not None:
            self._handle.close()
            self._handle = None

    def __enter__(self):
        return self.acquire()

    def __exit__(self, *_):
        self.release()


def _json(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, encoding='utf-8') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise ValueError('state file must be user-owned and private')
        return json.load(stream)


def _atomic_json(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.state-', delete=False) as stream:
        temp = Path(stream.name)
        try:
            stream.write(json.dumps(value, ensure_ascii=False, sort_keys=True).encode('utf-8') + b'\n')
            stream.flush()
            os.fsync(stream.fileno())
            stream.close()
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def _quarantine(root, path):
    target = root.quarantine / uuid.uuid4().hex
    os.replace(path, target)
    return target


class StateStore:
    """State mutations require a caller-held run lock outside initialization."""

    def __init__(self, root: SyncRoot):
        self.root = root
        root.ensure()
        self._journal = root.state / '.state-transaction.json'
        self._download = root.state / '.pending-download.json'

    def _file(self, name):
        return self.root.state / f'{name}.json'

    def load(self):
        if self._journal.exists():
            raise RuntimeError('interrupted state transaction; recover first')
        records, entries, status = [
            _json(self._file(name)) if self._file(name).exists() else default
            for name, default in zip(STATE_FILES, ({}, [], {}), strict=True)
        ]
        return SyncState({key: ContentRecord(**value) for key, value in records.items()},
                         [FileEntry(**entry) for entry in entries], status)

    def _apply(self, snapshot):
        for name in STATE_FILES:
            _atomic_json(self._file(name), snapshot[name])
        self._journal.unlink()

    def _commit(self, state):
        snapshot = {'content_records': {key: asdict(record) for key, record in state.content_records.items()},
                    'file_entries': [asdict(entry) for entry in state.file_entries], 'sync_status': state.status}
        _atomic_json(self._journal, snapshot)
        self._apply(snapshot)

    def update(self, mutator):
        state = self.load()
        result = mutator(state)
        self._commit(state)
        return result

    def recover(self):
        self.root.ensure()
        replayed = self._journal.exists()
        if replayed:
            self._apply(_json(self._journal))
        state = self.load()
        quarantined = []
        if self._download.exists():
            pending = _json(self._download)
            base = self.root.private if pending.get('private') else self.root.completed
            target = base / _safe_name(pending['sha256']) / _safe_name(pending['name'])
            _private_directory(target.parent)
            record = state.content_records.get(pending['sha256'])
            if target.exists() and (record is None or record.local_path != str(target)):
                quarantined.append(_quarantine(self.root, target))
                target.parent.rmdir()
            self._download.unlink()
        for path in self.root.incoming.iterdir():
            if path.is_symlink() or path.is_file():
                quarantined.append(_quarantine(self.root, path))
        for temp in self.root.state.glob('.state-*'):
            if temp != self._journal and temp.is_file():
                temp.unlink()
        for temp in self.root.staging.glob('.intake-*'):
            quarantined.append(_quarantine(self.root, temp))
        if not all(self._file(name).exists() for name in STATE_FILES):
            self._commit(state)
        return RecoveryReport(replayed, tuple(quarantined))


def sha256_file(path: Path) -> str:
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def _safe_name(name):
    name = unicodedata.normalize('NFC', name)
    if (not name or name in ('.', '..') or any(c in '/\\' or ord(c) < 32 or ord(c) == 127 for c in name)
            or len(os.fsencode(name)) > 255):
        raise ValueError('unsafe filename')
    return name


def _stamp(value):
    if value is None:
        return None
    parsed = datetime.fromisoformat(value)
    return parsed.astimezone(timezone.utc) if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _file_identity(info):
    if not stat.S_ISREG(info.st_mode):
        raise ValueError('incoming path is not a regular file')
    return info.st_ino, info.st_dev, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _identity(path):
    return _file_identity(path.lstat())


class ContentRegistry:
    def __init__(self, root: SyncRoot, store: StateStore | None = None):
        self.root = root
        self.store = store if store is not None else StateStore(root)

    def intake(self, path: Path, name: str, subject: str, updated_at: str | None, remote_is_newer: bool,
               *, validate=None, private=False):
        self.root.ensure()
        name = _safe_name(name)
        subject = _safe_name(subject)
        incoming = Path(path)
        if incoming.parent.resolve() != self.root.incoming:
            raise ValueError('only explicitly staged incoming files can be accepted')
        if self.store._download.exists():
            raise RuntimeError('interrupted intake; recover first')
        stamp = _stamp(updated_at)
        identity = _identity(incoming)
        if identity[1] != self.root.completed.stat().st_dev:
            raise ValueError('incoming file must be on the same filesystem')
        if (any(n.startswith('.') or n.lower().endswith(('.part', '.download', '.crdownload'))
                for n in (incoming.name, name)) or not identity[2]):
            return IntakeResult('download_incomplete', None, None)
        time.sleep(0.05)
        if _identity(incoming) != identity:
            return IntakeResult('download_incomplete', None, None)
        fd, temporary = tempfile.mkstemp(prefix='.intake-', dir=self.root.staging)
        copy = Path(temporary)
        try:
            with os.fdopen(fd, 'wb') as output:
                source_fd = os.open(incoming, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
                with os.fdopen(source_fd, 'rb') as source:
                    if _file_identity(os.fstat(source.fileno())) != identity:
                        return IntakeResult('download_incomplete', None, None)
                    shutil.copyfileobj(source, output)
                    if _file_identity(os.fstat(source.fileno())) != identity:
                        return IntakeResult('download_incomplete', None, None)
                output.flush()
                os.fsync(output.fileno())
            if copy.stat().st_size != identity[2] or _identity(incoming) != identity:
                return IntakeResult('download_incomplete', None, None)
            sha = sha256_file(copy)
            if validate is not None and not validate(copy):
                _quarantine(self.root, copy)
                return IntakeResult('invalid_download', sha, None)
            if _identity(incoming) != identity:
                return IntakeResult('download_incomplete', None, None)
            return self._accept(incoming, copy, name, subject, updated_at, remote_is_newer, stamp, identity, sha, private)
        finally:
            if copy.exists():
                _quarantine(self.root, copy)

    def _accept(self, incoming, copy, name, subject, updated_at, remote_is_newer, stamp, identity, sha, private):
        state = self.store.load()
        current = None if private else next((entry for entry in state.file_entries if (entry.subject, entry.name) == (subject, name)), None)
        old_record = state.content_records.get(current.sha256) if current else None
        record = state.content_records.get(sha)
        if record is not None:
            incoming.unlink()
            copy.unlink()
            return IntakeResult('skipped_duplicate_content', sha, None)
        if current:
            old_stamp = _stamp(current.updated_at)
            if stamp is not None and old_stamp is not None and stamp < old_stamp:
                incoming.unlink()
                copy.unlink()
                return IntakeResult('skipped_older_version', sha, current)
            timestamp_conflict = stamp is not None and old_stamp is not None and stamp == old_stamp
            size_conflict = old_record and old_record.size == identity[2] and (stamp is None or old_stamp is None)
            if not remote_is_newer or timestamp_conflict or size_conflict:
                _quarantine(self.root, copy)
                incoming.unlink()
                return IntakeResult('quarantined', sha, None)

        target = (self.root.private if private else self.root.completed) / sha / name
        target.parent.mkdir(mode=0o700, exist_ok=True)
        _private_directory(target.parent)
        if target.exists() or target.is_symlink():
            raise RuntimeError('unexpected existing completed destination; recover first')
        _atomic_json(self.store._download, {'sha256': sha, 'name': name, 'private': private})
        os.replace(copy, target)
        incoming.unlink()
        entry = FileEntry(name, subject, updated_at, sha, None)
        status = 'downloaded_private' if private else 'download_completed'
        state.content_records[sha] = ContentRecord(sha, name, str(target), identity[2], None, status, sha)
        if private:
            entry = None
        elif current is None:
            state.file_entries.append(entry)
        else:
            state.file_entries[state.file_entries.index(current)] = entry
        self.store._commit(state)
        self.store._download.unlink()
        return IntakeResult(status, sha, entry)


def semantic_fingerprint(files: list[FileEntry], counts: dict[str, int]) -> str:
    entries = sorted(json.dumps(asdict(entry), ensure_ascii=False, sort_keys=True) for entry in files)
    encoded = json.dumps({'files': entries, 'counts': counts}, ensure_ascii=False, sort_keys=True).encode('utf-8')
    return hashlib.sha256(encoded).hexdigest()
