import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const visibleInReader = String.raw`(() => {
  const reader = document.querySelector('[data-tour=reader]').getBoundingClientRect();
  const control = document.querySelector('[data-mail-text-actions]');
  if (!control) return false;
  const box = control.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && box.left >= reader.left - 1
    && box.right <= reader.right + 1 && box.top >= reader.top - 1 && box.bottom <= reader.bottom + 1;
})()`;

export async function checkInstalledTextSelection({ evaluate, waitFor, capture, drag, rightClick }) {
  const passage = await evaluate(String.raw`(() => {
    const frame = document.querySelector('iframe[data-mail-selection-source]');
    const doc = frame.contentDocument;
    const bounds = frame.getBoundingClientRect();
    const reader = document.querySelector('[data-tour=reader]').getBoundingClientRect();
    const range = doc.createRange();
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent.search(/\S/);
      const count = Math.min(node.textContent.trim().length, 24);
      if (count < 6) continue;
      range.setStart(node, start);
      range.setEnd(node, start + count);
      const rects = [...range.getClientRects()];
      if (rects.length !== 1) continue;
      const rect = rects[0];
      const left = bounds.left + rect.left;
      const right = bounds.left + rect.right;
      const y = bounds.top + (rect.top + rect.bottom) / 2;
      if (rect.width < 24 || left < reader.left || right >= reader.right || y < reader.top || y >= reader.bottom) continue;
      return { start: {x: left + 0.5, y}, end: {x: right + 0.5, y}, center: {x: (left + right) / 2, y} };
    }
    return null;
  })()`);
  assert.ok(passage, "Find visible text to select in the installed mail frame.");
  await drag(passage.start, passage.end);
  const selection = "document.querySelector('iframe[data-mail-selection-source]').contentDocument.getSelection().toString().trim()";
  await waitFor(() => evaluate(selection), (text) => text?.length >= 3, "Highlight text using the installed reader");
  await delay(350);
  assert.equal(await evaluate("document.querySelectorAll('[data-mail-text-actions]').length"), 0, "Keep text selection free of popups");
  await capture("text-highlight");

  await rightClick(passage.center);
  await waitFor(() => evaluate(
    "document.querySelectorAll('[data-mail-text-actions=menu] [role=menuitem]').length === 3 && " + visibleInReader
  ), Boolean, "Right-click to show all selection actions inside the installed reader");
  await capture("text-selection");

  await evaluate("document.querySelector('[data-mail-text-actions=menu] [role=menuitem]:last-child').click(); true");
  await waitFor(() => evaluate(
    "!!document.querySelector('[data-mail-text-actions=ai]') && " + visibleInReader
  ), Boolean, "Open Ask AI beside the selected text");
  await capture("text-ask-ai");
  await evaluate(String.raw`(() => {
    const card = document.querySelector('[data-mail-text-actions=ai]');
    card.firstElementChild.querySelector('button:last-child').click();
    document.querySelector('iframe[data-mail-selection-source]').contentDocument.getSelection().removeAllRanges();
    return true;
  })()`);
  await waitFor(() => evaluate(
    "!document.querySelector('[data-mail-text-actions]') && document.activeElement === document.querySelector('[data-tour=reader]')"
  ), Boolean, "Return focus to the reader after closing the selection card");
  const sidebar = await evaluate(`(() => {
    const row = document.querySelector('[data-tour=sidebar] button:has(.lucide-star)');
    const rect = row?.getBoundingClientRect();
    return rect?.width > 0 ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : null;
  })()`);
  if (sidebar) {
    await rightClick(sidebar);
    await capture("sidebar-right-click");
    assert.equal(await evaluate("document.querySelectorAll('[role=menu]').length"), 0);
  }
  console.log("Installed reader passed pointer selection, secondary-click menu, Ask AI, and focus restoration.");
}
