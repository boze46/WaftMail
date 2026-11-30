import { uiDiagnostic, uiText, useUiLanguage } from "@/i18n";
import { replyFields } from "@/lib/reply";
import type { MessageDetail } from "@/types/mail";
import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Sparkles, Send, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/tauri";
import { useWaftmailSelect } from "@/store/useWaftmailStore";
import { PressButton } from "@/components/motion/PressButton";
import { cn } from "@/lib/cn";

const QUICK_INTENTS = [
  { id: "confirm", label: "礼貌确认" },
  { id: "followup", label: "追问细节" },
  { id: "thanks", label: "真诚致谢" },
  { id: "decline", label: "委婉拒绝" },
] as const;

const TONES = [
  { id: "professional", label: "专业得体" },
  { id: "concise", label: "简明扼要" },
  { id: "friendly", label: "亲切自然" },
] as const;

export function AiReplyPopover({
  message,
  ownEmail,
  side = "top",
  compact = false,
}: {
  message: MessageDetail;
  ownEmail?: string;
  side?: "top" | "bottom";
  compact?: boolean;
}) {
  useUiLanguage();
  const { aiConfig, openCompose, setSettingsOpen } = useWaftmailSelect(
    "aiConfig",
    "openCompose",
    "setSettingsOpen"
  );
  const reply = replyFields(message, "reply", ownEmail);
  const [open, setOpen] = useState(false);
  const [tone, setTone] = useState<string>("professional");
  const [customPrompt, setCustomPrompt] = useState("");
  const [generating, setGenerating] = useState(false);

  const runGenerate = async (intent: string, instruction = customPrompt) => {
    if (!aiConfig?.enabled) {
      setOpen(false);
      toast.info(uiText("请先在「设置 → AI 助手」配置模型与 API Key"));
      setSettingsOpen(true, "ai");
      return;
    }
    setGenerating(true);
    try {
      const res = await api.aiGenerateReply({
        threadId: message.threadId,
        intent,
        tone,
        customInstruction: instruction,
      });
      setOpen(false);
      setCustomPrompt("");
      openCompose({
        ...reply,
        subject: res.subject,
        htmlBody: res.htmlBody,
      });
      toast.success(uiText("AI 已生成回复草稿，可继续微调或润色"));
    } catch (e) {
      toast.error(uiDiagnostic(e));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        {compact ? (
          <PressButton
            size="icon"
            tooltip={uiText("AI 智能回复")}
            className="waftmail-liquid-seg w-[34px] text-[var(--waftmail-accent-text)] hover:bg-[var(--waftmail-accent-soft)]"
          >
            <Sparkles className="w-[15px] h-[15px]" />
          </PressButton>
        ) : (
          <PressButton
            size="sm"
            className="rounded-full text-[var(--waftmail-accent-text)] hover:bg-[var(--waftmail-accent-soft)]"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{uiText("AI 回复")}</span>
          </PressButton>
        )}
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          side={side}
          align="center"
          sideOffset={side === "bottom" ? 8 : 10}
          data-ignore-keyboard
          className="waftmail-popover-content z-[220] w-80 rounded-2xl border border-[var(--waftmail-border-strong)] bg-[var(--waftmail-surface-elevated)] p-3 shadow-[var(--waftmail-modal-shadow)] space-y-3"
        >
          <div className="space-y-0.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--waftmail-ink)]">
                <Sparkles className="w-3.5 h-3.5 text-[var(--waftmail-accent)]" />
                <span>{uiText("AI 智能起草回复")}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setSettingsOpen(true, "ai");
                }}
                className="inline-flex items-center gap-1 text-[11px] text-[var(--waftmail-ink-3)] hover:text-[var(--waftmail-ink)] cursor-default"
              >
                <Settings2 className="w-3 h-3" />
                <span>{aiConfig?.enabled ? aiConfig.model : uiText("未配置")}</span>
              </button>
            </div>
            {reply.to.length > 0 && (
              <div className="text-[11px] text-[var(--waftmail-ink-3)] truncate">
                {uiText("回复给 {0}", reply.to.join("、"))}
              </div>
            )}
          </div>

          {!aiConfig?.enabled ? (
            <div className="rounded-xl bg-[var(--waftmail-wash)] p-3 text-[12px] text-[var(--waftmail-ink-2)] space-y-2.5">
              <p className="leading-relaxed">
                {uiText("配置 DeepSeek、OpenAI 或本地 Ollama 后，即可结合上下文一键起草高质量回复。")}
              </p>
              <PressButton
                variant="primary"
                size="sm"
                onClick={() => {
                  setOpen(false);
                  setSettingsOpen(true, "ai");
                }}
                className="w-full rounded-lg"
              >
                {uiText("前往配置 AI 助手")}
              </PressButton>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1">
                {TONES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTone(t.id)}
                    className={cn(
                      "flex-1 rounded-lg py-1 text-[11px] font-medium transition-colors cursor-default",
                      tone === t.id
                        ? "bg-[var(--waftmail-wash-strong)] text-[var(--waftmail-ink)]"
                        : "text-[var(--waftmail-ink-3)] hover:bg-[var(--waftmail-wash)]"
                    )}
                  >
                    {uiText(t.label)}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {QUICK_INTENTS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={generating}
                    onClick={() => void runGenerate(item.id)}
                    className="rounded-xl border border-[var(--waftmail-border-subtle)] bg-[var(--waftmail-wash)] hover:bg-[var(--waftmail-wash-strong)] px-2.5 py-2 text-left text-[12px] font-medium text-[var(--waftmail-ink)] transition-colors press-scale cursor-default disabled:opacity-50"
                  >
                    {uiText(item.label)}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (customPrompt.trim()) {
                    void runGenerate("custom", customPrompt.trim());
                  }
                }}
                className="flex items-center gap-1.5 rounded-xl border border-[var(--waftmail-border)] bg-[var(--waftmail-paper)] px-2.5 py-1.5"
              >
                <input
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  disabled={generating}
                  placeholder={uiText("输入你的回复要点…")}
                  className="flex-1 bg-transparent text-[12px] text-[var(--waftmail-ink)] outline-none placeholder:text-[var(--waftmail-ink-3)]"
                />
                <button
                  type="submit"
                  disabled={generating || !customPrompt.trim()}
                  className="w-6 h-6 rounded-lg bg-[var(--waftmail-accent)] text-white flex items-center justify-center disabled:opacity-40 press-scale"
                >
                  <Send className="w-3 h-3" />
                </button>
              </form>

              {generating && (
                <div className="text-[11px] text-center text-[var(--waftmail-accent-text)] animate-pulse">
                  {uiText("AI 正在结合往来邮件上下文撰写草稿…")}
                </div>
              )}
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
