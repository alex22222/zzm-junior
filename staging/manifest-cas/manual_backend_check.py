import json
import threading
import unittest
from datetime import datetime, timedelta, timezone

from acceptance_flow import DiagnosticError, run_flow
from manual_backend import Backend, ENV


class MockCloud:
    def __init__(self, fault=None):
        self.fault = fault
        self.marker = None
        self.rows = []
        self.lock = threading.Lock()
        self.revoked = False
        self.migrations = 0
        self.calls = []

    def cli(self, *args):
        if args == ('env','list'):
            return [{'envId':ENV,'packageName':'体验版','status':'NORMAL'}]
        if args[:2] == ('env','detail'):
            assert args[2:] == ('--env-id',ENV)
            return dict(envId=ENV,status='NORMAL',packageName='体验版',region='ap-shanghai',payMode='prepayment')
        if args[:2] == ('env','usage'):
            assert args[2:] == ('--env-id',ENV)
            today = datetime.now(timezone(timedelta(hours=8))).date()
            return dict(envId=ENV,billingCycle=dict(startDate=str(today-timedelta(days=1)),endDate=str(today+timedelta(days=1))),
                        summary=dict(totalCredits=3000,usedCredits=2,totalUsage=2,payAsYouGoDeduct=0))
        self.assert_target(args)
        if args[:2] == ('user','list'):
            return [{'Name':'zzm-cas-probe','Uid':'1234','UserStatus':'ACTIVE'}]
        sql = args[-1]
        self.calls.append(sql)
        if sql.startswith('DO $cas_run$'):
            self.migrations += 1
            self.marker = sql.split('run_owner VALUES (\'')[1].split("'")[0]
            if self.fault == 'migration': raise TimeoutError('sensitive fixture')
        elif sql.startswith('SELECT (to_regclass'):
            return self.response([['true' if self.marker else 'false']])
        elif sql.startswith('SELECT marker'):
            return self.response([[self.marker]])
        elif sql.startswith('SELECT (to_regnamespace'):
            return self.response([['true','UTF8','text']])
        elif sql.startswith('SELECT count'):
            return self.response([[str(len(self.rows))]])
        elif 'UPDATE homework_manifest.caller_grant' in sql:
            self.revoked = True
        elif 'DROP SCHEMA' in sql:
            self.marker = None
        return self.response([])

    @staticmethod
    def response(rows): return {'Rows':[json.dumps(row) for row in rows]}

    @staticmethod
    def assert_target(args): assert args[2:4] == ('-e',ENV)

    def http(self, path, body, token=None):
        if path.endswith('/signin'):
            return 200,b'{"access_token":"fixture-token","sub":"1234"}'
        if path.endswith('/signout'):
            return 200,b''
        if token is None or self.revoked: return 403,b''
        if self.fault == 'rpc': return 503,b''
        with self.lock:
            current = str(len(self.rows)) if self.rows else None
            if path.endswith('read_manifest'):
                return 200,json.dumps(dict(revision=current,payload=self.rows[-1])).encode()
            if current != body['expected_revision']: return 409,b'{"code":"PT409"}'
            payload = body['manifest']
            if payload['fingerprint'] == '0'*64 or len(payload['files']) < 77 or len(payload['files']) == 78 and payload['files'][-1] == payload['files'][0]:
                return 400,b'{"code":"22023"}'
            self.rows.append(payload)
            if len(self.rows) == 3: raise OSError('lost synthesized acknowledgement')
            return 200,b''


class BackendTest(unittest.TestCase):
    def test_cycle_end_is_not_expiry_and_short_window_is_required(self):
        cloud = MockCloud()
        backend = Backend(cloud.cli,cloud.http)
        backend.verify_trial()
        trial = backend.results['trial']
        self.assertEqual(trial['reported_remaining_points'],'2998')
        self.assertFalse(trial['offer_expiry_known'])
        near_end = datetime.fromisoformat(trial['cycle_end']+'T00:00:00+08:00')-timedelta(minutes=90)
        with self.assertRaisesRegex(RuntimeError,'free_window_or_balance_unconfirmed'):
            backend.verify_trial(near_end)

    def test_billing_and_subject_errors_stop_before_password_or_write(self):
        for stage, key, value in [('detail','region','ap-guangzhou'), ('detail','envId','wrong'),
                                   ('detail','expireTime','2000-01-01'), ('usage','billingCycle',{}),
                                   ('usage','billingCycle',dict(startDate='2000-01-01',endDate='2000-02-01')),
                                   ('usage','summary',dict(totalCredits=3000)),
                                   ('usage','summary',dict(totalCredits=3000,usedCredits=2999,totalUsage=2999,payAsYouGoDeduct=0)),
                                   ('usage','summary',dict(totalCredits=3000,usedCredits=0,totalUsage=0,payAsYouGoDeduct=1)),
                                   ('list','Name','different-account')]:
            with self.subTest(stage=stage,key=key,value=value):
                cloud = MockCloud()
                def cli(*args):
                    data = cloud.cli(*args)
                    if args[1] == stage and args[0] in ('env','user') and args != ('env','list'):
                        (data[0] if isinstance(data,list) else data)[key] = value
                    return data
                def forbidden(*args):
                    self.fail('password, write confirmation and HTTPS must not be reached')
                receipt = run_flow(Backend(cli,forbidden),lambda:True,forbidden,forbidden)
                self.assertTrue(receipt['stopped'])
                self.assertEqual(cloud.calls,[])
    def test_signin_http_rejection_network_and_subject_mismatch_are_staged(self):
        for mode, expected in [('http', 'signin_http_rejected'), ('network', 'signin_unconfirmed')]:
            cloud = MockCloud()
            def http(path, body, token=None):
                if path.endswith('/signin'):
                    if mode == 'http': return 401, b'sensitive response'
                    raise OSError('sensitive network detail')
                return cloud.http(path, body, token)
            receipt = run_flow(Backend(cloud.cli,http),lambda:True,lambda:True,lambda:'fixture password')
            self.assertEqual(receipt['stage'], 'signin_request')
            self.assertEqual(receipt['error_code'], expected)
            self.assertTrue(receipt['signin_attempted'])
            self.assertFalse(receipt['migration_attempted'])
            self.assertFalse(receipt['signout_attempted'])
            self.assertNotIn('sensitive', repr(receipt))
            if mode == 'http':
                self.assertEqual(receipt['signin_http'], 401)
                self.assertEqual(receipt['signin_delivery'], 'responded')
            else:
                self.assertEqual(receipt['signin_delivery'], 'uncertain')

        mismatch = MockCloud()
        def wrong_subject(path, body, token=None):
            if path.endswith('/signin'): return 200,b'{"access_token":"fixture-token","sub":"different"}'
            return mismatch.http(path, body, token)
        receipt = run_flow(Backend(mismatch.cli,wrong_subject),lambda:True,lambda:True,lambda:'fixture password')
        self.assertEqual(receipt['stage'], 'identity_check')
        self.assertEqual(receipt['error_code'], 'identity_mismatch')
        self.assertTrue(receipt['signout_attempted'])
        self.assertFalse(receipt['migration_attempted'])
        self.assertNotIn('stopped', receipt)

    def test_first_failed_rpc_check_and_error_are_sanitized(self):
        cloud = MockCloud()
        def missing_rpc(path, body, token=None):
            if token is None and '/rdb/' in path: return 404,b'{"code":"PGRST202","message":"sensitive detail"}'
            return cloud.http(path, body, token)
        backend = Backend(cloud.cli,missing_rpc)
        receipt = run_flow(backend,lambda:True,lambda:True,lambda:'fixture password')
        evidence = {**receipt,**backend.results}
        self.assertEqual(evidence['rpc_check'], 'unauthenticated_denied')
        self.assertEqual(evidence['rpc_http'], 404)
        self.assertEqual(evidence['rpc_error'], 'PGRST202')
        self.assertFalse(evidence['accepted'])
        self.assertNotIn('sensitive', repr(evidence))

    def test_first_read_shape_is_classified(self):
        cloud = MockCloud()
        def array_rpc(path, body, token=None):
            if path.endswith('read_manifest') and token is not None: return 200,b'[]'
            return cloud.http(path, body, token)
        backend = Backend(cloud.cli,array_rpc)
        receipt = run_flow(backend,lambda:True,lambda:True,lambda:'fixture password')
        evidence = {**receipt,**backend.results}
        self.assertEqual(evidence['rpc_check'], 'first_read')
        self.assertEqual(evidence['rpc_shape'], 'array')
        self.assertEqual(evidence['rpc_http'], 200)
        self.assertEqual(evidence['error_code'], 'rpc_contract_failed')
        self.assertNotIn('payload', repr(evidence))

    def test_race_records_both_sides_without_passing_unknown_conflict(self):
        cloud = MockCloud()
        calls = 0
        lock = threading.Lock()
        def raced(path, body, token=None):
            nonlocal calls
            if path.endswith('write_manifest') and body.get('expected_revision') is None and token is not None and not cloud.revoked:
                with lock:
                    calls += 1
                    if calls == 1:
                        cloud.rows.append(body['manifest'])
                        return 200,b'{"revision":"1"}'
                    return 409,b'{"code":"OTHER","detail":"sensitive detail"}'
            return cloud.http(path, body, token)
        backend = Backend(cloud.cli,raced)
        receipt = run_flow(backend,lambda:True,lambda:True,lambda:'fixture password')
        evidence = {**receipt,**backend.results}
        self.assertEqual(evidence['error_code'], 'rpc_contract_failed')
        self.assertEqual({side['http'] for side in evidence['rpc_race'].values()}, {200,409})
        self.assertEqual(len(cloud.rows), 1)
        self.assertNotIn('sensitive', repr(evidence))

    def test_raw_and_gateway_prefixed_conflicts_are_expected(self):
        for response_code in ('23505','DATABASE_23505','DATABASE_PT409'):
            with self.subTest(response_code=response_code):
                cloud = MockCloud()
                calls = 0
                first_race = {}
                lock = threading.Lock()
                def raced(path, body, token=None):
                    nonlocal calls
                    if path.endswith('write_manifest') and body.get('expected_revision') is None and token is not None and not cloud.revoked:
                        with lock:
                            calls += 1
                            if calls == 1:
                                cloud.rows.append(body['manifest'])
                                return 200,b'{"revision":"1"}'
                            return 409,json.dumps(dict(code=response_code,detail='sensitive detail')).encode()
                    if path.endswith('read_manifest') and not first_race:
                        first_race.update(rpc_error=backend.results['rpc_error'],
                            sides={side:entry['error'] for side,entry in backend.results['rpc_race'].items()})
                    return cloud.http(path, body, token)
                backend = Backend(cloud.cli,raced)
                receipt = run_flow(backend,lambda:True,lambda:True,lambda:'fixture password')
                evidence = {**receipt,**backend.results}
                expected = response_code.removeprefix('DATABASE_')
                self.assertTrue(evidence['accepted'], evidence)
                self.assertEqual(evidence['rpc_race_statuses'], [200,409])
                self.assertEqual(first_race, dict(rpc_error=expected,sides={'left':None,'right':expected}))
                self.assertEqual(len(cloud.rows), 4)
                self.assertNotIn('sensitive', repr(evidence))

    def test_missing_payload_is_also_rpc_contract_failure(self):
        cloud = MockCloud()
        def empty_rpc(path, body, token=None):
            if path.endswith('read_manifest') and token is not None: return 200,b'{}'
            return cloud.http(path, body, token)
        backend = Backend(cloud.cli,empty_rpc)
        receipt = run_flow(backend,lambda:True,lambda:True,lambda:'fixture password')
        self.assertEqual(receipt['error_code'], 'rpc_contract_failed')
        self.assertEqual(backend.results['rpc_check'], 'first_read')
        self.assertEqual(backend.results['rpc_shape'], 'object')

    def test_official_signin_error_survives_backend_receipt(self):
        cloud = MockCloud()
        def rejected(path, body, token=None):
            if path.endswith('/signin'): return 400,b'{"error":"invalid_status"}'
            return cloud.http(path, body, token)
        receipt = run_flow(Backend(cloud.cli,rejected),lambda:True,lambda:True,lambda:'fixture password')
        self.assertEqual(receipt['error_code'], 'signin_http_rejected')
        self.assertEqual(receipt['signin_error'], 'invalid_status')

    def test_network_category_survives_backend_signin(self):
        cloud = MockCloud()
        def unavailable(path, body, token=None):
            raise DiagnosticError('dns_resolution_failed', delivery='uncertain')
        receipt = run_flow(Backend(cloud.cli,unavailable),lambda:True,lambda:True,lambda:'fixture password')
        self.assertEqual(receipt['error_code'], 'dns_resolution_failed')
        self.assertEqual(receipt['signin_delivery'], 'uncertain')

    def test_target_preflight_failure_has_specific_stage(self):
        cloud = MockCloud()
        def cli(*args):
            data = cloud.cli(*args)
            if args[:2] == ('env','detail'): data['region'] = 'ap-guangzhou'
            return data
        receipt = run_flow(Backend(cli,cloud.http),lambda:True,lambda:True,lambda:'fixture password')
        self.assertEqual(receipt['stage'], 'target_preflight')
        self.assertEqual(receipt['error_code'], 'trial_billing_unconfirmed')
        self.assertFalse(receipt['signin_attempted'])
        self.assertFalse(receipt['migration_attempted'])

    def test_rpc_keyboard_interrupt_is_not_swallowed_as_lost_ack(self):
        cloud = MockCloud()
        def interrupt(path, body, token=None):
            if path.endswith('write_manifest') and body['manifest']['files'][-1]['name'] == 'lost-ack.txt':
                raise KeyboardInterrupt()
            return cloud.http(path, body, token)
        with self.assertRaises(KeyboardInterrupt):
            Backend(cloud.cli,interrupt).acceptance('fixture-token')

    def test_success_and_failures_with_real_renderer_and_runner(self):
        for fault in (None,'migration','rpc'):
            cloud = MockCloud(fault)
            receipt = run_flow(Backend(cloud.cli,cloud.http),lambda:True,lambda:True,lambda:'fixture password')
            self.assertEqual(receipt['accepted'], fault is None)
            self.assertTrue(all(receipt[k] for k in ('revoke_verified','signout_confirmed','objects_cleaned')),receipt)
            self.assertEqual(cloud.migrations,1)
            self.assertIsNone(cloud.marker)
            self.assertNotIn('fixture',repr(receipt))

    def test_foreign_marker_is_not_changed(self):
        cloud = MockCloud()
        cloud.marker = 'foreign'
        backend = Backend(cloud.cli,cloud.http)
        self.assertFalse(backend.revoke_owned_and_verify('fixture'))
        self.assertFalse(backend.cleanup_owned())
        self.assertFalse(any('DROP' in x or 'UPDATE' in x for x in cloud.calls))


if __name__ == '__main__':
    unittest.main()
