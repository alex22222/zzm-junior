"""Strong-read conditional manifest client for the reviewed EdgeOne/CloudBase route."""
import json
from pathlib import Path
from urllib.parse import urlsplit

if __package__:
    from .edgeone_blob_client import ManifestVersion, _urllib_transport
else:
    from edgeone_blob_client import ManifestVersion, _urllib_transport


def _strict_transport(method, url, body=None, headers=None):
    return _urllib_transport(method, url, body, headers, follow_redirects=False)


class HttpManifestCAS:
    def __init__(self, transport, operator_token: str, base_url: str):
        parsed = urlsplit(base_url)
        if (not operator_token or any(c.isspace() for c in operator_token)
                or parsed.scheme != 'https' or not parsed.netloc or parsed.path not in ('', '/')
                or parsed.query or parsed.fragment):
            raise ValueError('invalid manifest CAS configuration')
        self._transport = transport
        self._headers = {'Authorization': f'Bearer {operator_token}', 'Cache-Control': 'no-store'}
        self._url = base_url.rstrip('/') + '/api/homework/manifest'

    @classmethod
    def for_operator(cls, operator_token: str, base_url: str):
        return cls(_strict_transport, operator_token, base_url)

    def read_manifest_version(self) -> ManifestVersion:
        status, body = self._transport('GET', self._url + '?revision=1', None, self._headers.copy())
        result = json.loads(body)
        if status == 404 and result == {'error': 'not_found'}:
            return ManifestVersion(None, None)
        if (status != 200 or not isinstance(result, dict) or not isinstance(result.get('payload'), dict)
                or not isinstance(result.get('revision'), str) or not result['revision'].isdigit()):
            raise RuntimeError('manifest revision unavailable')
        return ManifestVersion(result['revision'], result['payload'])

    def compare_and_put_manifest(self, path: Path, expected_revision: str | None) -> int:
        raw = path.read_bytes()
        body = json.dumps({'expected_revision': expected_revision, 'manifest': json.loads(raw)}).encode()
        status, reply = self._transport('PATCH', self._url, body,
                                       {**self._headers, 'Content-Type': 'application/json'})
        if status != 200:
            raise RuntimeError('conditional manifest write unconfirmed')
        revision = json.loads(reply).get('revision')
        if not isinstance(revision, str) or not revision.isdigit() or revision == expected_revision:
            raise RuntimeError('invalid manifest revision receipt')
        return len(raw)
