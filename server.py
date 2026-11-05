"""Local-only static app and authenticated workspace-file import. No external services."""
import hashlib
import json
import secrets
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP = Path(__file__).resolve().parent
WORKSPACE = APP.parent
PORT = 8765
if os.environ.get('DAFTAR_TEST_MODE') == '1':
    WORKSPACE = Path(os.environ.get('DAFTAR_TEST_WORKSPACE', str(WORKSPACE)))
    PORT = int(os.environ.get('DAFTAR_TEST_PORT', '8765'))
TOKEN = secrets.token_urlsafe(32)
FILES = {
    'accounts.txt': 'credential',
    'credentials.txt': 'credential',
    'keys.txt': 'credential',
    'query.txt': 'query',
    'orders.txt': 'note',
    'notes.txt': 'note',
    'meetings.txt': 'meeting',
}


def workspace_entries():
    entries = []
    for name, kind in FILES.items():
        path = WORKSPACE / name
        if not path.is_file() or path.is_symlink():
            continue
        raw = path.read_bytes()
        if raw.startswith((b'\xff\xfe', b'\xfe\xff')):
            body = raw.decode('utf-16')
        else:
            try:
                body = raw.decode('utf-8-sig')
            except UnicodeDecodeError:
                body = raw.decode('cp1256')
        entries.append(dict(sourceId=hashlib.sha256(name.encode()).hexdigest(),
                            title=name, kind=kind, body=body))
    return entries


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP), **kwargs)

    def log_message(self, *_):
        pass  # Never log file contents, access tokens, or request URLs.

    def do_GET(self):
        host = self.headers.get('Host', '')
        if host not in (f'localhost:{PORT}', f'127.0.0.1:{PORT}'):
            self.send_error(403)
            return
        if self.path == '/api/workspace-files':
            if (self.headers.get('X-Daftar-Import') != TOKEN or
                self.headers.get('Sec-Fetch-Site', 'same-origin') not in ('same-origin', 'none') or
                self.headers.get('Origin', 'http://' + host) != 'http://' + host):
                self.send_error(403)
                return
            try:
                payload = json.dumps(workspace_entries(), ensure_ascii=False).encode('utf-8')
            except (OSError, UnicodeError):
                self.send_error(500, 'Could not read workspace files')
                return
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.end_headers()
            self.wfile.write(payload)
            return
        if self.path in ('/', '/index.html'):
            html = (APP / 'index.html').read_text(encoding='utf-8')
            html = html.replace('<!-- local-import-token -->',
                                '<meta name="workspace-import-token" content="' + TOKEN + '">')
            payload = html.encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(payload)
            return
        if self.path.split('?')[0] not in ('/app.js', '/features-model.js', '/features-ui.js', '/enhancements-ui.js', '/privacy.js', '/scratchpad.js', '/scratchpad-page.js', '/scratchpad.html', '/workspace.css', '/install.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/i18n.js', '/style.css', '/favicon.ico'):
            self.send_error(404)
            return
        super().do_GET()


if __name__ == '__main__':
    print(f'Daftar: http://localhost:{PORT} — keep this window open while using the app.')
    ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
