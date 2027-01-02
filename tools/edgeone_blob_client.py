from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import ssl
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPSHandler, HTTPRedirectHandler, Request, build_opener, urlopen


SYSTEM_CA_FILE = Path("/etc/ssl/cert.pem")


@dataclass(frozen=True)
class UploadGrant:
    status: str
    uploadUrl: str | None
    key: str
    expiresAt: int | None


@dataclass(frozen=True)
class ObjectMetadata:
    key: str
    etag: str
    url: str


@dataclass(frozen=True)
class ManifestVersion:
    revision: str | None
    payload: dict | None


@dataclass(frozen=True)
class DeployReceipt:
    fingerprint: str
    metadata_bytes: int
    function_deployments: int


@dataclass(frozen=True)
class ProbeResult:
    passed: bool
    checks: dict[str, dict[str, object]]
    failure: str | None


class BlobObjectStore(Protocol):
    def create_upload_grant(
        self, sha256: str, name: str, size: int, content_type: str
    ) -> UploadGrant: ...

    def query_object(self, sha256: str) -> ObjectMetadata | None: ...

    def download_object(self, url: str, dest: Path) -> None: ...

    def get_manifest(self) -> dict: ...

    def put_manifest(self, manifest: Path, fingerprint: str) -> DeployReceipt: ...


def _redact(message: str) -> str:
    message = re.sub(r"https?://[^\s]+", "<redacted-url>", message)
    message = re.sub(r"(?i)bearer\s+[^\s]+", "<redacted-credential>", message)
    return re.sub(r"(?i)authorization", "<redacted-credential>", message)


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _urllib_transport(method, url, body=None, headers=None, *, follow_redirects=True):
    request = Request(url, data=body, headers=dict(headers or {}), method=method)
    context = ssl.create_default_context(cafile=str(SYSTEM_CA_FILE)) if SYSTEM_CA_FILE.exists() else ssl.create_default_context()
    try:
        if follow_redirects:
            opened = urlopen(request, timeout=45, context=context)
        else:
            opened = build_opener(HTTPSHandler(context=context), _NoRedirect()).open(request, timeout=45)
        with opened as response:
            return response.status, response.read()
    except HTTPError as error:
        return error.code, error.read()
    except URLError:
        raise RuntimeError("HTTP network request failed") from None


class EdgeOneBlobClient:
    def __init__(self, base_url: str, *, sync_key: str, transport=None):
        parsed = urlsplit(base_url)
        if parsed.scheme != "https" or not parsed.netloc or parsed.path not in ("", "/"):
            raise ValueError("base URL must be an HTTPS origin")
        if parsed.query or parsed.fragment:
            raise ValueError("base URL must not contain query parameters")
        self.base_url = base_url.rstrip("/")
        self.sync_key = sync_key
        self.transport = transport or _urllib_transport

    def _request(self, method, url, body=None, *, authorized=False, content_type=None, object_read=False, allow_missing=False):
        headers = {}
        if authorized:
            headers["Authorization"] = f"Bearer {self.sync_key}"
        if content_type:
            headers["Content-Type"] = content_type
        try:
            if object_read and self.transport is _urllib_transport:
                status, response_body = self.transport(method, url, body, headers, follow_redirects=False)
            else:
                status, response_body = self.transport(method, url, body, headers)
        except Exception as error:
            raise RuntimeError(_redact(str(error))) from None
        if not 200 <= status < 300:
            if allow_missing and status == 404 and response_body == b'{"error":"not_found"}':
                return None
            raise RuntimeError(f"HTTP request failed with status {status}")
        return response_body

    @staticmethod
    def _json(response_body):
        try:
            return json.loads(response_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise RuntimeError("HTTP response was not valid JSON") from None

    def create_upload_grant(self, sha256, name, size, content_type):
        body = json.dumps({
            "sha256": sha256,
            "name": name,
            "size": size,
            "content_type": content_type,
        }).encode("utf-8")
        response = self._json(self._request(
            "POST",
            f"{self.base_url}/api/homework/upload-grants",
            body,
            authorized=True,
            content_type="application/json",
        ))
        return UploadGrant(
            response["status"], response.get("uploadUrl"), response["key"], response.get("expiresAt")
        )

    def put_signed(self, grant, content, content_type):
        if grant.status != "upload_required" or not grant.uploadUrl:
            raise ValueError("signed PUT requires a new upload grant")
        self._request("PUT", grant.uploadUrl, content, content_type=content_type)

    def query_object(self, sha256):
        query = urlencode({"sha256": sha256, "metadata": "1"})
        body = self._request(
            "GET", f"{self.base_url}/api/homework/objects?{query}", object_read=True, allow_missing=True
        )
        if body is None:
            return None
        response = self._json(body)
        self._validate_object_url(response["url"])
        return ObjectMetadata(response["key"], response["etag"], response["url"])

    def _validate_object_url(self, url):
        try:
            parsed = urlsplit(url)
            origin = urlsplit(self.base_url)
            valid = (
                parsed.scheme == "https"
                and parsed.netloc.lower() == origin.netloc.lower()
                and parsed.username is None
                and parsed.password is None
                and not parsed.fragment
                and not any(ord(char) <= 32 or ord(char) == 127 for char in url)
            )
        except (TypeError, ValueError, AttributeError):
            valid = False
        if not valid:
            raise RuntimeError("Object download URL has an unexpected origin or format")

    def download_object(self, url, dest):
        self._validate_object_url(url)
        for attempt in range(4):
            try:
                content = self._request("GET", url, object_read=True)
                break
            except RuntimeError as error:
                if str(error) != "HTTP request failed with status 404" or attempt == 3:
                    raise
                time.sleep(2 ** attempt)
        dest.parent.mkdir(parents=True, exist_ok=True)
        temporary = dest.with_name(f".{dest.name}.download")
        temporary.write_bytes(content)
        temporary.replace(dest)

    def get_manifest(self):
        return self._json(self._request("GET", f"{self.base_url}/api/homework/manifest"))

    def put_manifest(self, manifest, fingerprint):
        body = manifest.read_bytes()
        query = urlencode({"fingerprint": fingerprint})
        response = self._json(self._request(
            "PUT",
            f"{self.base_url}/api/homework/manifest?{query}",
            body,
            authorized=True,
            content_type="application/json",
        ))
        return DeployReceipt(
            response["fingerprint"], response["metadata_bytes"], response["function_deployments"]
        )


def _sha256(content):
    return hashlib.sha256(content).hexdigest()


def _finish(evidence, checks, *, failure=None, object_details=None):
    payload = {
        "passed": failure is None,
        "failure": _redact(failure) if failure else None,
        "checks": checks,
    }
    if object_details:
        payload["object"] = object_details
    if failure is None:
        payload["second_round"] = checks["second_round"]
        payload["crash_recovery"] = checks["crash_recovery"]
        payload["function_deployments"] = checks["manifest_http_update"]["function_deployments"]
    evidence.parent.mkdir(parents=True, exist_ok=True)
    temporary = evidence.with_name(f".{evidence.name}.tmp")
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    temporary.replace(evidence)
    return ProbeResult(failure is None, checks, payload["failure"])


def _verify_download(store, metadata, destination, expected):
    store.download_object(metadata.url, destination)
    content = destination.read_bytes()
    if len(content) != len(expected):
        raise ValueError("public size mismatch")
    if _sha256(content) != _sha256(expected):
        raise ValueError("public hash mismatch")


def probe_blob_store(store, fixture: Path, evidence: Path):
    checks = {}
    expected = fixture.read_bytes()
    sha256 = _sha256(expected)
    object_details = {"sha256": sha256, "size": len(expected)}
    try:
        with tempfile.TemporaryDirectory(prefix="edgeone-blob-probe-") as temporary:
            root = Path(temporary)
            grant = store.create_upload_grant(sha256, fixture.name, len(expected), "text/plain")
            uploaded_bytes = 0
            if grant.status == "upload_required":
                store.put_signed(grant, expected, "text/plain")
                uploaded_bytes = len(expected)
            elif grant.status != "exists" or grant.uploadUrl is not None:
                raise ValueError("invalid existing-object grant")
            metadata = store.query_object(sha256)
            if metadata is None:
                raise ValueError("uploaded object is not queryable")
            object_details.update({"key": metadata.key, "url": metadata.url})
            _verify_download(store, metadata, root / "first.txt", expected)
            checks["first_round"] = {
                "content_uploaded_bytes": uploaded_bytes,
                "public_size_verified": True,
                "public_sha256_verified": True,
            }

            second = store.create_upload_grant(sha256, fixture.name, len(expected), "text/plain")
            if second.status != "exists" or second.uploadUrl is not None:
                raise ValueError("second round issued another signed URL")
            checks["second_round"] = {"content_uploaded_bytes": 0, "reused_object": True}

            recovered = store.query_object(sha256)
            if recovered is None:
                raise ValueError("crash recovery query returned no object")
            _verify_download(store, recovered, root / "recovered.txt", expected)
            checks["crash_recovery"] = {
                "content_uploaded_bytes": 0,
                "recovered_by_query": True,
                "public_size_verified": True,
                "public_sha256_verified": True,
            }

            manifest = root / "manifest.json"
            manifest_payload = {
                "probe": True,
                "objects": [{"sha256": sha256, "size": len(expected), "url": metadata.url}],
            }
            manifest.write_text(
                json.dumps(manifest_payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                encoding="utf-8",
            )
            fingerprint = _sha256(manifest.read_bytes())
            receipt = store.put_manifest(manifest, fingerprint)
            if receipt.function_deployments != 1:
                raise ValueError("manifest update redeployed the function")
            if store.get_manifest() != manifest_payload:
                raise ValueError("manifest HTTP verification failed")
            checks["manifest_http_update"] = {
                "metadata_bytes": receipt.metadata_bytes,
                "function_deployments": receipt.function_deployments,
                "http_only": True,
                "fingerprint": fingerprint,
            }
    except Exception as error:
        return _finish(
            evidence,
            checks,
            failure=f"{type(error).__name__}: {error}",
            object_details=object_details,
        )
    return _finish(evidence, checks, object_details=object_details)


def main(argv=None):
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    probe = commands.add_parser("probe")
    probe.add_argument("--base-url", required=True)
    probe.add_argument("--evidence", required=True, type=Path)
    args = parser.parse_args(argv)

    sync_key = os.environ.get("DINGTALK_SYNC_KEY", "")
    if not sync_key:
        result = _finish(args.evidence, {}, failure="DINGTALK_SYNC_KEY is not configured")
    else:
        client = EdgeOneBlobClient(args.base_url, sync_key=sync_key)
        with tempfile.TemporaryDirectory(prefix="edgeone-blob-fixture-") as temporary:
            fixture = Path(temporary) / "probe.txt"
            fixture.write_bytes(b"non-sensitive EdgeOne Blob probe\n")
            result = probe_blob_store(client, fixture, args.evidence)
    print(json.dumps({"passed": result.passed, "failure": result.failure, "evidence": str(args.evidence)}))
    return 0 if result.passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
