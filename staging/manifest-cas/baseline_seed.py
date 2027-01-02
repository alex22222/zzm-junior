"""Checked canonical baseline validation and one-shot management-plane seed."""
import argparse
from pathlib import Path
import json
import re
import subprocess
import sys
import tempfile
import unicodedata
from urllib.parse import quote, quote_plus

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

ENV = 'new-eel-d6g0v34v0367c5227'
LEGACY = 'https://alex22222.github.io/zzm-junior/homework/files/'
ERROR_CODES = {
    'INVALID_PARAM', 'INVALID_REQUEST', 'PERMISSION_DENIED', 'RESOURCE_NOT_FOUND',
    'SYS_ERR', 'OPERATION_FAILED', 'RESOURCE_UNAVAILABLE', 'INTERNAL_ERROR',
    'UNAUTHORIZED', 'ACTION_FORBIDDEN', 'DATABASE_PERMISSION_DENIED',
    'DATABASE_23505', 'DATABASE_22023', 'DATABASE_PT409', 'DATABASE_42501',
    'InvalidParameter', 'InvalidParameterValue', 'InternalError',
    'UnauthorizedOperation', 'LimitExceeded', 'RequestSizeLimitExceeded',
    'FailedOperation.DatabaseSqlSyntaxError', 'FailedOperation.PGExecuteSqlError',
    'FailedOperation.PGConnectError', 'FailedOperation.PGResultTooLarge',
    'FailedOperation.OperationTimeout', 'FailedOperation.InstanceStatusConflict',
}


def _json_output(raw):
    lines = raw.splitlines(keepends=True)
    start = next((i for i, line in enumerate(lines) if line.lstrip().startswith('{')), None)
    if start is None:
        raise ValueError('json_missing')
    return json.loads(''.join(lines[start:]))['data']


def _walk(value):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from _walk(child)
    elif isinstance(value, list):
        for child in value:
            yield from _walk(child)


def sanitize_failure(returncode, stdout, stderr):
    text = str(stdout) + '\n' + str(stderr)
    codes, statuses = [], []
    parsed_values = []
    for raw in (str(stdout), str(stderr)):
        try:
            parsed_values.append(json.loads(raw))
            continue
        except (ValueError, TypeError):
            pass
        lines = raw.splitlines(keepends=True)
        start = next((i for i, line in enumerate(lines) if line.lstrip().startswith('{')), None)
        if start is not None:
            try:
                parsed_values.append(json.loads(''.join(lines[start:])))
            except (ValueError, TypeError):
                pass
    for parsed in parsed_values:
        for obj in _walk(parsed):
            for key, value in obj.items():
                if key.lower() in ('code', 'error_code', 'errorcode') and isinstance(value, str) and value in ERROR_CODES:
                    codes.append(value)
                if key.lower() in ('httpstatus', 'http_status', 'statuscode') and isinstance(value, int):
                    statuses.append(value)
    status = next((int(value) for value in re.findall(r'(?i)\bHTTP\s*([1-5][0-9]{2})\b', text)
                   if 400 <= int(value) <= 599), None)
    status = next((value for value in statuses if 400 <= value <= 599), status)
    line = re.search(r'(?i)\bLINE\s*:?\s*([0-9]+)', text)
    entry = re.search(r'(?i)\bentry(?:_index)?\s*[:=#]?\s*([0-9]+)', text)
    return dict(error_code=codes[0] if codes else 'baseline_write_failed',
                http_status=status,
                sql_line=int(line.group(1)) if line else None,
                entry_index=int(entry.group(1)) if entry else None)


def seed_sql(payload):
    raw = json.dumps(payload, ensure_ascii=False, separators=(',', ':'))
    if '$seed_do$' in raw or '$manifest_json$' in raw:
        raise ValueError('unsafe delimiter')
    return f"""DO $seed_do$
DECLARE next_revision bigint;
BEGIN
  IF (SELECT count(*) FROM homework_manifest.history) <> 0 OR (SELECT count(*) FROM homework_manifest.current_pointer) <> 0 THEN
    RAISE EXCEPTION 'baseline seed requires empty manifest storage';
  END IF;
  IF homework_manifest.valid_manifest($manifest_json${raw}$manifest_json$::jsonb) IS NOT TRUE THEN
    RAISE EXCEPTION 'canonical baseline validation failed';
  END IF;
  INSERT INTO homework_manifest.history(payload) VALUES ($manifest_json${raw}$manifest_json$::jsonb) RETURNING revision INTO next_revision;
  INSERT INTO homework_manifest.current_pointer(singleton,revision) VALUES (true,next_revision);
END
$seed_do$"""


def first_invalid_entry(payload):
    files = payload.get('files') if isinstance(payload, dict) else None
    if not isinstance(files, list):
        return None
    required = {'name', 'subject', 'sha256', 'url', 'size', 'updated_at'}
    for index, row in enumerate(files):
        if not isinstance(row, dict) or set(row) != required:
            return index
        name, subject, digest, url, size = (row.get(key) for key in ('name', 'subject', 'sha256', 'url', 'size'))
        if (not isinstance(name, str) or not name or len(name) > 180 or name.startswith('.')
                or name != unicodedata.normalize('NFC', name) or re.search(r'[/\\:\x00-\x1f\x7f]', name)
                or len(name) + sum(ord(c) > 65535 for c in name) > 180
                or subject not in ('数学', '未分类', '英语', '语文')
                or not isinstance(digest, str) or not re.fullmatch(r'[a-f0-9]{64}', digest)
                or type(size) is not int or not 1 <= size <= 33554432
                or not isinstance(url, str)):
            return index
        legacy = LEGACY + quote(subject, safe='') + '/' + quote(name, safe='')
        edge = any(url == f'https://{host}/api/homework/objects?sha256={digest}&name={quote_plus(name)}'
                   for host in ('homework-probe.spaceflag.site', 'learn.spaceflag.site'))
        if url != legacy and (not edge or not re.search(r'(?i)\.(pdf|docx|txt)$', name)):
            return index
    return None


def _result(status, error_code, **fields):
    result = dict(status=status, accepted=status == 'passed', error_code=error_code,
                  http_status=None, sql_line=None, entry_index=None,
                  history_count=None, pointer_count=None, cleanup_state='not_required')
    result.update(fields)
    return result


def seed_baseline(payload, runner, read_counts):
    try:
        before = read_counts()
        if before != {'history': 0, 'pointer': 0}:
            return _result('failed', 'baseline_preflight_failed',
                           history_count=before.get('history'), pointer_count=before.get('pointer'))
    except Exception:
        return _result('failed', 'baseline_preflight_unconfirmed', cleanup_state='uncertain')
    try:
        returncode, stdout, stderr = runner(seed_sql(payload))
        diagnostic = sanitize_failure(returncode, stdout, stderr)
    except Exception:
        returncode, diagnostic = 1, dict(error_code='baseline_write_unconfirmed',
                                      http_status=None, sql_line=None, entry_index=None)
    try:
        after = read_counts()
    except Exception:
        return _result('failed', 'baseline_outcome_unconfirmed', cleanup_state='uncertain',
                       http_status=diagnostic['http_status'], sql_line=diagnostic['sql_line'],
                       entry_index=diagnostic['entry_index'])
    common = dict(http_status=diagnostic['http_status'], sql_line=diagnostic['sql_line'],
                  entry_index=diagnostic['entry_index'], history_count=after.get('history'),
                  pointer_count=after.get('pointer'))
    if after != {'history': 0, 'pointer': 0}:
        common['cleanup_state'] = 'uncertain'
    if returncode == 0 and after == {'history': 1, 'pointer': 1}:
        return _result('passed', None, **common)
    if returncode != 0 and diagnostic['error_code'] == 'baseline_write_failed':
        return _result('failed', 'baseline_write_failed', **common)
    if returncode != 0:
        return _result('failed', diagnostic['error_code'], **common)
    return _result('failed', 'baseline_readback_mismatch', **common)


def run_command(sql):
    result = subprocess.run(['tcb', 'db', 'execute', '-e', ENV, '--sql', sql, '--json'],
                            stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120)
    return result.returncode, result.stdout, result.stderr


def query_rows(sql):
    returncode, stdout, stderr = run_command(sql)
    if returncode != 0:
        raise RuntimeError('query_failed')
    return [json.loads(row) for row in _json_output(stdout).get('Rows') or []]


def read_counts():
    row, = query_rows("SELECT (SELECT count(*)::text FROM homework_manifest.history), (SELECT count(*)::text FROM homework_manifest.current_pointer)")
    return dict(history=int(row[0]), pointer=int(row[1]))


def canonical_payload(manifest_path):
    from tools.homework_publish import build_catalog
    with tempfile.TemporaryDirectory() as tmp:
        return build_catalog(Path(tmp), [], manifest_path, private_markers={'synthetic-marker'}).to_dict()


def check_baseline(payload):
    raw = json.dumps(payload, ensure_ascii=False, separators=(',', ':'))
    row, = query_rows(f"SELECT homework_manifest.valid_manifest($baseline${raw}$baseline$::jsonb)::text")
    valid = row[0] == 'true'
    return _result('passed' if valid else 'failed', None if valid else 'invalid_manifest',
                   entry_index=None if valid else first_invalid_entry(payload), history_count=0, pointer_count=0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path,
                        default=Path(__file__).resolve().parents[2] / 'docs' / 'homework' / 'files.json')
    parser.add_argument('--write', action='store_true')
    args = parser.parse_args()
    try:
        payload = canonical_payload(args.manifest)
        result = seed_baseline(payload, run_command, read_counts) if args.write else check_baseline(payload)
    except Exception:
        result = _result('failed', 'baseline_diagnostic_unavailable', cleanup_state='uncertain')
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0 if result['accepted'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
