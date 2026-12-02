import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { availableEngines, buildTestBundle } from "./engines.mjs";
import { assertDraftHeader, measureDraftHeader } from "./message-header-layout.mjs";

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
      for (const language of ["zh-CN", "zh-Hant", "en", "ja", "fr", "es"]) {
        for (const [single, state] of [[false, null], [false, "failed"], [true, "uncertain"]]) {
          await page.evaluate("fixture.openDraft(" + JSON.stringify(language) + "," + single + "," + JSON.stringify(state) + ");void 0");
          assert.equal(await page.evaluate("document.documentElement.lang"), language);
          for (const width of [320, 440, 540, 635, 710, 780]) {
            await page.evaluate("document.getElementById('root').style.width='" + width + "px'");
            const metrics = await page.evaluate("(" + measureDraftHeader.toString() + ")()");
            assertDraftHeader(metrics, [language, width, single ? "single" : "thread", state].join(" "));
          }
          if (!single && state === null) {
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
