import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Copy, Eye, EyeOff, Loader2 } from "lucide-react";
import { PressButton } from "@/components/motion/PressButton";
import { SettingsToggleRow } from "@/components/SettingsRows";
import { uiDiagnostic, uiText, useUiLanguage } from "@/i18n";
import { mailboxName } from "@/lib/mailboxOrganization";
import { api } from "@/lib/tauri";
import { useWaftmailStore } from "@/store/useWaftmailStore";
import type { WebDavCredentialBackup, WebDavCredentialRestore, WebDavCredentialRow, WebDavCredentialStatus } from "@/types/mail";

type Step = "select" | "backup" | "unlock" | "preview" | "result" | "disable";
const INPUT = "h-8 w-full min-w-0 rounded-lg border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12px] outline-none focus:border-[var(--waftmail-accent)]";
const BUTTONS = "flex flex-wrap justify-end gap-1.5";

function RecoveryInput({ value, change, disabled }: { value: string; change: (key: string) => void; disabled: boolean }) {
  return <label className="block space-y-1 text-[11.5px] font-medium">
    <span>{uiText("恢复密钥")}</span>
    <input className={INPUT} type="password" autoComplete="off" maxLength={64} spellCheck={false}
      value={value} onChange={(event) => change(event.currentTarget.value)} readOnly={disabled} required />
  </label>;
}

function AccountOutcomes({ rows }: { rows: WebDavCredentialRow[] }) {
  const labels: Record<WebDavCredentialRow["outcome"], string> = {
    ready: uiText("可恢复"),
    restored: uiText("已登录"),
    alreadyConnected: uiText("保留本机凭据"),
    missingAccount: uiText("请先同步账号配置"),
    serverChanged: uiText("服务器不同 · 请手动登录"),
    loginFailed: uiText("验证失败 · 待登录"),
    unavailable: uiText("暂未恢复，请重试"),
  };
  return rows.length ? (
    <ul className="max-h-48 divide-y divide-[var(--waftmail-border-subtle)] overflow-y-auto rounded-lg border border-[var(--waftmail-border-subtle)] px-3">
      {rows.map((row) => (
        <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2 text-[11.5px]">
          <span className="min-w-0 break-all">{row.email}</span>
          <span className="flex items-center gap-1 text-[var(--waftmail-ink-2)]">
            {row.outcome === "restored" && <Check className="size-3.5 text-[var(--waftmail-accent)]" aria-hidden />}
            {labels[row.outcome]}
          </span>
        </li>
      ))}
    </ul>
  ) : <p className="text-[11.5px] text-[var(--waftmail-ink-2)]">{uiText("此备份没有可恢复的邮箱凭据")}</p>;
}

export function WebDavCredentialSettings() {
  const locale = useUiLanguage();
  const accounts = useWaftmailStore((s) => s.accounts);
  const organization = useWaftmailStore((s) => s.settings.accountOrganization);
  const [status, setStatus] = useState<WebDavCredentialStatus | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [key, setKey] = useState("");
  const [keyRequired, setKeyRequired] = useState(false);
  const [backup, setBackup] = useState<WebDavCredentialBackup | null>(null);
  const [restore, setRestore] = useState<WebDavCredentialRestore | null>(null);
  const [result, setResult] = useState<WebDavCredentialRow[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savedKey, setSavedKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(false);
  const pending = useRef<string | null>(null);
  const keyOutput = useRef<HTMLInputElement>(null);

  const eligible = accounts.filter((account) => account.authMethod === "password" && account.provider !== "demo" && !account.needsReauth);
  const available = selected.filter((id) => eligible.some((account) => account.id === id));
  const ready = restore?.rows.filter((row) => row.outcome === "ready").length ?? 0;
  const operation = status?.operation;

  async function load() {
    const next = await api.webdavCredentialsStatus();
    if (active.current) setStatus(next);
  }

  function cancelPending() {
    const token = pending.current;
    pending.current = null;
    if (token) void api.cancelWebdavCredentialPreview(token).catch(() => {});
  }

  useEffect(() => {
    active.current = true;
    const reload = () => void load().catch((reason) => {
      if (active.current) setError(uiDiagnostic(reason));
    });
    reload();
    const onChange = api.onMailCredentialSyncChanged(reload);
    return () => {
      active.current = false;
      cancelPending();
      void onChange.then((off) => off()).catch(() => {});
    };
  }, []);

  function start(next: Step | null) {
    cancelPending();
    setKey("");
    setError(null);
    setKeyRequired(false);
    setBackup(null);
    setRestore(null);
    setRevealed(false);
    setCopied(false);
    setSavedKey(false);
    if (next === "select") setSelected(status?.selectedIds ?? []);
    setStep(next);
  }

  async function perform(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (reason) {
      if (active.current) setError(uiDiagnostic(reason));
    } finally {
      if (active.current) setBusy(false);
    }
  }

  function claim(token: string | null) {
    if (!active.current) {
      if (token) void api.cancelWebdavCredentialPreview(token).catch(() => {});
      return false;
    }
    pending.current = token;
    return true;
  }

  function prepare(event: FormEvent) {
    event.preventDefault();
    void perform(async () => {
      const preview = await api.prepareWebdavCredentials(available, keyRequired ? key : null);
      if (!claim(preview.token)) return;
      setKey("");
      if (preview.token) {
        setBackup(preview);
        setStep("backup");
      } else {
        setKeyRequired(true);
      }
    });
  }

  async function withdraw() {
    try {
      if (await api.disableWebdavCredentials(keyRequired ? key : null)) start(null);
      else setKeyRequired(true);
    } catch (reason) {
      if (!keyRequired) start(null);
      throw reason;
    } finally {
      await load().catch(() => {});
    }
  }

  const needsKey = keyRequired && !key.trim();
  const recoveryInput = keyRequired && <RecoveryInput value={key} change={setKey} disabled={busy} />;
  const cancel = <PressButton disabled={busy} onClick={() => start(null)}>{uiText("取消")}</PressButton>;
  const working = busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />;
  const title = uiText("加密同步邮箱登录凭据");
  const issue = error || (!step && status?.issue && uiDiagnostic(status.issue));

  return (
    <section aria-label={title}>
      <SettingsToggleRow title={title} checked={!!status?.enabled} disabled={!status || busy || !!operation}
        onChange={(enabled) => start(enabled ? "select" : "disable")}
        description={operation === "backup" ? uiText("备份结果待确认")
          : operation === "withdraw" ? uiText("撤回备份待完成")
          : status?.enabled ? uiText("已选择 {0} 个邮箱", status.selectedIds.length)
          : uiText("换机时一次恢复所选邮箱的登录。")} />
      {!step && operation && keyRequired && <div className="px-4 pb-2">{recoveryInput}</div>}
      {!step && (
        <div className="flex flex-wrap gap-1 px-3 pb-2">
          {operation === "backup" ? <>
            <PressButton variant="subtle" disabled={busy || needsKey} onClick={() => void perform(async () => {
              try {
                if (await api.retryWebdavCredentials(keyRequired ? key : null)) start(null);
                else setKeyRequired(true);
              } finally {
                await load().catch(() => {});
              }
            })}>{working}{uiText("重试备份")}</PressButton>
            <PressButton disabled={busy} onClick={() => start("disable")}>{uiText("撤回备份")}</PressButton>
          </> : operation === "withdraw" ? (
            <PressButton variant="subtle" disabled={busy || needsKey} onClick={() => void perform(withdraw)}>{working}{uiText("继续撤回")}</PressButton>
          ) : <>
            <PressButton disabled={!status || busy} onClick={() => start("unlock")}>{uiText("恢复邮箱登录")}</PressButton>
            {status?.enabled && <PressButton disabled={busy} onClick={() => start("select")}>{uiText("选择邮箱")}</PressButton>}
          </>}
        </div>
      )}
      {issue && <p role="alert" className="break-words px-4 pb-2 text-[11.5px] text-[var(--waftmail-amber)]">{issue}</p>}

      {step === "select" && (
        <form className="space-y-2.5 px-4 pb-3" onSubmit={prepare}>
          <p className="text-[11.5px] text-[var(--waftmail-ink-2)]">{uiText("仅可选择已用密码或授权码登录的邮箱。")}</p>
          <fieldset disabled={busy} className="max-h-48 divide-y divide-[var(--waftmail-border-subtle)] overflow-y-auto rounded-lg border border-[var(--waftmail-border-subtle)] px-3">
            {eligible.length ? eligible.map((account) => (
              <label key={account.id} className="flex cursor-pointer items-center gap-2.5 py-2 text-[12px]">
                <input type="checkbox" className="shrink-0 accent-[var(--waftmail-accent)]" checked={selected.includes(account.id)}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setSelected((current) => checked ? [...current, account.id] : current.filter((id) => id !== account.id));
                  }} />
                <span className="min-w-0 break-all">
                  {mailboxName(account, organization) !== account.email && <span className="mr-2 font-medium">{mailboxName(account, organization)}</span>}
                  {account.email}
                </span>
              </label>
            )) : <p className="py-2 text-[11.5px] text-[var(--waftmail-ink-2)]">{uiText("暂无可同步登录凭据的邮箱")}</p>}
          </fieldset>
          {keyRequired && <div className="space-y-1.5">
            <p className="text-[11.5px] text-[var(--waftmail-ink-2)]">{uiText("网盘已有凭据备份，请输入原来的恢复密钥。")}</p>
            <RecoveryInput value={key} change={setKey} disabled={busy} />
          </div>}
          <div className={BUTTONS}>
            {cancel}
            <PressButton variant="primary" type="submit" disabled={busy || available.length === 0 || (keyRequired && !key.trim())}>{working}{uiText("下一步")}</PressButton>
          </div>
        </form>
      )}

      {step === "backup" && backup?.token && (
        <div className="space-y-2.5 px-4 pb-3">
          {backup.recoveryKey ? <>
            <label className="block text-[12px] font-medium" htmlFor="webdav-generated-recovery-key">{uiText("保存恢复密钥")}</label>
            <p className="text-[11.5px] text-[var(--waftmail-ink-2)]">{uiText("请将密钥保存在密码管理器或离线备份中，新电脑恢复邮箱时需要它。")}</p>
            <div className="flex items-center gap-1.5">
              <input id="webdav-generated-recovery-key" ref={keyOutput} className={INPUT} type={revealed ? "text" : "password"}
                autoComplete="off" spellCheck={false} value={backup.recoveryKey} readOnly />
              <PressButton size="icon" tooltip={revealed ? uiText("隐藏密钥") : uiText("显示密钥")} onClick={() => setRevealed(!revealed)}>
                {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              </PressButton>
              <PressButton size="icon" tooltip={copied ? uiText("已复制") : uiText("复制")} onClick={() => {
                const selectKey = () => {
                  setRevealed(true);
                  requestAnimationFrame(() => keyOutput.current?.select());
                };
                if (navigator.clipboard) {
                  void navigator.clipboard.writeText(backup.recoveryKey!).then(() => setCopied(true)).catch(selectKey);
                } else {
                  selectKey();
                }
              }}>{copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}</PressButton>
            </div>
            <label className="flex items-center gap-2 text-[11.5px]">
              <input type="checkbox" checked={savedKey} disabled={busy} onChange={(event) => setSavedKey(event.currentTarget.checked)} className="accent-[var(--waftmail-accent)]" />
              {uiText("我已保存恢复密钥")}
            </label>
          </> : (
            <p className="text-[11.5px] text-[var(--waftmail-ink-2)]">{backup.replacesOtherDevice
              ? uiText("确认后，由这台电脑更新所选邮箱的加密备份。")
              : uiText("确认后，网盘备份将按本次所选邮箱更新。")}</p>
          )}
          <div className={BUTTONS}>
            {cancel}
            <PressButton variant="primary" disabled={busy || (!!backup.recoveryKey && !savedKey)} onClick={() => void perform(async () => {
              try {
                await api.confirmWebdavCredentials(backup.token!);
              } finally {
                start(null);
                await load().catch(() => {});
              }
            })}>
              {working}{uiText("同步所选凭据")}
            </PressButton>
          </div>
        </div>
      )}

      {step === "unlock" && (
        <form className="space-y-2.5 px-4 pb-3" onSubmit={(event) => {
          event.preventDefault();
          void perform(async () => {
            const preview = await api.previewWebdavCredentialRestore(key);
            if (!claim(preview.token)) return;
            setKey("");
            setRestore(preview);
            setStep("preview");
          });
        }}>
          <RecoveryInput value={key} change={setKey} disabled={busy} />
          <div className={BUTTONS}>
            {cancel}
            <PressButton variant="primary" type="submit" disabled={busy || !key.trim()}>{working}{uiText("预览要恢复的邮箱")}</PressButton>
          </div>
        </form>
      )}

      {step === "preview" && restore && (
        <div className="space-y-2.5 px-4 pb-3">
          <p className="text-[11.5px] text-[var(--waftmail-ink-2)]">
            {uiText("备份于 {0}", new Date(restore.updatedAt).toLocaleString(locale))}
          </p>
          <AccountOutcomes rows={restore.rows} />
          <div className={BUTTONS}>
            {cancel}
            <PressButton variant="primary" disabled={busy || !restore.token || !ready} onClick={() => void perform(async () => {
              try {
                setResult(await api.confirmWebdavCredentialRestore(restore.token!));
                start("result");
              } catch (reason) {
                start("unlock");
                throw reason;
              }
            })}>
              {working}{busy ? uiText("正在验证邮箱登录…") : uiText("恢复并登录 {0} 个邮箱", ready)}
            </PressButton>
          </div>
        </div>
      )}

      {step === "result" && (
        <div className="space-y-2 px-4 pb-3">
          <h4 className="text-[12px] font-medium">{uiText("邮箱恢复结果")}</h4>
          <AccountOutcomes rows={result} />
          <div className={BUTTONS}><PressButton onClick={() => start(null)}>{uiText("完成")}</PressButton></div>
        </div>
      )}

      {step === "disable" && (
        <div className="space-y-2 px-4 pb-3">
          <p className="text-[11.5px] text-[var(--waftmail-ink-2)]">{uiText("关闭后清除本机发布的云端凭据，已登录的邮箱可以继续使用。")}</p>
          {recoveryInput}
          <div className={BUTTONS}>
            {cancel}
            <PressButton variant="danger" disabled={busy || needsKey} onClick={() => void perform(withdraw)}>
              {working}{operation ? uiText("撤回备份") : uiText("关闭凭据同步")}
            </PressButton>
          </div>
        </div>
      )}
    </section>
  );
}
