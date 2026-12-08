// Runs only in the candidate package built by the isolated acceptance workflow.
const origin = "https://localhost:48731";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const testPassword = "fixture";
const primaryEmail = "waft-primary@example.test";
const fallbackEmail = "waft-fallback@example.test";
const modelAddress = "http://127.0.0.1:48733/v1";
const signature = "Synthetic Waft reply signature";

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
  assert((await qa("stats")).connections.join() === "465", "TCP refusal did not use only 465");
  await qa("mode", { mode: "primary-incomplete" });
  await clickConnect();
  ports(await savedAccount(fallbackEmail, "Gmail fallback verification"), 465, "tls");
  await waitFor(() => !dialog(), "Fallback setup did not close after saving");
  assert((await qa("stats")).connections.join() === "587,465", "Incomplete greeting did not retry 465 exactly once");
  await qa("log", { line: "Test connections handled a TCP refusal. Connect handled an incomplete 587 greeting and saved the verified implicit TLS port 465." });
}

async function sendAfterRestart() {
  assert((await invoke("get_ai_config")).baseUrl === modelAddress, "Assistant lost its stored loopback URL");
  assert((await invoke("get_decision_config")).baseUrl === modelAddress, "Decision model lost its stored loopback URL");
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

async function inspectCompose(label) {
  try {
    const draft = await waitFor(() => invoke("compose_window_draft"), "Compose draft was not handed to its window");
    const editor = await waitFor(() => document.querySelector(".ProseMirror"), "Compose editor did not render");
    await qa("compose", { mode: draft.mode, accountId: draft.accountId, to: draft.to.join(","), text: editor.innerText });
  } catch (error) {
    await qa("compose", { error: String(error) });
  } finally {
    await invoke("plugin:window|destroy", { label });
  }
}

async function verifyReplySignatures(sender) {
  for (const mode of ["reply", "replyAll"]) {
    await qa("clear-compose");
    const reader = document.querySelector('[data-tour="reader"]');
    assert(reader, "The synthetic message did not open");
    if (mode === "reply") {
      const reply = [...reader.querySelectorAll("button:has(.lucide-reply)")].find((item) => item.getClientRects().length && !item.disabled);
      assert(reply, "No visible reply control");
      reply.click();
    } else {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "R", shiftKey: true, bubbles: true }));
    }
    const compose = await waitFor(async () => {
      const result = await qa("compose");
      return (result.mode || result.error) && result;
    }, "No installed compose window reported for " + mode);
    assert(!compose.error && compose.mode === mode, JSON.stringify(compose));
    assert(compose.accountId === sender.id && compose.to === "sender@example.test", "Wrong reply account or recipient");
    assert(compose.text.split(signature).length === 2, "Expected one signature in the native compose editor");
    await delay(200);
  }
  await qa("log", { line: "Reply and Reply All opened native compose windows with the source mailbox, sender recipient, and one signature." });
}

async function changeField(input, value) {
  input.focus();
  type(input, value);
  await delay(80);
  input.blur();
}

async function verifyModelSettings() {
  const seedAddress = modelAddress + "/seed";
  await invoke("save_ai_config", { req: {
    ...(await invoke("get_ai_config")), enabled: false, providerPreset: "custom",
    baseUrl: seedAddress, model: "fixture-assistant", apiKey: null,
  } });
  await invoke("save_decision_config", { req: {
    ...(await invoke("get_decision_config")), enabled: false, provider: "custom",
    baseUrl: seedAddress, model: "fixture-decision", protocol: "chat", apiKey: null,
  } });
  const settingsButton = await waitFor(() => [...document.querySelectorAll("button:has(.lucide-settings)")]
    .find((item) => item.getClientRects().length), "Settings button");
  settingsButton.click();
  const settings = await waitFor(() => document.querySelector('[role="dialog"]'), "Settings dialog");
  (await waitFor(() => button(settings, /^(AI 与安全|AI & Security)$/i), "AI & Security section")).click();

  for (const [field, command, model] of [
    ["assistant-api-address", "get_ai_config", "fixture-assistant"],
    ["decision-address", "get_decision_config", "fixture-decision"],
  ]) {
    if (field === "decision-address") {
      (await waitFor(() => button(settings, /^(决策模型|Decision model)$/i), "Decision model tab")).click();
    }
    const input = await waitFor(() => {
      const el = settings.querySelector("#" + field);
      return el?.value === seedAddress && el;
    }, "Loaded model address for " + field);
    assert(document.getElementById(input.getAttribute("aria-describedby"))?.textContent.includes("http://localhost:11434/v1"),
      "The local HTTP example was not visible for " + field);
    await changeField(input, "http://192.168.1.20:48733/v1");
    await waitFor(() => [...document.querySelectorAll("[data-sonner-toast]")].some((toast) => toast.innerText.includes("HTTPS")),
      "A remote HTTP address needed an HTTPS diagnostic");
    assert((await invoke(command)).baseUrl === seedAddress, "A rejected HTTP address replaced the saved address");
    await changeField(input, modelAddress);
    await waitFor(async () => (await invoke(command)).baseUrl === modelAddress, "Loopback HTTP setting did not save");
    (await waitFor(() => button(settings, /^(测试连接|Test connection)$/i), "Model Test connection button")).click();
    await waitFor(() => [...settings.querySelectorAll("span")].some((span) =>
      /^(连接成功|connected)/i.test(span.innerText.trim()) && span.innerText.includes(model)),
      "The native model connection probe did not succeed for " + field);
  }
  await qa("log", { line: "Both model settings showed the loopback example, rejected LAN HTTP without saving, and saved and tested a local HTTP model." });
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

async function verifyReaderMenus() {
  const more = await waitFor(() => document.querySelector(
    '[data-tour="reader"] button:is([aria-label="More actions"],[aria-label="更多操作"])'), "Reader more actions");
  const menus = () => [...document.querySelectorAll('[role="menu"][data-state="open"]')];
  const move = () => menus()[0]?.querySelector('[role="menuitem"][aria-haspopup="menu"]');
  const key = (target, value) => target.dispatchEvent(new KeyboardEvent("keydown", {
    key: value, bubbles: true, cancelable: true,
  }));
  const openFromKeyboard = () => key(more, "Enter");
  const pointerDown = (target) => target.dispatchEvent(new PointerEvent("pointerdown", {
    pointerType: "mouse", button: 0, bubbles: true, cancelable: true,
  }));
  const close = async () => {
    key(document.activeElement, "Escape");
    await waitFor(() => menus().length === 0, "Escape did not close the reader menu");
  };

  const root = document.documentElement;
  const wasDark = root.classList.contains("dark");
  try {
    for (const theme of ["light", "dark"]) {
      root.classList.toggle("dark", theme === "dark");
      pointerDown(more);
      const item = await waitFor(move, "Move item in the reader menu");
      pointerDown(item);
      item.click();
      await waitFor(() => menus().length === 2 && item.hasAttribute("data-highlighted") &&
        item.getAttribute("aria-expanded") === "true", "Move submenu was not open and highlighted in " + theme);
      const reference = document.createElement("span");
      reference.style.cssText = "display:none;background:var(--waftmail-surface-elevated);color:var(--waftmail-ink)";
      document.body.append(reference);
      const surface = getComputedStyle(reference).backgroundColor;
      const ink = getComputedStyle(reference).color;
      reference.remove();
      const surfaces = menus().map((menu) => getComputedStyle(menu).backgroundColor);
      assert(surfaces.every((value) => value === surface), theme + " reader menu surfaces: " + surfaces);
      assert(getComputedStyle(item).color === ink, theme + " open Move text uses the wrong color");
      await qa("log", { line: "Installed reader menus " + theme + ": parent and submenu have solid " +
        surface + "; the highlighted open Move item uses " + ink + "." });
      await close();
    }
    openFromKeyboard();
    const item = await waitFor(move, "Move item opened from the keyboard");
    item.focus();
    key(item, "ArrowRight");
    await waitFor(() => menus().length === 2 && menus()[1].contains(document.activeElement),
      "ArrowRight did not move keyboard focus into the submenu");
    key(document.activeElement, "ArrowLeft");
    await waitFor(() => menus().length === 1 && document.activeElement === item,
      "ArrowLeft did not return keyboard focus to Move");
    await close();
    await qa("log", { line: "Installed reader keyboard opens the submenu, returns focus with ArrowLeft and dismisses with Escape." });
  } finally {
    root.classList.toggle("dark", wasDark);
  }
}

async function main() {
  let phase;
  try {
    phase = await waitFor(async () => {
      const { phase: current } = await qa("phase");
      return current !== "wait" && current;
    }, "Fixture controller did not start the installed test", 120_000);
    await waitFor(() => typeof window.__TAURI_INTERNALS__?.invoke === "function", "Native IPC is unavailable");
    assert(await invoke("plugin:app|version") === "0.3.14", "Wrong running candidate version");
    if (phase === "add") {
      await add();
      const sender = await account(fallbackEmail);
      await invoke("update_account_profile", {
        accountId: sender.id, displayName: sender.displayName, color: sender.color, signature,
      });
      await verifyInlineImages(false);
      await verifyReaderMenus();
      await verifyReplySignatures(sender);
      await verifyModelSettings();
    } else if (phase === "restart") {
      await sendAfterRestart();
      await verifyInlineImages(true);
    } else throw new Error("Unexpected phase " + phase);
    await qa("result", { phase });
  } catch (error) {
    await qa("result", { phase: phase || "startup", error: String(error) });
  }
}

const currentWindow = window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
if (currentWindow?.startsWith("compose-")) void inspectCompose(currentWindow);
else void main();
