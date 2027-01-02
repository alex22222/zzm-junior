import hashlib
import json
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit
from unittest.mock import patch

from tools.blob_publisher import BlobPublisher, ManifestVersion
from tools.edgeone_blob_client import EdgeOneBlobClient
from tools.homework_publish import build_catalog
from tools.homework_state import ContentRegistry, StateStore, SyncLock, SyncRoot


ORIGIN = 'https://homework.example.test'
DEPLOYMENT = 'fixture-deployment'


class Transport:
    def __init__(self):
        self.objects = {}
        self.manifest = None
        self.calls = []
        self.lose_put_reply = False
        self.manifest_failure = None
        self.query_failure = None
        self.download_body = None
        self.bad_url = None
        self.revision = 0
        self.manifest_lock = threading.Lock()
        self.competing_manifest = None

    def read_manifest_version(self):
        with self.manifest_lock:
            self.calls.append(('GET', '/api/homework/manifest'))
            if self.manifest is None:
                return ManifestVersion(None, None)
            return ManifestVersion(str(self.revision), json.loads(json.dumps(self.manifest)))

    def compare_and_put_manifest(self, path, expected_revision):
        with self.manifest_lock:
            self.calls.append(('PUT', '/api/homework/manifest'))
            if self.competing_manifest is not None:
                self.manifest, self.competing_manifest = self.competing_manifest, None
                self.revision += 1
            actual = None if self.manifest is None else str(self.revision)
            if expected_revision != actual:
                raise RuntimeError('revision conflict')
            if self.manifest_failure == 'before':
                self.manifest_failure = None
                raise RuntimeError('conditional write unavailable')
            body = path.read_bytes()
            self.manifest = json.loads(body)
            self.revision += 1
            if self.manifest_failure == 'after':
                self.manifest_failure = None
                raise TimeoutError('fixture reply lost')
            return len(body)

    def __call__(self, method, url, body, headers):
        parts = urlsplit(url)
        params = parse_qs(parts.query)
        send = lambda value: json.dumps(value, separators=(',', ':')).encode()
        missing = (404, b'{"error":"not_found"}')
        self.calls.append((method, parts.path))
        if parts.path == '/api/homework/objects':
            sha = params['sha256'][0]
            if 'metadata' in params and self.query_failure:
                return self.query_failure
            if sha not in self.objects:
                return missing
            key, content = self.objects[sha]
            if 'metadata' in params:
                public_url = ORIGIN + '/api/homework/objects?' + urlencode({'sha256': sha, 'name': key.split('/')[-1]})
                return 200, send(dict(key=key, etag='opaque', url=self.bad_url or public_url))
            return 200, content if self.download_body is None else self.download_body
        if parts.path == '/api/homework/upload-grants':
            data = json.loads(body)
            sha, name = data['sha256'], data['name']
            if sha in self.objects:
                return 200, send(dict(status='exists', key=self.objects[sha][0], uploadUrl=None))
            key = f'objects/{sha}/{name}'
            return 200, send(dict(status='upload_required', key=key,
                                  uploadUrl='https://storage.example.test/signed?' + urlencode({'key': key})))
        if parts.path == '/signed':
            key = params['key'][0]
            self.objects[key.split('/')[1]] = key, body
            if self.lose_put_reply:
                self.lose_put_reply = False
                raise TimeoutError('fixture response lost')
            return 200, b''
        if parts.path == '/api/homework/manifest':
            raise AssertionError('manifest access must use the atomic adapter')
        raise AssertionError('unexpected fake request')


class BlobPublisherTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name).resolve()
        self.root = SyncRoot(self.path / 'sync')
        self.state = StateStore(self.root)
        lock = SyncLock(self.root)
        self.lock = lock
        self.addCleanup(lock.release)
        self.assertEqual(lock.acquire().status, 'acquired')
        self.markers = {'虚构人甲'}
        self.transport = Transport()
        self.client = EdgeOneBlobClient(ORIGIN, sync_key='synthetic-key', transport=self.transport)
        self.baseline = self.path / 'approved.json'
        history = [dict(name=f'old {i}.txt', subject='数学', size=4, updated_at=None,
                        sha256=hashlib.sha256(str(i % 76).encode()).hexdigest(),
                        url=f'https://legacy.example.test/files/old%20{i}.txt') for i in range(77)]
        self.baseline.write_text(json.dumps({'files': history}), encoding='utf-8')

    def stage(self, name='safe.txt', body=b'synthetic worksheet', updated_at='2027-01-01T01:00:00+00:00'):
        path = self.root.incoming / name
        path.write_bytes(body)
        return ContentRegistry(self.root, self.state).intake(path, name, '数学', updated_at, True).sha256

    def worker(self, markers=True, scan_complete=True):
        return BlobPublisher(self.client, self.state, baseline_manifest=self.baseline,
                             base_url=ORIGIN, deployment_id=DEPLOYMENT,
                             private_markers=self.markers if markers else set(), scan_complete=scan_complete,
                             lock=self.lock, manifest_store=self.transport,
                             signed_origins={'https://storage.example.test'})

    def catalog(self):
        baseline_only = build_catalog(self.root.completed, [], self.baseline, private_markers=self.markers)
        return baseline_only

    def count(self, method, path):
        return self.transport.calls.count((method, path))

    def test_first_signed_put_then_second_zero(self):
        sha = self.stage()
        first = self.worker().publish(self.catalog())
        self.assertEqual(first.status, 'metadata_updated')
        self.assertEqual(first.content_uploaded_bytes, len(b'synthetic worksheet'))
        self.assertEqual(self.state.load().content_records[sha].upload_state, 'uploaded')
        history = self.transport.manifest['files']
        self.assertEqual(len(history), 78)
        old = [row for row in history if row['sha256'] != sha]
        self.assertCountEqual(old, json.loads(self.baseline.read_text())['files'])
        self.assertEqual(self.stage('alias.txt'), sha)
        self.assertEqual([entry.name for entry in self.state.load().file_entries], ['safe.txt'])
        self.assertEqual(self.worker().publish(self.catalog()).content_uploaded_bytes, 0)
        self.assertEqual(self.count('POST', '/api/homework/upload-grants'), 1)
        self.assertEqual(self.count('PUT', '/signed'), 1)
        self.assertEqual(self.count('PUT', '/api/homework/manifest'), 1)

    def test_upload_crash_recovers_by_strong_query(self):
        sha = self.stage()
        self.transport.lose_put_reply = True
        self.assertEqual(self.worker().publish(self.catalog()).status, 'failed')
        self.assertEqual(self.state.load().content_records[sha].upload_state, 'transfer_finished_unverified')
        self.state = StateStore(self.root)
        stored = self.transport.objects.pop(sha)
        self.assertEqual(self.worker().publish(self.catalog()).status, 'failed')
        self.transport.objects[sha] = stored
        self.assertEqual(self.worker().publish(self.catalog()).status, 'metadata_updated')
        self.assertEqual(self.count('PUT', '/signed'), 1)

    def test_manifest_failure_only_retries_http(self):
        self.stage()
        self.transport.manifest_failure = 'before'
        self.assertEqual(self.worker().publish(self.catalog()).status, 'failed')
        self.assertEqual(self.worker().publish(self.catalog()).status, 'metadata_updated')
        self.assertEqual(self.count('PUT', '/api/homework/manifest'), 2)
        self.assertEqual(self.count('PUT', '/signed'), 1)

    def test_remote_hash_mismatch_never_marks_uploaded(self):
        sha = self.stage()
        self.transport.download_body = b'x' * len(b'synthetic worksheet')
        self.assertEqual(self.worker().publish(self.catalog()).status, 'failed')
        self.assertNotEqual(self.state.load().content_records[sha].upload_state, 'uploaded')
        self.assertIsNone(self.transport.manifest)

    def test_query_unknown_or_wrong_public_url_does_not_upload(self):
        sha = self.stage()
        self.transport.query_failure = (404, b'HTML routing error')
        self.assertEqual(self.worker().publish(self.catalog()).status, 'failed')
        self.transport.query_failure = None
        self.transport.objects[sha] = (f'objects/{sha}/safe.txt', b'synthetic worksheet')
        self.transport.bad_url = 'http://another.example.test/files/safe.txt'
        self.assertEqual(self.worker().publish(self.catalog()).status, 'failed')
        self.assertEqual(self.count('POST', '/api/homework/upload-grants'), 0)

    def test_missing_privacy_and_incomplete_scan_stop_before_any_request(self):
        self.stage()
        self.assertEqual(self.worker(markers=False).publish(self.catalog()).status, 'failed')
        self.assertEqual(self.worker(scan_complete=False).publish(self.catalog()).status, 'failed')
        self.stage('invalid.pdf', b'%PDF-invalid')
        self.assertEqual(self.worker().publish(self.catalog()).status, 'failed')
        self.assertEqual(self.transport.calls, [])

    def test_existing_sha_is_downloaded_and_never_requests_grant(self):
        sha = self.stage()
        self.transport.objects[sha] = (f'objects/{sha}/safe.txt', b'synthetic worksheet')
        marked = self.worker().verify_and_mark_uploaded(sha, len(b'synthetic worksheet'))
        self.assertEqual(marked.upload_state, 'uploaded')
        self.assertEqual(self.worker().publish(self.catalog()).content_uploaded_bytes, 0)
        self.assertGreaterEqual(self.count('GET', '/api/homework/objects'), 2)
        self.assertEqual(self.count('POST', '/api/homework/upload-grants'), 0)
        self.assertEqual(self.count('PUT', '/signed'), 0)

    def test_never_replace_remote_manifest_from_incomplete_local_inventory(self):
        self.stage()
        self.assertEqual(self.worker().publish(self.catalog()).status, 'metadata_updated')
        self.state.update(lambda state: state.file_entries.clear())
        self.assertEqual(self.worker().publish(self.catalog()).failure, 'candidate_inventory_incomplete')
        self.assertEqual(len(self.transport.manifest['files']), 78)
        self.assertEqual(self.count('PUT', '/api/homework/manifest'), 1)

    def test_live_factory_requires_blob_and_cas_evidence(self):
        evidence = self.path / 'acceptance.json'
        rollout = self.path / 'rollout.json'
        object_report = {'bytes': 88, 'sha256': 'a' * 64}
        aliases = dict(object_bytes=0, object_put_count=0, download=object_report)
        evidence.write_text(json.dumps(dict(
            passed=True, project='fixture-project', deployments_before_and_after=[DEPLOYMENT, 'prior-deployment'],
            standard_metadata=dict(status=200, scheme='https', host=urlsplit(ORIGIN).hostname,
                                   port=None, path_type='object_api'),
            first_upload=dict(object_put_count=1, object_bytes=88), recovery=aliases, alias_round=aliases,
            manifest_updates=[dict(downloaded_sha256=i * 64, object=object_report) for i in 'bc'],
        )))
        rollout_record = dict(passed=False,
            configured_public_origin=ORIGIN, active_deployment_after=DEPLOYMENT, project='fixture-project',
            deployment_ids_after=[DEPLOYMENT, 'prior-deployment'], deployment_calls=1,
        )
        rollout.write_text(json.dumps(rollout_record))
        cas = self.path / 'cas-acceptance.json'
        args = dict(baseline_manifest=self.baseline, base_url=ORIGIN, deployment_id=DEPLOYMENT,
                    acceptance_path=evidence, rollout_path=rollout, cas_acceptance_path=cas,
                    sync_key='synthetic-key', signed_origins={'https://storage.example.test'},
                    private_markers=self.markers, scan_complete=True, lock=self.lock)
        self.stage()

        with patch('tools.blob_publisher.EdgeOneBlobClient') as client:
            with self.assertRaisesRegex(RuntimeError, 'task1_evidence_mismatch'):
                BlobPublisher.for_edgeone(self.state, project_id='fixture-project', **args)
            rollout.write_text(json.dumps(dict(rollout_record, passed=True)))
            with self.assertRaisesRegex(RuntimeError, 'task1_evidence_mismatch'):
                BlobPublisher.for_edgeone(self.state, project_id='other-project', **args)
            with self.assertRaisesRegex(RuntimeError, 'publisher_evidence_unreadable'):
                BlobPublisher.for_edgeone(self.state, project_id='fixture-project', **args)
            client.assert_not_called()

        cas.write_text(json.dumps(dict(accepted=True, stage='complete', identity_verified=True,
            first_race='200/409', update_race='200/409', history_rows=4, expiry_denied=True,
            unauthenticated_denied=True, revoke_verified=True, signout_confirmed=True,
            cleanup_state='cleaned', objects_cleaned=True, object_uploads=0)))
        class FakeClient:
            instances = []
            def __init__(self, base_url, *, sync_key):
                self.base_url = base_url
                self.sync_key = sync_key
                self.instances.append(self)
        with patch('tools.blob_publisher.EdgeOneBlobClient', FakeClient), patch('tools.blob_publisher.HttpManifestCAS') as manifest:
            publisher = BlobPublisher.for_edgeone(self.state, project_id='fixture-project', **args)
            self.assertIs(publisher.store, FakeClient.instances[0])
            self.assertIs(publisher.manifest_store, manifest.for_operator.return_value)
            self.assertEqual((FakeClient.instances[0].base_url, FakeClient.instances[0].sync_key),
                             (ORIGIN, 'synthetic-key'))
            manifest.for_operator.assert_called_once_with('synthetic-key', ORIGIN)

    def test_fingerprint_ignores_published_at_and_last_sync(self):
        self.stage()
        result = self.worker().publish(self.catalog())
        self.state.update(lambda state: state.status.update(finished_at='2027-01-02T01:00:00+00:00', ok=True))
        self.assertEqual(self.worker().publish(self.catalog()).fingerprint, result.fingerprint)
        self.assertEqual(self.count('PUT', '/api/homework/manifest'), 1)

    def test_function_deploy_count_stays_one_after_ack_loss_and_rollback(self):
        baseline = self.catalog()
        self.stage()
        self.transport.manifest_failure = 'after'
        self.assertEqual(self.worker().publish(baseline).status, 'metadata_updated')
        self.assertEqual(self.worker().publish(baseline).status, 'unchanged')
        self.assertEqual(self.count('PUT', '/api/homework/manifest'), 1)
        rolled_back = self.worker().rollback(baseline.fingerprint)
        self.assertEqual(rolled_back.status, 'metadata_updated')
        self.assertEqual(len(self.transport.manifest['files']), 77)
        self.assertEqual(self.count('PUT', '/signed'), 1)
        self.assertEqual(self.count('PUT', '/api/homework/manifest'), 2)
        self.assertEqual(self.worker().publish(baseline).failure, 'publication_paused_after_rollback')

    def test_first_manifest_cas_does_not_overwrite_concurrent_creation(self):
        baseline = self.catalog()
        self.stage()
        concurrent = {'fixture_other_writer': True}
        self.transport.competing_manifest = concurrent
        result = self.worker().publish(baseline)
        self.assertEqual(result.failure, 'conditional_manifest_write_unconfirmed')
        self.assertEqual(self.transport.manifest, concurrent)
        self.assertEqual(self.count('PUT', '/api/homework/manifest'), 1)

    def test_manifest_update_cas_does_not_overwrite_competing_revision(self):
        baseline = self.catalog()
        self.stage()
        self.assertEqual(self.worker().publish(baseline).status, 'metadata_updated')
        self.stage('second.txt', b'second worksheet')
        self.transport.competing_manifest = {'fixture_other_writer': True}
        self.assertEqual(self.worker().publish(baseline).failure, 'conditional_manifest_write_unconfirmed')
        self.assertEqual(self.transport.manifest, {'fixture_other_writer': True})
        self.assertEqual(self.count('PUT', '/api/homework/manifest'), 2)

    def test_frozen_history_ignores_later_edits_to_original_path(self):
        baseline = self.catalog()
        self.stage()
        transport = self.transport
        read = transport.read_manifest_version
        def change_after_baseline():
            source = json.loads(self.baseline.read_text())
            source['files'][0]['url'] = 'https://legacy.example.test/changed.txt'
            source['files'][0]['size'] = 99
            self.baseline.write_text(json.dumps(source))
            return read()
        with patch.object(transport, 'read_manifest_version', side_effect=change_after_baseline):
            self.assertEqual(self.worker().publish(baseline).status, 'metadata_updated')
        self.baseline.unlink()
        self.assertEqual(self.worker().baseline_catalog().files, baseline.files)
        self.assertEqual(self.worker().publish(baseline).status, 'unchanged')
        self.assertCountEqual([row for row in transport.manifest['files'] if row['name'] != 'safe.txt'],
                              baseline.files)

    def test_released_lock_blocks_publish_and_rollback(self):
        baseline = self.catalog()
        self.lock.release()
        self.assertEqual(self.worker().publish(baseline).failure, 'sync_lock_required')
        self.assertEqual(self.worker().rollback(baseline.fingerprint).failure, 'sync_lock_required')
        self.assertEqual(self.transport.calls, [])

    def test_new_version_keeps_previous_object_and_rollback_verifies_it(self):
        original = self.stage()
        first = self.worker().publish(self.catalog())
        newer = self.stage(body=b'new synthetic worksheet', updated_at='2027-01-02T01:00:00+00:00')
        self.assertNotEqual(original, newer)
        self.assertEqual(self.worker().publish(self.catalog()).status, 'metadata_updated')
        self.assertEqual({original, newer}, set(self.transport.objects))
        self.assertIn(newer, {row['sha256'] for row in self.transport.manifest['files']})
        saved = self.transport.objects.pop(original)
        self.assertEqual(self.worker().rollback(first.fingerprint).status, 'failed')
        self.assertEqual(self.count('PUT', '/api/homework/manifest'), 2)
        self.transport.objects[original] = saved
        self.assertEqual(self.worker().rollback(first.fingerprint).status, 'metadata_updated')
        self.assertIn(original, {row['sha256'] for row in self.transport.manifest['files']})
        self.assertEqual(self.count('PUT', '/signed'), 2)
