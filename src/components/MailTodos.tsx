import { useEffect, useState } from "react";
import { CalendarDays, Check, ListTodo, Mail, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { ModalDialog } from "@/components/ModalDialog";
import { PressButton } from "@/components/motion/PressButton";
import { uiDiagnostic, uiText, useUiLanguage } from "@/i18n";
import { cn } from "@/lib/cn";
import { mailboxName } from "@/lib/mailboxOrganization";
import { api } from "@/lib/tauri";
import { useWaftmailSelect, useWaftmailStore } from "@/store/useWaftmailStore";
import type { MailTodo } from "@/types/mail";

export interface TodoSelection {
  accountId: string | null;
  message?: { id: string; subject: string };
}

export function MailTodos({ selection, onClose }: { selection: TodoSelection; onClose: () => void }) {
  const { accountId, message } = selection;
  const messageId = message?.id ?? null;
  const language = useUiLanguage();
  const { aiConfig, accounts, settings } = useWaftmailSelect("aiConfig", "accounts", "settings");
  const [todos, setTodos] = useState<MailTodo[] | null>(null);
  const [completed, setCompleted] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    let cancelled = false;
    void api.listMailTodos(accountId, messageId).then((items) => {
      if (!cancelled) setTodos(items);
    }, (reason) => {
      if (!cancelled) setError(uiDiagnostic(reason));
    });
    return () => { cancelled = true; };
  }, [accountId, messageId]);

  const account = accounts.find((item) => item.id === accountId);
  const scope = account ? mailboxName(account, settings.accountOrganization) : uiText("全部邮箱");
  const visible = todos?.filter((item) => item.completed === completed) ?? [];
  const refresh = async () => setTodos(await api.listMailTodos(accountId, messageId));

  const extract = async () => {
    if (scanning || changing) return;
    setScanning(true);
    setError("");
    setFeedback("");
    try {
      const result = await api.extractMailTodos(accountId, messageId);
      await refresh();
      setCompleted(false);
      setFeedback(result.scanned === 0
        ? uiText("没有可提取的新邮件")
        : uiText("已检查 {0} 封邮件，新增 {1} 项待办", result.scanned, result.added));
    } catch (reason) {
      setError(uiDiagnostic(reason));
    } finally {
      setScanning(false);
    }
  };

  const update = async (id: string, status: boolean | null) => {
    if (changing || scanning) return;
    setChanging(true);
    setError("");
    try {
      await api.updateMailTodo(id, status);
      await refresh();
    } catch (reason) {
      setError(uiDiagnostic(reason));
    } finally {
      setChanging(false);
    }
  };

  const openSource = (threadId: string) => {
    onClose();
    const store = useWaftmailStore.getState();
    const showInbox = store.activeFolderRole === "spam" || store.viewMode === "flow";
    void (showInbox ? store.selectFolder("inbox", null) : Promise.resolve())
      .then(() => store.selectThread(threadId))
      .catch((reason) => toast.error(uiDiagnostic(reason)));
  };
  const action = message ? uiText("提取这封邮件") : uiText("扫描近 48 小时未读");

  return (
    <ModalDialog open onOpenChange={(open) => { if (!open) onClose(); }} label={uiText("待办事项")}
      backdropClassName="z-[220] bg-black/30"
      panelClassName="flex max-h-[min(610px,calc(100dvh-32px))] w-full max-w-[600px] flex-col overflow-hidden rounded-2xl border border-[var(--waftmail-border)] bg-[var(--waftmail-surface-elevated)] shadow-[var(--waftmail-modal-shadow)]">
      <header className="flex items-start justify-between gap-3 border-b border-[var(--waftmail-border-subtle)] px-5 py-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-[17px] font-semibold">
            <ListTodo className="h-[18px] w-[18px] text-[var(--waftmail-accent)]" />
            {uiText("待办事项")}
          </h2>
          <p className="mt-1 truncate text-xs text-[var(--waftmail-ink-2)]" title={message?.subject ?? scope}>{message?.subject ?? scope}</p>
        </div>
        <PressButton size="icon" tooltip={uiText("关闭")} onClick={onClose}>
          <X className="h-4 w-4" />
        </PressButton>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 pt-3">
        <div className="flex gap-1 rounded-lg bg-[var(--waftmail-wash)] p-0.5">
          {[false, true].map((value) => (
            <button key={String(value)} type="button" aria-pressed={completed === value}
              onClick={() => setCompleted(value)}
              className={cn("rounded-md px-2.5 py-1 text-xs font-medium",
                completed === value
                  ? "bg-[var(--waftmail-surface-elevated)] text-[var(--waftmail-ink)] shadow-sm"
                  : "text-[var(--waftmail-ink-2)] hover:text-[var(--waftmail-ink)]")}>
              {value ? uiText("已完成") : uiText("待处理")}
            </button>
          ))}
        </div>
        {aiConfig?.enabled ? (
          <PressButton size="sm" variant="primary" disabled={scanning || changing || todos === null} onClick={() => void extract()}>
            <Sparkles className="h-3.5 w-3.5" />
            {scanning ? uiText("正在提取…") : action}
          </PressButton>
        ) : (
          <PressButton size="sm" variant="subtle" onClick={() => {
            onClose();
            useWaftmailStore.getState().setSettingsOpen(true, "ai");
          }}>
            {uiText("配置 AI")}
          </PressButton>
        )}
      </div>
      <p className="px-5 pt-2 text-xs leading-relaxed text-[var(--waftmail-ink-2)]">
        {uiText("提取时，邮件主题和正文片段会发送给你配置的 AI 服务。")}
      </p>
      {feedback && <p role="status" className="px-5 pt-2 text-xs text-[var(--waftmail-ink-2)]">{feedback}</p>}
      {error && <p role="alert" className="px-5 pt-2 text-xs text-[var(--waftmail-red)]">{error}</p>}
      <div className="waftmail-scroll min-h-[180px] flex-1 overflow-y-auto px-5 pb-5 pt-3">
        {visible.length ? (
          <ul className="divide-y divide-[var(--waftmail-border-subtle)] overflow-hidden rounded-xl border border-[var(--waftmail-border-subtle)]">
            {visible.map((todo) => (
              <li key={todo.id} className="flex items-start gap-2.5 px-3 py-2.5">
                <button type="button" aria-label={uiText(todo.completed ? "重新打开 {0}" : "完成 {0}", todo.title)}
                  aria-pressed={todo.completed}
                  disabled={changing || scanning}
                  onClick={() => void update(todo.id, !todo.completed)}
                  className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-white disabled:opacity-60",
                    todo.completed ? "border-[var(--waftmail-accent)] bg-[var(--waftmail-accent)]" : "border-[var(--waftmail-border-strong)] hover:border-[var(--waftmail-accent)]")}>
                  {todo.completed && <Check className="h-3.5 w-3.5" />}
                </button>
                <div className="min-w-0 flex-1">
                  <div className={cn("break-words text-[13px] font-medium", todo.completed && "text-[var(--waftmail-ink-3)] line-through")}>{todo.title}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--waftmail-ink-2)]">
                    <button type="button" onClick={() => openSource(todo.threadId)}
                      title={todo.sourceSubject} className="flex min-w-0 max-w-full items-center gap-1 hover:text-[var(--waftmail-accent-text)]">
                      <Mail className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{todo.sourceSubject || uiText("查看原邮件")}</span>
                    </button>
                    {todo.dueOn && (
                      <time dateTime={todo.dueOn} className="inline-flex shrink-0 items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5" />
                        {new Date(todo.dueOn + "T00:00:00").toLocaleDateString(language)}
                      </time>
                    )}
                  </div>
                </div>
                <PressButton size="icon" tooltip={uiText("移除待办")} disabled={changing || scanning}
                  onClick={() => void update(todo.id, null)}>
                  <X className="h-3.5 w-3.5" />
                </PressButton>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex min-h-[152px] flex-col items-center justify-center gap-2 text-sm text-[var(--waftmail-ink-3)]">
            <ListTodo className="h-6 w-6" />
            {todos === null && error ? (
              <PressButton variant="subtle" onClick={() => {
                setError("");
                void refresh().catch((reason) => setError(uiDiagnostic(reason)));
              }}>{uiText("重试")}</PressButton>
            ) : todos === null ? uiText("正在加载…") : completed ? uiText("还没有已完成的待办") : uiText("暂无待办")}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
