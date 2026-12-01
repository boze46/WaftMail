import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const [port, theme, widthArg, screenshot] = process.argv.slice(2);
const width = Number(widthArg);
const palette = JSON.parse(readFileSync(new URL("../../src/lib/windowsPalette.json", import.meta.url), "utf8"));
const surface = "rgb(" + palette[theme].surface.join(", ") + ")";

async function waitFor(read, accept, description) {
  const deadline = Date.now() + 15_000;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await read();
      if (accept(last)) return last;
    } catch (error) {
      last = String(error);
    }
    await delay(150);
  }
  throw new Error(description + ": " + JSON.stringify(last));
}

// The installer smoke test starts only the synthetic app with a loopback debug port.
const page = await waitFor(async () => {
  const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  return targets.find((target) =>
    target.type === "page" && /^(?:https?:\/\/tauri\.localhost(?:\/|$)|tauri:)/.test(target.url));
}, (target) => Boolean(target?.webSocketDebuggerUrl), "Find the installed Waft main WebView");

const socket = new WebSocket(page.webSocketDebuggerUrl);
let serial = 0;
const pending = new Map();
const watchdog = setTimeout(() => {
  console.error("The installed WebView stopped responding.");
  process.exit(1);
}, 60_000);
try {
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", () => reject(new Error("Cannot connect to the Waft WebView")), { once: true });
  });
  socket.addEventListener("message", ({ data }) => {
    const response = JSON.parse(data);
    const callback = pending.get(response.id);
    if (!callback) return;
    pending.delete(response.id);
    if (response.error) callback.reject(new Error(response.error.message));
    else callback.resolve(response.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };

  // Set the theme through the same command used by Settings, then load the normal inbox.
  await waitFor(() => evaluate("(async () => {"
    + "const settings = await window.__TAURI_INTERNALS__.invoke('get_settings');"
    + "await window.__TAURI_INTERNALS__.invoke('save_settings', {settings: {...settings, theme: " + JSON.stringify(theme) + "}});"
    + "localStorage.setItem('waftmail.firstRun.intro','1');"
    + "localStorage.setItem('waftmail.firstRun.tour','1');"
    + "localStorage.setItem('waftmail.theme'," + JSON.stringify(theme) + ");"
    + "return true; })()"), Boolean, "Apply the saved " + theme + " theme");
  await send("Page.reload");
  await send("Emulation.setDeviceMetricsOverride", {
    width, height: width < 860 ? 560 : 820, deviceScaleFactor: 1, mobile: false,
  });

  await waitFor(() => evaluate(
    "Boolean(document.querySelector('[data-tour=\"list\"] [role=\"button\"]'))",
  ), Boolean, "Wait for the synthetic inbox");

  const inspect = String.raw`(() => {
    const pane = (name) => document.querySelector("[data-tour=" + name + "]");
    const background = (element) => {
      for (let current = element; current; current = current.parentElement) {
        const color = getComputedStyle(current).backgroundColor;
        if (color !== "rgba(0, 0, 0, 0)") return color;
      }
      return "transparent";
    };
    const names = ["sidebar", "list", "reader"].filter((name) => pane(name));
    const colors = [document.documentElement, document.body, document.getElementById("root")].map(background);
    for (const name of names) {
      colors.push(background(pane(name)));
      colors.push(background(pane(name).querySelector("[data-tauri-drag-region]")));
    }
    return {
      names, colors, width: innerWidth,
      opened: Boolean(pane("reader")?.querySelector("article")),
      dark: document.documentElement.classList.contains("dark"),
      platform: document.documentElement.dataset.windowPlatform,
    };
  })()`;
  const assertAppearance = (actual) => {
    assert.equal(actual.platform, "windows");
    assert.equal(actual.dark, theme === "dark");
    assert.equal(actual.width, width);
    assert.ok(actual.colors.every((color) => color === surface), JSON.stringify(actual));
  };
  assertAppearance(await evaluate(inspect));

  // Use the real inbox row to open a mail, including the narrow reader route.
  await evaluate("document.querySelector('[data-tour=\"list\"] [role=\"button\"]').click(); true");
  const opened = await waitFor(() => evaluate(inspect), (state) =>
    state.opened && (width >= 860 || !state.names.includes("list")),
  "Open the selected mail");
  assertAppearance(opened);
  const result = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(screenshot, Buffer.from(result.data, "base64"));
  console.log("Installed WebView: " + theme + " at " + width + "px, opaque canvas, sidebar and toolbars, " + surface);
} finally {
  clearTimeout(watchdog);
  socket.close();
}
