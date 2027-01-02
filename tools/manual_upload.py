"""Operator-only manual homework intake with an optional verified publisher."""
import argparse
import json
from pathlib import Path

if __package__:
    from .homework_publish import PRIVATE_CONFIG, PRIVATE_MARKERS, classify_public_file
    from .homework_state import ContentRegistry, StateStore, SyncLock, SyncRoot
else:
    from homework_publish import PRIVATE_CONFIG, PRIVATE_MARKERS, classify_public_file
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


def _markers(path: Path) -> set[str]:
    try:
        value = json.loads(path.read_text(encoding='utf-8'))
        if isinstance(value, list) and all(isinstance(item, str) and item.strip() for item in value):
            return {item.strip() for item in value}
    except (OSError, ValueError):
        pass
    return set(PRIVATE_MARKERS)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('path', type=Path)
    parser.add_argument('--root', type=Path, default=DEFAULT_ROOT)
    parser.add_argument('--name', required=True)
    parser.add_argument('--subject', required=True)
    parser.add_argument('--markers', type=Path, default=PRIVATE_CONFIG)
    args = parser.parse_args()
    try:
        result = submit(args.path, args.name, args.subject, SyncRoot(args.root), _markers(args.markers))
    except Exception:
        result = _result('rejected', None, reason='submit_failed')
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0 if result['status'] in ('published', 'already_published', 'duplicate', 'received_pending_publish') else 1


if __name__ == '__main__':
    raise SystemExit(main())
