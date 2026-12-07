"""Unauthenticated Gmail probes and disposable loopback mail fixtures for issue #54."""

import base64
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import socket
from socketserver import BaseRequestHandler, ThreadingTCPServer
import ssl
import subprocess
import sys
from threading import Event, Thread
from time import monotonic


def expect(reader, code):
    while True:
        line = reader.readline()
        if not line.startswith(code) or len(line) < 4:
            raise RuntimeError(f"expected response {code.decode()}")
        if line[3:4] != b"-":
            return


def probe(host, port):
    stage = "TCP"
    start = monotonic()
    try:
        with socket.create_connection((host, port), timeout=6) as raw:
            print(f"{host}:{port} TCP OK in {monotonic() - start:.2f}s", flush=True)
            if port == 587:
                stage = "SMTP greeting and STARTTLS"
                with raw.makefile("rb", buffering=0) as peer:
                    expect(peer, b"220")
                    raw.sendall(b"EHLO [127.0.0.1]\r\n")
                    expect(peer, b"250")
                    raw.sendall(b"STARTTLS\r\n")
                    expect(peer, b"220")
            stage = "TLS handshake"
            with ssl.create_default_context().wrap_socket(raw, server_hostname=host) as tls:
                stage = "protocol greeting or EHLO"
                with tls.makefile("rb") as peer:
                    if port == 993:
                        if not peer.readline().startswith(b"* OK"):
                            raise RuntimeError("expected IMAP greeting")
                    else:
                        if port == 465:
                            expect(peer, b"220")
                        tls.sendall(b"EHLO [127.0.0.1]\r\n")
                        expect(peer, b"250")
                    print(f"{host}:{port} verified {tls.version()} and protocol response", flush=True)
    except (OSError, RuntimeError) as exc:
        print(f"{host}:{port} {stage} failed after {monotonic() - start:.2f}s: {exc}", flush=True)


def openssl(*args):
    subprocess.run(["openssl", *args], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


class Imap(BaseRequestHandler):
    def handle(self):
        with self.server.context.wrap_socket(self.request, server_side=True) as tls:
            with tls.makefile("rb") as peer:
                tls.sendall(b"* OK synthetic IMAP ready\r\n")
                for line in peer:
                    tag, command, *_ = line.split()
                    if command == b"CAPABILITY":
                        tls.sendall(b"* CAPABILITY IMAP4rev1\r\n")
                    elif command == b"LOGIN":
                        assert line.split(maxsplit=2)[2].strip() == b'"fixture@example.test" "fixture"'
                    elif command == b"LOGOUT":
                        tls.sendall(b"* BYE fixture closed\r\n" + tag + b" OK goodbye\r\n")
                        return
                    else:
                        raise AssertionError(f"unexpected IMAP command {command!r}")
                    tls.sendall(tag + b" OK fixture accepted\r\n")


class Smtp(BaseRequestHandler):
    def handle(self):
        raw = self.request
        with raw.makefile("rb", buffering=0) as peer:
            raw.sendall(b"220 localhost ESMTP fixture\r\n")
            assert peer.readline() == b"EHLO [127.0.0.1]\r\n"
            raw.sendall(b"250-localhost\r\n250 STARTTLS\r\n")
            assert peer.readline() == b"STARTTLS\r\n"
            raw.sendall(b"220 begin TLS\r\n")
        with self.server.context.wrap_socket(raw, server_side=True) as tls:
            with tls.makefile("rb") as peer:
                assert peer.readline() == b"EHLO [127.0.0.1]\r\n"
                tls.sendall(b"250-localhost\r\n250 AUTH PLAIN\r\n")
                expected = base64.b64encode(b"\0fixture@example.test\0fixture")
                assert peer.readline() == b"AUTH PLAIN " + expected + b"\r\n"
                tls.sendall(b"235 2.7.0 fixture authenticated\r\n")
                assert peer.readline() == b"NOOP\r\n"
                tls.sendall(b"250 OK\r\n")
                assert peer.readline() == b"QUIT\r\n"
                tls.sendall(b"221 goodbye\r\n")


def blackhole():
    # RFC 5737 addresses do not represent mail servers. Pick one that times out on this VM.
    for host in ("192.0.2.54", "198.51.100.54", "203.0.113.54"):
        try:
            with socket.create_connection((host, 587), timeout=2):
                pass
        except TimeoutError:
            return host
        except OSError:
            continue
    raise RuntimeError("no documentation-only address timed out on this VM")


def fixture(root):
    assert os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
    os.chdir(root)
    openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
            "-subj", "/CN=WaftMail issue 54 test CA", "-keyout", "root.key", "-out", "root.pem",
            "-addext", "basicConstraints=critical,CA:TRUE",
            "-addext", "keyUsage=critical,keyCertSign,cRLSign")
    openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost",
            "-keyout", "leaf.key", "-out", "leaf.csr")
    Path("leaf.ext").write_text("subjectAltName=DNS:localhost\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n")
    openssl("x509", "-req", "-in", "leaf.csr", "-CA", "root.pem", "-CAkey", "root.key",
            "-CAcreateserial", "-days", "1", "-extfile", "leaf.ext", "-out", "leaf.pem")
    openssl("x509", "-in", "root.pem", "-outform", "DER", "-out", "root.cer")
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain("leaf.pem", "leaf.key")
    ports = {"unavailableHost": blackhole()}
    for kind, handler in (("imap", Imap), ("smtp", Smtp)):
        server = ThreadingTCPServer(("127.0.0.1", 0), handler)
        server.context = context
        ports[kind] = server.server_address[1]
        Thread(target=server.serve_forever, daemon=True).start()
    Path("ports.json").write_text(json.dumps(ports))
    Event().wait()


if sys.argv[1] == "probe":
    with ThreadPoolExecutor() as pool:
        list(pool.map(lambda endpoint: probe(*endpoint),
                      [("imap.gmail.com", 993), ("smtp.gmail.com", 587), ("smtp.gmail.com", 465)]))
else:
    fixture(sys.argv[2])
