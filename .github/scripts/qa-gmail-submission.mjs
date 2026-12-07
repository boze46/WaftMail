// Runs only in the candidate package built by the isolated acceptance workflow.
const origin = "https://localhost:48731";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const testPassword = "fixture";
const primaryEmail = "waft-primary@example.test";
const fallbackEmail = "waft-fallback@example.test";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function qa(action, params = {}) {
  const response = await fetch(origin + "/gmail/" + action + "?" + new URLSearchParams(params), {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Fixture controller returned HTTP " + response.status);
  return response.json();
}

async function waitFor(get, description, timeout = 30_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await get();
    if (value) return value;
    await delay(100);
  }
  throw new Error(description);
}

const invoke = (command, args = {}) => window.__TAURI_INTERNALS__.invoke(command, args);
const dialog = () => document.querySelector('[role="dialog"]:has(#waft-account-password)');
const emailInput = () => document.querySelector("#waft-account-email");
const account = async (email) => (await invoke("list_accounts")).find((item) => item.email === email);
const button = (root, pattern) => [...(root?.querySelectorAll("button:not(:disabled)") ?? [])]
  .find((candidate) => pattern.test(candidate.innerText.trim()));

function type(input, value) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function openGmail(email) {
  const sidebar = await waitFor(() => document.querySelector('[data-tour="add-account"]'), "Add account button");
  sidebar.click();
  const gmail = await waitFor(() => button(document.querySelector('[role="dialog"]'), /^Gmail\b/), "Gmail provider");
  gmail.click();
  type(await waitFor(emailInput, "Gmail email field"), email);
  type(document.querySelector("#waft-account-password"), testPassword);
}

async function clickConnect() {
  const connect = await waitFor(() => button(dialog(), /^(连接|Connect)$/), "Gmail Connect button");
  connect.click();
}

function setupError() {
  return dialog()?.querySelector(".lucide-circle-alert, .lucide-alert-circle")?.nextElementSibling?.textContent;
}

async function savedAccount(email, verification) {
  return waitFor(() => {
    const failed = setupError();
    if (failed) throw new Error(verification + ": " + failed);
    return account(email);
  }, verification + " did not save the account");
}

function ports(saved, port, tls) {
  const config = saved?.serverConfig;
  assert(saved?.provider === "gmail" && saved?.authMethod === "password", "Wrong saved account type");
  assert(config?.imapHost === "imap.gmail.com" && config.imapPort === 993 &&
    config.smtpHost === "smtp.gmail.com" && config.smtpPort === port && config.smtpTls === tls,
  "Wrong saved settings: " + JSON.stringify(config));
}

async function rejected(mode, wantedError, wantedPorts) {
  const email = "waft-" + mode + "@example.test";
  await qa("mode", { mode });
  await openGmail(email);
  await clickConnect();
  const notice = await waitFor(setupError, "Expected a visible SMTP error for " + mode);
  assert(wantedError.test(notice), "Wrong error for " + mode + ": " + notice);
  assert(!(await account(email)), "Saved an account after failed SMTP verification");
  const { connections } = await qa("stats");
  assert(JSON.stringify(connections) === JSON.stringify(wantedPorts), "Unexpected SMTP attempts: " + connections);
  dialog().querySelector("button:has(.lucide-x)").click();
  await waitFor(() => !dialog(), "Gmail dialog did not close");
  await qa("log", { line: mode + " rejected as expected: " + notice });
}

async function add() {
  await qa("mode", { mode: "primary" });
  await openGmail(primaryEmail);
  await clickConnect();
  ports(await savedAccount(primaryEmail, "Gmail 587 verification"), 587, "starttls");
  await waitFor(() => !dialog(), "587 setup did not close after saving");
  assert((await qa("stats")).connections.join() === "587", "Unexpected 465 attempt with healthy 587");
  await qa("log", { line: "Gmail added through the dialog on 587 with mandatory STARTTLS; 465 untouched." });

  await rejected("primary-reject", /535/, [587]);
  await rejected("primary-certificate", /cert|证书|憑證/i, [587]);
  await rejected("fallback-reject", /:587.*:465.*535/s, [465]);
  await rejected("both-down", /:587.*:465/s, []);

  await qa("mode", { mode: "fallback" });
  await openGmail(fallbackEmail);
  const test = await waitFor(() => button(dialog(), /^(测试收发连接|Test connections)/), "Test connections button");
  test.click();
  const checked = await waitFor(
    () => {
      const failed = setupError();
      if (failed) throw new Error("Fallback precheck: " + failed);
      return dialog()?.querySelector(".lucide-circle-check, .lucide-circle-check-big, .lucide-check-circle")?.nextElementSibling?.textContent;
    },
    "Fallback connection precheck failed",
  );
  assert(/smtp\.gmail\.com:\s*465/.test(checked), "Precheck didn't verify the alternative port: " + checked);
  assert(!(await account(fallbackEmail)), "Precheck saved the account");
  await clickConnect();
  ports(await savedAccount(fallbackEmail, "Gmail fallback verification"), 465, "tls");
  await waitFor(() => !dialog(), "Fallback setup did not close after saving");
  assert((await qa("stats")).connections.join() === "465,465", "Expected one 465 verification for each action");
  await qa("log", { line: "587 refused TCP. Both Test connections and Connect verified 465 with implicit TLS. Connect saved it." });
}

async function sendAfterRestart() {
  const sender = await account(fallbackEmail);
  ports(sender, 465, "tls");
  ports(await account(primaryEmail), 587, "starttls");
  await qa("mode", { mode: "fallback" });
  const result = await invoke("send_message", {
    req: {
      accountId: sender.id, to: ["waft-recipient@example.test"], cc: [], bcc: [],
      subject: "Waft SMTP fixture after restart", textBody: "Synthetic delivery", htmlBody: "", attachments: [],
    },
  });
  assert(result.outcome === "sent", "Native send failed: " + JSON.stringify(result));
  const stats = await qa("stats");
  assert(stats.connections.join() === "465" && stats.deliveries === 1, "Unexpected delivery: " + JSON.stringify(stats));
  await qa("log", { line: "After process restart, reloaded saved 465 and delivered one synthetic message through TLS." });
}

async function verifyInlineImages(cached) {
  const sender = await account(fallbackEmail);
  if (!cached) await invoke("sync_account", { accountId: sender.id });
  const match = await waitFor(async () => {
    const rows = await invoke("search_messages", {
      req: { query: "Waft CID fixture", accountId: sender.id, onlyUnread: false, hasAttachment: false },
    });
    return rows.find((row) => row.subject === "Waft CID fixture");
  }, "Could not find the synthetic IMAP message");
  const detail = await invoke("get_thread_detail", { threadId: match.threadId });
  const message = detail.messages.find((item) => item.id === match.messageId);
  const body = await invoke("get_message_body", { messageId: message.id, bodyVersion: message.bodyVersion });
  assert(Object.keys(body.inlinePreviews).length === 3,
    "Expected three inline previews, received " + Object.keys(body.inlinePreviews).length);

  const row = await waitFor(() => [...document.querySelectorAll("[data-thread-id]")]
    .find((item) => item.dataset.threadId === match.threadId), "IMAP fixture did not appear in the inbox");
  row.click();
  await waitFor(() => [...document.querySelectorAll("iframe")].some((frame) => {
    const doc = frame.contentDocument;
    return ["standard", "opaque", "alias"].every((name) => {
      const image = doc?.getElementById("cid-" + name);
      return image?.complete && image.naturalWidth === 1 && image.src.startsWith("data:image/png;");
    }) && !doc.getElementById("cid-fake")?.src.startsWith("data:");
  }), "The installed reader did not render all three supported CID images");
  await qa("log", { line: cached
    ? "With IMAP offline, the reader rendered both previously cached mislabeled PNGs. The non-image remained unrendered."
    : "The installed reader rendered standard, octet-stream, and application/png inline PNGs synced over IMAP." });
}

async function main() {
  let phase;
  try {
    phase = await waitFor(async () => {
      const { phase: current } = await qa("phase");
      return current !== "wait" && current;
    }, "Fixture controller did not start the installed test", 120_000);
    await waitFor(() => typeof window.__TAURI_INTERNALS__?.invoke === "function", "Native IPC is unavailable");
    assert(await invoke("plugin:app|version") === "0.3.12", "Wrong running candidate version");
    if (phase === "add") {
      await add();
      await verifyInlineImages(false);
    } else if (phase === "restart") {
      await sendAfterRestart();
      await verifyInlineImages(true);
    } else throw new Error("Unexpected phase " + phase);
    await qa("result", { phase });
  } catch (error) {
    await qa("result", { phase: phase || "startup", error: String(error) });
  }
}

void main();
