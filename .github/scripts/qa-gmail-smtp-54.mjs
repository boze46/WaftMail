import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const [port, portsFile] = process.argv.slice(2);
const { imap, smtp, unavailableHost } = JSON.parse(readFileSync(portsFile, "utf8"));
const deadline = Date.now() + 35_000;
let target;
while (!target && Date.now() < deadline) {
  try {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    target = pages.find((page) => page.type === "page" && /^https?:\/\/tauri\.localhost\//.test(page.url));
  } catch {
    // WebView2 isn't listening yet.
  }
  if (!target) await delay(250);
}
assert.ok(target?.webSocketDebuggerUrl, "Could not find the installed Waft WebView");

const socket = new WebSocket(target.webSocketDebuggerUrl);
const watchdog = setTimeout(() => {
  console.error("The installed app did not finish the connection checks.");
  process.exit(1);
}, 85_000);
try {
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let serial = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const result = JSON.parse(data);
    const resolve = pending.get(result.id);
    if (!resolve) return;
    pending.delete(result.id);
    resolve(result);
  });
  async function evaluate(expression) {
    const id = ++serial;
    const response = await new Promise((resolve) => {
      pending.set(id, resolve);
      socket.send(JSON.stringify({
        id, method: "Runtime.evaluate",
        params: {
          expression,
          awaitPromise: true, returnByValue: true,
        },
      }));
    });
    assert.equal(response.error, undefined);
    assert.equal(response.result.exceptionDetails, undefined, JSON.stringify(response.result.exceptionDetails));
    return response.result.result.value;
  }
  const invoke = (command, argumentsValue = {}) =>
    evaluate(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(argumentsValue)})`);

  let ready = false;
  const startupDeadline = Date.now() + 30_000;
  while (!ready && Date.now() < startupDeadline) {
    ready = await evaluate("typeof window.__TAURI_INTERNALS__?.invoke === 'function'");
    if (!ready) await delay(250);
  }
  assert.ok(ready, "The installed app's Tauri bridge did not finish initializing");
  const version = await invoke("plugin:app|version");
  assert.equal(version, process.env.WAFT_VERSION);
  const gmail = (await invoke("list_provider_presets")).find((preset) => preset.id === "gmail");
  assert.deepEqual([gmail.imapHost, gmail.imapPort, gmail.smtpHost, gmail.smtpPort, gmail.smtpTls],
    ["imap.gmail.com", 993, "smtp.gmail.com", 587, "starttls"]);
  const base = { imapHost: "localhost", imapPort: imap, imapTls: true, smtpTls: "starttls", needsImapId: false };
  const verify = (smtpHost, smtpPort) => invoke("test_imap_connection", {
    serverConfig: { ...base, smtpHost, smtpPort },
    email: "fixture@example.test",
    password: "fixture",
  });
  const healthy = await verify("localhost", smtp);
  console.log(`Waft v${version} healthy STARTTLS control:`, healthy.message);
  assert.equal(healthy.ok, true);
  const failed = await verify(unavailableHost, 587);
  console.log(`Waft v${version} synthetic TCP timeout:`, failed.message);
  assert.equal(failed.ok, false);
  assert.match(failed.message, /IMAP 已通过，但 SMTP 验证失败: Connection error: connection timed out/i);
} finally {
  clearTimeout(watchdog);
  socket.close();
}
