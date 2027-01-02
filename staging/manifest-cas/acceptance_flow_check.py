import unittest

from acceptance_flow import run_flow


class Fixture:
    def __init__(self, failure=None):
        self.calls = []
        self.failure = failure

    def __getattr__(self, name):
        def call(*args):
            self.calls.append(name)
            if name == self.failure:
                raise KeyboardInterrupt('must not appear in receipt')
            return {'preflight':'12345678901234567890',
                    'signin':('secret fixture token','12345678901234567890')}.get(name, True)
        return call


class FlowTest(unittest.TestCase):
    def test_decline_writes_after_one_login(self):
        backend = Fixture()
        reads = []
        receipt = run_flow(backend, lambda:True, lambda:False, lambda:reads.append(1))
        self.assertEqual(reads,[1])
        self.assertEqual(backend.calls,['preflight','signin','signout'])
        self.assertTrue(receipt['signout_confirmed'])

    def test_failure_and_interrupt_do_not_skip_cleanup_or_replay(self):
        for failure in ('migrate','acceptance','revoke_owned_and_verify'):
            with self.subTest(failure=failure):
                backend = Fixture(failure)
                receipt = run_flow(backend, lambda:True, lambda:True, lambda:'fixture password')
                self.assertEqual(backend.calls.count('migrate'),1)
                self.assertLessEqual(backend.calls.count('acceptance'),1)
                self.assertEqual(backend.calls[-3:],['revoke_owned_and_verify','signout','cleanup_owned'])
                self.assertNotIn('fixture',repr(receipt))
                self.assertTrue(receipt['signout_confirmed'])


class StagedReceiptTest(unittest.TestCase):
    def test_preflight_failure_has_stage_and_no_attempts(self):
        backend = Fixture('preflight')
        receipt = run_flow(backend, lambda:True, lambda:True, lambda:'fixture password')
        self.assertEqual(receipt['stage'], 'account_preflight')
        self.assertEqual(receipt['error_code'], 'stage_failed')
        self.assertFalse(receipt['signin_attempted'])
        self.assertFalse(receipt['migration_attempted'])
        self.assertEqual(receipt['cleanup_state'], 'not_started')

    def test_tty_failure_has_password_stage_and_no_signin(self):
        backend = Fixture()
        def password():
            raise RuntimeError('terminal_required')
        receipt = run_flow(backend, lambda:True, lambda:True, password)
        self.assertEqual(receipt['stage'], 'password_input')
        self.assertEqual(receipt['error_code'], 'terminal_required')
        self.assertFalse(receipt['signin_attempted'])
        self.assertFalse(receipt['migration_attempted'])

    def test_subject_mismatch_attempts_signout_but_never_migration(self):
        backend = Fixture()
        backend.signin = lambda password: ('secret fixture token', 'different-subject')
        receipt = run_flow(backend, lambda:True, lambda:True, lambda:'fixture password')
        self.assertEqual(receipt['stage'], 'identity_check')
        self.assertEqual(receipt['error_code'], 'identity_mismatch')
        self.assertTrue(receipt['signin_attempted'])
        self.assertTrue(receipt['signout_attempted'])
        self.assertFalse(receipt['migration_attempted'])
        self.assertNotIn('stopped', receipt)

    def test_cleanup_distinguishes_unowned_cleaned_and_uncertain(self):
        unowned = Fixture()
        unowned.cleanup_owned = lambda: False
        receipt = run_flow(unowned, lambda:True, lambda:True, lambda:'fixture password')
        self.assertEqual(receipt['cleanup_state'], 'no_owned_objects')
        self.assertEqual(receipt['stage'], 'cleanup')
        self.assertFalse(receipt['objects_cleaned'])
        cleaned = run_flow(Fixture(), lambda:True, lambda:True, lambda:'fixture password')
        self.assertEqual(cleaned['cleanup_state'], 'cleaned')
        uncertain = run_flow(Fixture('cleanup_owned'), lambda:True, lambda:True, lambda:'fixture password')
        self.assertEqual(uncertain['cleanup_state'], 'uncertain')
        self.assertEqual(uncertain['stage'], 'cleanup')
        self.assertTrue(uncertain['cleanup_attempted'])

    def test_old_ambiguous_shape_now_has_sanitized_evidence(self):
        receipt = run_flow(Fixture('preflight'), lambda:True, lambda:True, lambda:'fixture password')
        self.assertTrue(receipt['stopped'])
        self.assertFalse(receipt['identity_verified'])
        self.assertNotEqual(receipt['stage'], 'complete')
        self.assertIn(receipt['error_code'], {'stage_failed', 'synthetic_identity_unconfirmed',
                                               'unexpected_uid', 'test_namespace_or_platform_mismatch'})
        serialized = repr(receipt)
        self.assertNotIn('fixture password', serialized)
        self.assertNotIn('secret fixture token', serialized)
        self.assertNotIn('Authorization', serialized)


if __name__ == '__main__':
    unittest.main()
