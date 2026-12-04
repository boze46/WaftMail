import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { buildTestBundle, findChromium, launchChromium } from "./engines.mjs";

test("community feedback in the full desktop UI", async (t) => {
  const executable = findChromium();
  if (!executable && process.env.WAFT_REQUIRE_BROWSER !== "1") return t.skip("Chromium is unavailable");
  assert.ok(executable, "Chromium must be installed");
  const browser = await launchChromium(executable);
  try {
    const page = await browser.openPage();
    await page.startErrorCapture();
    await page.setViewport(1280, 820);
    const read = (expr) => page.evaluate(expr);
    const run = (method, ...args) => read("community." + method + "(" + args.map((arg) => JSON.stringify(arg)).join(",") + "); void 0");
    const until = async (expr) => {
      for (let i = 0; i < 160; i++) {
        if (await read(expr)) return;
        await delay(35);
      }
      assert.fail("Expected " + expr + "\n" + (await read("document.body.innerText")).slice(0, 1000)
        + "\n" + page.getApplicationErrors().join("\n").slice(0, 1400));
    };
    const screenshot = async (name) => {
      const directory = process.env.WAFT_VISUAL_DIRECTORY;
      if (!directory) return;
      await delay(300);
      mkdirSync(directory, { recursive: true });
      writeFileSync(path.join(directory, name + ".png"), await page.screenshot());
    };
    const cssDir = new URL("../../dist/assets/", import.meta.url);
    const css = readdirSync(cssDir).filter((file) => file.endsWith(".css"))
      .map((file) => readFileSync(new URL(file, cssDir), "utf8")).join("\n");
    assert.ok(css.length > 10_000, "Use the built application stylesheet");
    await read("document.head.appendChild(document.createElement('style')).textContent = " + JSON.stringify(css) + "; void 0");
    await read((await buildTestBundle("community-feedback.tsx", "community")) + "\n;void 0");
    await run("mount");
    await until("document.body.innerText.includes('供应商合同确认') && !!document.querySelector('[data-drop-folder=label-1]')");
    assert.equal(await read("document.title"), "WaftMail community QA");
    const label = (id) => "[data-drop-folder=label-" + id + "]";
    assert.ok(await read("parseFloat(getComputedStyle(document.querySelector('" + label(1) + "')).paddingLeft) > parseFloat(getComputedStyle(document.querySelector('" + label(0) + "')).paddingLeft)"));
    await run("click", "收起 官方邮件");
    await until("!document.querySelector('" + label(1) + "') && !!document.querySelector('" + label(0) + "')");
    await run("click", "展开 官方邮件");
    await until("!!document.querySelector('" + label(1) + "')");

    await run("openAccounts");
    await until("!!document.querySelector('[aria-label=编辑邮箱]')");
    await run("click", "编辑邮箱");
    await until("[...document.querySelectorAll('label')].some(x => x.textContent.trim() === '邮箱别名')");
    await run("edit", "邮箱别名", "项目邮箱");
    await run("edit", "邮箱分组", "工作项目");
    await screenshot("mailbox-settings");
    await run("click", "保存资料");
    await until("community.state().settings.accountOrganization.work.alias === '项目邮箱' && !document.body.innerText.includes('保存资料')");
    assert.deepEqual(await read("community.state().profileUpdates"), []);
    await run("clearToasts");
    await run("click", "关闭设置");
    await until("!document.querySelector('[role=dialog]')");

    await read("document.querySelector('[data-tour=sidebar] button[aria-haspopup=dialog]').click(); void 0");
    await until("!![...document.querySelectorAll('[role=dialog]')].find(x => x.innerText.includes('工作项目') && x.innerText.includes('私人邮箱'))");
    await screenshot("mailbox-groups");
    await read("[...document.querySelectorAll('[role=dialog] button')].find(x=>x.innerText.includes('team@example.test')).click(); void 0");
    await until("!document.querySelector('[role=dialog]')");
    await screenshot("gmail-label-tree");
    await until("document.querySelector('[data-tour=sidebar] button[aria-label=待办事项]')?.textContent.trim() === '待办事项'");
    await run("click", "待办事项", "[data-tour=sidebar]");
    await until("document.querySelector('[role=dialog] h2')?.textContent.trim() === '待办事项' && document.body.innerText.includes('暂无待办')");
    assert.deepEqual(await read("community.state().requests"), []);
    await run("click", "扫描近 48 小时未读", "[role=dialog]");
    await until("document.body.innerText.includes('确认合同的交付日期') && document.body.innerText.includes('提交项目评审反馈')");
    assert.deepEqual(await read("community.state().requests"), [{ accountId: "work", messageId: null }]);
    await screenshot("mail-todos-light");
    await run("click", "完成 确认合同的交付日期", "[role=dialog]");
    await until("!document.querySelector('[role=dialog]').innerText.includes('确认合同的交付日期')");
    await run("click", "已完成", "[role=dialog]");
    await until("document.querySelector('[role=dialog]').innerText.includes('确认合同的交付日期')");
    await run("click", "重新打开 确认合同的交付日期", "[role=dialog]");
    await run("click", "待处理", "[role=dialog]");
    await until("document.querySelector('[role=dialog]').innerText.includes('确认合同的交付日期')");
    await page.setViewport(740, 560);
    await run("darkMode");
    await until("document.documentElement.classList.contains('dark') && innerWidth === 740");
    assert.ok(await read("(()=>{const r=document.querySelector('[role=dialog]').getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight})()"));
    await screenshot("mail-todos-dark-740");
    await run("click", "供应商合同确认", "[role=dialog]");
    await until("community.state().selected === 'thread-0' && !!document.querySelector('[data-tour=reader] [aria-label=更多操作]')");
    await read("document.querySelector('[aria-label=更多操作]').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true,cancelable:true})); void 0");
    await until("[...document.querySelectorAll('[role=menuitem]')].some(x => x.innerText === '提取待办')");
    await read("[...document.querySelectorAll('[role=menuitem]')].find(x => x.innerText === '提取待办').click(); void 0");
    await until("document.querySelector('[role=dialog]')?.innerText.includes('提取这封邮件')");
    await run("click", "提取这封邮件", "[role=dialog]");
    await until("community.state().requests.length === 2 && !document.body.innerText.includes('正在提取…')");
    assert.deepEqual(await read("community.state().requests[1]"), { accountId: "work", messageId: "message-0" });
    assert.ok(!await read("document.querySelector('[role=dialog]').innerText.includes('提交项目评审反馈')"));

    await run("compose");
    await until("!!document.querySelector('.tiptap')");
    await run("pastePlain", "正常粘贴的正文");
    await until("document.querySelector('.tiptap').innerText.includes('正常粘贴的正文')");
    await run("pasteScreenshot");
    await until("document.body.innerText.includes('截图.png') && community.stagedImages().length === 1");
    await screenshot("compose-paste-image");
    assert.deepEqual(page.getApplicationErrors(), []);
  } finally {
    await browser.close();
  }
});
