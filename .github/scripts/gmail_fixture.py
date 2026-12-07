"""Disposable Gmail-style IMAP and SMTP servers on the canonical ports for hosted QA."""

import base64
from contextlib import contextmanager
from datetime import datetime, timezone
from email.utils import format_datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
from socketserver import BaseRequestHandler, ThreadingTCPServer
import ssl
import subprocess
import sys
from threading import Lock, Thread
import time
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import urlopen


class LocalServer(ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def smtp_exchange(peer, stream, command, reply):
    assert peer.readline() == command + b"\r\n", "Unexpected SMTP command"
    stream.sendall(reply)


class Smtp(BaseRequestHandler):
    def handle(self):
        port = self.server.server_address[1]
        state = self.server.state
        with state.lock:
            state.connections.append(port)
        raw = self.request
        raw.settimeout(20)
        if self.server.incomplete_greeting:
            raw.sendall(b"220 smtp.gmail.com greeting ended early")
            raw.shutdown(socket.SHUT_WR)
            return
        if port == 587:
            with raw.makefile("rb", buffering=0) as peer:
                raw.sendall(b"220 smtp.gmail.com ESMTP fixture\r\n")
                smtp_exchange(peer, raw, b"EHLO [127.0.0.1]", b"250-smtp.gmail.com\r\n250 STARTTLS\r\n")
                smtp_exchange(peer, raw, b"STARTTLS", b"220 begin TLS\r\n")
        try:
            tls = self.server.context.wrap_socket(raw, server_side=True)
        except ssl.SSLError:
            if self.server.reject_certificate:
                return
            raise
        with tls, tls.makefile("rb") as peer:
            if port == 465:
                tls.sendall(b"220 smtp.gmail.com ESMTP fixture\r\n")
            smtp_exchange(peer, tls, b"EHLO [127.0.0.1]", b"250-smtp.gmail.com\r\n250 AUTH PLAIN\r\n")
            auth = peer.readline().strip().split()
            assert auth[:2] == [b"AUTH", b"PLAIN"] and len(auth) == 3, "Expected secure SMTP AUTH"
            _, email, password = base64.b64decode(auth[2]).split(b"\0")
            assert email.startswith(b"waft-") and email.endswith(b"@example.test")
            assert password == b"fixture"
            if self.server.reject_auth:
                tls.sendall(b"535 5.7.8 synthetic SMTP rejection\r\n")
                return
            tls.sendall(b"235 2.7.0 authenticated\r\n")
            for line in peer:
                if line == b"NOOP\r\n":
                    tls.sendall(b"250 OK\r\n")
                elif line.upper().startswith(b"MAIL FROM:"):
                    assert b"<waft-fallback@example.test>" in line
                    tls.sendall(b"250 OK\r\n")
                elif line.upper().startswith(b"RCPT TO:"):
                    assert b"<waft-recipient@example.test>" in line
                    tls.sendall(b"250 OK\r\n")
                elif line == b"DATA\r\n":
                    tls.sendall(b"354 continue\r\n")
                    message = []
                    for data in peer:
                        if data == b".\r\n":
                            break
                        message.append(data)
                    assert b"Subject: Waft SMTP fixture after restart\r\n" in message
                    with state.lock:
                        state.deliveries += 1
                    tls.sendall(b"250 2.0.0 sent\r\n")
                elif line == b"QUIT\r\n":
                    tls.sendall(b"221 goodbye\r\n")
                    return
                else:
                    raise AssertionError("Unexpected command after SMTP authentication")


class Imap(BaseRequestHandler):
    def handle(self):
        with self.server.context.wrap_socket(self.request, server_side=True) as tls, tls.makefile("rb") as peer:
            tls.sendall(b"* OK synthetic IMAP fixture\r\n")
            has_fixture = False
            for line in peer:
                tag, command, *args = line.strip().split()
                if command == b"LOGIN":
                    assert args[0].startswith(b'"waft-') and args[0].endswith(b'@example.test"')
                    assert args[1] == b'"fixture"'
                    has_fixture = args[0] == b'"waft-fallback@example.test"'
                elif command == b"CAPABILITY":
                    tls.sendall(b"* CAPABILITY IMAP4rev1\r\n")
                elif command == b"LIST":
                    tls.sendall(b'* LIST (\\HasNoChildren) "/" "INBOX"\r\n')
                elif command in (b"SELECT", b"EXAMINE"):
                    count = int(has_fixture)
                    tls.sendall(f"* {count} EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY 1] valid\r\n"
                                f"* OK [UIDNEXT {count + 1}] next\r\n".encode())
                elif command == b"UID" and args[0] == b"FETCH" and has_fixture:
                    received = datetime.now(timezone.utc).strftime("%d-%b-%Y %H:%M:%S +0000")
                    header = f'* 1 FETCH (UID 1 FLAGS () INTERNALDATE "{received}"'.encode()
                    if b"BODY.PEEK" in line:
                        message = cid_message()
                        tls.sendall(header + f" BODY[] {{{len(message)}}}\r\n".encode() + message + b")\r\n")
                    else:
                        tls.sendall(header + b")\r\n")
                elif command == b"UID" and args[0] == b"SEARCH":
                    tls.sendall(b"* SEARCH 1\r\n" if has_fixture else b"* SEARCH\r\n")
                elif command == b"LOGOUT":
                    tls.sendall(b"* BYE fixture closing\r\n" + tag + b" OK goodbye\r\n")
                    return
                tls.sendall(tag + b" OK fixture accepted\r\n")


def cid_message():
    png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=="
    parts = [
        ("standard", "image/png", png),
        ("opaque", "application/octet-stream", png),
        ("alias", "application/png", png),
        ("fake", "application/octet-stream", "PHN2Zy8+"),
    ]
    images = "".join(f'<img id="cid-{name}" src="cid:{name}@example.test">' for name, _, _ in parts)
    headers = [
        "From: Synthetic fixture <sender@example.test>", "To: waft-fallback@example.test",
        "Subject: Waft CID fixture", "Message-ID: <waft-cid@example.test>",
        f"Date: {format_datetime(datetime.now(timezone.utc))}",
        "MIME-Version: 1.0", "Content-Type: multipart/related; boundary=fixture", "",
        "--fixture", "Content-Type: text/html; charset=utf-8", "", "<p>Inline compatibility</p>" + images,
    ]
    for name, kind, body in parts:
        headers.extend([
            "--fixture", f'Content-Type: {kind}; name="{name}.png"',
            f'Content-Disposition: inline; filename="{name}.png"',
            f"Content-ID: <{name}@example.test>", "Content-Transfer-Encoding: base64", "", body,
        ])
    return "\r\n".join([*headers, "--fixture--", ""]).encode()


def tls_context(root, stem):
    result = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    result.load_cert_chain(root / f"{stem}.crt", root / f"{stem}.key")
    return result


class MailSuite:
    def __init__(self, root):
        self.context = tls_context(root, "mail")
        self.wrong_name = tls_context(root, "tls")
        self.smtp = []
        self.lock = Lock()
        self.connections = []
        self.deliveries = 0
        self.imap = self.listen(993, Imap)

    def listen(self, port, handler, reject_auth=False, reject_certificate=False, incomplete_greeting=False):
        server = LocalServer(("127.0.0.1", port), handler)
        server.context = self.wrong_name if reject_certificate else self.context
        server.reject_auth = reject_auth
        server.reject_certificate = reject_certificate
        server.incomplete_greeting = incomplete_greeting
        server.state = self
        Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
        if handler is Smtp:
            self.smtp.append(server)
        return server

    def set_mode(self, mode):
        for server in self.smtp:
            server.shutdown()
            server.server_close()
        self.smtp.clear()
        with self.lock:
            self.connections.clear()
            self.deliveries = 0
        if mode != "both-down":
            self.listen(465, Smtp, reject_auth=mode == "fallback-reject")
        if mode in ("primary", "primary-reject", "primary-certificate", "primary-incomplete"):
            self.listen(587, Smtp, reject_auth=mode == "primary-reject",
                        reject_certificate=mode == "primary-certificate",
                        incomplete_greeting=mode == "primary-incomplete")

    def stats(self):
        with self.lock:
            return {"connections": list(self.connections), "deliveries": self.deliveries}


def serve_mail(root):
    suite = MailSuite(root)

    class Controller(BaseHTTPRequestHandler):
        def do_GET(self):
            url = urlsplit(self.path)
            if url.path == "/mode":
                suite.set_mode(parse_qs(url.query)["mode"][0])
            elif url.path == "/stop-imap":
                suite.imap.shutdown()
                suite.imap.server_close()
            else:
                assert url.path in ("/stats", "/stop")
            data = json.dumps(suite.stats()).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            if url.path == "/stop":
                self.wfile.flush()
                Thread(target=self.server.shutdown, daemon=True).start()

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 48732), Controller) as control:
        control.serve_forever()


def mail_control(action, params=()):
    with urlopen("http://127.0.0.1:48732/" + action + "?" + urlencode(params, doseq=True), timeout=10) as response:
        return json.load(response)


def wait_for(read, title, seconds=60):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        result = read()
        if result:
            return result
        time.sleep(0.2)
    raise RuntimeError(title)


@contextmanager
def hosted_mail(root):
    assert os.environ["RUNNER_ENVIRONMENT"] == "github-hosted"
    mac = sys.platform == "darwin"
    hosts = Path("/etc/hosts") if mac else Path(os.environ["SystemRoot"]) / "System32/drivers/etc/hosts"
    original = hosts.read_bytes()
    names = ["smtp.gmail.com", "imap.gmail.com"]

    def write_hosts(data):
        if mac:
            subprocess.run(["sudo", "-n", "tee", hosts], input=data, stdout=subprocess.DEVNULL, check=True)
            subprocess.run(["sudo", "-n", "dscacheutil", "-flushcache"], check=True)
        else:
            hosts.write_bytes(data)
            subprocess.run(["ipconfig", "/flushdns"], check=True, stdout=subprocess.DEVNULL)

    args = [sys.executable, __file__, str(root)]
    process = subprocess.Popen((["sudo", "-n"] if mac else []) + args)

    def ready():
        assert process.poll() is None, "Mail fixture process exited"
        try:
            return mail_control("stats")
        except OSError:
            return False

    try:
        wait_for(ready, "Mail fixture did not start")
        write_hosts(original + b"\n127.0.0.1 smtp.gmail.com imap.gmail.com\n")
        for name in names:
            actual = {entry[4][0] for entry in socket.getaddrinfo(name, 587, type=socket.SOCK_STREAM)}
            assert actual == {"127.0.0.1"}, f"{name} resolved outside the loopback fixture: {actual}"
        yield
    finally:
        write_hosts(original)
        if process.poll() is None:
            mail_control("stop")
            process.wait(timeout=10)


if __name__ == "__main__":
    serve_mail(Path(sys.argv[1]))
