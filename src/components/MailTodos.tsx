import { useEffect, useState } from "react";
import { CalendarDays, Check, ListTodo, X } from "lucide-react";
import { toast } from "sonner";
import { uiDiagnostic, uiText, useUiLanguage } from "@/i18n";
import { cn } from "@/lib/cn";
import { mailboxName } from "@/lib/mailboxOrganization";
import { api } from "@/lib/tauri";
import { isLocalService } from "@/lib/triage";
import { useWaftmailSelect } from "@/store/useWaftmailStore";
import type { MailTodo } from "@/types/mail";

export function MailTodos({ accountId, showCompleted, onShowCompleted }: {
  accountId: string | null;
  showCompleted: boolean;
  onShowCompleted: (value: boolean) => void;
}) {
  const language = useUiLanguage();
  const { aiConfig, accounts, settings, todoSelection, selectThread, setSettingsOpen } = useWaftmailSelect(
    "aiConfig", "accounts", "settings", "todoSelection", "selectThread", "setSettingsOpen",
  );
  const [todos, setTodos] = useState<MailTodo[] | null>(null);
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let stopped = false;
    let request = 0;
    const load = async () => {
      const version = ++request;
      try {
        const items = await api.listMailTodos(accountId);
        if (stopped || version !== request) return;
        setTodos(items);
        setError("");
      } catch (reason) {
        if (!stopped && version === request) setError(uiDiagnostic(reason));
      }
    };
    const subscriptions = [
      api.onMailTodosChanged(() => void load()),
      api.onDataChanged((change) => {
        if (change && accountId !== null && change.accountId !== accountId) return;
        if (!change || change.threadIds === null || change.threadIds.length > 0) void load();
      }),
    ];
    // Subscribe before reading so a batch that finishes while opening the pane is visible.
    void Promise.allSettled(subscriptions).then(() => {
      if (!stopped) void load();
    });
    return () => {
      stopped = true;
      for (const subscription of subscriptions) void subscription.then((off) => off(), () => {});
    };
  }, [accountId]);

  const update = async (id: string, status: boolean | null) => {
    if (changing) return;
    setChanging(true);
    try {
      await api.updateMailTodo(id, status);
    } catch (reason) {
      toast.error(uiDiagnostic(reason));
    } finally {
      setChanging(false);
    }
  };
  const account = accounts.find((item) => item.id === accountId);
  const scope = account ? mailboxName(account, settings.accountOrganization) : uiText("全部邮箱");
  const visible = todos?.filter((item) => item.completed === showCompleted) ?? [];
  const needsSetup = !settings.autoExtractTodos || !aiConfig?.enabled
    || (!aiConfig.hasApiKey && !isLocalService(aiConfig.baseUrl));

  return (
    <section data-mail-todos aria-label={uiText("待办事项")}
      className="flex h-full min-w-0 flex-col border-r border-[var(--waftmail-border)] bg-[var(--waftmail-list-bg)]">
      <header data-tauri-drag-region="deep"
        className="flex h-[52px] shrink-0 items-center justify-between gap-2 px-3.5">
        <div className="flex shrink-0 items-baseline gap-1.5">
          <h1 className="shrink-0 text-[15px] font-semibold tracking-[-0.02em]">{uiText("待办事项")}</h1>
          {todos && <span className="text-[11px] tabular-nums text-[var(--waftmail-ink-3)]">{visible.length}</span>}
        </div>
        <span className="truncate text-[11.5px] text-[var(--waftmail-ink-3)]" title={scope}>{scope}</span>
      </header>
      <div className="flex shrink-0 gap-1.5 border-b border-[var(--waftmail-border-subtle)] px-3.5 pb-2">
        {[false, true].map((value) => (
          <button key={String(value)} type="button" aria-pressed={showCompleted === value}
            onClick={() => onShowCompleted(value)}
            className={cn("h-7 rounded-full px-3 text-[12px]",
              showCompleted === value
                ? "bg-[var(--waftmail-wash-strong)] font-medium text-[var(--waftmail-ink)]"
                : "text-[var(--waftmail-ink-3)] hover:bg-[var(--waftmail-wash)] hover:text-[var(--waftmail-ink)]")}>
            {value ? uiText("已完成") : uiText("待处理")}
          </button>
        ))}
      </div>
      <div className="waftmail-scroll flex-1 overflow-y-auto p-2">
        {error && <p role="status" className="m-2 text-[12px] text-[var(--waftmail-red)]">{error}</p>}
        {visible.length > 0 ? (
          <ul className="space-y-1">
            {visible.map((item) => {
              const selected = todoSelection?.id === item.id;
              return (
                <li key={item.id} className={cn("flex min-w-0 items-center gap-1 rounded-xl border px-1.5",
                  selected
                    ? "border-[var(--waftmail-border)] bg-[var(--waftmail-surface)]"
                    : "border-transparent hover:bg-[var(--waftmail-wash)]")}>
                  <button type="button" disabled={changing}
                    onClick={() => void update(item.id, !item.completed)}
                    aria-label={uiText(item.completed ? "重新打开 {0}" : "完成 {0}", item.title)}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-lg hover:bg-[var(--waftmail-wash-strong)] disabled:opacity-50">
                    <span className={cn("grid h-[17px] w-[17px] place-items-center rounded-full border",
                      item.completed
                        ? "border-[var(--waftmail-accent)] bg-[var(--waftmail-accent)] text-white"
                        : "border-[var(--waftmail-border-strong)]")}>
                      {item.completed && <Check className="h-3 w-3" />}
                    </span>
                  </button>
                  <button type="button" aria-current={selected ? "true" : undefined}
                    onClick={() => void selectThread(item.threadId, { id: item.id, messageId: item.messageId })}
                    className="min-w-0 flex-1 rounded-lg py-2.5 text-left">
                    <span className="block break-words text-[13px] font-medium leading-snug">{item.title}</span>
                    <span className="mt-1 block truncate text-[11.5px] text-[var(--waftmail-ink-3)]" title={item.sourceSubject}>
                      {item.sourceSubject || uiText("(无主题)")}
                    </span>
                    {item.dueOn && (
                      <span className="mt-1 flex items-center gap-1 text-[11px] text-[var(--waftmail-ink-2)]">
                        <CalendarDays className="h-3 w-3 shrink-0" />
                        {new Date(item.dueOn + "T12:00:00").toLocaleDateString(language)}
                      </span>
                    )}
                  </button>
                  <button type="button" disabled={changing}
                    onClick={() => void update(item.id, null)} aria-label={uiText("移除待办")}
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[var(--waftmail-ink-3)] hover:bg-[var(--waftmail-wash-strong)] hover:text-[var(--waftmail-ink)] disabled:opacity-50">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : !error && (
          <div className="flex flex-col items-center px-4 py-12 text-center text-[13px] text-[var(--waftmail-ink-2)]">
            <ListTodo className="mb-2.5 h-5 w-5 text-[var(--waftmail-ink-3)]" />
            {todos === null ? uiText("正在加载…") : uiText(showCompleted ? "还没有已完成的待办" : "暂无待办")}
            {todos !== null && !showCompleted && needsSetup && (
              <button type="button" onClick={() => setSettingsOpen(true, "ai")}
                className="mt-2 rounded-md p-1 text-[12px] text-[var(--waftmail-accent)] hover:underline">
                {uiText("配置自动提取")}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
