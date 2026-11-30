import { uiDiagnostic, uiText, useUiLanguage } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, type Variants } from "motion/react";
import {
  Archive,
  Clock,
  Reply,
  Star,
  Trash2,
  CheckCircle2,
  ArrowLeft,
  KeyRound,
  Copy,
  Check,
  Languages,
} from "lucide-react";
import { toast } from "sonner";
import { useWaftmailSelect } from "@/store/useWaftmailStore";
import { PressButton } from "@/components/motion/PressButton";
import { AnimatedNumber } from "@/components/motion/AnimatedNumber";
import { MailListError } from "@/components/MailListError";
import { SnoozePopover } from "@/components/SnoozePopover";
import {
  SandboxedEmailFrame,
  type EmailTranslationState,
} from "@/components/SandboxedEmailFrame";
import { SecurityCard } from "@/components/SecurityCard";
import { AiReplyPopover } from "@/components/AiReplyPopover";
import { getAvatarStyle } from "@/lib/avatarPalette";
import {
  EASE_APPLE,
  SPRING_GENTLE,
  SPRING_TACTILE,
  TRANSITION_BASE,
  TRANSITION_FAST,
} from "@/lib/motion";
import { sanitizeEmailHtml } from "@/lib/emailSanitizer";
import { useDefaultRemoteImages, useMessageBody } from "@/lib/messageBody";
import {
  detectNeedsTranslation,
  isAlreadyInTarget,
  languageLabel,
} from "@/lib/emailTranslator";
import { latestReplyMessage } from "@/lib/reply";
import { cn } from "@/lib/cn";
import { api } from "@/lib/tauri";
import type { ThreadDetail } from "@/types/mail";

type ExitDirection = "archive" | "snooze" | "trash";

const flowCardVariants: Variants = {
  enter: {
    opacity: 0,
    y: 12,
    scale: 0.99,
  },
  center: {
    opacity: 1,
    x: 0,
    y: 0,
    scale: 1,
    transition: SPRING_GENTLE,
  },
  exit: (dir: ExitDirection) => {
    if (dir === "snooze") {
      return {
        opacity: 0,
        x: 24,
        y: -24,
        scale: 0.96,
        transition: { duration: 0.16, ease: EASE_APPLE },
      };
    }
    if (dir === "trash") {
      return {
        opacity: 0,
        y: 22,
        scale: 0.95,
        transition: { duration: 0.16, ease: EASE_APPLE },
      };
    }
    return {
      opacity: 0,
      x: -44,
      scale: 0.98,
      transition: { duration: 0.16, ease: EASE_APPLE },
    };
  },
};

export function FlowView() {
  const locale = useUiLanguage();
  const {
    accounts,
    threads,
    flowIndex,
    flowHandledToday,
    flowActionPending,
    listStatus,
    refreshThreads,
    settings,
    resolvedTheme,
    translationConfig,
    stepFlow,
    mutateThreads,
    setViewMode,
    setSettingsOpen,
    openReply,
    selectThread,
  } = useWaftmailSelect(
    "accounts",
    "threads",
    "flowIndex",
    "flowHandledToday",
    "flowActionPending",
    "listStatus",
    "refreshThreads",
    "settings",
    "resolvedTheme",
    "translationConfig",
    "stepFlow",
    "mutateThreads",
    "setViewMode",
    "setSettingsOpen",
    "openReply",
    "selectThread"
  );

  const current = threads[flowIndex] ?? threads[0] ?? null;
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [exitDir, setExitDir] = useState<ExitDirection>("archive");
  const [otpCopied, setOtpCopied] = useState(false);
  const [imagesAllowedFor, setImagesAllowedFor] = useState<string | null>(null);

  const [translationTarget, setTranslationTarget] = useState<string | null>(null);
  const [translationNonce, setTranslationNonce] = useState(0);
  const [translationForceRefresh, setTranslationForceRefresh] = useState(false);
  const [trState, setTrState] = useState<EmailTranslationState>({
    status: "idle",
  });
  const [translatedSubject, setTranslatedSubject] = useState<string | null>(
    null
  );
  const [dismissedSuggest, setDismissedSuggest] = useState(false);
  const subjectReqRef = useRef(0);
  const autoCheckedRef = useRef<string | null>(null);
  const toggleHandlerRef = useRef<() => void>(() => {});

  const isDark = resolvedTheme === "dark";
  const defaultTargetLang = translationConfig?.targetLanguage || "zh-CN";

  useEffect(() => {
    subjectReqRef.current += 1;
    autoCheckedRef.current = null;
    setTranslationTarget(null);
    setTranslationForceRefresh(false);
    setTrState({ status: "idle" });
    setTranslatedSubject(null);
    setDismissedSuggest(false);
  }, [current?.id, current?.lastDate]);

  useEffect(() => setImagesAllowedFor(null), [current?.id]);

  useEffect(() => {
    if (!current) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    void api.getThreadDetail(current.id).then((res) => {
      if (!cancelled) setDetail(res);
    }).catch((e) => { if (!cancelled) toast.error(uiDiagnostic(e)); });
    return () => {
      cancelled = true;
    };
  }, [current]);

  const lastMessage =
    detail && current && detail.summary.id === current.id && detail.summary.lastDate === current.lastDate && detail.summary.messageCount === current.messageCount
      ? latestReplyMessage(detail.messages)
      : null;
  const { message: rendered, error: bodyError } = useMessageBody(lastMessage, true);
  const imageKey = lastMessage && JSON.stringify([lastMessage.id, lastMessage.bodyVersion]);

  const startTranslate = (targetLang: string, forceRefresh = false) => {
    if (!current) return;
    setDismissedSuggest(false);
    setTranslationTarget(targetLang);
    setTranslationForceRefresh(forceRefresh);
    setTranslationNonce((n) => n + 1);

    const subj = current.subject;
    const reqId = ++subjectReqRef.current;
    if (subj && !isAlreadyInTarget(subj, targetLang)) {
      void api
        .translateSegments({
          messageId: `${current.id}:subject`,
          targetLang,
          segments: [subj],
          forceRefresh,
        })
        .then((res) => {
          if (reqId !== subjectReqRef.current) return;
          const tr = res.translations[0];
          if (tr && tr.trim()) {
            setTranslatedSubject(tr.trim());
          }
        })
        .catch(() => {});
    } else {
      setTranslatedSubject(null);
    }
  };

  const showOriginal = () => {
    subjectReqRef.current += 1;
    setTranslationTarget(null);
    setTranslationForceRefresh(false);
    setTrState({ status: "idle" });
    setTranslatedSubject(null);
  };

  toggleHandlerRef.current = () => {
    if (!current || !lastMessage) return;
    if (translationTarget) {
      showOriginal();
    } else {
      startTranslate(defaultTargetLang, false);
    }
  };

  useEffect(() => {
    const onToggle = () => toggleHandlerRef.current();
    window.addEventListener("waftmail:toggle-translate", onToggle);
    return () => window.removeEventListener("waftmail:toggle-translate", onToggle);
  }, []);

  // Translation has no status bar: the toolbar button shows the state, and a failure is
  // reported once while the mail falls back to the original text.
  useEffect(() => {
    if (trState.status !== "failed") return;
    toast.error(trState.error || uiText("翻译失败"), {
      action: {
        label: uiText("翻译设置"),
        onClick: () => setSettingsOpen(true, "translation"),
      },
    });
    showOriginal();
  }, [trState.status, trState.error]);

  useEffect(() => {
    if (!current || !lastMessage) return;
    if (autoCheckedRef.current === current.id) return;
    autoCheckedRef.current = current.id;

    if (translationConfig?.autoTranslate !== "always" || current.isSpam) return;
    const sample = `${current.subject}\n${lastMessage.textBody || lastMessage.snippet}`;
    if (detectNeedsTranslation(sample, defaultTargetLang)) {
      startTranslate(defaultTargetLang, false);
    }
  }, [current, lastMessage, translationConfig?.autoTranslate, defaultTargetLang]);

  const { allowByDefault, onLocalAnalysis } = useDefaultRemoteImages(lastMessage, settings.blockRemoteImages);
  const allowRemoteImages = allowByDefault || (imageKey !== null && imageKey === imagesAllowedFor);
  const sanitized = useMemo(() => {
    if (!rendered) return null;
    return sanitizeEmailHtml(rendered.htmlBody || rendered.textBody, {
      allowRemoteImages,
      blockTrackers: settings.blockTrackers,
      attachments: rendered.attachments,
    });
  }, [
    rendered,
    allowRemoteImages,
    settings.blockTrackers,
  ]);

  const totalSession = threads.length + flowHandledToday;
  const progressPct =
    totalSession > 0 ? Math.round((flowHandledToday / totalSession) * 100) : 100;

  if (!current) {
    if (listStatus !== "ready") {
      return (
        <div className="flex-1 h-full flex flex-col bg-[var(--waftmail-paper)]">
          <div data-tauri-drag-region className="h-[52px] shrink-0" />
          {listStatus === "error" ? (
            <MailListError centered onRetry={() => void refreshThreads()} />
          ) : (
            <p role="status" className="m-auto text-[13px] text-[var(--waftmail-ink-3)]">{uiText("正在加载邮件…")}</p>
          )}
        </div>
      );
    }
    return (
      <div className="flex-1 h-full flex flex-col bg-[var(--waftmail-paper)]">
        <div data-tauri-drag-region className="h-[52px] shrink-0" />
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <motion.div
            initial={{ scale: 0.92, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={SPRING_GENTLE}
            className="max-w-sm space-y-4"
          >
            <div className="mx-auto w-14 h-14 rounded-2xl bg-[rgba(22,163,74,0.12)] text-[var(--waftmail-green)] flex items-center justify-center">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h2 className="text-[20px] font-semibold text-[var(--waftmail-ink)]">
              {uiText("待处理已清空")}
            </h2>
            <p className="text-[13px] text-[var(--waftmail-ink-2)] leading-relaxed">
              {uiText("今天已处理 {0} 封邮件。保持从容与专注。", new Intl.NumberFormat(locale).format(flowHandledToday))}
            </p>
            <PressButton
              variant="subtle"
              size="md"
              onClick={() => setViewMode("inbox")}
              className="rounded-full"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{uiText("返回收件箱")}</span>
            </PressButton>
          </motion.div>
        </div>
      </div>
    );
  }

  const sender = lastMessage?.from ?? current.participants[0] ?? {
    name: uiText("未知发件人"),
    email: "",
  };
  const ownEmail = accounts.find((a) => a.id === current.accountId)?.email || current.accountEmail;
  const earlierRisk = detail?.messages.some((m) =>
    m.id !== lastMessage?.id && m.securityAnalysis && m.securityAnalysis.riskLevel !== "safe");

  const suggestTranslation =
    translationConfig?.autoTranslate === "suggest" &&
    !translationTarget &&
    !dismissedSuggest &&
    !current.isSpam &&
    Boolean(lastMessage) &&
    detectNeedsTranslation(
      `${current.subject}\n${lastMessage?.textBody || lastMessage?.snippet || ""}`,
      defaultTargetLang
    );

  const displaySubject =
    translationTarget && translatedSubject ? translatedSubject : current.subject;
  const avatarStyle = getAvatarStyle(sender.email || sender.name, isDark);

  const handleStep = (dir: ExitDirection, snoozeUntil?: number) => {
    if (flowActionPending) return;
    setExitDir(dir);
    if (dir === "trash") {
      void mutateThreads([current.id], "trash");
    } else if (dir === "snooze") {
      void stepFlow("snooze", snoozeUntil);
    } else {
      void stepFlow("archive");
    }
  };

  return (
    <div className="relative flex-1 h-full flex flex-col bg-[var(--waftmail-paper)] overflow-hidden">
      {/* Draggable Calm 52px Header with Bottom Progress Hairline */}
      <div className="relative shrink-0">
        <div
          data-tauri-drag-region
          className="h-[52px] px-8 flex items-center justify-between text-[12px] text-[var(--waftmail-ink-3)]"
        >
          <span className="font-medium text-[var(--waftmail-ink-2)] flex items-center gap-1">
            {uiText("待处理 · 还剩")} <AnimatedNumber value={threads.length} /> {uiText("封")}
          </span>
          <span className="flex items-center gap-1 tabular-nums">
            {uiText("今日已处理")} <AnimatedNumber value={flowHandledToday} /> {uiText("封")}
          </span>
        </div>
        <div className="h-[1.5px] w-full bg-[var(--waftmail-border-subtle)]">
          <motion.div
            className="h-full bg-[var(--waftmail-accent)]"
            initial={false}
            animate={{ width: `${progressPct}%` }}
            transition={SPRING_GENTLE}
          />
        </div>
      </div>
      {listStatus === "error" && (
        <MailListError centered={false} onRetry={() => void refreshThreads()} />
      )}

      {/* Full-Content Calm Reading Surface */}
      <div className="flex-1 overflow-y-auto waftmail-scroll px-8 pt-4 pb-28">
        <div className="max-w-[740px] mx-auto">
          <AnimatePresence mode="wait" custom={exitDir}>
            <motion.div
              key={current.id}
              custom={exitDir}
              variants={flowCardVariants}
              initial="enter"
              animate="center"
              exit="exit"
              className="space-y-5"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[12.5px] font-semibold shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.06)]"
                    style={avatarStyle}
                  >
                    {sender.name.slice(0, 1).toUpperCase()}
                  </div>
                  <div>
                    <div className="text-[13.5px] font-semibold text-[var(--waftmail-ink)]">
                      {sender.name}
                    </div>
                    <div className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                      {sender.email}
                    </div>
                  </div>
                </div>
                <span className="text-[12px] text-[var(--waftmail-ink-3)] tabular-nums">
                  {new Date(current.lastDate).toLocaleString(locale, {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>

              <h2 className="text-[20px] font-semibold tracking-[-0.022em] leading-[1.35] text-[var(--waftmail-ink)] waftmail-selectable">
                {displaySubject || uiText("(无主题)")}
              </h2>

              {lastMessage && (
                <SecurityCard
                  key={lastMessage.id}
                  message={lastMessage}
                  onLocalAnalysis={onLocalAnalysis}
                  blockedTrackers={sanitized?.blockedTrackerCount ?? 0}
                  trackerVendors={sanitized?.blockedTrackerVendors}
                />
              )}

              {earlierRisk && (
                <button type="button" className="text-xs text-[var(--waftmail-amber)] underline"
                  onClick={() => { setViewMode("inbox"); void selectThread(current.id); }}>
                  {uiText("查看会话中其他有风险提示的邮件")}
                </button>
              )}
              <AnimatePresence initial={false}>
                {suggestTranslation && (
                  <motion.div
                    key="flow-translate-bar"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={TRANSITION_BASE}
                    className="overflow-hidden"
                  >
                    <div className="rounded-lg border border-[var(--waftmail-border-subtle)] bg-[var(--waftmail-wash)] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--waftmail-ink-2)]">
                      <div className="flex items-center gap-2">
                        <Languages className="w-3.5 h-3.5 text-[var(--waftmail-accent)] shrink-0" />
                        <span>{uiText("检测到外语邮件内容")}</span>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            startTranslate(defaultTargetLang, false)
                          }
                          className="font-medium text-[var(--waftmail-accent-text)] hover:underline cursor-default"
                        >
                          {uiText("翻译为{0}", languageLabel(defaultTargetLang))}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDismissedSuggest(true)}
                          className="text-[var(--waftmail-ink-3)] hover:text-[var(--waftmail-ink)] cursor-default"
                        >
                          {uiText("忽略")}
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {current.otpCode && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-2.5 rounded-lg border border-[var(--waftmail-border)] bg-[var(--waftmail-wash)] px-3 py-1">
                    <KeyRound className="w-3.5 h-3.5 text-[var(--waftmail-accent)]" />
                    <span className="font-mono text-[14px] font-bold tracking-widest text-[var(--waftmail-ink)]">
                      {current.otpCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(current.otpCode!);
                        setOtpCopied(true);
                        toast.success(uiText("验证码 {0} 已复制", current.otpCode));
                        window.setTimeout(() => setOtpCopied(false), 1400);
                      }}
                      className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--waftmail-accent-text)] hover:underline cursor-default press-scale"
                    >
                      <AnimatePresence mode="wait" initial={false}>
                        {otpCopied ? (
                          <motion.span
                            key="ok"
                            initial={{ scale: 0.6, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.6, opacity: 0 }}
                            transition={SPRING_TACTILE}
                            className="inline-flex items-center gap-1 text-[var(--waftmail-green)]"
                          >
                            <Check className="w-3 h-3" />
                            <span>{uiText("已复制")}</span>
                          </motion.span>
                        ) : (
                          <motion.span
                            key="copy"
                            initial={{ scale: 0.85, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.85, opacity: 0 }}
                            transition={TRANSITION_FAST}
                            className="inline-flex items-center gap-1"
                          >
                            <Copy className="w-3 h-3" />
                            <span>{uiText("复制")}</span>
                          </motion.span>
                        )}
                      </AnimatePresence>
                    </button>
                  </div>
                </div>
              )}

              {!!sanitized?.blockedImageCount && imageKey && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--waftmail-wash)] px-3 py-2 text-xs">
                  <span>{uiText("已屏蔽 {0} 张远程图片", sanitized.blockedImageCount)}</span>
                  <button type="button" onClick={() => setImagesAllowedFor(imageKey)}
                    className="font-medium underline text-[var(--waftmail-accent-text)]">
                    {uiText("显示这封邮件的图片")}
                  </button>
                </div>
              )}
              {sanitized ? (
                <SandboxedEmailFrame key={lastMessage?.id}
                  html={sanitized.html}
                  allowRemoteImages={allowRemoteImages}
                  darken={settings.darkenMessages}
                  isDark={isDark}
                  declaresDarkScheme={sanitized.declaresDarkScheme}
                  textZoom={settings.textZoom}
                  messageId={lastMessage?.id}
                  translationTarget={translationTarget}
                  translationNonce={translationNonce}
                  translationForceRefresh={translationForceRefresh}
                  translationProvider={translationConfig?.provider || "google"}
                  onTranslationUpdate={setTrState}
                />
              ) : (
                <div className="text-[14px] text-[var(--waftmail-ink-2)] leading-relaxed">
                  {bodyError ?? current.snippet}
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Floating Frosted Action Dock */}
      <div className="pointer-events-none absolute bottom-6 left-0 right-0 flex justify-center z-20">
        <div className="pointer-events-auto waftmail-glass border border-[var(--waftmail-border-strong)] rounded-full px-2.5 py-1.5 shadow-[var(--waftmail-modal-shadow)] flex items-center gap-1.5">
          <PressButton
            variant="primary"
            size="md"
            disabled={flowActionPending}
            onClick={() => handleStep("archive")}
            className="rounded-full"
          >
            <Archive className="w-4 h-4" />
            <span>{uiText("完成")}</span>
            <kbd className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-mono">
              E
            </kbd>
          </PressButton>

          <SnoozePopover onSelect={(until) => handleStep("snooze", until)}>
            <PressButton variant="subtle" size="md" disabled={flowActionPending} className="rounded-full">
              <Clock className="w-4 h-4 text-[var(--waftmail-amber)]" />
              <span>{uiText("稍后")}</span>
              <kbd className="rounded bg-[var(--waftmail-wash)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--waftmail-ink-3)]">
                L
              </kbd>
            </PressButton>
          </SnoozePopover>

          {lastMessage && <AiReplyPopover message={lastMessage} ownEmail={ownEmail} />}

          <PressButton
            variant={translationTarget ? "subtle" : "ghost"}
            size="md"
            disabled={!lastMessage}
            tooltip={translationTarget ? uiText("显示原文") : uiText("翻译邮件")}
            onClick={() => toggleHandlerRef.current()}
            className={cn(
              "rounded-full",
              translationTarget &&
                "text-[var(--waftmail-accent-text)] bg-[var(--waftmail-accent-soft)]"
            )}
          >
            <Languages
              className={cn(
                "w-4 h-4",
                trState.status === "working" && "animate-pulse"
              )}
            />
            <span>{translationTarget ? uiText("原文") : uiText("翻译")}</span>
            <kbd className="rounded bg-[var(--waftmail-wash)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--waftmail-ink-3)]">
              T
            </kbd>
          </PressButton>

          <PressButton
            variant="ghost"
            size="md"
            disabled={!lastMessage}
            onClick={() => lastMessage && void openReply(lastMessage, "reply")}
            className="rounded-full"
          >
            <Reply className="w-4 h-4" />
            <span>{uiText("回复")}</span>
          </PressButton>

          <PressButton
            size="icon"
            tooltip={uiText("星标")}
            onClick={() =>
              void mutateThreads(
                [current.id],
                current.isStarred ? "unstar" : "star"
              )
            }
            className="rounded-full"
          >
            <motion.span
              key={current.isStarred ? "s" : "u"}
              initial={current.isStarred ? { scale: 0.7 } : false}
              animate={
                current.isStarred
                  ? { scale: [1, 1.28, 0.94, 1] }
                  : { scale: 1 }
              }
              transition={SPRING_TACTILE}
              className="inline-flex"
            >
              <Star
                className={
                  current.isStarred
                    ? "w-4 h-4 fill-[var(--waftmail-amber)] text-[var(--waftmail-amber)]"
                    : "w-4 h-4"
                }
              />
            </motion.span>
          </PressButton>

          <PressButton
            size="icon"
            variant="danger"
            tooltip={uiText("移至废纸篓")}
            disabled={flowActionPending}
            onClick={() => handleStep("trash")}
            className="rounded-full"
          >
            <Trash2 className="w-4 h-4" />
          </PressButton>
        </div>
      </div>
    </div>
  );
}
