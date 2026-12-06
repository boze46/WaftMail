import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { availableEngines, buildTestBundle } from "./engines.mjs";

const cssDir = new URL("../../dist/assets/", import.meta.url);
const list = "[data-tour=list]";
const row = (index) => list + ' [data-thread-id="thread-' + index + '"]';
const selector = (css) => "document.querySelector(" + JSON.stringify(css) + ")";
const picked = `[...document.querySelectorAll("${list} [data-thread-id]")].filter(row =>
  row.querySelector('button[title="多选"][aria-pressed="true"]')).map(row => row.dataset.threadId)`;
const trash = `[...document.querySelectorAll('${list} button[aria-label="移至废纸篓"]')]
  .find(button => !button.closest("[data-thread-id]"))`;
const dialog = selector("dialog[open]");

let bundle;
for (const engine of availableEngines()) {
  test(engine.name + ": batch trash moves only the selected conversations", async (t) => {
    if (!engine.path && process.env.WAFT_REQUIRE_BROWSER !== "1") return t.skip(engine.missing);
    assert.ok(engine.path, engine.missing);
    const browser = await engine.launch();
    try {
      const page = await browser.openPage();
      await page.setViewport(1280, 820);
      const read = (expression) => page.evaluate(expression);
      const until = async (expression) => {
        for (let attempt = 0; attempt < 150; attempt++) {
          if (await read(expression)) return;
          await delay(30);
        }
        assert.fail("Missing state: " + expression);
      };
      const css = readdirSync(cssDir).filter((file) => file.endsWith(".css"))
        .map((file) => readFileSync(new URL(file, cssDir), "utf8")).join("\n");
      assert.ok(css.length > 10_000);
      await read("document.head.appendChild(document.createElement('style')).textContent = " + JSON.stringify(css));
      await read((await (bundle ??= buildTestBundle("community-feedback.tsx", "community"))) + "\n;void 0");
      await read("community.mount(); void 0");
      await until("!!" + selector(row(2)));
      await read("community.confirmTrash(true); void 0");
      await until("community.state().settings.confirmBeforeTrash");

      const click = async (target) => {
        await until(`(() => {
          const target = (${target});
          if (!target) return false;
          const rect = target.getBoundingClientRect();
          const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
          if (!target.contains(document.elementFromPoint(x, y))) return false;
          target.click();
          return true;
        })()`);
      };
      await click(selector(row(0) + ' button[title="多选"]'));
      await until(`(${picked}).includes("thread-0")`);
      await click(selector(row(1) + ' button[title="多选"]'));
      await until(`(${picked}).includes("thread-1")`);
      assert.deepEqual(await read(picked), ["thread-0", "thread-1"]);
      await until(`!!(${trash}) && (${trash}).checkVisibility({checkOpacity:true})`);
      await until(`!(${trash}).closest("[data-tour=list]").getAnimations({subtree:true})
        .some(animation => animation.playState === "running" && animation.effect?.getTiming().iterations !== Infinity)`);
      const directory = process.env.WAFT_QA_SCREENSHOT_DIR;
      if (directory && page.screenshot) {
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, "batch-trash-toolbar.png"), await page.screenshot());
      }
      await click(trash);
      await until(`${dialog}?.querySelector("#mail-confirm-title")?.textContent === "移至废纸篓？"`);
      assert.match(await read(dialog + ".innerText"), /会话\s*2/);
      await read("community.click('取消','dialog[open]'); void 0");
      await until("!" + dialog);
      assert.deepEqual(await read("community.state().mutations"), []);
      assert.deepEqual(await read(picked), ["thread-0", "thread-1"]);

      await click(trash);
      await until("!!" + dialog);
      await read("community.click('移至废纸篓','dialog[open]'); void 0");
      await until(`!${selector(row(0))} && !${selector(row(1))} && !!${selector(row(2))}
        && community.state().mutations.length === 1`);
      const mutations = await read("community.state().mutations");
      assert.equal(mutations.length, 1);
      assert.equal(mutations[0].action, "trash");
      assert.deepEqual(mutations[0].threadIds, ["thread-0", "thread-1"]);
    } finally {
      await browser.close();
    }
  });
}
