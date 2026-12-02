import assert from "node:assert/strict";

// This function runs inside both the local browser fixture and the installed WebView2.
export function measureDraftHeader() {
  const edit = document.querySelector("article header button:has(.lucide-square-pen)");
  if (!edit) return null;
  const header = edit.closest("header");
  const area = header.getBoundingClientRect();
  const pill = edit.getBoundingClientRect();
  const label = edit.querySelector("span");
  const range = document.createRange();
  range.selectNodeContents(label);
  const text = [...range.getClientRects()].filter((r) => r.width && r.height);
  const controls = [...header.querySelectorAll("button, time")].map((element) => ({
    name: element.getAttribute("aria-label") || element.textContent.trim(),
    rect: element.getBoundingClientRect(),
  })).filter(({ rect }) => rect.width > 0 && rect.height > 0);
  const outside = controls.filter(({ rect }) => rect.left < area.left - 1 || rect.right > area.right + 1);
  const overlaps = [];
  controls.forEach((a, i) => {
    for (const b of controls.slice(i + 1)) {
      if (Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left) > 1
        && Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top) > 1) {
        overlaps.push([a.name, b.name]);
      }
    }
  });
  return {
    label: label.textContent,
    width: Math.round(area.width),
    oneLine: text.length > 0 && text.every((r) => Math.abs(r.top - text[0].top) < text[0].height / 2),
    fits: text.every((r) => r.left >= pill.left - 1 && r.right <= pill.right + 1)
      && edit.querySelector("svg").getBoundingClientRect().width >= 10,
    outside: outside.map(({ name }) => name),
    overlaps,
  };
}

export function assertDraftHeader(result, context) {
  assert.ok(result?.oneLine, context + " should keep the draft label on one line: " + JSON.stringify(result));
  assert.ok(result.fits, context + " should show the whole label and pen icon");
  assert.deepEqual(result.outside, [], context + " controls must fit inside the header");
  assert.deepEqual(result.overlaps, [], context + " controls must have separate click targets");
}
