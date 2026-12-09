import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [port, directory] = process.argv.slice(2);
const evidence = join(directory, "evidence");
const failure = "IMAP 已通过，但 SMTP NOOP 测试未通过";
const control = "control@example.test";
const blocked = "blocked@example.test";

async function waitFor(read, description, seconds = 25) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await delay(125);
  }
  throw new Error(description);
}

const page = await waitFor(async () => {
  try {
    const response = await fetch("http://127.0.0.1:" + port + "/json/list");
    return (await response.json()).find((target) =>
      target.type === "page" && /^(?:https?:\/\/tauri\.localhost(?:\/|$)|tauri:)/.test(target.url));
  } catch {
    return null;
  }
}, "Could not locate the installed Waft WebView", 75);

const socket = new WebSocket(page.webSocketDebuggerUrl);
const watchdog = setTimeout(() => { throw new Error("The Waft WebView test timed out"); }, 200_000);
try {
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let serial = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const reply = JSON.parse(data);
    if (!pending.has(reply.id)) return;
    const { resolve, reject } = pending.get(reply.id);
    pending.delete(reply.id);
    if (reply.error) reject(new Error(reply.error.message));
    else resolve(reply.result);
  });
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value;
  };
  const app = (fn, ...args) => evaluate("(" + fn.toString() + ")(..." + JSON.stringify(args) + ")");
  const invoke = (command, args = {}) => app((command, args) => window.__TAURI_INTERNALS__.invoke(command, args), command, args);
  const findAccount = async (email) => (await invoke("list_accounts")).find((account) => account.email === email);
  const mode = (name) => writeFileSync(join(directory, "mode"), name);
  const trace = () => readFileSync(join(evidence, "smtp-imap.txt"), "utf-8").split(/\r?\n/).filter(Boolean);
  const screenshot = async (name) => {
    await delay(350);
    const { data } = await cdp("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(evidence, name + ".png"), Buffer.from(data, "base64"));
  };

  await waitFor(() => app(() => !!window.__TAURI_INTERNALS__?.invoke), "Wait for native IPC");
  assert.equal(await invoke("plugin:app|version"), "0.3.14");
  await app(() => {
    localStorage.setItem("waftmail.firstRun.intro", "1");
    localStorage.setItem("waftmail.firstRun.tour", "1");
    return true;
  });
  await invoke("save_settings", {
    settings: { ...await invoke("get_settings"), language: "zh-CN", theme: "light", newMailNotifications: false },
  });
  await cdp("Page.reload");
  await waitFor(() => app(() => !!document.querySelector('[data-tour="add-account"]')), "Wait for account settings");

  const click = (pattern) => waitFor(() => app((pattern) => {
    const buttons = document.querySelectorAll('[role="dialog"] button:not(:disabled)');
    const button = [...buttons].find((item) => new RegExp(pattern).test(item.innerText.trim()));
    if (!button) return false;
    button.click();
    return true;
  }, pattern), "Find the enabled button " + pattern);
  const notice = (expected) => waitFor(() => app((expected) => {
    const text = [...document.querySelectorAll('[role="dialog"] span')].map((item) => item.innerText);
    return text.find((item) => new RegExp(expected).test(item));
  }, expected), "Wait for the connection result");

  async function openCustom(email) {
    await app(() => document.querySelector('[data-tour="add-account"]').click());
    await click("自定义邮箱");
    await waitFor(() => app(() => !!document.querySelector("#waft-incoming-host")), "Open custom server fields");
    const settings = await app((email) => {
      const put = (input, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const smtpPort = document.querySelector("#waft-smtp-port");
      const smtpSecurity = smtpPort.parentElement.nextElementSibling.querySelector("select");
      put(document.getElementById("waft-account-email"), email);
      put(document.getElementById("waft-account-password"), "fixture");
      put(document.getElementById("waft-incoming-host"), "localhost");
      const host = smtpPort.parentElement.previousElementSibling.querySelector("input");
      put(host, "localhost");
      return [
        document.querySelector("#waft-incoming-protocol").value,
        document.querySelector("#waft-imap-port").value,
        document.querySelector("#waft-incoming-security").value,
        smtpPort.value, smtpSecurity.value,
      ];
    }, email);
    assert.deepEqual(settings, ["imap", "993", "tls", "465", "tls"]);
  }

  await openCustom(control);
  await click("^测试收发连接");
  const success = await notice('^收发验证均通过');
  assert.match(success, /收发验证均通过.*SMTP localhost:465/);
  assert.ok(trace().some((line) => line === "SMTP normal NOOP 250"));
  console.log("CONTROL:", success);
  await click("^添加邮箱$");
  const saved = await waitFor(() => findAccount(control), "Save the healthy synthetic account");
  assert.equal(saved.serverConfig.smtpPort, 465);
  assert.equal(saved.serverConfig.smtpTls, "tls");
  await waitFor(() => app(() => !document.querySelector('[role="dialog"]:has(#waft-account-email)')), "Close the saved mailbox dialog");

  await openCustom(blocked);
  mode("reject-noop");
  const before = trace().length;
  await click("^测试收发连接");
  assert.equal(await notice('^' + failure + '$'), failure);
  await screenshot("noop-rejected");
  await click("^添加邮箱$");
  await waitFor(() => trace().slice(before).filter((line) => line === "SMTP reject-noop NOOP 502").length === 2, "Wait for the Add action to test SMTP again");
  assert.equal(await notice('^' + failure + '$'), failure);
  assert.equal(await findAccount(blocked), undefined);
  const failedTrace = trace().slice(before);
  assert.equal(failedTrace.filter((line) => line === "SMTP reject-noop AUTH 235").length, 2);
  assert.equal(failedTrace.filter((line) => line === "SMTP reject-noop NOOP 502").length, 2);
  console.log("REPRODUCED on both Test connections and Add mailbox:", failure);
  console.log("The synthetic mailbox was not saved after SMTP AUTH 235 and NOOP 502.");

  mode("reject-auth");
  const failedAuthStart = trace().length;
  await click("^测试收发连接");
  const authFailure = await notice('^IMAP 已通过，但 .*535');
  assert.match(authFailure, /535/);
  assert.notEqual(authFailure, failure);
  assert.ok(trace().slice(failedAuthStart).includes("SMTP reject-auth AUTH 535"));
  assert.ok(!trace().slice(failedAuthStart).some((line) => line.startsWith("SMTP reject-auth NOOP")));
  console.log("AUTH CONTROL:", authFailure);

  mode("reject-noop");
  const deliveryStart = trace().length;
  const result = await invoke("send_message", { req: {
    accountId: saved.id, to: ["recipient@example.test"], cc: [], bcc: [],
    subject: "Issue 68 synthetic delivery", textBody: "Fixture data", htmlBody: "", attachments: [],
  } });
  assert.equal(result.outcome, "sent", JSON.stringify(result));
  const sentTrace = trace().slice(deliveryStart).filter((line) => line.startsWith("SMTP"));
  assert.ok(sentTrace.includes("SMTP reject-noop AUTH 235"));
  assert.ok(sentTrace.includes("SMTP reject-noop MAIL 250"));
  assert.ok(sentTrace.includes("SMTP reject-noop RCPT 250"));
  assert.ok(sentTrace.includes("SMTP reject-noop DATA 250"));
  assert.ok(!sentTrace.some((line) => line.includes(" NOOP ")));
  console.log("DELIVERY CONTROL: Waft sent one synthetic message on the same NOOP-rejecting server from the existing account.");
} finally {
  clearTimeout(watchdog);
  socket.close();
}
