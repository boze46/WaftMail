export const MAIL_TEXT_ACTION = "waftmail:mail-text-action";

export type MailTextAction = "menu" | "translate";

export function dispatchMailTextAction(
  frame: HTMLIFrameElement,
  action: MailTextAction,
  point?: { x: number; y: number }
) {
  return !frame.dispatchEvent(new CustomEvent(MAIL_TEXT_ACTION, {
    bubbles: true, cancelable: true, detail: { action, point },
  }));
}

export interface MailTextSelection {
  frame: HTMLIFrameElement;
  messageId: string;
  text: string;
  anchor: { x: number; top: number; bottom: number };
}

export function readMailTextSelection(
  frame: HTMLIFrameElement,
  point?: { x: number; y: number }
): MailTextSelection | null {
  const messageId = frame.dataset.mailSelectionSource;
  const doc = frame.contentDocument;
  const selected = doc?.getSelection();
  if (!messageId || !doc?.body || !selected?.rangeCount || selected.isCollapsed) return null;

  const range = selected.getRangeAt(0);
  if (!doc.body.contains(range.commonAncestorContainer)) return null;
  const rects = [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
  const rect = point
    ? rects.find(({ left, right, top, bottom }) =>
        point.x >= left && point.x <= right && point.y >= top && point.y <= bottom)
    : rects.at(-1);
  if (!rect) return null;
  const text = selected.toString();
  if (!text.trim()) return null;

  const bounds = frame.getBoundingClientRect();
  return {
    frame,
    messageId,
    text,
    anchor: {
      x: bounds.left + (point?.x ?? rect.left),
      top: bounds.top + (point?.y ?? rect.top),
      bottom: bounds.top + (point?.y ?? rect.bottom),
    },
  };
}
