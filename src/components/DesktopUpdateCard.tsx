import { ArrowDownToLine, LoaderCircle, RotateCw } from "lucide-react";
import { useState } from "react";
import type { DesktopUpdater } from "@/hooks/useDesktopUpdater";
import { uiText } from "@/i18n";

export function DesktopUpdateCard({
  updater,
  collapsed,
  expand,
}: {
  updater: DesktopUpdater;
  collapsed: boolean;
  expand: () => void;
}) {
  const [deferredVersion, setDeferredVersion] = useState<string | null>(null);
  const { notice, checking, installing } = updater;
  if (!notice) return null;

  const title = uiText("发现新版 Waft {0}", notice.version);
  if (collapsed || deferredVersion === notice.version) {
    return (
      <button
        type="button"
        aria-label={title}
        title={title}
        className="mx-auto mb-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--waftmail-wash)] text-[var(--waftmail-accent)] hover:bg-[var(--waftmail-border)]"
        onClick={() => {
          setDeferredVersion(null);
          if (collapsed) expand();
        }}
      >
        <ArrowDownToLine aria-hidden className="h-3.5 w-3.5" />
      </button>
    );
  }

  const downloading = notice.phase === "downloading";
  const failed = notice.phase === "downloadFailed";
  const busy = installing || downloading;
  const action = installing ? uiText("正在重启更新…")
    : downloading ? uiText("正在下载更新…")
    : failed ? uiText("重新下载")
    : uiText("重启更新");

  return (
    <section
      aria-label={title}
      data-desktop-update
      className="mx-2.5 mb-2 shrink-0 rounded-xl border border-[var(--waftmail-border)] bg-[var(--waftmail-surface)] px-3 py-2.5"
    >
      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--waftmail-ink)]" aria-live="polite">
        <ArrowDownToLine aria-hidden className="h-3.5 w-3.5 shrink-0 text-[var(--waftmail-accent)]" />
        <span className="min-w-0 break-words">{title}</span>
      </div>
      <p className="mt-1.5 max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-[var(--waftmail-ink-2)] select-text">
        {notice.notes?.trim().replace(/^\s*[-*] +/gm, "• ") || uiText("更新内容见发布页")}
      </p>
      {failed && (
        <p className="mt-1 text-[11px] text-[var(--waftmail-ink-2)]" role="status">
          {uiText("下载或验证失败，可以重新下载")}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={busy || checking}
          onClick={() => void (failed ? updater.checkForUpdate(true) : updater.restartToUpdate())}
          className="inline-flex min-h-7 items-center justify-center gap-1.5 rounded-md bg-[var(--waftmail-wash)] px-2 py-1 text-left text-[11.5px] leading-tight font-semibold text-[var(--waftmail-accent)] hover:bg-[var(--waftmail-border)] disabled:opacity-75"
        >
          {busy ? <LoaderCircle aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
            : <RotateCw aria-hidden className="h-3.5 w-3.5 shrink-0" />}
          {action}
        </button>
        <button
          type="button"
          disabled={installing}
          onClick={failed ? updater.openReleases : () => setDeferredVersion(notice.version)}
          className="min-h-7 rounded-md px-1.5 text-[11px] text-[var(--waftmail-ink-2)] hover:bg-[var(--waftmail-wash)] disabled:opacity-60"
        >
          {failed ? uiText("前往下载") : uiText("稍后")}
        </button>
      </div>
    </section>
  );
}
