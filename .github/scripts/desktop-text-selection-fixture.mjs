import assert from "node:assert/strict";

const visibleInReader = String.raw`(() => {
  const reader = document.querySelector('[data-tour=reader]').getBoundingClientRect();
  const control = document.querySelector('[data-mail-text-actions]');
  if (!control) return false;
  const box = control.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && box.left >= reader.left - 1
    && box.right <= reader.right + 1 && box.top >= reader.top - 1 && box.bottom <= reader.bottom + 1;
})()`;

export async function checkInstalledTextSelection({ evaluate, waitFor, capture }) {
  const selected = await evaluate(String.raw`(() => {
    const frame = document.querySelector('iframe[data-mail-selection-source]');
    const doc = frame.contentDocument;
    const range = doc.createRange();
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      range.selectNodeContents(node);
      if (![...range.getClientRects()].some(rect => rect.width > 0 && rect.height > 0)) continue;
      frame.focus();
      doc.getSelection().removeAllRanges();
      doc.getSelection().addRange(range);
      return doc.getSelection().toString().trim();
    }
    return '';
  })()`);
  assert.ok(selected, "Select visible text in the installed mail frame.");
  await waitFor(() => evaluate(
    "document.querySelectorAll('[data-mail-text-actions=toolbar] button').length === 3 && " + visibleInReader
  ), Boolean, "Show all selection actions inside the installed reader");
  await capture("text-selection");

  await evaluate("document.querySelector('[data-mail-text-actions=toolbar] button:last-child').click(); true");
  await waitFor(() => evaluate(
    "!!document.querySelector('[data-mail-text-actions=ai]') && " + visibleInReader
  ), Boolean, "Open Ask AI beside the selected text");
  await evaluate(String.raw`(() => {
    const card = document.querySelector('[data-mail-text-actions=ai]');
    card.firstElementChild.querySelector('button:last-child').click();
    document.querySelector('iframe[data-mail-selection-source]').contentDocument.getSelection().removeAllRanges();
    return true;
  })()`);
  await waitFor(() => evaluate(
    "!document.querySelector('[data-mail-text-actions]') && document.activeElement === document.querySelector('[data-tour=reader]')"
  ), Boolean, "Return focus to the reader after closing the selection card");
  console.log("Installed reader selection toolbar and Ask AI layout passed.");
}
