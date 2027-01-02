import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from test_blob_publisher import DEPLOYMENT, ORIGIN, Transport
from tools.blob_publisher import BlobPublisher
from tools.edgeone_blob_client import EdgeOneBlobClient
from tools.homework_state import StateStore, SyncRoot
from tools.manual_upload import submit


class ManualUploadTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root_path = Path(temporary.name).resolve()
        self.root = SyncRoot(self.root_path / 'manual')
        self.state = StateStore(self.root)
        self.markers = {'虚构人甲'}
        self.baseline = self.root_path / 'approved.json'
        history = [dict(name=f'old {i}.txt', subject='数学', size=4, updated_at=None,
                        sha256=hashlib.sha256(str(i % 76).encode()).hexdigest(),
                        url=f'https://legacy.example.test/files/old%20{i}.txt') for i in range(77)]
        self.baseline.write_text(json.dumps({'files': history}))
        self.transport = Transport()

    def stage(self, name='safe.txt', body=b'synthetic worksheet'):
        self.root.ensure()
        path = self.root.incoming / 'selected-file'
        path.write_bytes(body)
        return path

    def factory(self, state, lock):
        client = EdgeOneBlobClient(ORIGIN, sync_key='synthetic-key', transport=self.transport)
        return BlobPublisher(client, state, baseline_manifest=self.baseline,
                             base_url=ORIGIN, deployment_id=DEPLOYMENT,
                             private_markers=self.markers, lock=lock,
                             manifest_store=self.transport,
                             signed_origins={'https://storage.example.test'}, scan_complete=True)

    def test_submit_reaches_verified_upload_and_manifest_without_reupload(self):
        first = submit(self.stage(), 'safe.txt', '数学', self.root, self.markers, self.factory)
        self.assertEqual(first['status'], 'published')
        self.assertTrue(first['upload_verified'])
        self.assertTrue(first['manifest_published'])
        self.assertEqual(len(self.transport.manifest['files']), 78)
        old = [row for row in self.transport.manifest['files'] if row['name'] != 'safe.txt']
        self.assertCountEqual(old, json.loads(self.baseline.read_text())['files'])
        self.assertEqual(self.count_puts(), 1)

        second = submit(self.stage(), 'safe.txt', '数学', self.root, self.markers, self.factory)
        self.assertEqual(second['status'], 'duplicate')
        self.assertEqual(second['content_uploaded_bytes'], 0)
        self.assertEqual(self.count_puts(), 1)

    def count_puts(self):
        return self.transport.calls.count(('PUT', '/signed'))

    def test_privacy_rejection_stays_private_and_never_reaches_publisher(self):
        result = submit(self.stage(body='虚构人甲'.encode()), 'safe.txt', '数学', self.root, self.markers, self.factory)
        self.assertEqual(result['status'], 'rejected')
        self.assertFalse(result['upload_verified'])
        self.assertFalse(result['manifest_published'])
        self.assertEqual(self.transport.calls, [])
        self.assertTrue(any(self.root.quarantine.rglob('*')))

    def test_media_is_only_quarantined(self):
        result = submit(self.stage('image.jpg', b'not inspected'), 'image.jpg', '未分类', self.root,
                        self.markers, self.factory)
        self.assertEqual(result['status'], 'rejected')
        self.assertEqual(self.transport.calls, [])
        self.assertFalse((self.root.completed / result['sha256']).exists())

    def test_missing_markers_fail_closed(self):
        from tools.manual_upload import _markers
        self.assertEqual(_markers(self.root_path / 'missing-markers.json'), set())
        result = submit(self.stage(), 'safe.txt', '数学', self.root, set())
        self.assertEqual(result['status'], 'rejected')
        self.assertEqual(result['reason'], 'invalid_download')

    def test_pending_publish_is_explicitly_not_success(self):
        result = submit(self.stage(), 'safe.txt', '数学', self.root, self.markers)
        self.assertEqual(result['status'], 'received_pending_publish')
        self.assertFalse(result['upload_verified'])
        self.assertFalse(result['manifest_published'])
        self.assertEqual(result['publish_blocked'], 'atomic_manifest_write_not_available')

    def test_manifest_failure_does_not_claim_publish_success(self):
        self.transport.manifest_failure = 'before'
        result = submit(self.stage(), 'safe.txt', '数学', self.root, self.markers, self.factory)
        self.assertEqual(result['status'], 'publish_failed')
        self.assertTrue(result['upload_verified'])
        self.assertFalse(result['manifest_published'])
        self.assertEqual(self.count_puts(), 1)


if __name__ == '__main__':
    unittest.main()
