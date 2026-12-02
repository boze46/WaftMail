import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { availableEngines, buildTestBundle } from "./engines.mjs";

let bundle;
let startupBundle;
for (const engine of availableEngines()) {
  test(engine.name + ": reading, bulk selection and account list recovery", async (t) => {
    if (!engine.path) {
      if (process.env.WAFT_REQUIRE_BROWSER === "1") assert.fail(engine.missing);
      return t.skip(engine.missing);
    }
    const browser = await engine.launch();
    try {
      const page = await browser.openPage();
      const run = (expression) => page.evaluate(expression);
      const until = async (expression) => {
        for (let i = 0; i < 100; i++) {
          if (await run(expression)) return;
          await delay(30);
        }
        assert.fail(expression);
      };
      const row = (name) => `document.querySelector('[data-thread-id="${name}"] [role=button]')`;
      const avatar = (name) => `[...${row(name)}.querySelectorAll('span')].find(s => !s.children.length && s.textContent === '${name[0]}')`;
      const expect = (reader, ids) => until(`JSON.stringify(fixture.state()) === '${JSON.stringify([reader, ids])}'`);
      await run((await (bundle ??= buildTestBundle("mailbox.tsx", "fixture"))) + "\n;fixture.open(); void 0");
      await until(row("Cam") + " !== null");
      await run(avatar("Ari") + ".click()");
      await expect("Ari", []);
      await run(row("Bea") + ".dispatchEvent(new MouseEvent('click', {bubbles:true, metaKey:true}))");
      await expect("Ari", ["Bea"]);
      const check = row("Cam") + ".querySelector('button[aria-pressed=false]')";
      await until("!!" + check);
      await run(check + ".click()");
      await expect("Ari", ["Bea", "Cam"]);
      await run("document.querySelector('button[aria-label=取消]').click()");
      await expect("Ari", []);
      await run(avatar("Bea") + ".click()");
      await expect("Bea", []);
      await run(row("Cam") + ".dispatchEvent(new MouseEvent('click', {bubbles:true, shiftKey:true}))");
      await expect("Bea", ["Bea", "Cam"]);
      await run(row("Cam") + ".dispatchEvent(new KeyboardEvent('keydown', {bubbles:true, key:'Enter'}))");
      await expect("Cam", []);

      await run("fixture.openAccountSettings(); void 0");
      await until("document.querySelector('[role=status]')?.textContent.includes('正在加载')");
      await run("fixture.failAccountRead()");
      await until("document.querySelector('[role=alert]')?.textContent.includes('无法读取邮箱账号')");
      assert.equal(await run("document.body.textContent.includes('Waft · 0 个账号')"), false);
      await run("fixture.allowAccountRead(); document.querySelector('[role=alert] button').click()");
      await until("document.body.textContent.includes('work@example.test') && !document.querySelector('[role=alert]')");
      await run("fixture.failAccountRead()");
      await until("!!document.querySelector('[role=alert]')");
      assert.ok(await run("document.body.textContent.includes('work@example.test')"));
    } finally {
      await browser.close();
    }
  });

  test(engine.name + ": a missing database opens recovery before the welcome screen", async (t) => {
    if (!engine.path) {
      if (process.env.WAFT_REQUIRE_BROWSER === "1") assert.fail(engine.missing);
      return t.skip(engine.missing);
    }
    const browser = await engine.launch();
    try {
      const page = await browser.openPage();
      await page.evaluate(`
        document.body.innerHTML = '<div id="root"></div>';
        Object.defineProperty(window, 'localStorage', {value: {getItem: () => null, setItem: () => {}}});
        window.__TAURI_INTERNALS__ = {invoke: (command) => {
          if (command !== 'get_startup_issue') throw new Error(command);
          return new Promise(resolve => { window.finishLookup = resolve; });
        }};
        void 0;
      `);
      await page.evaluate((await (startupBundle ??= buildTestBundle("../../src/main.tsx", "startup"))) + "\n;void 0");
      for (let i = 0; i < 100 && !await page.evaluate("!!window.finishLookup"); i++) await delay(30);
      assert.equal(await page.evaluate("!!document.querySelector('.waftmail-intro-enter')"), false);
      await page.evaluate("window.finishLookup({stage:'Storage', detail:'Missing', databasePath:'/fixture/waftmail.sqlite'}); void 0");
      const path = "document.querySelector('[role=alert] code')?.textContent";
      for (let i = 0; i < 100 && !await page.evaluate(path); i++) await delay(30);
      assert.equal(await page.evaluate(path), "/fixture/waftmail.sqlite");
      assert.equal(await page.evaluate("!!document.querySelector('.waftmail-intro-enter')"), false);
    } finally {
      await browser.close();
    }
  });
}
