"""Operator-only TLS identity/session preflight; never runs migration or writes RPCs."""
import argparse
from contextlib import contextmanager
import json
import os
import socket
import ssl
import termios
import urllib.error
import urllib.request

from acceptance_flow import SIGNIN_ERRORS, DiagnosticError, diagnostic_code, flow_succeeded

ORIGIN = 'https://new-eel-d6g0v34v0367c5227.api.tcloudbasegateway.com'
USER = 'zzm-cas-probe'
SYSTEM_CA_FILE = '/etc/ssl/cert.pem'


@contextmanager
def hidden(tty):
    fd = tty.fileno()
    if not os.isatty(fd) or not os.isatty(0) or not os.isatty(1):
        raise RuntimeError('terminal_required')
    previous = termios.tcgetattr(fd)
    flags = previous.copy()
    flags[3] &= ~(termios.ECHO | termios.ECHONL)
    try:
        termios.tcsetattr(fd, termios.TCSAFLUSH, flags)
        if termios.tcgetattr(fd)[3] & (termios.ECHO | termios.ECHONL):
            raise RuntimeError('echo_not_disabled')
        yield
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, previous)


def read_password(tty, output):
    with hidden(tty):
        output.write('Synthetic test password: ')
        output.flush()
        line = tty.readline(1025)
        if not line.endswith('\n') or len(line) <= 1:
            raise RuntimeError('invalid_terminal_input')
        return line[:-1]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def network_error_code(error):
    if isinstance(error, urllib.error.URLError):
        return network_error_code(error.reason)
    if isinstance(error, ssl.SSLCertVerificationError):
        return 'tls_certificate_failed'
    if isinstance(error, socket.gaierror):
        return 'dns_resolution_failed'
    if isinstance(error, (socket.timeout, TimeoutError)):
        return 'connection_timeout'
    if isinstance(error, ssl.SSLError):
        return 'tls_failed'
    if isinstance(error, OSError):
        return 'connection_failed'
    return 'signin_unconfirmed'


def signin_error(raw):
    try:
        code = json.loads(raw).get('error')
    except (ValueError, TypeError, AttributeError):
        return 'unknown'
    return code if code in SIGNIN_ERRORS else 'unknown'


def post(path, payload, token=None):
    if path not in ('/auth/v1/signin', '/auth/v1/user/signout',
                    '/v1/rdb/rest/rpc/homework_read_manifest', '/v1/rdb/rest/rpc/homework_write_manifest'):
        raise ValueError('invalid_endpoint')
    try:
        context = ssl.create_default_context(cafile=SYSTEM_CA_FILE)
    except (OSError, ssl.SSLError):
        raise DiagnosticError('system_ca_unavailable', delivery='not_attempted') from None
    # Use only the machine's existing route; the destination remains this fixed HTTPS origin.
    opener = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPSHandler(context=context))
    headers = {'Content-Type': 'application/json'}
    if token is not None:
        headers['Authorization'] = f'Bearer {token}'
    request = urllib.request.Request(ORIGIN + path, json.dumps(payload).encode(), headers, method='POST')
    try:
        with opener.open(request, timeout=12) as result:
            return result.status, result.read(65536)
    except urllib.error.HTTPError as error:
        try:
            raw = error.read(65536)
            if path == '/auth/v1/signin':
                return error.code, json.dumps({'error': signin_error(raw)}).encode()
            return error.code, raw if path.startswith('/v1/rdb/rest/rpc/') else b''
        finally:
            error.close()
    except (urllib.error.URLError, ssl.SSLError, OSError) as error:
        raise DiagnosticError(network_error_code(error), delivery='uncertain') from None


def session(tty, output, expected_uid, transport=post):
    receipt = {'identity_verified': False, 'signout_confirmed': False, 'rpc_writes': 0,
               'stage': 'password_input', 'error_code': None,
               'signin_attempted': False, 'signin_delivery': 'not_attempted',
               'signout_attempted': False, 'signout_delivery': 'not_attempted',
               'migration_attempted': False, 'cleanup_attempted': False, 'cleanup_state': 'not_started'}
    token = None

    def fail(code, stage=None):
        if receipt['error_code'] is None:
            receipt['error_code'] = diagnostic_code(RuntimeError(code), 'stage_failed')
            if stage is not None:
                receipt['stage'] = stage

    try:
        password = read_password(tty, output)
        receipt['stage'] = 'signin_request'
        receipt['signin_attempted'] = True
        receipt['signin_delivery'] = 'uncertain'
        status, raw = transport('/auth/v1/signin', {'username': USER, 'password': password})
        receipt['signin_delivery'] = 'responded'
        receipt['signin_http'] = status
        if status != 200:
            receipt['signin_error'] = signin_error(raw)
            fail('signin_http_rejected')
            return receipt
        try:
            result = json.loads(raw)
            candidate = result.get('access_token')
            if not isinstance(candidate, str) or not candidate or any(c.isspace() for c in candidate):
                raise ValueError('invalid session')
        except (ValueError, TypeError, AttributeError):
            fail('unexpected_response')
            return receipt
        token = candidate
        receipt['stage'] = 'identity_check'
        receipt['identity_verified'] = isinstance(result.get('sub'), str) and result['sub'] == expected_uid
        if not receipt['identity_verified']:
            fail('identity_mismatch')
        else:
            receipt['stage'] = 'complete'
    except (Exception, KeyboardInterrupt) as error:
        fallback = 'terminal_preflight_failed' if receipt['stage'] == 'password_input' else 'signin_unconfirmed'
        fail(diagnostic_code(error, fallback))
        receipt['stopped'] = True
    finally:
        if token is not None:
            receipt['signout_attempted'] = True
            receipt['signout_delivery'] = 'uncertain'
            try:
                status, _ = transport('/auth/v1/user/signout', {}, token)
                receipt['signout_delivery'] = 'responded'
                receipt['signout_http'] = status
                receipt['signout_confirmed'] = status == 200
                if not receipt['signout_confirmed']:
                    fail('signout_unconfirmed', 'signout')
            except (Exception, KeyboardInterrupt):
                fail('signout_unconfirmed', 'signout')
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--login-preflight', action='store_true')
    parser.add_argument('--synthetic-acceptance', action='store_true')
    args = parser.parse_args()
    if not (args.login_preflight or args.synthetic_acceptance):
        print('Dry run: no network; use --login-preflight from macOS Terminal.')
        return 0
    if not all(os.isatty(fd) for fd in (0, 1, 2)) or os.environ.get('TERM_PROGRAM') != 'Apple_Terminal':
        print(json.dumps({'stage': 'password_input', 'error_code': 'terminal_required',
                          'identity_verified': False, 'signin_attempted': False,
                          'signout_attempted': False, 'migration_attempted': False,
                          'cleanup_attempted': False, 'cleanup_state': 'not_started'}, sort_keys=True))
        return 1
    try:
        with open('/dev/tty') as tty, open('/dev/tty', 'w', buffering=1) as output:
            if args.synthetic_acceptance:
                from acceptance_flow import run_flow
                from manual_backend import Backend, ENV
                def confirm(prompt, word):
                    output.write(prompt)
                    output.flush()
                    return tty.readline(64) == word + '\n'
                backend = Backend()
                result = run_flow(backend,
                    lambda: confirm(f'{ENV} / {USER}: confirm Shanghai free trial, no charges, and cleanup of this run only. Type VERIFY: ', 'VERIFY'),
                    lambda: confirm('\nIdentity verified. '+json.dumps(backend.results['trial'])+
                                    '\nReserve: 1000 points; up to 50 synthetic RPCs; no uploads. Type MIGRATE to permit owned synthetic SQL writes and cleanup: ', 'MIGRATE'),
                    lambda: read_password(tty,output))
                print('\n' + json.dumps({**result,**backend.results},sort_keys=True))
                return 0 if flow_succeeded(result) else 1
            from manual_backend import Backend
            uid = Backend().preflight()
            output.write('Type LOGIN to start a session and immediately sign out: ')
            output.flush()
            if tty.readline(16) != 'LOGIN\n':
                result = {'stage': 'signin_request', 'error_code': 'confirmation_declined',
                          'identity_verified': False, 'signin_attempted': False,
                          'signout_attempted': False, 'migration_attempted': False,
                          'cleanup_attempted': False, 'cleanup_state': 'not_started'}
                print('\n' + json.dumps(result, sort_keys=True))
                return 1
            result = session(tty, output, uid)
    except (Exception, KeyboardInterrupt) as error:
        code = diagnostic_code(error, 'terminal_preflight_failed')
        stage = error.stage if isinstance(error, DiagnosticError) and error.stage else (
            'password_input' if code == 'terminal_required' else 'account_preflight')
        result = {'stage': stage, 'error_code': code, 'identity_verified': False, 'signin_attempted': False,
                  'signout_attempted': False, 'migration_attempted': False,
                  'cleanup_attempted': False, 'cleanup_state': 'not_started', 'stopped': True}
        print('\n' + json.dumps(result, sort_keys=True))
        return 1
    print('\n' + json.dumps(result, sort_keys=True))
    return 0 if result['identity_verified'] and result['signout_confirmed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
