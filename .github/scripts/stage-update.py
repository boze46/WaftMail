"""Run two installed Waft versions with one disposable updater key on a hosted test desktop."""
import base64
from functools import partial
import hashlib
from http.server import BaseHTTPRequestHandler, SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import plistlib
import shutil
import signal
import sqlite3
import ssl
import subprocess
import sys
import threading
import time
import tomllib
from urllib.parse import parse_qs, urlsplit

from gmail_fixture import hosted_mail, mail_control, tls_context, wait_for

workspace = Path(os.environ["GITHUB_WORKSPACE"])
assert os.environ["GITHUB_ACTIONS"] == "true"
assert os.environ["RUNNER_ENVIRONMENT"] == "github-hosted"
scripts = workspace / "qa/.github/scripts"
run_dir = Path(os.environ["RUNNER_TEMP"]) / "waft-staged-update"
run_dir.mkdir()
public = run_dir / "public"
public.mkdir()
mac = sys.platform == "darwin"
pnpm = shutil.which("pnpm")
target = "darwin-aarch64" if mac else "windows-x86_64"
port = 48731
url = f"https://localhost:{port}"
environment = dict(os.environ, CARGO_TARGET_DIR=str(run_dir / "target"), CI="true")
if mac:
    environment["DEVELOPER_DIR"] = "/Applications/Xcode_26.3.app/Contents/Developer"

def run(*cmd, cwd=run_dir, quiet=False):
    return subprocess.run(cmd, cwd=cwd, env=environment, check=True,
                          stdout=subprocess.DEVNULL if quiet else None)


def make_certificates():
    ca_config = run_dir / "ca.cnf"
    ca_config.write_text("[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n"
                         "[dn]\nCN=Waft disposable QA CA\n[v3]\nbasicConstraints=critical,CA:TRUE\n"
                         "keyUsage=critical,keyCertSign,cRLSign\n")
    run("openssl", "req", "-new", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2",
        "-config", ca_config, "-keyout", "root.key", "-out", "root.crt", quiet=True)
    for stem, cn, names in (
        ("tls", "localhost", "DNS:localhost,IP:127.0.0.1"),
        ("mail", "smtp.gmail.com", "DNS:imap.gmail.com,DNS:smtp.gmail.com"),
    ):
        extension = run_dir / f"{stem}.cnf"
        extension.write_text(f"subjectAltName={names}\nbasicConstraints=CA:FALSE\n"
                             "extendedKeyUsage=serverAuth\nkeyUsage=digitalSignature,keyEncipherment\n")
        run("openssl", "req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", f"/CN={cn}",
            "-keyout", f"{stem}.key", "-out", f"{stem}.csr", quiet=True)
        run("openssl", "x509", "-req", "-in", f"{stem}.csr", "-CA", "root.crt", "-CAkey", "root.key",
            "-CAcreateserial", "-days", "2", "-extfile", extension, "-out", f"{stem}.crt")


def trust_gmail_fixture(source):
    # Mac release mail clients use bundled roots. Add this VM's generated CA to the
    # QA compiler's private Cargo cache so the app still verifies both chain and hostname.
    run("cargo", "fetch", "--locked", "--manifest-path", "src-tauri/Cargo.toml", cwd=source)
    lock = tomllib.loads((source / "src-tauri/Cargo.lock").read_text(encoding="utf8"))
    version, = [item["version"] for item in lock["package"] if item["name"] == "webpki-roots"]
    cargo = Path(environment.get("CARGO_HOME") or Path.home() / ".cargo")
    roots, = (cargo / "registry/src").glob(f"*/webpki-roots-{version}/src/lib.rs")
    pem = (run_dir / "root.crt").read_text()
    der = ssl.PEM_cert_to_DER_cert(pem)

    def fields(data):
        while data:
            tag, size = data[:2]
            header = 2
            if size >= 128:
                header += size - 128
                size = int.from_bytes(data[2:header], "big")
            content = data[header:header + size]
            assert len(content) == size
            yield tag, content
            data = data[header + size:]

    # X.509 TBSCertificate fields version, serial, signature, issuer, validity, subject, SPKI.
    tbs = list(fields(list(fields(list(fields(der))[0][1]))[0][1]))
    subject, spki = tbs[5:7]
    assert tbs[0][0] == 0xA0 and subject[0] == spki[0] == 0x30
    literals = lambda value: 'b"' + "".join(f"\\x{byte:02x}" for byte in value) + '"'
    anchor = ("\n  TrustAnchor {\n    subject: Der::from_slice(" + literals(subject[1])
              + "),\n    subject_public_key_info: Der::from_slice(" + literals(spki[1])
              + "),\n    name_constraints: None,\n  },\n")
    text = roots.read_text()
    needle = "pub const TLS_SERVER_ROOTS: &[TrustAnchor<'static>] = &["
    assert text.count(needle) == 1
    roots.write_text(text.replace(needle, needle + anchor, 1))
    print("Added the isolated CA to the candidate build's bundled roots.", flush=True)


def prepare_gmail_test(source):
    script = "qa-gmail-submission.mjs"
    index = source / "index.html"
    index.write_text(index.read_text().replace("</body>", f'<script type="module" src="/{script}"></script>\n</body>'))
    shutil.copyfile(scripts / script, source / script)
    tauri = source / "src-tauri/tauri.conf.json"
    config = json.loads(tauri.read_text(encoding="utf8"))
    security = config["app"]["security"]
    security["csp"] = security["csp"].replace("connect-src ", f"connect-src {url} ")
    tauri.write_text(json.dumps(config), encoding="utf8")

make_certificates()
if mac:
    # Prepare Cargo's private registry before either build. Cargo treats registry
    # crates as immutable and would otherwise reuse the old compiled roots.
    trust_gmail_fixture(workspace / "new")
for checkout in ("old", "new"):
    run(pnpm, "install", "--frozen-lockfile", cwd=workspace / checkout)
private = run_dir / "updater.key"
run(pnpm, "tauri", "signer", "generate", "--ci", "-p", "", "-w", private,
    cwd=workspace / "new", quiet=True)
pub = (run_dir / "updater.key.pub").read_text().strip()
assert len(base64.b64decode(pub)) > 40
environment.update(TAURI_SIGNING_PRIVATE_KEY=private.read_text().strip(),
                   TAURI_SIGNING_PRIVATE_KEY_PASSWORD="")
config = {"plugins": {"updater": {"pubkey": pub, "endpoints": [url + "/latest.json"],
                                 "requireSignedVersion": True}},
          "bundle": {"createUpdaterArtifacts": True}}
if mac:
    config["bundle"]["macOS"] = {"signingIdentity": "-"}
config_file = run_dir / "stage.json"
config_file.write_text(json.dumps(config))
bundle = run_dir / "target/debug/bundle"
installed = run_dir / "installed/Waft.app"
old_exe = run_dir / "old-setup.exe"
for checkout, version in (("old", "0.3.13"), ("new", "0.3.14")):
    source = workspace / checkout
    assert json.loads((source / "package.json").read_text(encoding="utf8"))["version"] == version
    if checkout == "new":
        prepare_gmail_test(source)
    run(pnpm, "tauri", "build", "--debug", "--config", config_file,
        "--bundles", "app" if mac else "nsis", "--ci", "--", "--locked", cwd=source)
    if checkout == "old":
        if mac:
            installed.parent.mkdir()
            run("ditto", bundle / "macos/Waft.app", installed)
        else:
            shutil.copy2(bundle / f"nsis/Waft_{version}_x64-setup.exe", old_exe)

asset = bundle / ("macos/Waft.app.tar.gz" if mac else "nsis/Waft_0.3.14_x64-setup.exe")
shutil.copy2(asset, public / asset.name)
signature = Path(str(asset) + ".sig").read_text().strip()
notes = (workspace / "new/docs/releases/v0.3.14.md").read_text(encoding="utf8")
notes = notes.partition("## What's new")[0].partition("## 更新内容")[2].strip()
manifest = {"version": "0.3.14", "notes": notes,
            "platforms": {target: {"url": f"{url}/{asset.name}", "signature": signature}}}
(public / "latest.json").write_text(json.dumps(manifest), encoding="utf8")

root_thumbprint = hashlib.sha1(ssl.PEM_cert_to_DER_cert((run_dir / "root.crt").read_text())).hexdigest()
if mac:
    run("sudo", "security", "add-trusted-cert", "-d", "-r", "trustRoot", "-k",
        "/Library/Keychains/System.keychain", run_dir / "root.crt")
else:
    # CurrentUser\Root can display an unattended consent dialog. This is a disposable hosted VM.
    print("Temporarily trusting the generated root in the isolated Windows machine store.", flush=True)
    subprocess.run(["certutil", "-f", "-addstore", "Root", run_dir / "root.crt"], check=True, timeout=45)

gmail = {"phase": "wait", "result": None, "compose": None}


class ModelFixture(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/v1/chat/completions":
            self.send_error(404)
            return
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert request["model"] in ("fixture-assistant", "fixture-decision")
        answer = "ok" if request["model"] == "fixture-assistant" else json.dumps({"answers": {"probe": {"p": 0.99}}})
        body = json.dumps({"choices": [{"message": {"content": answer}}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class QaServer(SimpleHTTPRequestHandler):
    def do_GET(self):
        request = urlsplit(self.path)
        if not request.path.startswith("/gmail/"):
            return super().do_GET()
        action = request.path.removeprefix("/gmail/")
        params = parse_qs(request.query)
        response = {}
        if action == "phase":
            response = {"phase": gmail["phase"]}
        elif action in ("mode", "stats"):
            response = mail_control(action, params)
        elif action == "result":
            gmail["result"] = {key: value[0] for key, value in params.items()}
        elif action == "compose":
            if params:
                gmail["compose"] = {key: value[0] for key, value in params.items()}
            else:
                response = gmail["compose"] or {}
        elif action == "clear-compose":
            gmail["compose"] = None
        elif action == "log":
            print(params["line"][0], flush=True)
        else:
            self.send_error(404)
            return
        body = json.dumps(response).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, template, *args):
        if not self.path.startswith("/gmail/"):
            super().log_message(template, *args)


server = ThreadingHTTPServer(("127.0.0.1", port), partial(QaServer, directory=public))
server.socket = tls_context(run_dir, "tls").wrap_socket(server.socket, server_side=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
model = ThreadingHTTPServer(("127.0.0.1", 48733), ModelFixture)
threading.Thread(target=model.serve_forever, daemon=True).start()

def app_version():
    with (installed / "Contents/Info.plist").open("rb") as f:
        return plistlib.load(f)["CFBundleShortVersionString"]


def test_installed_gmail(executable, db):
    app_environment = dict(environment, HTTP_PROXY="http://127.0.0.1:1", NO_PROXY="")
    app_environment.pop("http_proxy", None)
    app_environment.pop("no_proxy", None)
    with hosted_mail(run_dir):
        for phase in ("add", "restart"):
            gmail.update(phase=phase, result=None)
            app = subprocess.Popen([executable], env=app_environment)
            try:
                verdict = wait_for(lambda: gmail["result"], f"Installed Gmail {phase} did not report a result", 150)
                assert app.poll() is None, "Installed Waft exited before verification"
                assert verdict["phase"] == phase and "error" not in verdict, verdict
                print(f"Installed Gmail {phase} passed in process {app.pid}.", flush=True)
            finally:
                if app.poll() is None:
                    app.terminate()
                    app.wait(timeout=15)
            if phase == "add":
                with sqlite3.connect(db.resolve().as_uri() + "?mode=rw", uri=True) as con:
                    updated = con.execute(
                        "UPDATE attachments SET preview_data_url=NULL "
                        "WHERE message_id IN (SELECT id FROM messages WHERE subject='Waft CID fixture') "
                        "AND mime_type IN ('application/octet-stream','application/png') "
                        "AND preview_data_url IS NOT NULL"
                    ).rowcount
                    assert updated == 2, "Expected two previously downloaded previews to simulate the old cache"
                mail_control("stop-imap")
        with sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True) as con:
            saved = dict(con.execute("SELECT email, server_config_json FROM accounts WHERE provider='gmail'"))
        configs = {name: (config["smtpPort"], config["smtpTls"]) for name, raw in saved.items()
                   for config in [json.loads(raw)]}
        assert configs == {"waft-primary@example.test": (587, "starttls"), "waft-fallback@example.test": (465, "tls")}, configs


try:
    if mac:
        assert app_version() == "0.3.13"
        db = Path.home() / "Library/Application Support/app.waftmail.desktop/waftmail.sqlite"
        assert not db.exists()
        run("xcrun", "swiftc", scripts / "qa-mac-restart.swift", "-o", run_dir / "press")
        old = subprocess.Popen([installed / "Contents/MacOS/Waft"], env=environment)
        try:
            for _ in range(60):
                assert old.poll() is None
                if db.exists():
                    try:
                        with sqlite3.connect(db) as con:
                            if (con.execute("select count(*) from messages").fetchone()[0] > 5 and
                                con.execute("select 1 from kv_settings where key='app_settings'").fetchone()):
                                break
                    except sqlite3.OperationalError:
                        pass
                time.sleep(1)
            run(sys.executable, scripts / "qa-storage.py", "before", db)
            run(run_dir / "press", str(old.pid))
            for _ in range(75):
                pid = subprocess.run(["pgrep", "-nx", "Waft"], capture_output=True, text=True)
                try:
                    version = app_version()
                except FileNotFoundError:
                    version = None
                if version == "0.3.14" and old.poll() is not None and pid.returncode == 0:
                    new_pid = int(pid.stdout)
                    assert new_pid != old.pid
                    time.sleep(3)
                    os.kill(new_pid, 0)
                    run("codesign", "--verify", "--deep", "--strict", installed)
                    run(sys.executable, scripts / "qa-storage.py", "after", db)
                    os.kill(new_pid, signal.SIGTERM)
                    wait_for(lambda: subprocess.run(["pgrep", "-nx", "Waft"], capture_output=True).returncode != 0,
                             "Updated instance did not exit before Gmail acceptance", 15)
                    break
                time.sleep(1)
            else:
                raise RuntimeError("The installed Mac did not relaunch the test-signed update")
        finally:
            if old.poll() is None:
                old.terminate()
    else:
        environment["WAFT_STAGE_OLD_INSTALLER"] = str(old_exe)
        run("pwsh", "-NoProfile", "-File", scripts / "qa-upgrade.ps1")
    print(f"{target}: installed 0.3.13 verified its test-signed update over local HTTPS, "
          "installed 0.3.14, and retained the isolated mailbox.", flush=True)
    if mac:
        executable = installed / "Contents/MacOS/Waft"
    else:
        subprocess.run(["taskkill", "/IM", "Waft.exe", "/F"], check=False)
        executable = Path(os.environ["LOCALAPPDATA"]) / "Waft/Waft.exe"
        db = Path(os.environ["APPDATA"]) / "app.waftmail.desktop/waftmail.sqlite"
    test_installed_gmail(executable, db)
finally:
    model.shutdown()
    model.server_close()
    server.shutdown()
    server.server_close()
    if mac:
        run("sudo", "security", "delete-certificate", "-Z", root_thumbprint, "/Library/Keychains/System.keychain")
    else:
        run("certutil", "-delstore", "Root", root_thumbprint)
