import unittest

from baseline_seed import first_invalid_entry, sanitize_failure, seed_baseline, seed_sql
from manual_backend import fixture


def valid_payload():
    rows = [dict(name=f'fixture-{i}.txt', subject='数学', updated_at=None, size=3,
                 sha256=('%064x' % i), url=f'https://alex22222.github.io/zzm-junior/homework/files/%E6%95%B0%E5%AD%A6/fixture-{i}.txt')
            for i in range(77)]
    return fixture(rows)


class BaselineSeedTest(unittest.TestCase):
    def test_sanitized_failure_keeps_only_locations_and_whitelisted_code(self):
        result = sanitize_failure(1,
            '{"Error":{"Code":"InvalidParameter","Message":"secret file name"}}',
            'HTTP 400; LINE: 9; entry_index=4; secret token')
        self.assertEqual(result, dict(error_code='InvalidParameter', http_status=400,
                                      sql_line=9, entry_index=4))
        self.assertNotIn('secret', repr(result))

    def test_actual_sqlstate_error_shape_is_classified(self):
        result = sanitize_failure(1, '{"error":{"code":"FailedOperation.DatabaseSqlSyntaxError","message":"sensitive payload"}}', '')
        self.assertEqual(result['error_code'], 'FailedOperation.DatabaseSqlSyntaxError')
        self.assertNotIn('sensitive', repr(result))

    def test_seed_delimiters_are_distinct(self):
        sql = seed_sql(valid_payload())
        self.assertTrue(sql.startswith('DO $seed_do$'))
        self.assertIn('$manifest_json$', sql)
        self.assertNotIn('DO $cas_seed$', sql)

    def test_success_requires_exact_readback(self):
        calls = []
        def runner(sql):
            calls.append(sql)
            return 0, '{"data":{"Rows":[]}}', ''
        counts = iter([dict(history=0, pointer=0), dict(history=1, pointer=1)])
        result = seed_baseline(valid_payload(), runner, lambda: next(counts))
        self.assertEqual(result['status'], 'passed')
        self.assertEqual(result['history_count'], 1)
        self.assertEqual(len(calls), 1)

    def test_failed_write_is_sanitized_and_zero_readback_is_explicit(self):
        counts = iter([dict(history=0, pointer=0), dict(history=0, pointer=0)])
        result = seed_baseline(valid_payload(), lambda sql: (1, '', 'sensitive body'), lambda: next(counts))
        self.assertEqual(result['status'], 'failed')
        self.assertEqual(result['error_code'], 'baseline_write_failed')
        self.assertEqual(result['cleanup_state'], 'not_required')
        self.assertNotIn('sensitive', repr(result))

    def test_nonempty_preflight_prevents_write(self):
        result = seed_baseline(valid_payload(), lambda sql: self.fail('write called'),
                               lambda: dict(history=1, pointer=1))
        self.assertEqual(result['error_code'], 'baseline_preflight_failed')

    def test_unconfirmed_readback_fails_closed(self):
        counts = iter([dict(history=0, pointer=0), dict(history=1, pointer=0)])
        result = seed_baseline(valid_payload(), lambda sql: (0, '', ''), lambda: next(counts))
        self.assertEqual(result['error_code'], 'baseline_readback_mismatch')
        self.assertEqual(result['status'], 'failed')

    def test_invalid_entry_reports_index_without_content(self):
        payload = valid_payload()
        payload['files'][4]['sha256'] = 'bad'
        self.assertEqual(first_invalid_entry(payload), 4)


if __name__ == '__main__':
    unittest.main()
