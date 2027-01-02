import tempfile
import unittest
from pathlib import Path

from tools.homework_state import SyncRoot
from tools.manual_upload import submit


class ManualUploadTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root_path = Path(temporary.name).resolve()
        self.root = SyncRoot(self.root_path / 'manual')
        self.markers = {'虚构人甲'}

    def stage(self, name='safe.txt', body=b'synthetic worksheet'):
        self.root.ensure()
        path = self.root.incoming / 'selected-file'
        path.write_bytes(body)
        return path

    def test_pending_publish_is_explicitly_not_success(self):
        result = submit(self.stage(), 'safe.txt', '数学', self.root, self.markers)
        self.assertEqual(result['status'], 'received_pending_publish')
        self.assertFalse(result['upload_verified'])
        self.assertFalse(result['manifest_published'])
        self.assertEqual(result['publish_blocked'], 'atomic_manifest_write_not_available')

    def test_duplicate_content_is_not_copied_again(self):
        first = submit(self.stage(), 'safe.txt', '数学', self.root, self.markers)
        self.assertEqual(first['status'], 'received_pending_publish')
        second = submit(self.stage(), 'safe.txt', '数学', self.root, self.markers)
        self.assertEqual(second['status'], 'duplicate')
        self.assertEqual(second['content_uploaded_bytes'], 0)

    def test_privacy_rejection_stays_private(self):
        result = submit(self.stage(body='虚构人甲'.encode()), 'safe.txt', '数学', self.root, self.markers)
        self.assertEqual(result['status'], 'rejected')
        self.assertFalse(result['upload_verified'])
        self.assertFalse(result['manifest_published'])
        self.assertTrue(any(self.root.quarantine.rglob('*')))

    def test_media_is_only_quarantined(self):
        result = submit(self.stage('image.jpg', b'not inspected'), 'image.jpg', '未分类', self.root, self.markers)
        self.assertEqual(result['status'], 'rejected')
        self.assertFalse((self.root.completed / result['sha256']).exists())

    def test_missing_marker_file_still_uses_builtin_private_names(self):
        from tools.manual_upload import _markers
        from tools.homework_publish import PRIVATE_MARKERS
        self.assertEqual(_markers(self.root_path / 'missing-markers.json'), set(PRIVATE_MARKERS))
        result = submit(self.stage(), 'safe.txt', '数学', self.root, _markers(self.root_path / 'missing-markers.json'))
        self.assertEqual(result['status'], 'received_pending_publish')


if __name__ == '__main__':
    unittest.main()
