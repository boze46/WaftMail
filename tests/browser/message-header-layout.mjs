import assert from "node:assert/strict";

// This function runs inside both the local browser fixture and the installed WebView2.
export function measureMessageHeader(selector = "article header button:has(.lucide-square-pen)") {
  const action = document.querySelector(selector);
  if (!action) return null;
  const header = action.closest("header");
  const area = header.getBoundingClientRect();
  const pill = action.getBoundingClientRect();
  const label = action.querySelector("span");
  const range = document.createRange();
  range.selectNodeContents(label);
  const text = [...range.getClientRects()].filter((r) => r.width && r.height);
  const elements = [header.firstElementChild, header.querySelector("span[title]"), ...header.querySelectorAll("button, time")];
  const controls = elements.map((element) => ({
    name: element.getAttribute("aria-label") || element.textContent.trim(),
    rect: element.getBoundingClientRect(),
  })).filter(({ rect }) => rect.width > 0 && rect.height > 0);
  const bounds = ({ name, rect }) => ({
    name, x: rect.x - area.x, y: rect.y - area.y, width: rect.width, height: rect.height,
  });
  const outside = controls.filter(({ rect }) => rect.left < area.left - 1 || rect.right > area.right + 1);
  const overlaps = [];
  controls.forEach((a, i) => {
    for (const b of controls.slice(i + 1)) {
      if (Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left) > 1
        && Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top) > 1) {
        overlaps.push([bounds(a), bounds(b)]);
      }
    }
  });
  return {
    label: label.textContent,
    platform: document.documentElement.dataset.windowPlatform,
    fontSize: parseFloat(getComputedStyle(label).fontSize),
    width: Math.round(area.width),
    readerWidth: Math.round(header.closest("[data-tour=reader]").getBoundingClientRect().width),
    oneLine: text.length > 0 && text.every((r) => Math.abs(r.top - text[0].top) < text[0].height / 2),
    fits: text.every((r) => r.left >= pill.left - 1 && r.right <= pill.right + 1)
      && action.querySelector("svg").getBoundingClientRect().width >= 10,
    outside: outside.map(bounds),
    overlaps,
  };
}

export function assertMessageHeader(result, context) {
  assert.ok(result?.oneLine, context + " should keep the action label on one line: " + JSON.stringify(result));
  assert.ok(result.fits, context + " should show the whole label and icon");
  if (result.platform === "windows") assert.ok(result.fontSize >= 12, context + " action text must be legible at 100% Windows scaling");
  assert.deepEqual(result.outside, [], context + " controls must fit inside the header");
  assert.deepEqual(result.overlaps, [], context + " sender, avatar and controls must not overlap");
}
