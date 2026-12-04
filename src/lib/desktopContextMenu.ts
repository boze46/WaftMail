import { dispatchMailTextAction } from "@/lib/mailTextSelection";

const renderer = window as Window & {
  __waftContextMenu?: (viewX: number, viewY: number) => boolean;
};

function editable(target: EventTarget | null) {
  return target instanceof HTMLElement && (
    target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLInputElement && ["text", "search", "url", "email", "tel", "password", "number"].includes(target.type)
  );
}

export function installDesktopContextMenu() {
  const onContextMenu = (event: MouseEvent) => {
    if (!editable(event.target)) event.preventDefault();
  };
  // The WebKit host routes a secondary click that the script-disabled mail
  // document cannot handle. The top-level renderer owns target hit-testing.
  renderer.__waftContextMenu = (viewX, viewY) => {
    const x = viewX * innerWidth;
    const y = viewY * innerHeight;
    const target = document.elementFromPoint(x, y);
    if (editable(target)) return false;
    if (target instanceof HTMLIFrameElement && target.dataset.mailSelectionSource) {
      const bounds = target.getBoundingClientRect();
      dispatchMailTextAction(target, "menu", { x: x - bounds.left, y: y - bounds.top });
    } else {
      target?.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2,
      }));
    }
    return true;
  };
  document.addEventListener("contextmenu", onContextMenu);
  return () => {
    delete renderer.__waftContextMenu;
    document.removeEventListener("contextmenu", onContextMenu);
  };
}
