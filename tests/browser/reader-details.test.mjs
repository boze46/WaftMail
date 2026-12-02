import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { availableEngines, buildTestBundle } from "./engines.mjs";

let bundle;
for (const engine of availableEngines()) {
  test(engine.name + ": reader and flow expose recipients, security details and on-demand translation", async (t) => {
    if (!engine.path) {
      if (process.env.WAFT_REQUIRE_BROWSER === "1") assert.fail(engine.missing);
      return t.skip(engine.missing);
    }
    const browser = await engine.launch();
    try {
      const page = await browser.openPage();
      const read = (expression) => page.evaluate(expression);
      const checkSubjectHeader = async () => {
        const header = await read("document.querySelector('[data-tour=reader] h2').parentElement.textContent");
        assert.ok(header.includes("Design review on Friday"));
        assert.ok(header.includes("Follow-up"));
        assert.ok(!header.includes("ari@example.test"), "The mailbox account badge appeared beside the subject");
      };
      const until = async (expression) => {
        for (let attempt = 0; attempt < 100; attempt++) {
          if (await read(expression)) return;
          await delay(30);
        }
        assert.fail("Missing rendered state: " + expression);
      };
      await read((await (bundle ??= buildTestBundle("reader-details.tsx", "fixture"))) + "\n;void 0");
      for (const view of ["reader", "flow"]) {
        await read('fixture.open("' + view + '"); void 0');
        await until("!!document.querySelector('iframe')");
        if (view === "reader") await checkSubjectHeader();
        await until("document.body.innerText.includes('模型提示需核实')");
        assert.equal(await read("document.body.innerText.includes('催促你立刻操作')"), false);
        assert.equal(await read("document.body.innerText.includes('检测到外语邮件内容')"), false);
        await read("document.querySelector('button[title=\"收件人详情\"]').click()");
        await until("!!document.querySelector('[role=dialog][aria-label=\"收件人详情\"]')");
        const dialog = "document.querySelector('[role=dialog][aria-label=\"收件人详情\"]')";
        assert.equal(await read(dialog + ".querySelectorAll('li').length"), 34);
        for (const address of ["ari@example.test", "long-recipient-address-for-the-final-design-review@example.test", "sam@example.test"]) {
          assert.ok(await read(dialog + ".textContent.includes(" + JSON.stringify(address) + ")"));
        }
        await read("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
        await until("!" + dialog);
        await read("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('模型提示需核实')).click()");
        await until("document.querySelector('[role=dialog]')?.innerText.includes('催促你立刻操作')");
        assert.ok(await read("document.querySelector('[role=dialog]').innerText.includes('本地风险分 0/100')"));
        await read("document.querySelector('[role=dialog] button[aria-label=\"关闭\"]').click()");
        await until("!document.querySelector('[role=dialog]')");
        assert.equal(await read("fixture.translations().length"), 0);
        await read("document.querySelector('button[aria-label=\"翻译邮件\"]').click()");
        await until("fixture.translations().length > 0");
        await read("fixture.nextMail(); void 0");
        await until("document.body.innerText.includes('未发现明显风险')");
        await delay(200);
        assert.equal(await read("fixture.translations().some(id=>id.startsWith('second'))"), false);
        assert.equal(await read("document.body.innerText.includes('模型提示需核实')"), false);
        await read('fixture.open("' + view + '","always"); void 0');
        await until("fixture.translations().length > 0");
        await read('fixture.open("' + view + '","manual",{hasLocalResult:false}); void 0');
        await until("document.body.innerText.includes('模型提示需核实')");
        await read("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('模型提示需核实')).click()");
        await until("document.querySelector('[role=dialog]')?.innerText.includes('催促你立刻操作')");
        assert.ok(await read("document.querySelector('[role=dialog]').innerText.includes('本封邮件的风险检查暂不可用')"));
        assert.equal(await read("document.querySelector('[role=dialog]').innerText.includes('/100')"), false);
      }
      await read('fixture.open("reader","manual",{conversation:true}); void 0');
      await until("document.querySelectorAll('article').length===2");
      await checkSubjectHeader();
      await read("document.querySelectorAll('article')[1].querySelector('button[title=\"收件人详情\"]').click()");
      await until("!!document.querySelector('[role=dialog]')");
      assert.ok(await read("document.querySelectorAll('article')[1].querySelector('button[aria-label=\"折叠这封邮件\"]')?.getAttribute('aria-expanded') === 'true'"));
      assert.equal(await read("!!document.querySelector('article').querySelector('button[title=\"收件人详情\"]')"), false);
    } finally {
      await browser.close();
    }
  });
}
