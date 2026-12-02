import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { availableEngines, buildTestBundle } from "./engines.mjs";
import { assertMessageHeader, measureMessageHeader } from "./message-header-layout.mjs";

let bundle;
for (const engine of availableEngines()) {
  test(engine.name + ": draft actions stay readable as the reader resizes", async (t) => {
    if (!engine.path) {
      if (process.env.WAFT_REQUIRE_BROWSER === "1") assert.fail(engine.missing);
      return t.skip(engine.missing);
    }
    const browser = await engine.launch();
    try {
      const page = await browser.openPage();
      await page.evaluate((await (bundle ??= buildTestBundle("reader-details.tsx", "fixture", true))) + "\n;void 0");
      await page.evaluate("document.documentElement.dataset.windowPlatform=" + JSON.stringify(engine.name === "Chromium" ? "windows" : "macos"));
      for (const language of ["zh-CN", "zh-Hant", "en", "ja", "fr", "es"]) {
        for (const scenario of [{}, { state: "failed" }, { single: true, state: "uncertain" }, { subscription: true }]) {
          const { single = false, state = null, subscription = false } = scenario;
          const args = [language, single, state, subscription].map((value) => JSON.stringify(value)).join(",");
          await page.evaluate("fixture.openHeaderMessage(" + args + ");void 0");
          assert.equal(await page.evaluate("document.documentElement.lang"), language);
          const selector = subscription ? JSON.stringify("article header button:has(.lucide-bell-off)") : "";
          for (const width of [320, 440, 540, 635, 710, 780]) {
            await page.evaluate("document.getElementById('root').style.width='" + width + "px'");
            let metrics;
            for (let attempt = 0; attempt < 30; attempt++) {
              metrics = await page.evaluate("(" + measureMessageHeader.toString() + ")(" + selector + ")");
              if (metrics?.readerWidth === width) break;
              await delay(20);
            }
            assert.equal(metrics?.readerWidth, width, "The reading pane must reach the requested width");
            assertMessageHeader(metrics, [language, width, subscription ? "unsubscribe" : "draft", single ? "single" : "thread", state].join(" "));
          }
          if (!single && state === null && !subscription) {
            await page.evaluate("document.querySelector('header button:has(.lucide-square-pen)').click()");
            for (let i = 0; i < 50 && !(await page.evaluate("fixture.editing()")); i++) await delay(30);
            assert.equal(await page.evaluate("fixture.editing()"), "layout:draft:reply");
          }
        }
      }
    } finally {
      await browser.close();
    }
  });
}
