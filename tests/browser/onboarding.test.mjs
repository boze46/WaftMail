import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { availableEngines, buildTestBundle } from "./engines.mjs";

function installDesktop(profile) {
  document.body.innerHTML = '<div id="root"></div>';
  const storage = new Map([["waftmail.ui-language", "zh-CN"]]);
  if (profile === "legacy") storage.set("waftmail.firstRun.tour", "1");
  Object.defineProperty(window, "localStorage", { value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  }});
  const real = profile === "real";
  let sample = !real;
  const account = { id: "fixture", provider: real ? "customImap" : "demo", authMethod: real ? "password" : "demo",
    email: "reader@example.test", displayName: "Fixture Mail", color: "#2377aa", capabilities: {}, serverConfig: {} };
  const thread = { id: "fixture-thread", accountId: account.id, subject: "Fixture letter", lastDate: 1,
    participants: [{ name: "Lee", email: "lee@example.test" }], snippet: "Sample text", messageCount: 1, labels: [] };
  window.sampleCalls = [];
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 1,
    unregisterCallback() {},
    async invoke(command, args) {
      switch (command) {
        case "sync_onboarding_samples":
          window.sampleCalls.push(args.tourFinished);
          if (args.tourFinished) sample = false;
          return sample;
        case "list_accounts": return sample || real ? [account] : [];
        case "list_threads": return sample || real ? [thread] : [];
        case "get_thread_detail": return { summary: thread, messages: [] };
        case "get_settings": return { language: "zh-CN", theme: "light", listDensity: "card" };
        case "list_folders":
        case "list_provider_presets": return [];
        case "plugin:event|listen": return 1;
        default: return null;
      }
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
}

let bundle;
for (const engine of availableEngines()) {
  for (const scenario of ["add", "later", "skip", "legacy", "real"]) {
    test(engine.name + ": onboarding " + scenario, async (t) => {
      if (!engine.path) {
        if (process.env.WAFT_REQUIRE_BROWSER === "1") assert.fail(engine.missing);
        return t.skip(engine.missing);
      }
      const browser = await engine.launch();
      try {
        const page = await browser.openPage();
        const run = (expression) => page.evaluate(expression);
        const until = async (expression) => {
          for (let i = 0; i < 180; i++) {
            if (await run("Boolean(" + expression + ")")) return;
            await delay(35);
          }
          assert.fail(expression);
        };
        await run("(" + installDesktop.toString() + ")(" + JSON.stringify(scenario) + "); void 0");
        await run((await (bundle ??= buildTestBundle("../../src/main.tsx", "onboarding"))) + "\n;void 0");
        const intro = "document.querySelector('.waftmail-intro-enter')";
        const card = "document.querySelector('[data-tour-card]')";
        const modal = "document.querySelector('button[aria-label=关闭添加邮箱]')";
        const row = "document.querySelector('[data-thread-id=\"fixture-thread\"]')";
        const hasAccount = "document.querySelector('[data-tour=sidebar]').textContent.includes('Fixture Mail')";
        if (scenario === "legacy" || scenario === "real") {
          await until("document.querySelector('[data-tour=sidebar]') && window.sampleCalls.length");
          if (scenario === "real") await until(row + " && " + hasAccount);
          else await until("!" + row + " && !(" + hasAccount + ")");
          assert.equal(await run("!!(" + intro + " || " + card + " || " + modal + ")"), false);
          assert.deepEqual(await run("window.sampleCalls"), [scenario === "legacy"]);
          return;
        }
        await until(intro + "?.dataset.state === 'shown'");
        await run(intro + ".click()");
        await until("!" + intro + " && " + card + "?.textContent.includes('邮箱和文件夹都在左边') && " + row);
        assert.equal(await run("!!" + modal), false);
        if (scenario === "skip") {
          await run("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
        } else {
          const titles = ["邮件列在这里", "在这里读信、回信", "一封一封清空收件箱", "用键盘会更快", "登录你的邮箱"];
          for (const title of titles) {
            await run(card + ".querySelector('[data-tour-primary]').click()");
            await until(card + "?.textContent.includes(" + JSON.stringify(title) + ")");
            assert.equal(await run("!!" + modal), false);
          }
          await run(scenario === "add" ? card + ".querySelector('[data-tour-primary]').click()"
            : "[..." + card + ".querySelectorAll('button')].find(b=>b.textContent.includes('稍后再说')).click()");
        }
        if (scenario === "add") {
          await until("document.activeElement?.textContent === '添加邮箱账号'");
          assert.equal(await run("!!document.querySelector('[role=tooltip]')"), false);
          await run("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
        }
        await until("!" + card + " && !" + row + " && !(" + hasAccount + ")");
        assert.deepEqual(await run("window.sampleCalls"), [false, true]);
        assert.equal(await run("!!" + modal), false);
      } finally {
        await browser.close();
      }
    });
  }
}
