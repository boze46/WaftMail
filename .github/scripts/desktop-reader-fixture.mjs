export const inspectWideMail = String.raw`(() => {
  const doc = document.querySelector('[data-tour=reader] iframe')?.contentDocument;
  const slider = document.querySelector('[data-tour=reader] .waftmail-mail-scroll');
  const ink = doc?.getElementById("waft-test-ink");
  const last = doc?.getElementById("waft-test-last-column");
  if (!ink || !last || !slider?.getBoundingClientRect().width) return null;
  const width = doc.documentElement.clientWidth;
  const scrollWidth = doc.scrollingElement.scrollWidth;
  const color = doc.defaultView.getComputedStyle(ink).color;
  if (slider.value !== slider.max) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(slider, slider.max);
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  }
  const range = doc.createRange();
  range.selectNodeContents(last);
  const text = range.getBoundingClientRect();
  return {
    width, scrollWidth, color, scrolled: doc.scrollingElement.scrollLeft > 0,
    endVisible: text.left >= 0 && text.right <= width + 1 && text.width > 0,
  };
})()`;

export function wideMailIsReadable(result) {
  return Boolean(result && result.scrollWidth > result.width && result.scrolled
    && result.endVisible && result.color !== "rgb(7, 7, 7)");
}

export const inspectReplyBadge = String.raw`(() => {
  const badge = document.querySelector('[data-tour=reader] [role="img"][aria-label="Répondu"]');
  const bounds = badge?.getBoundingClientRect();
  return Boolean(bounds && bounds.width > 0 && bounds.left >= 0 && bounds.right <= window.innerWidth);
})()`;
