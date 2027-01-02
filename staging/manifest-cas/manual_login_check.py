import io
import json
import os
import pty
import socket
import ssl
import termios
import unittest
from unittest.mock import patch

import manual_login as probe


class LocalCheck(unittest.TestCase):
    def test_real_pty_is_not_echoed(self):
        master, slave = pty.openpty()
        self.addCleanup(os.close, master)
        class Prompt(io.StringIO):
            def write(self, text):
                self.flags = termios.tcgetattr(slave)[3]
                os.write(master, b'fixture-only\n')
                return super().write(text)
        out = Prompt()
        with os.fdopen(slave) as tty, patch.object(probe.os, 'isatty', return_value=True):
            before = termios.tcgetattr(slave)
            self.assertEqual(probe.read_password(tty, out), 'fixture-only')
            self.assertFalse(out.flags & (termios.ECHO | termios.ECHONL))
            self.assertEqual(termios.tcgetattr(slave), before)
            os.set_blocking(master, False)
            with self.assertRaises(BlockingIOError):
                os.read(master, 4096)

    def test_mismatch_still_signs_out_and_redacts(self):
        calls = []
        def transport(path, body, token=None):
            calls.append(path)
            if path.endswith('signin'):
                return 200, b'{"sub":"8","access_token":"sensitive-fixture"}'
            self.assertEqual(token, 'sensitive-fixture')
            return 200, b'never logged'
        with patch.object(probe, 'read_password', return_value='private-fixture'):
            receipt = probe.session(None, None, '7', transport)
        self.assertEqual(calls, ['/auth/v1/signin','/auth/v1/user/signout'])
        self.assertFalse(receipt['identity_verified'])
        self.assertTrue(receipt['signout_confirmed'])
        self.assertNotIn('fixture', json.dumps(receipt))
        self.assertEqual(receipt['stage'], 'identity_check')
        self.assertEqual(receipt['error_code'], 'identity_mismatch')
        self.assertTrue(receipt['signin_attempted'])
        self.assertTrue(receipt['signout_attempted'])

    def test_http_rejection_and_network_uncertainty_are_distinct(self):
        def rejected(path, body, token=None):
            return 401, b'not returned in receipt'
        with patch.object(probe, 'read_password', return_value='private-fixture'):
            receipt = probe.session(None, None, '7', rejected)
        self.assertEqual(receipt['stage'], 'signin_request')
        self.assertEqual(receipt['error_code'], 'signin_http_rejected')
        self.assertEqual(receipt['signin_http'], 401)
        self.assertEqual(receipt['signin_delivery'], 'responded')
        self.assertFalse(receipt['signout_attempted'])

        def unavailable(path, body, token=None):
            raise OSError('sensitive network detail')
        with patch.object(probe, 'read_password', return_value='private-fixture'):
            receipt = probe.session(None, None, '7', unavailable)
        self.assertEqual(receipt['error_code'], 'signin_unconfirmed')
        self.assertEqual(receipt['signin_delivery'], 'uncertain')
        self.assertTrue(receipt['signin_attempted'])
        self.assertNotIn('sensitive', repr(receipt))

    def test_password_failure_never_attempts_signin(self):
        with patch.object(probe, 'read_password', side_effect=RuntimeError('terminal_required')):
            receipt = probe.session(None, None, '7')
        self.assertEqual(receipt['stage'], 'password_input')
        self.assertEqual(receipt['error_code'], 'terminal_required')
        self.assertFalse(receipt['signin_attempted'])
        self.assertFalse(receipt['signout_attempted'])

    def test_cli_preflight_supplies_uid_without_display_or_migration(self):
        uid = '123456789'
        calls = []
        class FakeBackend:
            def __init__(self):
                self.preflight_calls = 0
            def preflight(self):
                self.preflight_calls += 1
                calls.append('preflight')
                return uid
            def migrate(self, *args):
                self.fail('migration must not be reached')
            def acceptance(self, *args):
                self.fail('RPC acceptance must not be reached')
            def cleanup_owned(self):
                self.fail('cleanup must not be reached')
        def transport(path, body, token=None):
            calls.append(path)
            if path.endswith('/signin'):
                self.assertEqual(body['username'], probe.USER)
                self.assertEqual(body['password'], 'fixture-password')
                return 200, json.dumps({'sub':uid,'access_token':'fixture-token'}).encode()
            self.assertEqual(path, '/auth/v1/user/signout')
            return 200, b''
        original_session = probe.session
        def checked_session(tty, output, expected):
            self.assertEqual(expected, uid)
            return original_session(tty, output, expected, transport)
        terminal_in = io.StringIO('LOGIN\n')
        class Output(io.StringIO):
            def close(self):
                pass
        terminal_out = Output()
        stdout = io.StringIO()
        with patch('manual_backend.Backend', FakeBackend), \
             patch.object(probe.os, 'isatty', return_value=True), \
             patch.dict(probe.os.environ, {'TERM_PROGRAM':'Apple_Terminal'}), \
             patch('builtins.open', side_effect=[terminal_in,terminal_out]), \
             patch.object(probe, 'read_password', return_value='fixture-password'), \
             patch.object(probe, 'session', side_effect=checked_session), \
             patch('sys.argv', ['manual_login.py','--login-preflight']), \
             patch('sys.stdout', stdout):
            self.assertEqual(probe.main(), 0)
        self.assertEqual(calls, ['preflight','/auth/v1/signin','/auth/v1/user/signout'])
        displayed = stdout.getvalue() + terminal_out.getvalue()
        self.assertNotIn(uid, displayed)
        self.assertNotIn('fixture-password', displayed)
        self.assertNotIn('fixture-token', displayed)
        self.assertNotIn('"accepted"', displayed)
        self.assertNotIn('Authorization', displayed)

    def test_system_ca_and_existing_proxy_route_are_used(self):
        response = unittest.mock.MagicMock()
        response.status = 200
        response.read.return_value = b'{}'
        response.__enter__.return_value = response
        opener = unittest.mock.MagicMock()
        opener.open.return_value = response
        with patch.object(probe.ssl, 'create_default_context', return_value='fixture-context') as context, \
             patch.object(probe.urllib.request, 'build_opener', return_value=opener) as build:
            status, _ = probe.post('/v1/rdb/rest/rpc/homework_read_manifest', {})
        self.assertEqual(status, 200)
        context.assert_called_once_with(cafile='/etc/ssl/cert.pem')
        handlers = [*build.call_args.args, *build.call_args.kwargs.values()]
        self.assertFalse(any(isinstance(handler, probe.urllib.request.ProxyHandler) for handler in handlers))

    def test_network_errors_have_fixed_sanitized_categories(self):
        cases = [(ssl.SSLCertVerificationError(), 'tls_certificate_failed'),
                 (socket.gaierror(), 'dns_resolution_failed'),
                 (socket.timeout(), 'connection_timeout'),
                 (probe.urllib.error.URLError(socket.timeout()), 'connection_timeout'),
                 (ConnectionResetError(), 'connection_failed')]
        for error, expected in cases:
            with self.subTest(expected=expected):
                self.assertEqual(probe.network_error_code(error), expected)

    def test_unrecognized_response_has_distinct_code(self):
        def transport(path, body, token=None):
            return 200, b'not-json'
        with patch.object(probe, 'read_password', return_value='private-fixture'):
            receipt = probe.session(None, None, '7', transport)
        self.assertEqual(receipt['error_code'], 'unexpected_response')
        self.assertEqual(receipt['signin_delivery'], 'responded')

    def test_signin_http_errors_are_whitelisted_and_redacted(self):
        for payload, expected in [(b'{"error":"password_not_set","error_description":"sensitive"}', 'password_not_set'),
                                  (b'{"error":"other_secret","token":"do-not-return"}', 'unknown'),
                                  (b'not-json-secret', 'unknown')]:
            error = probe.urllib.error.HTTPError(probe.ORIGIN + '/auth/v1/signin', 400, 'fixture', {}, io.BytesIO(payload))
            opener = unittest.mock.MagicMock()
            opener.open.side_effect = error
            with patch.object(probe.urllib.request, 'build_opener', return_value=opener):
                status, raw = probe.post('/auth/v1/signin', {})
            self.assertEqual(status, 400)
            self.assertEqual(json.loads(raw)['error'], expected)
            self.assertNotIn('sensitive', raw.decode())
            self.assertNotIn('do-not-return', raw.decode())
            self.assertNotIn('not-json-secret', raw.decode())

    def test_session_reports_only_official_signin_error(self):
        def transport(path, body, token=None):
            return 400, b'{"error":"captcha_required"}'
        with patch.object(probe, 'read_password', return_value='private-fixture'):
            receipt = probe.session(None, None, '7', transport)
        self.assertEqual(receipt['error_code'], 'signin_http_rejected')
        self.assertEqual(receipt['signin_error'], 'captcha_required')

    def test_reject_untrusted_endpoint_and_no_tty(self):
        with self.assertRaises(ValueError):
            probe.post('https://evil.example/auth/v1/signin', {})
        with io.FileIO(os.devnull) as source, patch.object(probe.os,'isatty',return_value=False):
            with self.assertRaisesRegex(RuntimeError,'terminal_required'):
                probe.read_password(source,None)


if __name__ == '__main__':
    unittest.main()
