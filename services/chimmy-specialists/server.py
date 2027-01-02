"""Private network only. Bound total concurrency and release model memory after each job."""
import json
import os
import signal
import socket
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import BoundedSemaphore

slot = BoundedSemaphore(1)


def job(data):
    child = subprocess.Popen([sys.executable, 'worker.py'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        out, _ = child.communicate(data, timeout=55)
        if child.returncode or not out:
            raise RuntimeError()
        return json.loads(out.splitlines()[-1])
    finally:
        if child.poll() is None:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body=None):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(json.dumps(body or {}).encode())

    def do_GET(self):
        self.reply(200 if self.path == '/health' else 404)

    def do_POST(self):
        if self.headers.get('Origin') or self.headers.get('X-Chimmy-Internal') != '1':
            return self.reply(403)
        if self.path not in ('/rank', '/extract', '/write'):
            return self.reply(404)
        n = self.headers.get('Content-Length', '')
        if not n.isdigit() or len(n) > 5 or not 0 < int(n) <= 65536:
            return self.reply(413)
        if not slot.acquire(False):
            return self.reply(503)
        try:
            self.connection.settimeout(8)
            payload = json.loads(self.rfile.read(int(n)))
            payload['op'] = self.path[1:]
            self.reply(200, job(json.dumps(payload).encode()))
        except Exception:
            self.reply(503)
        finally:
            slot.release()


class Server(ThreadingHTTPServer):
    address_family = socket.AF_INET6


if __name__ == '__main__':
    Server(('::', 8080), Handler).serve_forever()
