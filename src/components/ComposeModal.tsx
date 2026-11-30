import { uiDiagnostic, uiText, useUiLanguage } from "@/i18n";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import * as Popover from "@radix-ui/react-popover";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import {
  X,
  Maximize2,
  Minimize2,
  Send,
  Bold,
  Italic,
  Underline as UnderlineIcon,
  List,
  ListOrdered,
  Paperclip,
  Sparkles,
  Wand2,
  Check,
  RotateCcw,
  ChevronDown,
  Save,
} from "lucide-react";
import { toast } from "sonner";
import { useWaftmailSelect } from "@/store/useWaftmailStore";
import { PressButton } from "@/components/motion/PressButton";
import { ProviderIcon } from "@/components/ProviderIcon";
import { EASE_APPLE, SPRING_GENTLE, TRANSITION_FAST } from "@/lib/motion";
import { confirmMailAction } from "@/lib/mailConfirmation";
import { api } from "@/lib/tauri";
import type {
  AiPolishResponse,
  ComposeAttachment,
  ComposeRequest,
  ContactSuggestion,
} from "@/types/mail";
import { cn } from "@/lib/cn";

const AI_POLISH_ACTIONS = [
  { id: "polish", label: "润色优化" },
  { id: "organize", label: "整理结构" },
  { id: "shorter", label: "更简洁" },
  { id: "longer", label: "更详尽" },
  { id: "formal", label: "更专业" },
  { id: "friendly", label: "更友好" },
  { id: "grammar", label: "纠错排版" },
  { id: "translate_en", label: "译英文" },
  { id: "translate_zh", label: "译中文" },
] as const;

function withPendingAddresses(list: string[], input: string) {
  const result = [...list];
  const seen = new Set(list.map((address) => address.toLowerCase()));
  for (const part of input.split(/[,;，；\s]+/).filter(Boolean)) {
    const key = part.toLowerCase();
    if (!seen.has(key)) { result.push(part); seen.add(key); }
  }
  return result;
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve(result.includes(",") ? result.split(",")[1] : "");
    };
    reader.readAsDataURL(file);
  });
}

function draftFingerprint(req: ComposeRequest): string {
  return JSON.stringify([
    req.accountId,
    req.to,
    req.cc,
    req.bcc,
    req.subject,
    req.htmlBody,
    req.attachments.map((a) => [
      a.filename,
      a.stagedId ?? a.dataBase64.length,
    ]),
  ]);
}

export function ComposeModal({ saveBeforeRestart }: { saveBeforeRestart?: Ref<() => Promise<boolean>> }) {
  useUiLanguage();
  const {
    compose: liveCompose,
    accounts,
    aiConfig,
    closeCompose,
    toggleComposeFullscreen,
    sendCompose,
    setSettingsOpen,
    refreshAll,
  } = useWaftmailSelect(
    "compose",
    "accounts",
    "aiConfig",
    "closeCompose",
    "toggleComposeFullscreen",
    "sendCompose",
    "setSettingsOpen",
    "refreshAll"
  );

  // This sheet keeps animating for a moment after it is closed, while the store may already
  // describe the next draft. Work from the draft it was opened with, and stay inert once closed.
  const [compose] = useState(liveCompose);
  const isPresent = useIsPresent();
  const present = useRef(true);
  present.current = isPresent;

  const [accountId, setAccountId] = useState(compose.accountId);
  const [fromPickerOpen, setFromPickerOpen] = useState(false);
  const [toList, setToList] = useState<string[]>(compose.to);
  const [toInput, setToInput] = useState("");
  const [ccList, setCcList] = useState<string[]>(compose.cc);
  const [ccInput, setCcInput] = useState("");
  const [showCc, setShowCc] = useState(compose.cc.length > 0);
  const [bccList, setBccList] = useState<string[]>(compose.bcc);
  const [bccInput, setBccInput] = useState("");
  const [showBcc, setShowBcc] = useState(compose.bcc.length > 0);
  const [subject, setSubject] = useState(compose.subject);
  const [attachments, setAttachments] = useState<ComposeAttachment[]>(
    compose.attachments
  );
  const [suggestions, setSuggestions] = useState<ContactSuggestion[]>([]);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiPreview, setAiPreview] = useState<AiPolishResponse | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [revision, setRevision] = useState(0);
  const [readingFiles, setReadingFiles] = useState(0);
  const attachmentInput = useRef<HTMLInputElement>(null);
  const [, setEditorTick] = useState(0);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: false, underline: false }),
      Underline,
      Link.configure({ openOnClick: false }),
      TextStyle,
      Color,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Placeholder.configure({ placeholder: uiText("输入正文内容…（支持 ⌘↩ 发送）") }),
    ],
    content: compose.htmlBody || "",
    onUpdate: () => setRevision((n) => n + 1),
    onTransaction: () => setEditorTick((n) => n + 1),
  });

  const request = useMemo<ComposeRequest>(
    () => ({
      accountId,
      to: withPendingAddresses(toList, toInput),
      cc: withPendingAddresses(ccList, ccInput),
      bcc: withPendingAddresses(bccList, bccInput),
      subject,
      htmlBody: editor?.getHTML() ?? compose.htmlBody,
      textBody: editor?.getText() ?? "",
      inReplyTo: compose.inReplyTo,
      references: compose.references,
      threadId: compose.threadId,
      draftId: compose.draftId,
      attachments,
    }),
    [
      accountId,
      toList,
      toInput,
      ccList,
      ccInput,
      bccList,
      bccInput,
      subject,
      attachments,
      editor,
      revision,
      compose.htmlBody,
      compose.inReplyTo,
      compose.references,
      compose.threadId,
      compose.draftId,
    ]
  );
  const latest = useRef(request);
  latest.current = request;
  // What the draft looked like when the sheet opened. Comparing content (not object
  // identity) means opening and closing without typing never leaves a stray draft behind.
  const initial = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const saves = useRef<Promise<unknown>>(Promise.resolve());
  const submitting = useRef(false);
  const dirty = useRef(false);
  const persist = (notify: boolean) => {
    const value = latest.current;
    saves.current = saves.current
      .catch(() => undefined)
      .then(() => api.saveDraft(value, notify));
    return saves.current;
  };

  useEffect(() => {
    if (!editor) return;
    const fingerprint = draftFingerprint(request);
    if (initial.current === null) initial.current = fingerprint;
    if (
      (!dirty.current && initial.current === fingerprint) ||
      submitting.current ||
      !present.current
    )
      return;
    dirty.current = true;
    // Each save ships the attachments along; give large ones a longer quiet period.
    const attachmentChars = request.attachments.reduce(
      (sum, a) => sum + a.dataBase64.length,
      0
    );
    timer.current = window.setTimeout(
      () => void persist(false).catch((e) => toast.error(uiDiagnostic(e))),
      attachmentChars > 1_000_000 ? 1500 : 350
    );
    return () => window.clearTimeout(timer.current);
  }, [request, editor]);

  const filesInProgress = useRef(0);
  filesInProgress.current = readingFiles;
  const closeWithSave = async () => {
    if (submitting.current || filesInProgress.current) return false;
    submitting.current = true;
    window.clearTimeout(timer.current);
    try {
      if (dirty.current || (initial.current !== null && draftFingerprint(latest.current) !== initial.current)) {
        await persist(true);
      }
      closeCompose();
      return true;
    } catch (e) {
      toast.error(uiDiagnostic(e));
      return false;
    } finally {
      submitting.current = false;
    }
  };
  useImperativeHandle(saveBeforeRestart, () => closeWithSave);
  const closeRef = useRef(closeWithSave);
  closeRef.current = closeWithSave;
  useEffect(() => {
    const close = async (event: Event) => {
      if (!present.current) return;
      const afterSave = (event as CustomEvent<{ afterSave?: () => void }>)
        .detail?.afterSave;
      if (await closeRef.current()) afterSave?.();
    };
    window.addEventListener("waftmail:close-compose", close);
    let stopped = false;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/window")
      .then(async ({ getCurrentWindow }) => {
        if (stopped) return;
        const win = getCurrentWindow();
        const off = await win.onCloseRequested(async (event) => {
          if (!present.current) return;
          if (filesInProgress.current) {
            event.preventDefault();
            toast.info(uiText("附件正在读取，请稍后关闭窗口"));
            return;
          }
          if (!dirty.current) return;
          event.preventDefault();
          if (submitting.current) return;
          try {
            window.clearTimeout(timer.current);
            await persist(true);
            await win.destroy();
          } catch (e) {
            toast.error(uiDiagnostic(e));
          }
        });
        if (stopped) off();
        else unlisten = off;
      })
      .catch(() => {});
    return () => {
      stopped = true;
      unlisten?.();
      window.removeEventListener("waftmail:close-compose", close);
    };
  }, []);

  const runAiPolish = async (action: string, customInstruction = aiPrompt) => {
    if (!aiConfig?.enabled) {
      toast.info(uiText("请先在「设置 → AI 助手」启用并配置模型"));
      setSettingsOpen(true, "ai");
      return;
    }
    const draftText = editor?.getText().trim() || "";
    if (!draftText && !customInstruction.trim()) {
      toast.info(uiText("请先输入几句想法，或直接在下方输入 AI 协作指令"));
      return;
    }
    setAiBusy(true);
    try {
      const res = await api.aiPolishDraft({
        subject,
        draftText,
        action,
        customInstruction: customInstruction.trim(),
        tone: "professional",
      });
      setAiPreview(res);
    } catch (e) {
      toast.error(uiDiagnostic(e));
    } finally {
      setAiBusy(false);
    }
  };

  const applyAiPreview = (mode: "replace" | "append") => {
    if (!aiPreview || !editor) return;
    if (aiPreview.revisedSubject && mode === "replace") {
      setSubject(aiPreview.revisedSubject);
    }
    if (mode === "replace") {
      editor.commands.setContent(aiPreview.revisedHtml);
    } else {
      const current = editor.getHTML();
      editor.commands.setContent(`${current}${aiPreview.revisedHtml}`);
    }
    setAiPreview(null);
    setAiPrompt("");
    toast.success(mode === "replace" ? uiText("已应用 AI 优化结果") : uiText("已追加到正文末尾"));
  };

  useEffect(() => {
    if (!toInput.trim()) {
      setSuggestions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.suggestContacts(toInput.trim());
        setSuggestions(res);
      } catch {
        setSuggestions([]);
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [toInput]);

  const commitRecipient = (
    raw: string,
    list: string[],
    setter: (v: string[]) => void,
    clear: () => void
  ) => {
    setter(withPendingAddresses(list, raw));
    clear();
    setSuggestions([]);
  };

  const handleAttachFile = async (files: FileList | null) => {
    if (!files) return;
    for (const file of Array.from(files)) {
      if (file.size > 20 * 1024 * 1024) {
        toast.error(uiText("附件 {0} 超过 20 MB 限制", file.name));
        continue;
      }
      setReadingFiles((n) => n + 1);
      void readAsBase64(file)
        .then(async (b64) => {
          const base = {
            filename: file.name,
            mimeType: file.type || "application/octet-stream",
          };
          try {
            // Hand the bytes over once. From here on the draft only carries a token, so
            // autosave no longer ships the whole file on every pause in typing.
            const staged = await api.stageAttachment(b64);
            setAttachments((prev) => [
              ...prev,
              { ...base, dataBase64: "", stagedId: staged.stagedId, size: staged.size },
            ]);
          } catch {
            // Staging is an optimisation; the attachment still travels inline without it.
            setAttachments((prev) => [...prev, { ...base, dataBase64: b64 }]);
          }
        })
        .catch(() => toast.error(uiText("附件读取失败，请重新选择")))
        .finally(() => setReadingFiles((n) => n - 1));
    }
  };

  const handleSend = async () => {
    if (submitting.current || readingFiles) return;
    if (request.to.length + request.cc.length + request.bcc.length === 0) {
      toast.error(uiText("请至少填写一位收件人"));
      return;
    }

    const htmlBody = editor?.getHTML() || "";
    const textBody = editor?.getText() || "";

    if (
      attachments.length === 0 &&
      /(附件|attached|attachment|附上)/i.test(`${subject} ${textBody}`)
    ) {
      const ok = window.confirm(
        uiText("正文中似乎提到了“附件”，但您还没有添加任何文件，确定直接发送吗？")
      );
      if (!ok) return;
    }

    if (!subject.trim()) {
      const ok = window.confirm(uiText("邮件主题为空，确定发送吗？"));
      if (!ok) return;
    }

    if (compose.mode === "reply" || compose.mode === "replyAll" || request.inReplyTo != null) {
      const rows = [
        { label: uiText("发件账号"), value: accounts.find((a) => a.id === request.accountId)?.email ?? request.accountId },
        { label: uiText("收件人"), value: request.to.join("\n") },
        { label: uiText("抄送"), value: request.cc.join("\n") },
        { label: uiText("密送"), value: request.bcc.join("\n") },
      ].filter((row) => row.value);
      const accepted = await confirmMailAction({
        title: uiText("确认回复收件人"), reason: compose.replyNotice || uiText("请核对下面的实际投递地址。"),
        rows, cancel: uiText("返回编辑"), accept: uiText("确认发送"),
      });
      if (!accepted || !present.current) return;
    }
    submitting.current = true;
    setSavingDraft(true);
    window.clearTimeout(timer.current);
    try {
      await saves.current.catch(() => undefined);
      await sendCompose({
        ...request,
        subject: subject.trim() || uiText("(无主题)"),
        htmlBody,
        textBody,
      });
    } catch (e) {
      toast.error(uiDiagnostic(e));
    } finally {
      submitting.current = false;
      setSavingDraft(false);
    }
  };

  const handleSaveDraft = async () => {
    if (submitting.current || readingFiles) return;
    submitting.current = true;
    setSavingDraft(true);
    window.clearTimeout(timer.current);
    try {
      await persist(true);
      toast.success(uiText("已保存至草稿箱"));
      closeCompose();
      void refreshAll().catch((e) => toast.error(uiDiagnostic(e)));
    } catch (e) {
      toast.error(uiDiagnostic(e));
    } finally {
      submitting.current = false;
      setSavingDraft(false);
    }
  };

  const activeAccount = accounts.find((a) => a.id === accountId) ?? accounts[0];

  return (
    <>
        <motion.div
          key="compose-sheet"
          layout
          data-ignore-keyboard
          initial={{ opacity: 0, y: 24, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.97 }}
          transition={SPRING_GENTLE}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              void handleSend();
            }
          }}
          className={cn(
            "fixed z-[210] flex flex-col border border-[var(--waftmail-border)] bg-[var(--waftmail-surface-elevated)] shadow-[var(--waftmail-modal-shadow)] overflow-hidden",
            liveCompose.fullscreen
              ? "inset-6 rounded-2xl"
              : "right-6 bottom-5 w-[600px] max-w-[calc(100vw-3rem)] h-[540px] max-h-[82vh] rounded-2xl"
          )}
        >
          {/* Header */}
          <div className="h-11 px-4 flex items-center justify-between border-b border-[var(--waftmail-border-subtle)] bg-[var(--waftmail-list-bg)]">
            <span className="text-[13px] font-semibold text-[var(--waftmail-ink)]">
              {compose.mode === "new"
                ? uiText("新邮件")
                : compose.mode === "forward"
                ? uiText("转发邮件")
                : uiText("回复邮件")}
            </span>
            <div className="flex items-center gap-1">
              <PressButton
                size="icon"
                tooltip={liveCompose.fullscreen ? uiText("还原窗口") : uiText("全屏编辑")}
                onClick={toggleComposeFullscreen}
              >
                {liveCompose.fullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </PressButton>
              <PressButton
                size="icon"
                tooltip={uiText("关闭")}
                onClick={() => void closeWithSave()}
              >
                <X className="w-4 h-4" />
              </PressButton>
            </div>
          </div>

          {compose.replyNotice && <p className="px-4 pt-2 text-xs text-[var(--waftmail-amber)]">{compose.replyNotice}</p>}
          {/* Addressing Rows */}
          <div className="px-4 py-1.5 divide-y divide-[var(--waftmail-border-subtle)] border-b border-[var(--waftmail-border-subtle)] text-[12.5px]">
            <div className="flex items-center gap-2 py-1.5">
              <span className="w-12 text-[var(--waftmail-ink-3)]">{uiText("发件人")}</span>
              <Popover.Root open={fromPickerOpen} onOpenChange={setFromPickerOpen}>
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    className="flex-1 flex items-center justify-between gap-2 rounded-md px-1.5 py-0.5 -ml-1.5 text-left hover:bg-[var(--waftmail-wash)] transition-colors cursor-default"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {activeAccount && (
                        <ProviderIcon provider={activeAccount.provider} size={14} />
                      )}
                      <span className="truncate text-[var(--waftmail-ink)]">
                        {activeAccount
                          ? `${activeAccount.displayName} <${activeAccount.email}>`
                          : uiText("选择发件账号")}
                      </span>
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 text-[var(--waftmail-ink-3)] shrink-0" />
                  </button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content
                    align="start"
                    sideOffset={4}
                    className="waftmail-popover-content z-[250] w-72 rounded-xl border border-[var(--waftmail-border-strong)] bg-[var(--waftmail-surface-elevated)] p-1 shadow-[var(--waftmail-modal-shadow)]"
                  >
                    {accounts.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          setAccountId(a.id);
                          setFromPickerOpen(false);
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--waftmail-wash)] cursor-default"
                      >
                        <ProviderIcon provider={a.provider} size={15} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12px] font-medium text-[var(--waftmail-ink)]">
                            {a.displayName}
                          </div>
                          <div className="truncate text-[11px] text-[var(--waftmail-ink-3)]">
                            {a.email}
                          </div>
                        </div>
                        {a.id === accountId && (
                          <Check className="w-3.5 h-3.5 text-[var(--waftmail-accent)]" />
                        )}
                      </button>
                    ))}
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            </div>

            <div className="relative flex items-center gap-2 py-1.5">
              <span className="w-12 text-[var(--waftmail-ink-3)]">{uiText("收件人")}</span>
              <div className="flex-1 flex flex-wrap items-center gap-1">
                <AnimatePresence initial={false}>
                  {toList.map((email) => (
                    <motion.span
                      key={email}
                      initial={{ scale: 0.85, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ scale: 0.8, opacity: 0 }}
                      transition={TRANSITION_FAST}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--waftmail-accent-soft)] text-[var(--waftmail-accent-text)] px-2 py-0.5 text-[11.5px]"
                    >
                      {email}
                      <button
                        type="button"
                        onClick={() =>
                          setToList((prev) => prev.filter((x) => x !== email))
                        }
                      >
                        ×
                      </button>
                    </motion.span>
                  ))}
                </AnimatePresence>
                <input
                  value={toInput}
                  onChange={(e) => setToInput(e.target.value)}
                  onBlur={() => {
                    if (toInput.trim()) {
                      commitRecipient(toInput, toList, setToList, () =>
                        setToInput("")
                      );
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      commitRecipient(toInput, toList, setToList, () =>
                        setToInput("")
                      );
                    }
                  }}
                  placeholder={uiText("输入邮箱并回车…")}
                  className="flex-1 min-w-[140px] bg-transparent text-[var(--waftmail-ink)] outline-none"
                />
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!showCc && (
                  <button
                    type="button"
                    onClick={() => setShowCc(true)}
                    className="text-[11.5px] text-[var(--waftmail-ink-3)] hover:text-[var(--waftmail-ink)]"
                  >
                    {uiText("抄送")}
                  </button>
                )}
                {!showBcc && (
                  <button
                    type="button"
                    onClick={() => setShowBcc(true)}
                    className="text-[11.5px] text-[var(--waftmail-ink-3)] hover:text-[var(--waftmail-ink)]"
                  >
                    {uiText("密送")}
                  </button>
                )}
              </div>

              <AnimatePresence>
                {suggestions.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: -4, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -3, scale: 0.98 }}
                    transition={TRANSITION_FAST}
                    className="absolute left-14 top-8 z-30 w-72 rounded-xl border border-[var(--waftmail-border-strong)] bg-[var(--waftmail-surface-elevated)] p-1 shadow-[var(--waftmail-modal-shadow)]"
                  >
                    {suggestions.map((s) => (
                      <button
                        key={s.email}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() =>
                          commitRecipient(s.email, toList, setToList, () =>
                            setToInput("")
                          )
                        }
                        className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--waftmail-wash)]"
                      >
                        <span className="font-medium text-[var(--waftmail-ink)] truncate">
                          {s.name || s.email}
                        </span>
                        <span className="text-[11px] text-[var(--waftmail-ink-3)] truncate ml-2">
                          {s.email}
                        </span>
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <AnimatePresence initial={false}>
              {showCc && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.15, ease: EASE_APPLE }}
                  className="overflow-hidden"
                >
                  <div className="flex items-center gap-2 py-1.5">
                    <span className="w-12 text-[var(--waftmail-ink-3)]">{uiText("抄送")}</span>
                    <div className="flex-1 flex flex-wrap items-center gap-1">
                      {ccList.map((email) => (
                        <span
                          key={email}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--waftmail-wash)] px-2 py-0.5 text-[11.5px]"
                        >
                          {email}
                          <button
                            type="button"
                            onClick={() =>
                              setCcList((prev) =>
                                prev.filter((x) => x !== email)
                              )
                            }
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      <input
                        value={ccInput}
                        onChange={(e) => setCcInput(e.target.value)}
                        onBlur={() => {
                          if (ccInput.trim()) {
                            commitRecipient(ccInput, ccList, setCcList, () =>
                              setCcInput("")
                            );
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === ",") {
                            e.preventDefault();
                            commitRecipient(ccInput, ccList, setCcList, () =>
                              setCcInput("")
                            );
                          }
                        }}
                        placeholder={uiText("抄送地址…")}
                        className="flex-1 bg-transparent text-[var(--waftmail-ink)] outline-none"
                      />
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence initial={false}>
              {showBcc && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.15, ease: EASE_APPLE }}
                  className="overflow-hidden"
                >
                  <div className="flex items-center gap-2 py-1.5">
                    <span className="w-12 text-[var(--waftmail-ink-3)]">{uiText("密送")}</span>
                    <div className="flex-1 flex flex-wrap items-center gap-1">
                      {bccList.map((email) => (
                        <span
                          key={email}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--waftmail-wash)] px-2 py-0.5 text-[11.5px]"
                        >
                          {email}
                          <button
                            type="button"
                            onClick={() =>
                              setBccList((prev) =>
                                prev.filter((x) => x !== email)
                              )
                            }
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      <input
                        value={bccInput}
                        onChange={(e) => setBccInput(e.target.value)}
                        onBlur={() => {
                          if (bccInput.trim()) {
                            commitRecipient(bccInput, bccList, setBccList, () =>
                              setBccInput("")
                            );
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === ",") {
                            e.preventDefault();
                            commitRecipient(bccInput, bccList, setBccList, () =>
                              setBccInput("")
                            );
                          }
                        }}
                        placeholder={uiText("密送地址…")}
                        className="flex-1 bg-transparent text-[var(--waftmail-ink)] outline-none"
                      />
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex items-center gap-2 py-1.5">
              <span className="w-12 text-[var(--waftmail-ink-3)]">{uiText("主题")}</span>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={uiText("邮件主题")}
                className="flex-1 bg-transparent text-[13px] font-medium text-[var(--waftmail-ink)] outline-none"
              />
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto waftmail-scroll px-4 py-3 bg-[var(--waftmail-paper)]">
            <EditorContent editor={editor} />
          </div>

          {/* Attachments Strip */}
          <AnimatePresence initial={false}>
            {attachments.length > 0 && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.15, ease: EASE_APPLE }}
                className="overflow-hidden border-t border-[var(--waftmail-border-subtle)]"
              >
                <div className="px-4 py-1.5 flex flex-wrap gap-1.5">
                  {attachments.map((att, idx) => (
                    <span
                      key={`${att.filename}-${idx}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--waftmail-border)] bg-[var(--waftmail-wash)] px-2 py-1 text-[11.5px]"
                    >
                      <Paperclip className="w-3 h-3" />
                      <span>{att.filename}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setAttachments((prev) =>
                            prev.filter((_, i) => i !== idx)
                          )
                        }
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Collapsible AI Co-Writing & Polishing Drawer */}
          <AnimatePresence initial={false}>
            {aiOpen && (
              <motion.div
                key="compose-ai-drawer"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.16, ease: EASE_APPLE }}
                className="overflow-hidden border-t border-[var(--waftmail-border-subtle)] bg-[var(--waftmail-list-bg)]"
              >
                <div className="px-3.5 py-2.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--waftmail-ink)]">
                      <Sparkles className="w-3.5 h-3.5 text-[var(--waftmail-accent)]" />
                      <span>{uiText("AI 协同整理与润色")}</span>
                    </div>
                    {!aiConfig?.enabled && (
                      <button
                        type="button"
                        onClick={() => setSettingsOpen(true, "ai")}
                        className="text-[11px] font-medium text-[var(--waftmail-accent-text)] hover:underline cursor-default"
                      >
                        {uiText("配置 AI 模型 →")}
                      </button>
                    )}
                  </div>

                  {/* Quick Polish Chips */}
                  <div className="flex flex-wrap gap-1">
                    {AI_POLISH_ACTIONS.map((act) => (
                      <button
                        key={act.id}
                        type="button"
                        disabled={aiBusy}
                        onClick={() => void runAiPolish(act.id)}
                        className="rounded-full border border-[var(--waftmail-border-subtle)] bg-[var(--waftmail-surface)] hover:bg-[var(--waftmail-wash-strong)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--waftmail-ink-2)] hover:text-[var(--waftmail-ink)] transition-colors press-scale cursor-default disabled:opacity-50"
                      >
                        {uiText(act.label)}
                      </button>
                    ))}
                  </div>

                  {/* Custom Collaborative Instruction */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void runAiPolish("custom", aiPrompt);
                    }}
                    className="flex items-center gap-1.5 rounded-xl border border-[var(--waftmail-border)] bg-[var(--waftmail-paper)] px-2.5 py-1"
                  >
                    <Wand2 className="w-3.5 h-3.5 text-[var(--waftmail-ink-3)] shrink-0" />
                    <input
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      disabled={aiBusy}
                      placeholder={uiText("告诉 AI 怎么一起改写，例如：语气更委婉，加上周五前给答复…")}
                      className="flex-1 bg-transparent text-[12px] text-[var(--waftmail-ink)] outline-none placeholder:text-[var(--waftmail-ink-3)]"
                    />
                    <PressButton
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={aiBusy || !aiPrompt.trim()}
                      className="h-6 rounded-lg px-2.5 text-[11px]"
                    >
                      {aiBusy ? uiText("生成中…") : uiText("执行")}
                    </PressButton>
                  </form>

                  {/* AI Preview Diff/Suggestion Sheet */}
                  <AnimatePresence initial={false}>
                    {aiPreview && (
                      <motion.div
                        key="ai-preview"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 2 }}
                        transition={TRANSITION_FAST}
                        className="rounded-xl border border-[var(--waftmail-border-strong)] bg-[var(--waftmail-paper)] p-3 space-y-2 shadow-[var(--waftmail-shadow-sm)]"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-[var(--waftmail-accent-text)]">
                            {aiPreview.changeSummary}
                          </span>
                          <button
                            type="button"
                            onClick={() => setAiPreview(null)}
                            className="text-[var(--waftmail-ink-3)] hover:text-[var(--waftmail-ink)] cursor-default"
                          >
                            {uiText("关闭预览")}
                          </button>
                        </div>

                        {aiPreview.revisedSubject && (
                          <div className="text-[11.5px] font-medium text-[var(--waftmail-ink)] bg-[var(--waftmail-wash)] rounded-md px-2 py-1">
                            {uiText("建议主题：{0}", aiPreview.revisedSubject)}
                          </div>
                        )}

                        <div className="max-h-36 overflow-y-auto waftmail-scroll text-[12.5px] leading-relaxed text-[var(--waftmail-ink)] whitespace-pre-wrap waftmail-selectable">
                          {aiPreview.revisedText}
                        </div>

                        <div className="flex items-center justify-end gap-1.5 pt-1">
                          <PressButton
                            size="sm"
                            onClick={() => void runAiPolish("custom", aiPrompt || uiText("再换个说法润色"))}
                            disabled={aiBusy}
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{uiText("换一版")}</span>
                          </PressButton>
                          <PressButton
                            size="sm"
                            variant="subtle"
                            onClick={() => applyAiPreview("append")}
                          >
                            {uiText("追加到正文")}
                          </PressButton>
                          <PressButton
                            size="sm"
                            variant="primary"
                            onClick={() => applyAiPreview("replace")}
                          >
                            <Check className="w-3 h-3" />
                            <span>{uiText("采用替换")}</span>
                          </PressButton>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Formatting & Send Toolbar */}
          <div className="px-3 py-2 border-t border-[var(--waftmail-border-subtle)] flex flex-wrap items-center gap-2 bg-[var(--waftmail-list-bg)]">
            <div className="flex items-center gap-0.5 whitespace-nowrap">
              <PressButton
                size="icon"
                tooltip={uiText("粗体")}
                aria-pressed={editor?.isActive("bold") ?? false}
                onClick={() => editor?.chain().focus().toggleBold().run()}
                className="aria-pressed:bg-[var(--waftmail-wash-strong)]"
              >
                <Bold className="w-3.5 h-3.5" />
              </PressButton>
              <PressButton
                size="icon"
                tooltip={uiText("斜体")}
                aria-pressed={editor?.isActive("italic") ?? false}
                onClick={() => editor?.chain().focus().toggleItalic().run()}
                className="aria-pressed:bg-[var(--waftmail-wash-strong)]"
              >
                <Italic className="w-3.5 h-3.5" />
              </PressButton>
              <PressButton
                size="icon"
                tooltip={uiText("下划线")}
                aria-pressed={editor?.isActive("underline") ?? false}
                onClick={() => editor?.chain().focus().toggleUnderline().run()}
                className="aria-pressed:bg-[var(--waftmail-wash-strong)]"
              >
                <UnderlineIcon className="w-3.5 h-3.5" />
              </PressButton>
              <PressButton
                size="icon"
                tooltip={uiText("项目符号列表")}
                aria-pressed={editor?.isActive("bulletList") ?? false}
                onClick={() => editor?.chain().focus().toggleBulletList().run()}
                className="aria-pressed:bg-[var(--waftmail-wash-strong)]"
              >
                <List className="w-3.5 h-3.5" />
              </PressButton>
              <PressButton
                size="icon"
                tooltip={uiText("编号列表")}
                aria-pressed={editor?.isActive("orderedList") ?? false}
                onClick={() =>
                  editor?.chain().focus().toggleOrderedList().run()
                }
                className="aria-pressed:bg-[var(--waftmail-wash-strong)]"
              >
                <ListOrdered className="w-3.5 h-3.5" />
              </PressButton>

              <PressButton size="icon" tooltip={uiText("添加附件")} onClick={() => attachmentInput.current?.click()}>
                <Paperclip className="w-3.5 h-3.5" />
              </PressButton>
              <input
                ref={attachmentInput}
                type="file"
                multiple
                hidden
                onChange={(event) => {
                  void handleAttachFile(event.currentTarget.files);
                  event.currentTarget.value = "";
                }}
              />

              <div className="mx-1 h-3.5 w-px bg-[var(--waftmail-border)]" />

              <PressButton
                size="sm"
                onClick={() => setAiOpen((v) => !v)}
                className={cn(
                  "rounded-full px-2.5 text-[11.5px]",
                  aiOpen
                    ? "bg-[var(--waftmail-accent-soft)] text-[var(--waftmail-accent-text)]"
                    : "text-[var(--waftmail-ink-2)] hover:text-[var(--waftmail-ink)]"
                )}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{uiText("AI 润色整理")}</span>
              </PressButton>
            </div>

            <div className="ml-auto flex items-center gap-1.5 whitespace-nowrap">
              <PressButton
                variant="ghost"
                size="sm"
                tooltip={uiText("保存草稿")}
                disabled={savingDraft || readingFiles > 0}
                onClick={() => void handleSaveDraft()}
                className="rounded-full text-[var(--waftmail-ink-2)]"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingDraft ? uiText("保存中…") : uiText("存草稿")}</span>
              </PressButton>

              <PressButton
                variant="primary"
                size="md"
                onClick={() => void handleSend()}
                className="rounded-full px-4"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{uiText("发送 (⌘↩)")}</span>
              </PressButton>
            </div>
          </div>
        </motion.div>
    </>
  );
}
