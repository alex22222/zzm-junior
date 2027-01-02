"""Local orchestration contract; deliberately no executable live entry point."""


STAGES = {
    'target_preflight', 'account_preflight', 'password_input', 'signin_request',
    'identity_check', 'migration_confirmation', 'migration', 'rpc_acceptance',
    'revoke', 'signout', 'cleanup', 'complete',
}
ERROR_CODES = {
    'confirmation_declined', 'trial_target_unconfirmed', 'trial_billing_unconfirmed',
    'free_window_or_balance_unconfirmed', 'synthetic_identity_unconfirmed', 'unexpected_uid',
    'test_namespace_or_platform_mismatch', 'terminal_required', 'echo_not_disabled',
    'invalid_terminal_input', 'invalid_uid', 'signin_http_rejected', 'signin_unconfirmed',
    'session_unconfirmed', 'unexpected_response', 'system_ca_unavailable', 'dns_resolution_failed',
    'connection_timeout', 'tls_certificate_failed', 'tls_failed', 'connection_failed',
    'identity_mismatch', 'invalid_subject', 'synthetic_identity_changed',
    'migration_unconfirmed', 'rpc_unconfirmed', 'rpc_contract_failed', 'revoke_unconfirmed',
    'signout_unconfirmed', 'cleanup_unconfirmed', 'no_owned_objects', 'target_preflight_failed',
    'account_preflight_failed', 'terminal_preflight_failed', 'interrupted', 'stage_failed',
}
HTTP_STATUSES = {200, 400, 401, 403, 404, 409, 500, 503}
SIGNIN_ERRORS = {'invalid_username_or_password', 'captcha_required', 'password_not_set', 'invalid_status', 'unknown'}
DELIVERY = {'not_attempted', 'responded', 'uncertain'}
CORE_RESULTS = ('identity_verified', 'accepted', 'revoke_verified', 'signout_confirmed', 'objects_cleaned')


class DiagnosticError(OSError):
    def __init__(self, code, *, stage=None, http_status=None, delivery=None, auth_error=None):
        super().__init__(code)
        self.code = code if code in ERROR_CODES else 'stage_failed'
        self.stage = stage if stage in STAGES else None
        self.http_status = http_status if http_status in HTTP_STATUSES else None
        self.delivery = delivery if delivery in DELIVERY else None
        self.auth_error = auth_error if auth_error in SIGNIN_ERRORS else None


def diagnostic_code(error, fallback):
    code = str(error)
    return code if code in ERROR_CODES else fallback


def flow_succeeded(receipt):
    return all(receipt.get(field) is True for field in CORE_RESULTS)


def run_flow(backend, confirm_target, confirm_migration, read_password):
    """Keep action evidence separate from delivery and cleanup certainty."""
    receipt = dict(identity_verified=False, accepted=False, revoke_verified=False,
                   signout_confirmed=False, objects_cleaned=False,
                   stage='target_preflight', error_code=None,
                   signin_attempted=False, signin_delivery='not_attempted',
                   migration_attempted=False, migration_delivery='not_attempted',
                   rpc_attempted=False, rpc_delivery='not_attempted',
                   revoke_attempted=False, signout_attempted=False, signout_delivery='not_attempted',
                   cleanup_attempted=False, cleanup_state='not_started')
    token = None
    failure_stage = None

    def fail(code, *, stopped=False):
        nonlocal failure_stage
        if receipt['error_code'] is None:
            receipt['error_code'] = code if code in ERROR_CODES else 'stage_failed'
            failure_stage = receipt['stage']
        if stopped:
            receipt['stopped'] = True

    def record(error, fallback):
        if receipt['error_code'] is None:
            if isinstance(error, DiagnosticError):
                if error.stage is not None:
                    receipt['stage'] = error.stage
                fail(error.code)
                if error.http_status is not None:
                    prefix = {'signin_request': 'signin', 'signout': 'signout'}.get(receipt['stage'])
                    if prefix:
                        receipt[f'{prefix}_http'] = error.http_status
                if error.delivery is not None:
                    prefix = {'signin_request': 'signin', 'migration': 'migration',
                              'rpc_acceptance': 'rpc', 'revoke': 'rpc', 'signout': 'signout'}.get(receipt['stage'])
                    if prefix:
                        receipt[f'{prefix}_delivery'] = error.delivery
                if error.auth_error is not None:
                    receipt['signin_error'] = error.auth_error
            else:
                fail(diagnostic_code(error, fallback))
        if receipt['error_code'] == 'rpc_contract_failed':
            receipt['rpc_delivery'] = 'responded'
        receipt['stopped'] = True

    def attempt(action, stage, fallback):
        receipt['stage'] = stage
        try:
            return action() is True
        except (Exception, KeyboardInterrupt) as error:
            record(error, fallback)
            return False

    try:
        receipt['stage'] = 'target_preflight'
        if not confirm_target():
            fail('confirmation_declined')
            return receipt
        receipt['stage'] = 'account_preflight'
        expected = backend.preflight()
        receipt['stage'] = 'password_input'
        password = read_password()
        receipt['stage'] = 'signin_request'
        receipt['signin_attempted'] = True
        receipt['signin_delivery'] = 'uncertain'
        token, subject = backend.signin(password)
        receipt['signin_delivery'] = 'responded'
        receipt['stage'] = 'identity_check'
        if not isinstance(subject, str) or not subject or subject != expected:
            fail('identity_mismatch')
            return receipt
        receipt['identity_verified'] = True
        receipt['stage'] = 'migration_confirmation'
        if not confirm_migration():
            fail('confirmation_declined')
            return receipt
        receipt['stage'] = 'migration'
        receipt['migration_attempted'] = True
        receipt['migration_delivery'] = 'uncertain'
        backend.migrate(subject)
        receipt['migration_delivery'] = 'responded'
        receipt['stage'] = 'rpc_acceptance'
        receipt['rpc_attempted'] = True
        receipt['rpc_delivery'] = 'uncertain'
        receipt['accepted'] = backend.acceptance(token) is True
        receipt['rpc_delivery'] = 'responded'
        if not receipt['accepted']:
            fail('rpc_contract_failed')
        else:
            receipt['stage'] = 'complete'
    except (Exception, KeyboardInterrupt) as error:
        fallback = 'rpc_contract_failed' if receipt['stage'] == 'rpc_acceptance' else 'stage_failed'
        record(error, fallback)
    finally:
        if receipt['migration_attempted']:
            receipt['revoke_attempted'] = True
            receipt['revoke_verified'] = attempt(
                lambda: backend.revoke_owned_and_verify(token), 'revoke', 'revoke_unconfirmed')
            if not receipt['revoke_verified']:
                fail('revoke_unconfirmed')
        if token is not None:
            receipt['signout_attempted'] = True
            receipt['signout_delivery'] = 'uncertain'
            def signout():
                confirmed = backend.signout(token)
                receipt['signout_delivery'] = 'responded'
                return confirmed
            receipt['signout_confirmed'] = attempt(signout, 'signout', 'signout_unconfirmed')
            if not receipt['signout_confirmed']:
                fail('signout_unconfirmed')
        if receipt['migration_attempted']:
            receipt['cleanup_attempted'] = True
            receipt['stage'] = 'cleanup'
            try:
                cleaned = backend.cleanup_owned()
                receipt['objects_cleaned'] = cleaned is True
                receipt['cleanup_state'] = 'cleaned' if cleaned is True else 'no_owned_objects'
                if cleaned is not True:
                    fail('no_owned_objects')
            except (Exception, KeyboardInterrupt) as error:
                receipt['cleanup_state'] = 'uncertain'
                record(error, 'cleanup_unconfirmed')
        if receipt['error_code'] is None and receipt['accepted']:
            receipt['stage'] = 'complete'
        elif receipt['error_code'] is not None:
            receipt['stage'] = failure_stage
    return receipt
