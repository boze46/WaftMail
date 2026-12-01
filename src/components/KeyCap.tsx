import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** The key that moves a message to the trash, as printed on this keyboard. */
export const DELETE_KEY =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌫" : "Del";

/**
 * The keyboard shortcut shown inside a button. One size for every button so labels, icons
 * and keys line up along the same centre line.
 */
export function KeyCap({ children, onAccent = false }: { children: ReactNode; onAccent?: boolean }) {
  return (
    <kbd
      aria-hidden="true"
      className={cn(
        "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] px-1 font-sans text-[10.5px] font-medium leading-none",
        onAccent
          ? "bg-white/20 text-white"
          : "bg-[var(--waftmail-wash-strong)] text-[var(--waftmail-ink-3)]"
      )}
    >
      {children}
    </kbd>
  );
}
