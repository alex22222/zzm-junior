"""Fixed CloudBase backend for the operator-only synthetic acceptance command."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import quote
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.homework_state import FileEntry, semantic_fingerprint
from acceptance_flow import DiagnosticError, diagnostic_code
from manual_login import post, USER, signin_error

ENV = 'new-eel-d6g0v34v0367c5227'
FREE = "to_regnamespace('homework_manifest') IS NULL AND to_regprocedure('public.homework_read_manifest()') IS NULL AND to_regprocedure('public.homework_write_manifest(text,jsonb)') IS NULL"
BASE = 'https://alex22222.github.io/zzm-junior/homework/files/%E6%95%B0%E5%AD%A6/'
SHANGHAI = timezone(timedelta(hours=8))
WINDOW = timedelta(hours=2)
RESERVE_POINTS = Decimal('1000')


def fixture(rows):
    counts = {s: sum(r['subject'] == s for r in rows) for s in ('语文','数学','英语','未分类')}
    entries = [FileEntry(**{k:v for k,v in r.items() if k != 'size'}) for r in rows]
    return dict(files=rows, counts=counts, fingerprint=semantic_fingerprint(entries,counts))


class Backend:
    def __init__(self, cli=None, http=post):
        self.cli = cli or self._cli
        self.http = http
        self.marker = uuid4().hex
        self.results = {'ordinary_identity':'unverified','anon_role':'unverified','object_uploads':0}

    @staticmethod
    def _cli(*args):
        p = subprocess.run(['tcb',*args,'--json'], stdin=subprocess.DEVNULL,
                           capture_output=True, text=True, encoding='utf-8', timeout=35, check=True)
        # Detail/usage may prefix JSON with human-readable status lines.
        start = next((i for i, line in enumerate(p.stdout.splitlines(keepends=True))
                      if line.lstrip().startswith('{')), None)
        if start is None:
            raise RuntimeError('cli_json_missing')
        return json.loads(''.join(p.stdout.splitlines(keepends=True)[start:]))['data']

    def sql(self, sql):
        response = self.cli('db','execute','-e',ENV,'--sql',sql)
        return [json.loads(row) for row in response.get('Rows') or []]

    def preflight(self):
        try:
            self.verify_trial()
        except (Exception, KeyboardInterrupt) as error:
            raise DiagnosticError(diagnostic_code(error, 'target_preflight_failed'),
                                  stage='target_preflight') from None
        try:
            users = self.cli('user','list','-e',ENV,'--name',USER,'--limit','2')
            if len(users) != 1 or users[0].get('Name') != USER or users[0].get('UserStatus') != 'ACTIVE':
                raise RuntimeError('synthetic_identity_unconfirmed')
            uid = users[0]['Uid']
            if not isinstance(uid, str) or not re.fullmatch(r'[0-9]{1,64}', uid):
                raise RuntimeError('unexpected_uid')
            self.require_free()
            return uid
        except (Exception, KeyboardInterrupt) as error:
            raise DiagnosticError(diagnostic_code(error, 'account_preflight_failed'),
                                  stage='account_preflight') from None

    def verify_trial(self, now=None):
        now = now or datetime.now(SHANGHAI)
        matches = [r for r in self.cli('env','list') if r.get('envId') == ENV]
        if len(matches) != 1 or matches[0].get('status') != 'NORMAL' or matches[0].get('packageName') != '体验版':
            raise RuntimeError('trial_target_unconfirmed')
        detail = self.cli('env','detail','--env-id',ENV)
        usage = self.cli('env','usage','--env-id',ENV)
        if (any(detail.get(k) != v for k,v in dict(envId=ENV,status='NORMAL',packageName='体验版',
                                                  region='ap-shanghai',payMode='prepayment').items())
                or usage.get('envId') != ENV):
            raise RuntimeError('trial_billing_unconfirmed')
        try:
            cycle, summary = usage['billingCycle'], usage['summary']
            start, end = (datetime.combine(date.fromisoformat(cycle[k]), time(), SHANGHAI)
                          for k in ('startDate','endDate'))
            total, used, recorded, billed = (Decimal(str(summary[k])) for k in
                ('totalCredits','usedCredits','totalUsage','payAsYouGoDeduct'))
            if any(not x.is_finite() or x < 0 for x in (total,used,recorded,billed)):
                raise ValueError('invalid_usage')
            remaining = total - max(used,recorded)
            if total != 3000 or billed != 0 or remaining < RESERVE_POINTS or not start <= now < now + WINDOW < end:
                raise ValueError('insufficient_or_inactive_trial')
            # Some responses omit the offer expiry; never treat the cycle end as that date.
            expiry = detail.get('expireTime')
            if expiry is not None:
                expires = datetime.fromisoformat(expiry)
                if expires.tzinfo is None:
                    expires = expires.replace(tzinfo=SHANGHAI)
                if expires <= now + WINDOW:
                    raise ValueError('trial_expiring')
        except (KeyError, ValueError, TypeError, InvalidOperation):
            raise RuntimeError('free_window_or_balance_unconfirmed') from None
        self.results['trial'] = dict(region='ap-shanghai',cycle_start=start.date().isoformat(),
            cycle_end=end.date().isoformat(), reported_remaining_points=str(remaining),
            reserve_points=int(RESERVE_POINTS), offer_expiry_known=expiry is not None)

    def require_free(self):
        row, = self.sql(f"SELECT ({FREE})::text, current_setting('server_encoding'), pg_get_function_result(to_regprocedure('auth.uid()'))")
        if row != ['true','UTF8','text']:
            raise RuntimeError('test_namespace_or_platform_mismatch')

    def signin(self, password):
        try:
            status, raw = self.http('/auth/v1/signin',dict(username=USER,password=password))
        except DiagnosticError:
            raise
        except (Exception, KeyboardInterrupt):
            raise DiagnosticError('signin_unconfirmed', delivery='uncertain') from None
        if status != 200:
            raise DiagnosticError('signin_http_rejected', http_status=status, delivery='responded',
                                  auth_error=signin_error(raw))
        try:
            value = json.loads(raw)
            token = value.get('access_token')
            if not isinstance(token,str) or not token or any(c.isspace() for c in token):
                raise ValueError('invalid session')
            return token,value.get('sub')
        except (Exception, KeyboardInterrupt):
            raise DiagnosticError('unexpected_response', delivery='responded') from None

    def migrate(self, uid):
        if not re.fullmatch(r'[0-9]{1,64}',uid):
            raise RuntimeError('invalid_subject')
        if self.preflight() != uid:
            raise RuntimeError('synthetic_identity_changed')
        here = Path(__file__).parent
        scripts = '\n'.join((here/name).read_text() for name in ('schema.sql','cloudbase-identity.sql'))
        # Execute reviewed DDL in one transaction, with marker and grant in that transaction.
        statements = [f"IF NOT ({FREE}) THEN RAISE EXCEPTION 'test objects exist'; END IF;",
                      f'EXECUTE $cas_schema${scripts}$cas_schema$;',
                      "CREATE TABLE homework_manifest.run_owner (marker text PRIMARY KEY);",
                      f"INSERT INTO homework_manifest.run_owner VALUES ('{self.marker}');",
                      f"INSERT INTO homework_manifest.caller_grant VALUES (true,'{uid}',clock_timestamp()+interval '15 minutes',NULL);"]
        try:
            self.sql('DO $cas_run$ BEGIN '+ '\n'.join(statements) +' END $cas_run$')
        except (Exception, KeyboardInterrupt):
            raise DiagnosticError('migration_unconfirmed', delivery='uncertain') from None

    def owned(self):
        exists, = self.sql("SELECT (to_regclass('homework_manifest.run_owner') IS NOT NULL)::text")
        return exists == ['true'] and self.sql('SELECT marker FROM homework_manifest.run_owner') == [[self.marker]]

    def guarded(self, body):
        self.sql(f"DO $$ BEGIN LOCK TABLE homework_manifest.run_owner IN ACCESS EXCLUSIVE MODE; IF (SELECT marker FROM homework_manifest.run_owner) IS DISTINCT FROM '{self.marker}' THEN RAISE EXCEPTION 'unowned'; END IF; {body} END $$")

    def rpc(self, token, write=None):
        name = 'homework_read_manifest' if write is None else 'homework_write_manifest'
        try:
            return self.http('/v1/rdb/rest/rpc/'+name,write or {},token)
        except Exception:
            raise DiagnosticError('rpc_unconfirmed', delivery='uncertain') from None

    def revoke_owned_and_verify(self, token):
        if not self.owned():
            return False
        self.guarded('UPDATE homework_manifest.caller_grant SET revoked_at=clock_timestamp();')
        status, _ = self.rpc(token,dict(expected_revision=None,manifest={}))
        return status in (401,403)

    def signout(self, token):
        return self.http('/auth/v1/user/signout',{},token)[0] == 200

    def cleanup_owned(self):
        if not self.owned():
            return False
        self.guarded('''DROP FUNCTION public.homework_read_manifest(), public.homework_write_manifest(text,jsonb);
          DROP FUNCTION homework_manifest.homework_read_manifest(), homework_manifest.homework_write_manifest(text,jsonb),
            homework_manifest.require_caller(), homework_manifest.valid_manifest(jsonb),
            homework_manifest.valid_timestamp(text), homework_manifest.urlencode(text,boolean);
          DROP TABLE homework_manifest.current_pointer, homework_manifest.history,
            homework_manifest.caller_grant, homework_manifest.run_owner;
          DROP SCHEMA homework_manifest RESTRICT;''')
        self.require_free()
        return True

    def acceptance(self, token):
        rows = [dict(name=f'fixture-{i}.txt',subject='数学',updated_at=None,size=3,
                     sha256=hashlib.sha256(str(i).encode()).hexdigest(),url=BASE+f'fixture-{i}.txt') for i in range(77)]
        baseline = fixture(rows)
        def candidate(name):
            digest = hashlib.sha256(name.encode()).hexdigest()
            return fixture(rows+[dict(name=name,subject='数学',updated_at=None,size=3,sha256=digest,
                 url='https://homework-probe.spaceflag.site/api/homework/objects?sha256='+digest+'&name='+quote(name))])
        def check(condition):
            if not condition: raise RuntimeError('rpc_contract_failed')
        def at(check_name):
            self.results['rpc_check'] = check_name
        def error_code(raw):
            try:
                code = json.loads(raw).get('code')
            except (ValueError, TypeError, AttributeError):
                return 'unknown'
            if isinstance(code,str) and code.startswith('DATABASE_'):
                code = code[len('DATABASE_'):]
            return code if code in {'22023','23505','PT409','42501','PGRST202','PGRST301','PGRST302','PGRST102'} else 'unknown'
        def decode(raw):
            try:
                value = json.loads(raw)
            except (ValueError, TypeError):
                self.results['rpc_shape'] = 'non_json'
                check(False)
            self.results['rpc_shape'] = ('object' if isinstance(value,dict) else
                'array' if isinstance(value,list) else 'string' if isinstance(value,str) else
                'boolean' if isinstance(value,bool) else 'number' if isinstance(value,(int,float)) else
                'null' if value is None else 'unknown')
            return value
        def write(expected, payload, bearer=token, side=None):
            status, raw = self.rpc(bearer,dict(expected_revision=expected,manifest=payload))
            error = error_code(raw) if status >= 400 else None
            self.results['rpc_http'] = status
            self.results['rpc_error'] = error
            if status in (400,409):
                decode(raw)
                if side is not None:
                    self.results['rpc_race'][side] = dict(http=status,
                        error=error, shape=self.results['rpc_shape'])
                check(error in {400:{'22023'},409:{'PT409','23505'}}[status])
            elif side is not None:
                self.results['rpc_race'][side] = dict(http=status, error=None, shape=None)
            return status
        def read():
            status, raw = self.rpc(token)
            self.results['rpc_http'] = status
            self.results['rpc_error'] = error_code(raw) if status >= 400 else None
            check(status == 200)
            value = decode(raw)
            check(isinstance(value,dict))
            return value
        def race(revision, left, right):
            self.results['rpc_race'] = {}
            with ThreadPoolExecutor(2) as pool:
                futures = {'left':pool.submit(write,revision,left,token,'left'),
                           'right':pool.submit(write,revision,right,token,'right')}
                statuses, failures = [], []
                for side, future in futures.items():
                    try:
                        statuses.append(future.result())
                    except (Exception, KeyboardInterrupt) as error:
                        self.results['rpc_race'].setdefault(side,
                            dict(http='unconfirmed', error='unconfirmed', shape='unknown'))
                        failures.append(error)
                self.results['rpc_race_statuses'] = sorted(statuses)
                if failures:
                    raise failures[0]
                check(statuses == [200,409])
        at('unauthenticated_denied')
        check(write(None,baseline,None) in (401,403))
        at('first_create_race')
        race(None,baseline,baseline)
        at('first_read')
        first = read()
        check(first['payload'] == baseline)
        at('update_race')
        race(first['revision'],candidate('left.txt'),candidate('right.txt'))
        at('update_read')
        before = read()
        check(before['payload'] in (candidate('left.txt'),candidate('right.txt')))
        invalid = [('invalid_fingerprint',dict(baseline,fingerprint='0'*64)),
                   ('invalid_history_duplicate',fixture(rows+[rows[0]])),
                   ('invalid_history_missing',fixture(rows[:-1]))]
        for name, bad in invalid:
            at(name)
            check(write(before['revision'],bad) == 400 and read() == before)
        at('lost_ack_recovery')
        desired = candidate('lost-ack.txt')
        try:
            write(before['revision'],desired)
        except OSError:
            pass
        recovered = read()
        check(recovered['payload'] == desired and recovered['revision'] != before['revision'])
        at('rollback_write')
        check(write(recovered['revision'],baseline) == 200)
        at('rollback_read')
        restored = read()
        check(restored['payload'] == baseline)
        at('history_count')
        check(self.sql('SELECT count(*)::text FROM homework_manifest.history') == [['4']])
        self.guarded("UPDATE homework_manifest.caller_grant SET expires_at=clock_timestamp()-interval '1 second';")
        at('expiry_denied')
        check(write(restored['revision'],baseline) in (401,403))
        self.results.update(first_race='200/409',update_race='200/409',history_rows=4,expiry_denied=True,
                            unauthenticated_denied=True,rpc_check='complete')
        return True
