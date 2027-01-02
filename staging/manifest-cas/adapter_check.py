import json
import runpy
import tempfile
import unittest
from pathlib import Path

HttpManifestCAS = runpy.run_path(str(Path(__file__).with_name('cas_adapter.py')))['HttpManifestCAS']


class AdapterTest(unittest.TestCase):
    def test_conditional_create_update_and_read_only_recovery(self):
        current = None
        requests = []

        def transport(method, url, data, headers):
            nonlocal current
            self.assertEqual(headers['Authorization'], 'Bearer fixture')
            self.assertEqual(headers['Cache-Control'], 'no-store')
            requests.append(method)
            if method == 'GET':
                self.assertTrue(url.endswith('?revision=1'))
                return (200, json.dumps(current)) if current else (404, '{"error":"not_found"}')
            self.assertEqual(method, 'PATCH')
            envelope = json.loads(data)
            if envelope['expected_revision'] != (current and current['revision']):
                return 409, '{"error":"revision_conflict"}'
            current = {'revision': '2' if current else '1', 'payload': envelope['manifest']}
            return (503, '{}') if current['revision'] == '2' else (200, '{"revision":"1"}')

        adapter = HttpManifestCAS(transport, 'fixture', 'https://homework-probe.spaceflag.site')
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'manifest.json'
            path.write_text('{"files":[]}', encoding='utf-8')
            self.assertIsNone(adapter.read_manifest_version().revision)
            self.assertEqual(adapter.compare_and_put_manifest(path, None), path.stat().st_size)
            self.assertEqual(adapter.read_manifest_version().revision, '1')
            with self.assertRaises(RuntimeError):
                adapter.compare_and_put_manifest(path, None)
            path.write_text('{"files":[{}]}', encoding='utf-8')
            with self.assertRaises(RuntimeError):
                adapter.compare_and_put_manifest(path, '1')
            version = adapter.read_manifest_version()
            self.assertEqual((version.revision, version.payload), ('2', {'files':[{}]}))
            self.assertEqual(requests, ['GET','PATCH','GET','PATCH','PATCH','GET'])


if __name__ == '__main__':
    unittest.main()
