"""Run two installed Waft versions with one disposable updater key on a hosted test desktop."""
import base64
from functools import partial
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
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

workspace = Path(os.environ["GITHUB_WORKSPACE"])
assert os.environ["GITHUB_ACTIONS"] == "true"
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
for checkout, version in (("old", "0.3.10"), ("new", "0.3.11")):
    source = workspace / checkout
    assert json.loads((source / "package.json").read_text(encoding="utf8"))["version"] == version
    run(pnpm, "tauri", "build", "--debug", "--config", config_file,
        "--bundles", "app" if mac else "nsis", "--ci", "--", "--locked", cwd=source)
    if checkout == "old":
        if mac:
            installed.parent.mkdir()
            run("ditto", bundle / "macos/Waft.app", installed)
        else:
            shutil.copy2(bundle / "nsis/Waft_0.3.10_x64-setup.exe", old_exe)

asset = bundle / ("macos/Waft.app.tar.gz" if mac else "nsis/Waft_0.3.11_x64-setup.exe")
shutil.copy2(asset, public / asset.name)
signature = Path(str(asset) + ".sig").read_text().strip()
notes = (workspace / "new/docs/releases/v0.3.11.md").read_text(encoding="utf8")
notes = notes.partition("## What's new")[0].partition("## 更新内容")[2].strip()
manifest = {"version": "0.3.11", "notes": notes,
            "platforms": {target: {"url": f"{url}/{asset.name}", "signature": signature}}}
(public / "latest.json").write_text(json.dumps(manifest), encoding="utf8")

# Each runner trusts its own short-lived CA. The production updater and TLS checks are unchanged.
ca_config = run_dir / "ca.cnf"
ca_config.write_text("[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n"
                     "[dn]\nCN=Waft disposable QA CA\n[v3]\nbasicConstraints=critical,CA:TRUE\n"
                     "keyUsage=critical,keyCertSign,cRLSign\n")
extension = run_dir / "leaf.cnf"
extension.write_text("subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\n"
                     "extendedKeyUsage=serverAuth\nkeyUsage=digitalSignature,keyEncipherment\n")
run("openssl", "req", "-new", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2",
    "-config", ca_config, "-keyout", "root.key", "-out", "root.crt")
run("openssl", "req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost",
    "-keyout", "tls.key", "-out", "tls.csr")
run("openssl", "x509", "-req", "-in", "tls.csr", "-CA", "root.crt", "-CAkey", "root.key",
    "-CAcreateserial", "-days", "2", "-extfile", extension, "-out", "tls.crt")
if mac:
    run("sudo", "security", "add-trusted-cert", "-d", "-r", "trustRoot", "-k",
        "/Library/Keychains/System.keychain", run_dir / "root.crt")
else:
    # CurrentUser\Root can display an unattended consent dialog. This is a disposable hosted VM.
    print("Temporarily trusting the generated root in the isolated Windows machine store.", flush=True)
    root_thumbprint = hashlib.sha1(ssl.PEM_cert_to_DER_cert((run_dir / "root.crt").read_text())).hexdigest()
    subprocess.run(["certutil", "-f", "-addstore", "Root", run_dir / "root.crt"], check=True, timeout=45)
server = ThreadingHTTPServer(("127.0.0.1", port), partial(SimpleHTTPRequestHandler, directory=public))
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(run_dir / "tls.crt", run_dir / "tls.key")
server.socket = context.wrap_socket(server.socket, server_side=True)
threading.Thread(target=server.serve_forever, daemon=True).start()

def app_version():
    with (installed / "Contents/Info.plist").open("rb") as f:
        return plistlib.load(f)["CFBundleShortVersionString"]

try:
    if mac:
        assert app_version() == "0.3.10"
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
                if version == "0.3.11" and old.poll() is not None and pid.returncode == 0:
                    new_pid = int(pid.stdout)
                    assert new_pid != old.pid
                    time.sleep(3)
                    os.kill(new_pid, 0)
                    run("codesign", "--verify", "--deep", "--strict", installed)
                    run(sys.executable, scripts / "qa-storage.py", "after", db)
                    os.kill(new_pid, signal.SIGTERM)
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
    print(f"{target}: installed 0.3.10 verified its test-signed update over local HTTPS, "
          "installed 0.3.11, and retained the isolated mailbox.", flush=True)
finally:
    server.shutdown()
    server.server_close()
    if not mac:
        run("certutil", "-delstore", "Root", root_thumbprint)
