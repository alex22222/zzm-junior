"""Local privacy checks and public homework manifests. No network operations."""

from __future__ import annotations

import hashlib
import html
import io
import json
import re
import shutil
import tempfile
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit

if __package__:
    from .homework_state import ContentRecord, FileEntry, semantic_fingerprint
else:
    from homework_state import ContentRecord, FileEntry, semantic_fingerprint

SUBJECTS = ('语文', '数学', '英语', '未分类')
PRIVATE_MARKERS = {'张梓萌'}
PRIVATE_NAMES = {'“奋斗的历程”诗歌集（预备2班）.pdf'}
PRIVATE_CONFIG = Path(__file__).resolve().parent.parent / '.local/dingtalk-sync/private_names.json'
LEGACY_BASE = 'https://alex22222.github.io/zzm-junior/homework'
MEDIA = set('.jpg .jpeg .png .gif .webp .heic .heif .mp4 .mov .m4v .avi .mkv .webm .bmp .tif .tiff .svg'.split())
PERSONAL_FIELD = re.compile(r'(?:姓名|签名|名单|通讯录|\b(?:full name|student name|signature|class roster)\b)', re.I)
SITE_FILES = ('.nojekyll', 'app.js', 'index.html', 'mark.svg', 'papers.js', 'parent.pdf',
              'practice.js', 'student.pdf', 'style.css', 'subjects.js', 'workbook.js')


@dataclass(frozen=True)
class PublicDecision:
    allowed: bool
    subject: str
    reason: str


@dataclass(frozen=True)
class Catalog:
    files: list[dict]
    counts: dict[str, int]
    last_sync: dict | None
    published_at: str
    skipped_private_count: int
    fingerprint: str

    def to_dict(self) -> dict:
        return asdict(self)


def load_private_markers() -> set[str]:
    try:
        names = json.loads(PRIVATE_CONFIG.read_text(encoding='utf-8'))
        if isinstance(names, list) and all(isinstance(name, str) and name.strip() for name in names):
            return {name.strip() for name in names}
    except (OSError, ValueError):
        pass
    return set()


def _normalized(text: str) -> str:
    return ''.join(c for c in unicodedata.normalize('NFKC', text).casefold()
                   if not c.isspace() and unicodedata.category(c) != 'Cf')


def _private(text: str, markers: set[str]) -> bool:
    normalized = _normalized(text)
    return any(_normalized(marker) in normalized for marker in markers | PRIVATE_MARKERS | PRIVATE_NAMES)


def _safe_name(name: str) -> bool:
    return bool(name and not name.startswith('.') and not any(c in name for c in '/\\:')
                and not any(ord(c) < 32 or ord(c) == 127 for c in name)
                and not name.lower().endswith(('.part', '.download', '.crdownload', '.tmp', '~')))


def _media_header(data: bytes) -> bool:
    return (data.startswith((b'\xff\xd8\xff', b'\x89PNG', b'GIF87a', b'GIF89a', b'\x1a\x45\xdf\xa3',
                             b'BM', b'II*\0', b'MM\0*'))
            or data[4:8] in (b'ftyp', b'moov', b'mdat', b'wide')
            or (data.startswith(b'RIFF') and data[8:12] in (b'WEBP', b'AVI ')))


def _extract_pdf(data: bytes) -> str:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data), strict=True)
    if reader.is_encrypted or not reader.pages:
        raise ValueError('unreadable PDF')
    if any(key in reader.root_object for key in ('/Names', '/AcroForm', '/OpenAction', '/AA', '/Outlines', '/Metadata')):
        raise ValueError('uninspected PDF structures')
    if str((reader.metadata or {}).get('/Author') or '').strip():
        raise ValueError('unreviewed author metadata')
    sections = [str(reader.metadata or '')]
    for page in reader.pages:
        if (page.images or any(key in page for key in ('/Annots', '/AA', '/Metadata'))
                or (page.get('/Resources') and page['/Resources'].get('/XObject'))):
            raise ValueError('uninspected PDF content')
        text = page.extract_text()
        if not text or not text.strip() or '\ufffd' in text:
            raise ValueError('unreadable PDF page')
        sections.append(text)
    return '\n'.join(sections)


def _extract_docx(data: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        parts = archive.infolist()
        names = {part.filename for part in parts}
        if (len(names) != len(parts) or sum(part.file_size for part in parts) > 32 * 1024 * 1024
                or not {'[Content_Types].xml', '_rels/.rels', 'word/document.xml'} <= names):
            raise ValueError('unreadable DOCX')
        extracted = []
        for part in parts:
            if part.is_dir():
                continue
            name = part.filename
            if not name.endswith(('.xml', '.rels')) or '..' in name.split('/') or name.startswith('/'):
                raise ValueError('uninspected DOCX part')
            xml = archive.read(part).decode('utf-8-sig')
            if '<!' in xml:
                raise ValueError('uninspected XML declaration')
            root = ET.fromstring(xml)
            text = ''.join(root.itertext())
            if name == 'word/document.xml' and (
                root.tag != '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}document' or not text.strip()
            ):
                raise ValueError('unreadable DOCX document')
            for node in root.iter():
                tag = node.tag.rsplit('}', 1)[-1]
                if (node.get('TargetMode') == 'External' or tag in ('altChunk', 'object', 'drawing', 'pict', 'sym')
                        or (tag in ('creator', 'lastModifiedBy') and ''.join(node.itertext()).strip())):
                    raise ValueError('uninspected DOCX content')
            extracted.extend((name, text, xml, *(value for node in root.iter() for value in node.attrib.values())))
        return '\n'.join(extracted)


def _inspect(path: Path, private_markers: set[str], logical_name: str | None = None) -> tuple[PublicDecision, bytes]:
    logical_name = logical_name or path.name
    subject = path.parent.name if path.parent.name in SUBJECTS else '未分类'

    def deny(reason):
        return PublicDecision(False, subject, reason), b''

    if not private_markers or not all(isinstance(m, str) and _normalized(m) for m in private_markers):
        return deny('private_markers_unavailable')
    suffix = Path(logical_name).suffix.lower()
    if not _safe_name(logical_name) or path.is_symlink() or not path.is_file():
        return deny('unsafe_file')
    if suffix in MEDIA:
        return deny('media')
    if _private(logical_name, private_markers) or PERSONAL_FIELD.search(logical_name):
        return deny('private_marker')
    try:
        with path.open('rb') as stream:
            data = stream.read(32 * 1024 * 1024 + 1)
        if not data or len(data) > 32 * 1024 * 1024:
            return deny('unreadable_size')
        if _media_header(data):
            return deny('media')
        if suffix == '.txt':
            text = data.decode('utf-8-sig')
            plain = ''.join(c for c in unicodedata.normalize('NFKC', html.unescape(text))
                            if unicodedata.category(c) != 'Cf')
            if re.search(r'<\s*(?:[!?]|/?\s*[A-Za-z_][\w:.-]*(?:\s|/?>|$))|data:image/', plain, re.I):
                return deny('ambiguous_text_markup')
            if not text.strip() or any(not c.isprintable() and not c.isspace() and unicodedata.category(c) != 'Cf'
                                       for c in text):
                return deny('parse_failure')
        elif suffix == '.pdf' and data.startswith(b'%PDF-'):
            text = _extract_pdf(data)
        elif suffix == '.docx' and data.startswith(b'PK\x03\x04'):
            text = _extract_docx(data)
        else:
            return deny('unsupported_format')
    except Exception:
        return deny('parse_failure')
    if _private(text, private_markers) or PERSONAL_FIELD.search(text):
        return deny('private_marker')
    return PublicDecision(True, subject, 'checked'), data


def classify_public_file(path: Path, private_markers: set[str], *, logical_name: str | None = None) -> PublicDecision:
    return _inspect(path, private_markers, logical_name)[0]


def legacy_url(subject: str, name: str) -> str:
    # Match the deployed clients' existing encodeURIComponent fallback exactly.
    safe = "!'()*"
    return f'{LEGACY_BASE}/files/{quote(subject, safe=safe)}/{quote(name, safe=safe)}'


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _valid_sha(value: str) -> bool:
    return isinstance(value, str) and re.fullmatch(r'[a-f0-9]{64}', value) is not None


def _timestamp(value):
    if value is None:
        return None
    # Preserve legacy date spelling, but do not pass arbitrary metadata through.
    if not isinstance(value, str) or not re.fullmatch(r'[0-9TtZz:+. -]+', value):
        raise ValueError('invalid catalog timestamp')
    datetime.fromisoformat(value)
    return value


def _public_url(url: str, markers: set[str], *, entry: FileEntry | None = None) -> bool:
    if not isinstance(url, str) or not url or any(c.isspace() for c in url):
        return False
    try:
        parts = urlsplit(url)
        decoded = unquote(url)
        path = unquote(parts.path)
        components = path.split('/')
        if (parts.fragment or parts.username or parts.password or parts.scheme not in ('', 'https')
                or bool(parts.scheme) != bool(parts.netloc) or url.startswith('//')
                or '\\' in decoded or any(not _safe_name(part) or part.casefold() == 'superpowers'
                                          for part in components if part)
                or '/users/' in decoded.casefold() or '/home/' in decoded.casefold()
                or _private(decoded, markers) or any(ord(c) < 32 for c in decoded)):
            return False
        if parts.path == '/api/homework/objects':
            params = parse_qs(parts.query, strict_parsing=True)
            return (set(params) == {'sha256', 'name'} and len(params['sha256']) == len(params['name']) == 1
                    and _valid_sha(params['sha256'][0]) and _safe_name(params['name'][0])
                    and (entry is None or (params['sha256'] == [entry.sha256] and params['name'] == [entry.name])))
        return entry is None and not parts.query
    except ValueError:
        return False


def _read_history(manifest_path: Path, markers: set[str]) -> tuple[list[dict], dict | None]:
    """Read only an explicitly supplied, already-public baseline; never fetch a URL."""
    if not manifest_path.exists():
        return [], None
    if manifest_path.is_symlink():
        raise ValueError('historical manifest must be a regular file')
    manifest_path = manifest_path.parent.resolve() / manifest_path.name
    payload = json.loads(manifest_path.read_text(encoding='utf-8'))
    rows = []
    for row in payload['files']:
        name, subject = row['name'], row['subject']
        url = row.get('url') or legacy_url(subject, name)
        if (subject not in SUBJECTS or not _safe_name(name) or Path(name).suffix.lower() in MEDIA
                or _private(name, markers) or not _public_url(url, markers)):
            raise ValueError('unsafe historical entry; baseline requires review')
        path = manifest_path.parent / 'files' / subject / name
        digest, size = row.get('sha256'), row['size']
        if type(size) is not int or size < 0:
            raise ValueError('invalid historical size')
        if path.is_file() and path.resolve() == path.absolute() and (
            digest is None or url == legacy_url(subject, name)
        ):
            data = path.read_bytes()
            if len(data) != size or (digest is not None and _sha(data) != digest):
                raise ValueError('historical file no longer matches baseline')
            digest = _sha(data)
        if not _valid_sha(digest):
            raise ValueError('historical entry has no local bytes or recorded SHA-256')
        rows.append(dict(name=name, subject=subject, size=size, updated_at=_timestamp(row.get('updated_at')),
                         sha256=digest, url=url))
    return rows, public_status(payload.get('last_sync') or {})


def public_status(status: dict) -> dict | None:
    finished_at = _timestamp(status.get('finished_at'))
    if finished_at:
        return dict(ok=bool(status.get('ok')), finished_at=finished_at, dry_run=bool(status.get('dry_run')))
    return None


def _catalog(files: list[dict], last_sync: dict | None, skipped: int) -> Catalog:
    files.sort(key=lambda row: row['name'])
    files.sort(key=lambda row: row['updated_at'] or '', reverse=True)
    counts = {subject: sum(row['subject'] == subject for row in files) for subject in SUBJECTS}
    fingerprint = semantic_fingerprint([FileEntry(**{k: v for k, v in row.items() if k != 'size'})
                                        for row in files], counts)
    return Catalog(files, counts, last_sync, datetime.now().astimezone().isoformat(timespec='seconds'),
                   skipped, fingerprint)


def check_candidate(source: Path, entry: FileEntry, record: ContentRecord,
                    private_markers: set[str]) -> PublicDecision:
    """Check a canonical completed file before upload or public catalog insertion."""
    subject = entry.subject if entry.subject in SUBJECTS else '未分类'
    if (not _valid_sha(entry.sha256) or record.sha256 != entry.sha256 or not _safe_name(entry.name)
            or record.first_name != entry.name):
        return PublicDecision(False, subject, 'invalid_entry')
    path = source.resolve() / entry.sha256 / entry.name
    try:
        if path.resolve() != path or Path(record.local_path).resolve() != path:
            return PublicDecision(False, subject, 'unsafe_file')
    except (OSError, RuntimeError):
        return PublicDecision(False, subject, 'unsafe_file')
    decision, data = _inspect(path, private_markers)
    if not decision.allowed:
        return PublicDecision(False, subject, decision.reason)
    if len(data) != record.size or _sha(data) != entry.sha256:
        return PublicDecision(False, subject, 'content_mismatch')
    return PublicDecision(True, subject, 'checked')


def build_catalog(source: Path, entries: list[FileEntry], manifest_path: Path, *,
                  records: dict[str, ContentRecord] | None = None,
                  private_markers: set[str] | None = None, status: dict | None = None,
                  frozen_history: Catalog | None = None) -> Catalog:
    """Build from a complete local snapshot and an already-public manifest baseline.

    Entries alone never prove an upload. Task 5 supplies verified uploaded records
    and their URLs; downloaded-only records are not added to the public catalog.
    """
    source = source.resolve(strict=True)
    if not source.is_dir():
        raise ValueError('completed source is not a directory')
    markers = load_private_markers() if private_markers is None else private_markers
    if frozen_history is None:
        files, last_sync = _read_history(manifest_path, markers)
    else:
        files = [dict(row) for row in frozen_history.files]
        last_sync = frozen_history.last_sync
    known = {row['sha256'] for row in files}
    skipped = 0
    for entry in entries:
        record = (records or {}).get(entry.sha256)
        if not record or record.upload_state != 'uploaded' or entry.sha256 in known:
            continue
        decision = check_candidate(source, entry, record, markers)
        if (not decision.allowed or record.object_url != entry.url
                or not _public_url(entry.url, markers, entry=entry)):
            skipped += 1
            continue
        files.append(dict(name=entry.name, subject=decision.subject,
                          size=record.size, updated_at=_timestamp(entry.updated_at), sha256=entry.sha256, url=entry.url))
        known.add(entry.sha256)
    return _catalog(files, last_sync if status is None else public_status(status), skipped)


def write_catalog(path: Path, catalog: Catalog) -> None:
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(json.dumps(catalog.to_dict(), ensure_ascii=False, indent=2) + '\n')
            temporary.chmod(0o644)
        temporary.replace(path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def production_snapshot_roots(docs: Path) -> list[str]:
    """Explicit roots for the local snapshot; design and extra roots are excluded."""
    return sorted(name for name in (*SITE_FILES, 'pages', 'homework') if (docs / name).exists())


def stage_production_snapshot(docs: Path, destination: Path) -> Catalog:
    """Copy only previously public site assets and historical static catalog bytes."""
    docs = docs.resolve(strict=True)
    destination = destination.resolve()
    if destination.is_relative_to(docs) or destination.exists():
        raise ValueError('snapshot needs a fresh destination outside docs')
    manifest = docs / 'homework/files.json'
    if manifest.resolve() != manifest or not manifest.is_file():
        raise ValueError('snapshot requires an existing public manifest')
    catalog = build_catalog(docs, [], manifest)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as temporary:
        staging = Path(temporary) / 'docs'
        staging.mkdir()

        def copy(path: Path) -> None:
            if path.resolve() != path or not path.is_file():
                raise ValueError('unsafe snapshot asset')
            target = staging / path.relative_to(docs)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, target)

        for name in production_snapshot_roots(docs):
            if name in SITE_FILES:
                copy(docs / name)
        pages = docs / 'pages'
        if pages.is_dir() and not pages.is_symlink():
            for path in sorted(pages.iterdir()):
                if re.fullmatch(r'(?:s\d+|w\d+|mid)-\d+\.webp', path.name):
                    copy(path)
        for row in catalog.files:
            path = docs / 'homework/files' / row['subject'] / row['name']
            if path.is_file() and path.resolve() == path:
                if _sha(path.read_bytes()) == row['sha256']:
                    copy(path)
            elif row['url'] == legacy_url(row['subject'], row['name']):
                raise ValueError('missing historical snapshot asset')
        staged_manifest = staging / 'homework/files.json'
        staged_manifest.parent.mkdir(parents=True, exist_ok=True)
        write_catalog(staged_manifest, catalog)
        staging.rename(destination)
    return catalog
