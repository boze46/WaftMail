import { uiDiagnostic, uiText, useUiLanguage } from "@/i18n";
import { normalizeUiLanguage, UI_LANGUAGES } from "@/i18n/languages";
import { Children, Fragment, useEffect, useId, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import * as Switch from "@radix-ui/react-switch";
import { ModalDialog } from "@/components/ModalDialog";
import {
  X,
  Sliders,
  User,
  Eye,
  PenLine,
  Sparkles,
  Languages,
  Keyboard,
  Info,
  Trash2,
  CheckCircle2,
  AlertCircle,
  KeyRound,
  RefreshCw,
  Pencil,
  ChevronsUpDown,
  Plus,
} from "lucide-react";
import { toast } from "sonner";
import { type SettingsTab, useWaftmailSelect } from "@/store/useWaftmailStore";
import { PressButton } from "@/components/motion/PressButton";
import { ProviderIcon } from "@/components/ProviderIcon";
import waftIcon from "@/assets/providers/waft.png";
import { EASE_APPLE, SPRING_SNAPPY } from "@/lib/motion";
import { api } from "@/lib/tauri";
import type { DesktopUpdater } from "@/hooks/useDesktopUpdater";
import { formatBytes } from "@/lib/emailSanitizer";
import { languageLabel, TRANSLATION_LANGUAGES } from "@/lib/emailTranslator";
import { cn } from "@/lib/cn";
import type { Account, AiTestResult, TranslationTestResult } from "@/types/mail";

type NavId =
  | "general"
  | "accounts"
  | "reading"
  | "compose"
  | "ai"
  | "translation"
  | "shortcuts"
  | "about";

const AI_PRESETS = [
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
  },
  {
    id: "siliconflow",
    label: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "Qwen/Qwen2.5-72B-Instruct",
  },
  {
    id: "ollama",
    label: "本地 Ollama",
    baseUrl: "http://localhost:11434/v1",
    model: "qwen2.5:14b",
  },
  {
    id: "custom",
    label: "自定义",
    baseUrl: "",
    model: "",
  },
] as const;

function SettingsCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const valid = Children.toArray(children).filter(Boolean);
  return (
    <div
      className={cn(
        "rounded-[14px] bg-[var(--waftmail-settings-card)] shadow-[var(--waftmail-settings-card-shadow)] overflow-hidden",
        className
      )}
    >
      {valid.map((child, idx) => (
        <Fragment key={idx}>
          {idx > 0 && (
            <div className="mx-4 h-[0.5px] bg-[var(--waftmail-border)]" />
          )}
          {child}
        </Fragment>
      ))}
    </div>
  );
}

function SettingsToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description?: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 min-h-[46px]">
      <div className="min-w-0">
        <label htmlFor={id} className="block text-[13px] text-[var(--waftmail-ink)] leading-snug">
          {title}
        </label>
        {description && (
          <div id={`${id}-description`} className="text-[11px] text-[var(--waftmail-ink-3)] mt-0.5 leading-snug">
            {description}
          </div>
        )}
      </div>
      <Switch.Root
        id={id}
        aria-describedby={description ? `${id}-description` : undefined}
        checked={checked}
        onCheckedChange={onChange}
        className="w-[38px] h-[22px] rounded-full bg-[var(--waftmail-settings-control-hover)] data-[state=checked]:bg-[#007AFF] transition-colors duration-180 relative shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--waftmail-accent)]"
      >
        <Switch.Thumb className="waftmail-switch-thumb block w-[18px] h-[18px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.28)] translate-x-[2px] data-[state=checked]:translate-x-[18px]" />
      </Switch.Root>
    </div>
  );
}

function SettingsSelectRow({
  title,
  description,
  value,
  onChange,
  options,
}: {
  title: string;
  description?: string;
  value: string;
  onChange: (val: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 min-h-[46px]">
      <div className="min-w-0 flex-1 basis-[9rem]">
        <label htmlFor={id} className="block text-[13px] text-[var(--waftmail-ink)] leading-snug">
          {title}
        </label>
        {description && (
          <div id={`${id}-description`} className="text-[11px] text-[var(--waftmail-ink-3)] mt-0.5 leading-snug">
            {description}
          </div>
        )}
      </div>
      <div className="relative min-w-0 max-w-full shrink-0">
        <select
          id={id}
          aria-describedby={description ? `${id}-description` : undefined}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-[28px] max-w-full appearance-none rounded-[7px] bg-[var(--waftmail-settings-control)] hover:bg-[var(--waftmail-settings-control-hover)] pl-3 pr-7 text-[12.5px] text-[var(--waftmail-ink)] cursor-default transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--waftmail-accent)]"
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronsUpDown className="w-3.5 h-3.5 text-[var(--waftmail-ink-3)] pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" />
      </div>
    </div>
  );
}

function normalizeTab(t: SettingsTab): NavId {
  if (t === "privacy") return "reading";
  if (
    t === "general" ||
    t === "accounts" ||
    t === "reading" ||
    t === "compose" ||
    t === "ai" ||
    t === "translation" ||
    t === "shortcuts" ||
    t === "about"
  ) {
    return t;
  }
  return "general";
}

export function SettingsModal({ updater }: { updater: DesktopUpdater }) {
  const locale = useUiLanguage();
  const {
    settingsOpen,
    settingsTab,
    setSettingsOpen,
    settings,
    updateSettings,
    aiConfig,
    setAiConfig,
    translationConfig,
    setTranslationConfig,
    accounts,
    syncNow,
    refreshAll,
    setAddAccountOpen,
  } = useWaftmailSelect(
    "settingsOpen",
    "settingsTab",
    "setSettingsOpen",
    "settings",
    "updateSettings",
    "aiConfig",
    "setAiConfig",
    "translationConfig",
    "setTranslationConfig",
    "accounts",
    "syncNow",
    "refreshAll",
    "setAddAccountOpen"
  );

  const [tab, setTab] = useState<NavId>(() => normalizeTab(settingsTab));
  const [allowedSenders, setAllowedSenders] = useState<string[]>([]);
  const [cacheStats, setCacheStats] = useState<[number, number]>([0, 0]);
  const [removal, setRemoval] = useState<{
    id: string;
    counts: [number, number, number];
  } | null>(null);
  const [reviewOps, setReviewOps] = useState<
    Awaited<ReturnType<typeof api.reviewSyncOps>>
  >([]);
  useEffect(() => {
    if (!settingsOpen || tab !== "accounts") return;
    let active = true;
    api
      .reviewSyncOps()
      .then((items) => {
        if (active) setReviewOps(items);
      })
      .catch((e) => {
        if (active) toast.error(uiDiagnostic(e));
      });
    return () => {
      active = false;
    };
  }, [settingsOpen, tab, accounts]);
  const [removing, setRemoving] = useState(false);
  const [editingAccId, setEditingAccId] = useState<string | null>(null);
  const [reauthorizingId, setReauthorizingId] = useState<string | null>(null);
  const [editDisplayName, setEditDisplayName] = useState("");
  const [editSignature, setEditSignature] = useState("");

  const reauthorizeAccount = async (account: Account) => {
    setReauthorizingId(account.id);
    try {
      await api.startOAuthAccount(account.provider, "", undefined, account.id);
      await refreshAll();
      toast.success(uiText("已重新授权 {0}", account.email));
    } catch (error) {
      toast.error(uiDiagnostic(error));
    } finally {
      setReauthorizingId(null);
    }
  };

  // Compose signature dedicated editor state
  const [sigAccId, setSigAccId] = useState<string>("");
  const [sigDisplayName, setSigDisplayName] = useState("");
  const [sigBody, setSigBody] = useState("");
  const [sigSaving, setSigSaving] = useState(false);

  // AI configuration draft state
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiPreset, setAiPreset] = useState("deepseek");
  const [aiBaseUrl, setAiBaseUrl] = useState("https://api.deepseek.com/v1");
  const [aiModel, setAiModel] = useState("deepseek-chat");
  const [aiAutoPhishing, setAiAutoPhishing] = useState(false);
  const [aiKeyInput, setAiKeyInput] = useState("");
  const [aiSaving, setAiSaving] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<AiTestResult | null>(null);

  // Translation configuration draft state
  const [trProvider, setTrProvider] = useState("google");
  const [trTargetLang, setTrTargetLang] = useState("zh-CN");
  const [trAutoMode, setTrAutoMode] = useState("manual");
  const [trDeeplEndpoint, setTrDeeplEndpoint] = useState("");
  const [trMsRegion, setTrMsRegion] = useState("global");
  const [trCustomUrl, setTrCustomUrl] = useState("");
  const [trCustomModel, setTrCustomModel] = useState("");
  const [trKeyInput, setTrKeyInput] = useState("");
  const [trSaving, setTrSaving] = useState(false);
  const [trTesting, setTrTesting] = useState(false);
  const [trTestResult, setTrTestResult] = useState<TranslationTestResult | null>(
    null
  );
  const [trClearingCache, setTrClearingCache] = useState(false);

  useEffect(() => {
    if (!settingsOpen) return;
    setTab(normalizeTab(settingsTab));
    setAiTestResult(null);
    setAiKeyInput("");
    setTrTestResult(null);
    setTrKeyInput("");
    void api.listAllowedImageSenders().then(setAllowedSenders);
    void api.getCacheStats().then(setCacheStats);
    void api.getAiConfig().then((cfg) => {
      setAiConfig(cfg);
      setAiEnabled(cfg.enabled);
      setAiPreset(cfg.providerPreset || "deepseek");
      setAiBaseUrl(cfg.baseUrl);
      setAiModel(cfg.model);
      setAiAutoPhishing(cfg.autoAnalyzePhishing);
    });
    void api.getTranslationConfig().then((cfg) => {
      setTranslationConfig(cfg);
      setTrProvider(cfg.provider || "google");
      setTrTargetLang(cfg.targetLanguage || "zh-CN");
      setTrAutoMode(cfg.autoTranslate || "manual");
      setTrDeeplEndpoint(cfg.deeplEndpoint || "");
      setTrMsRegion(cfg.microsoftRegion || "global");
      setTrCustomUrl(cfg.customBaseUrl || "");
      setTrCustomModel(cfg.customModel || "");
    });
  }, [settingsOpen, settingsTab, setAiConfig, setTranslationConfig]);

  useEffect(() => {
    if (accounts.length === 0) {
      setSigAccId("");
      setSigDisplayName("");
      setSigBody("");
      return;
    }
    const target = accounts.find((a) => a.id === sigAccId) ?? accounts[0];
    if (target) {
      setSigAccId(target.id);
      setSigDisplayName(target.displayName);
      setSigBody(target.signature);
    }
  }, [accounts, sigAccId]);

  const handleSaveAi = async (
    clearKey = false,
    overrides?: { enabled?: boolean; autoAnalyzePhishing?: boolean }
  ) => {
    setAiSaving(true);
    try {
      const saved = await api.saveAiConfig({
        enabled: overrides?.enabled ?? aiEnabled,
        providerPreset: aiPreset,
        baseUrl: aiBaseUrl.trim(),
        model: aiModel.trim(),
        autoAnalyzePhishing: overrides?.autoAnalyzePhishing ?? aiAutoPhishing,
        apiKey: clearKey ? "" : aiKeyInput.trim() ? aiKeyInput.trim() : null,
      });
      setAiConfig(saved);
      if (!clearKey && !overrides) {
        setAiKeyInput("");
        toast.success(uiText("AI 配置已保存"));
      } else if (clearKey) {
        setAiKeyInput("");
        toast.success(uiText("已清除 API Key"));
      }
    } catch (e) {
      toast.error(uiDiagnostic(e));
    } finally {
      setAiSaving(false);
    }
  };

  const handleTestAi = async () => {
    setAiTesting(true);
    setAiTestResult(null);
    try {
      const res = await api.testAiConnection({
        enabled: true,
        providerPreset: aiPreset,
        baseUrl: aiBaseUrl.trim(),
        model: aiModel.trim(),
        autoAnalyzePhishing: aiAutoPhishing,
        apiKey: aiKeyInput.trim() ? aiKeyInput.trim() : null,
      });
      setAiTestResult(res);
    } catch (e) {
      setAiTestResult({ ok: false, message: String(e), latencyMs: 0 });
    } finally {
      setAiTesting(false);
    }
  };

  const handleSaveTranslation = async (clearKey = false) => {
    setTrSaving(true);
    try {
      const saved = await api.saveTranslationConfig({
        provider: trProvider,
        targetLanguage: trTargetLang,
        autoTranslate: trAutoMode,
        deeplEndpoint: trDeeplEndpoint.trim(),
        microsoftRegion: trMsRegion.trim() || "global",
        customBaseUrl: trCustomUrl.trim(),
        customModel: trCustomModel.trim(),
        apiKey: clearKey ? "" : trKeyInput.trim() ? trKeyInput.trim() : null,
      });
      setTranslationConfig(saved);
      setTrKeyInput("");
      if (clearKey) {
        toast.success(uiText("已清除翻译服务 API Key"));
      } else {
        toast.success(uiText("翻译配置已保存"));
      }
    } catch (e) {
      toast.error(uiDiagnostic(e));
    } finally {
      setTrSaving(false);
    }
  };

  const handleTestTranslation = async () => {
    setTrTesting(true);
    setTrTestResult(null);
    try {
      const res = await api.testTranslationConfig({
        provider: trProvider,
        targetLanguage: trTargetLang,
        autoTranslate: trAutoMode,
        deeplEndpoint: trDeeplEndpoint.trim(),
        microsoftRegion: trMsRegion.trim() || "global",
        customBaseUrl: trCustomUrl.trim(),
        customModel: trCustomModel.trim(),
        apiKey: trKeyInput.trim() ? trKeyInput.trim() : null,
      });
      setTrTestResult(res);
    } catch (e) {
      setTrTestResult({
        ok: false,
        translatedSample: "",
        message: String(e),
        latencyMs: 0,
      });
    } finally {
      setTrTesting(false);
    }
  };

  const navItems: Array<{ id: NavId; label: string; icon: typeof Sliders }> = [
    { id: "general", label: uiText("通用"), icon: Sliders },
    { id: "accounts", label: uiText("账号"), icon: User },
    { id: "reading", label: uiText("阅读"), icon: Eye },
    { id: "compose", label: uiText("撰写与签名"), icon: PenLine },
    { id: "ai", label: uiText("AI 与安全"), icon: Sparkles },
    { id: "translation", label: uiText("翻译"), icon: Languages },
    { id: "shortcuts", label: uiText("快捷键"), icon: Keyboard },
    { id: "about", label: uiText("关于"), icon: Info },
  ];

  const zoomValue = String(settings.textZoom);
  const zoomOptions = [
    { value: "0.9", label: uiText("较小 (90%)") },
    { value: "1", label: uiText("默认") },
    { value: "1.1", label: uiText("舒适 (110%)") },
    { value: "1.25", label: uiText("大号 (125%)") },
  ];
  if (!zoomOptions.some((option) => option.value === zoomValue)) {
    zoomOptions.push({ value: zoomValue, label: `${Math.round(settings.textZoom * 100)}%` });
  }

  const shortcutPairs =
    settings.shortcutPreset === "gmail"
      ? [
          [uiText("上一封 / 下一封"), "K / J"],
          [uiText("归档完成"), "E"],
          [uiText("稍后处理 (待处理 / 列表)"), "L"],
          [uiText("标为未读"), "⇧I"],
          [uiText("星标"), "S"],
          [uiText("翻译邮件 / 显示原文"), "T"],
          [uiText("回复 / 回复全部 / 转发"), "R / A / F"],
          [uiText("写新邮件"), "C"],
          [uiText("命令与秒搜面板"), "⌘K"],
        ]
      : [
          [uiText("上一封 / 下一封"), "↑ / ↓"],
          [uiText("归档完成"), "E"],
          [uiText("稍后处理 (待处理 / 列表)"), "L"],
          [uiText("切换已读 / 未读"), "U"],
          [uiText("星标"), "S"],
          [uiText("翻译邮件 / 显示原文"), "T"],
          [uiText("回复 / 回复全部 / 转发"), "R / ⇧R / F"],
          [uiText("写新邮件"), "C"],
          [uiText("命令与秒搜面板"), "⌘K"],
        ];

  return (
    <ModalDialog
      open={settingsOpen}
      onOpenChange={setSettingsOpen}
      label={uiText("Waft 设置")}
      backdropClassName="z-[220] bg-black/32"
      panelClassName="w-full max-w-[820px] h-[590px] max-h-[86vh] flex overflow-hidden rounded-[18px] border border-[var(--waftmail-border-strong)] bg-[var(--waftmail-settings-bg)] shadow-[var(--waftmail-modal-shadow)]"
    >
            {/* macOS System Settings Sidebar */}
            <aside className="w-[196px] shrink-0 border-r border-[var(--waftmail-border)] bg-[var(--waftmail-settings-sidebar)] px-2.5 pt-4 pb-3 flex flex-col justify-between select-none">
              <div className="space-y-0.5">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={active ? "page" : undefined}
                      onClick={() => setTab(item.id)}
                      className={cn(
                        "relative z-10 w-full min-h-[34px] flex items-center gap-2.5 rounded-[9px] px-2.5 py-1.5 text-[13px] cursor-default transition-colors",
                        active
                          ? "text-[var(--waftmail-ink)] font-medium"
                          : "text-[var(--waftmail-ink-2)] hover:text-[var(--waftmail-ink)]"
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="settings-nav-pill"
                          transition={SPRING_SNAPPY}
                          className="absolute inset-0 -z-10 rounded-[9px] bg-[var(--waftmail-settings-nav-active)]"
                        />
                      )}
                      <Icon
                        className={cn(
                          "w-[16px] h-[16px] shrink-0",
                          active ? "text-[var(--waftmail-ink)]" : "text-[var(--waftmail-ink-2)]"
                        )}
                      />
                      <span className="flex-1 min-w-0 text-left leading-tight">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="px-2.5 text-[11px] text-[var(--waftmail-ink-3)] tabular-nums">
                {uiText("Waft · {0} 个账号", accounts.length)}
              </div>
            </aside>

            {/* Clean macOS Form Canvas */}
            <div className="flex-1 flex flex-col min-w-0 bg-[var(--waftmail-settings-bg)]">
              <div className="h-12 px-7 flex items-center justify-between shrink-0">
                <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--waftmail-ink)]">
                  {navItems.find((n) => n.id === tab)?.label}
                </h3>
                <PressButton
                  size="icon"
                  tooltip={uiText("关闭设置")}
                  onClick={() => setSettingsOpen(false)}
                  className="w-7 h-7 rounded-full text-[var(--waftmail-ink-3)] hover:text-[var(--waftmail-ink)] hover:bg-[var(--waftmail-settings-control)]"
                >
                  <X className="w-4 h-4" />
                </PressButton>
              </div>

              <div className="flex-1 overflow-y-auto waftmail-scroll px-7 pb-7 pt-1">
                  <motion.div
                    key={tab}
                    initial={{ opacity: 0.92, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.14, ease: EASE_APPLE }}
                    className="space-y-5"
                  >
                    {tab === "general" && (
                      <>
                        <SettingsCard>
                          <SettingsSelectRow
                            title={uiText("界面语言")}
                            value={settings.language}
                            onChange={(language) =>
                              void updateSettings({ language: normalizeUiLanguage(language) })
                            }
                            options={[...UI_LANGUAGES]}
                          />
                          <SettingsSelectRow
                            title={uiText("外观主题")}
                            value={settings.theme}
                            onChange={(v) =>
                              void updateSettings({
                                theme: v as "system" | "light" | "dark",
                              })
                            }
                            options={[
                              { value: "system", label: uiText("跟随系统") },
                              { value: "light", label: uiText("浅色外观") },
                              { value: "dark", label: uiText("深色外观") },
                            ]}
                          />
                          <SettingsSelectRow
                            title={uiText("列表密度")}
                            value={settings.listDensity}
                            onChange={(v) =>
                              void updateSettings({
                                listDensity: v as "card" | "list",
                              })
                            }
                            options={[
                              { value: "card", label: uiText("卡片视图") },
                              { value: "list", label: uiText("紧凑单行") },
                            ]}
                          />
                          <SettingsToggleRow
                            title={uiText("打开邮件时自动标为已读")}
                            checked={settings.markReadOnOpen}
                            onChange={(v) =>
                              void updateSettings({ markReadOnOpen: v })
                            }
                          />
                        </SettingsCard>

                        <SettingsCard>
                          <SettingsToggleRow
                            title={uiText("回复后自动归档会话")}
                            description={uiText("发送回复后将当前会话移出收件箱，保持收件箱清空")}
                            checked={settings.archiveAfterReply}
                            onChange={(v) =>
                              void updateSettings({ archiveAfterReply: v })
                            }
                          />
                          <SettingsToggleRow
                            title={uiText("移至废纸篓前显示确认")}
                            checked={settings.confirmBeforeTrash}
                            onChange={(v) =>
                              void updateSettings({ confirmBeforeTrash: v })
                            }
                          />
                        </SettingsCard>
                      </>
                    )}

                    {tab === "reading" && (
                      <>
                        <SettingsCard>
                          <SettingsToggleRow
                            title={uiText("阻止远程图片")}
                            checked={settings.blockRemoteImages}
                            onChange={(v) =>
                              void updateSettings({ blockRemoteImages: v })
                            }
                          />
                          <SettingsToggleRow
                            title={uiText("阻止跟踪器")}
                            checked={settings.blockTrackers}
                            onChange={(v) =>
                              void updateSettings({ blockTrackers: v })
                            }
                          />
                          <SettingsToggleRow
                            title={uiText("打开邮件时自动获取 AI 复核意见")}
                            description={uiText("向所选服务发送发件域名、脱敏摘录和链接域名。风险等级由本地规则判断。")}
                            checked={aiAutoPhishing}
                            onChange={(v) => {
                              setAiAutoPhishing(v);
                              void handleSaveAi(false, { autoAnalyzePhishing: v });
                            }}
                          />
                          <SettingsToggleRow
                            title={uiText("深色模式下调暗邮件")}
                            checked={settings.darkenMessages}
                            onChange={(v) =>
                              void updateSettings({ darkenMessages: v })
                            }
                          />
                        </SettingsCard>

                        <SettingsCard>
                          <SettingsSelectRow
                            title={uiText("文字大小")}
                            value={zoomValue}
                            onChange={(v) =>
                              void updateSettings({ textZoom: Number(v) })
                            }
                            options={zoomOptions}
                          />
                          <div className="px-4 py-3">
                            <div
                              style={{
                                fontSize: `${Math.round(13.5 * settings.textZoom * 10) / 10}px`,
                              }}
                              className="text-[var(--waftmail-ink-2)] leading-relaxed transition-[font-size] duration-150"
                            >
                              {uiText("阅读字号预览：安静、清晰、跟手 —— Waft（支持 ⌘+ / ⌘- 缩放）。")}
                            </div>
                          </div>
                        </SettingsCard>

                        {allowedSenders.length > 0 && (
                          <SettingsCard>
                            <div className="px-4 py-2.5 text-[12px] font-medium text-[var(--waftmail-ink-2)]">
                              {uiText("旧版图片许可记录 ({0})", allowedSenders.length)}
                            </div>
                            {allowedSenders.map((s) => (
                              <div
                                key={s}
                                className="flex items-center justify-between px-4 py-2.5 text-[12.5px]"
                              >
                                <span className="text-[var(--waftmail-ink)] truncate">
                                  {s}
                                </span>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await api.revokeImageSender(s);
                                    setAllowedSenders((prev) =>
                                      prev.filter((x) => x !== s)
                                    );
                                  }}
                                  className="text-[12px] text-[var(--waftmail-red)] hover:underline cursor-default"
                                >
                                  {uiText("移除")}
                                </button>
                              </div>
                            ))}
                          </SettingsCard>
                        )}
                      </>
                    )}

                    {tab === "compose" && (
                      <>
                        <SettingsCard>
                          <SettingsSelectRow
                            title={uiText("撤销发送缓冲")}
                            description={uiText("点击发送后预留可撤回的时间窗口")}
                            value={String(settings.sendDelaySeconds)}
                            onChange={(v) =>
                              void updateSettings({
                                sendDelaySeconds: Number(v),
                              })
                            }
                            options={[
                              { value: "0", label: uiText("立即发送") },
                              { value: "5", label: uiText("5 秒") },
                              { value: "10", label: uiText("10 秒") },
                            ]}
                          />
                        </SettingsCard>

                        {accounts.length > 0 && (
                          <SettingsCard>
                            <SettingsSelectRow
                              title={uiText("默认签名账号")}
                              value={sigAccId}
                              onChange={(id) => {
                                setSigAccId(id);
                                const found = accounts.find((a) => a.id === id);
                                if (found) {
                                  setSigDisplayName(found.displayName);
                                  setSigBody(found.signature);
                                }
                              }}
                              options={accounts.map((a) => ({
                                value: a.id,
                                label: a.email,
                              }))}
                            />
                            <div className="px-4 py-3.5 space-y-3">
                              <div className="space-y-1">
                                <label className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                                  {uiText("发件人显示名称")}
                                </label>
                                <input
                                  value={sigDisplayName}
                                  onChange={(e) => setSigDisplayName(e.target.value)}
                                  className="w-full h-8 rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12.5px] text-[var(--waftmail-ink)] outline-none focus:border-[var(--waftmail-accent)]"
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                                  {uiText("默认邮件签名")}
                                </label>
                                <textarea
                                  rows={3}
                                  value={sigBody}
                                  onChange={(e) => setSigBody(e.target.value)}
                                  placeholder={uiText("此致\nAlex Chen")}
                                  className="w-full rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 py-2 text-[12.5px] text-[var(--waftmail-ink)] outline-none focus:border-[var(--waftmail-accent)] resize-none"
                                />
                              </div>
                              <div className="flex justify-end">
                                <PressButton
                                  variant="primary"
                                  size="sm"
                                  disabled={sigSaving || !sigAccId}
                                  onClick={async () => {
                                    const acc = accounts.find((a) => a.id === sigAccId);
                                    if (!acc) return;
                                    setSigSaving(true);
                                    try {
                                      await api.updateAccountProfile(
                                        acc.id,
                                        sigDisplayName.trim() || acc.email,
                                        acc.color,
                                        sigBody
                                      );
                                      await refreshAll();
                                      toast.success(uiText("已保存签名设置"));
                                    } finally {
                                      setSigSaving(false);
                                    }
                                  }}
                                >
                                  {sigSaving ? uiText("保存中…") : uiText("保存签名")}
                                </PressButton>
                              </div>
                            </div>
                          </SettingsCard>
                        )}
                      </>
                    )}

                    {tab === "ai" && (
                      <>
                        <SettingsCard>
                          <SettingsToggleRow
                            title={uiText("启用 AI 智能助手")}
                            description={uiText("支持钓鱼语义深检、一键智能回复与协同润色")}
                            checked={aiEnabled}
                            onChange={setAiEnabled}
                          />
                          <SettingsToggleRow
                            title={uiText("打开邮件时自动获取 AI 复核意见")}
                            description={uiText("向所选服务发送发件域名、脱敏摘录和链接域名。风险等级由本地规则判断。")}
                            checked={aiAutoPhishing}
                            onChange={setAiAutoPhishing}
                          />
                        </SettingsCard>

                        <SettingsCard>
                          <SettingsSelectRow
                            title={uiText("服务商预设")}
                            value={aiPreset}
                            onChange={(id) => {
                              setAiPreset(id);
                              const preset = AI_PRESETS.find((p) => p.id === id);
                              if (preset?.baseUrl) setAiBaseUrl(preset.baseUrl);
                              if (preset?.model) setAiModel(preset.model);
                              setAiEnabled(true);
                            }}
                            options={AI_PRESETS.map((p) => ({
                              value: p.id,
                              label: uiText(p.label),
                            }))}
                          />

                          <div className="px-4 py-3.5 space-y-3">
                            <div className="space-y-1">
                              <label className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                                {uiText("API 基础地址")}
                              </label>
                              <input
                                value={aiBaseUrl}
                                onChange={(e) => setAiBaseUrl(e.target.value)}
                                placeholder="https://api.deepseek.com/v1"
                                className="w-full h-8 rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12.5px] text-[var(--waftmail-ink)] outline-none focus:border-[var(--waftmail-accent)]"
                              />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1">
                                <label className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                                  {uiText("模型名称 Model")}
                                </label>
                                <input
                                  value={aiModel}
                                  onChange={(e) => setAiModel(e.target.value)}
                                  placeholder="deepseek-chat / gpt-4o-mini"
                                  className="w-full h-8 rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12.5px] text-[var(--waftmail-ink)] outline-none focus:border-[var(--waftmail-accent)]"
                                />
                              </div>

                              <div className="space-y-1">
                                <div className="flex items-center justify-between">
                                  <label className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                                    {uiText("API 密钥")}
                                  </label>
                                  {aiConfig?.hasApiKey && (
                                    <button
                                      type="button"
                                      onClick={() => void handleSaveAi(true)}
                                      className="text-[11px] text-[var(--waftmail-red)] hover:underline cursor-default"
                                    >
                                      {uiText("清除密钥")}
                                    </button>
                                  )}
                                </div>
                                <input
                                  type="password"
                                  value={aiKeyInput}
                                  onChange={(e) =>
                                    setAiKeyInput(e.target.value)
                                  }
                                  placeholder={
                                    aiConfig?.hasApiKey &&
                                    aiConfig.providerPreset === aiPreset &&
                                    aiConfig.baseUrl === aiBaseUrl
                                      ? uiText("••••••••（已保存）")
                                      : aiPreset === "ollama"
                                        ? uiText("本地 Ollama 可留空")
                                        : "sk-..."
                                  }
                                  className="w-full h-8 rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12.5px] text-[var(--waftmail-ink)] outline-none focus:border-[var(--waftmail-accent)]"
                                />
                              </div>
                            </div>

                            {aiTestResult && (
                              <div
                                className={cn(
                                  "rounded-[8px] px-3 py-2 text-[11.5px] flex items-center gap-2",
                                  aiTestResult.ok
                                    ? "bg-[rgba(22,163,74,0.1)] text-[var(--waftmail-green)]"
                                    : "bg-[rgba(220,38,38,0.1)] text-[var(--waftmail-red)]"
                                )}
                              >
                                {aiTestResult.ok ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                ) : (
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span className="flex-1 truncate">
                                  {uiDiagnostic(aiTestResult.message)}
                                </span>
                                {aiTestResult.latencyMs > 0 && (
                                  <span className="tabular-nums opacity-80">
                                    {aiTestResult.latencyMs}ms
                                  </span>
                                )}
                              </div>
                            )}

                            <div className="flex items-center justify-end gap-2 pt-0.5">
                              <PressButton
                                variant="subtle"
                                size="sm"
                                disabled={aiTesting}
                                onClick={() => void handleTestAi()}
                              >
                                {aiTesting ? uiText("测试中…") : uiText("测试连接")}
                              </PressButton>
                              <PressButton
                                variant="primary"
                                size="sm"
                                disabled={aiSaving}
                                onClick={() => void handleSaveAi(false)}
                              >
                                {aiSaving ? uiText("保存中…") : uiText("保存配置")}
                              </PressButton>
                            </div>
                          </div>
                        </SettingsCard>
                      </>
                    )}

                    {tab === "translation" && (
                      <>
                        <SettingsCard>
                          <SettingsSelectRow
                            title={uiText("默认翻译为")}
                            description={uiText("点击工具栏「翻译」按钮或按 T 时使用的默认目标语言")}
                            value={trTargetLang}
                            onChange={setTrTargetLang}
                            options={TRANSLATION_LANGUAGES.map((l) => ({
                              value: l.code,
                              label: languageLabel(l.code),
                            }))}
                          />
                          <SettingsSelectRow
                            title={uiText("自动翻译策略")}
                            description={uiText("仅对非垃圾邮件且正文与目标语言不同的邮件生效")}
                            value={trAutoMode}
                            onChange={setTrAutoMode}
                            options={[
                              { value: "manual", label: uiText("仅手动点击翻译") },
                              {
                                value: "suggest",
                                label: uiText("检测到外语时在顶部建议翻译"),
                              },
                              { value: "always", label: uiText("自动翻译外语邮件") },
                            ]}
                          />
                        </SettingsCard>

                        <SettingsCard>
                          <SettingsSelectRow
                            title={uiText("翻译引擎")}
                            description={uiText("保留邮件原有排版、链接与图片位置；密钥由本机系统加密保存")}
                            value={trProvider}
                            onChange={(v) => {
                              setTrProvider(v);
                              setTrKeyInput("");
                              setTrTestResult(null);
                            }}
                            options={[
                              {
                                value: "google",
                                label: uiText("Google 翻译（免配置 · 免费）"),
                              },
                              {
                                value: "ai",
                                label: uiText("复用当前「AI 助手」（术语更自然）"),
                              },
                              { value: "deepl", label: uiText("DeepL API（需 API Key）") },
                              {
                                value: "microsoft",
                                label: uiText("微软翻译 Azure Translator"),
                              },
                              {
                                value: "custom_llm",
                                label: uiText("自定义 OpenAI 兼容模型"),
                              },
                            ]}
                          />

                          <div className="px-4 py-3.5 space-y-3">
                            {trProvider === "google" && (
                              <div className="rounded-[10px] bg-[var(--waftmail-settings-bg)] px-3 py-2.5 text-[12px] text-[var(--waftmail-ink-2)] leading-relaxed">
                                {uiText("客户端自动按段落与内联标签占位符切分邮件正文，直连 Google 翻译，翻译后原位还原链接、加粗与图片，无需填写任何密钥。")}
                              </div>
                            )}

                            {trProvider === "ai" && (
                              <div className="rounded-[10px] bg-[var(--waftmail-settings-bg)] px-3 py-2.5 flex items-center justify-between gap-3 text-[12px]">
                                <div className="text-[var(--waftmail-ink-2)] min-w-0">
                                  {aiConfig?.enabled ? (
                                    <span>
                                      {uiText("当前复用模型：")}
                                      <strong className="text-[var(--waftmail-ink)] font-medium">
                                        {aiConfig.model}
                                      </strong>
                                    </span>
                                  ) : (
                                    <span className="text-[var(--waftmail-amber)]">
                                      {uiText("尚未在「AI 与安全」中启用并配置模型")}
                                    </span>
                                  )}
                                </div>
                                <PressButton
                                  size="sm"
                                  onClick={() => setTab("ai")}
                                >
                                  {uiText("前往配置 AI")}
                                </PressButton>
                              </div>
                            )}

                            {trProvider === "deepl" && (
                              <div className="space-y-3">
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between">
                                    <label className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                                      {uiText("DeepL 认证密钥")}
                                    </label>
                                    {translationConfig?.provider === "deepl" &&
                                      translationConfig.hasApiKey && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void handleSaveTranslation(true)
                                          }
                                          className="text-[11px] text-[var(--waftmail-red)] hover:underline cursor-default"
                                        >
                                          {uiText("清除密钥")}
                                        </button>
                                      )}
                                  </div>
                                  <input
                                    type="password"
                                    value={trKeyInput}
                                    onChange={(e) =>
                                      setTrKeyInput(e.target.value)
                                    }
                                    placeholder={
                                      translationConfig?.provider === "deepl" &&
                                      translationConfig.hasApiKey
                                        ? uiText("••••••••（已保存）")
                                        : uiText("填写 Free (:fx) 或 Pro Auth Key")
                                    }
                                    className="w-full h-8 rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12.5px] text-[var(--waftmail-ink)] outline-none focus:border-[var(--waftmail-accent)]"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <label className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                                    {uiText("自定义接口地址（可选，留空自动识别 Free / Pro）")}
                                  </label>
                                  <input
                                    value={trDeeplEndpoint}
                                    onChange={(e) =>
                                      setTrDeeplEndpoint(e.target.value)
                                    }
                                    placeholder="https://api-free.deepl.com/v2/translate"
                                    className="w-full h-8 rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12.5px] text-[var(--waftmail-ink)] outline-none focus:border-[var(--waftmail-accent)]"
                                  />
                                </div>
                              </div>
                            )}

                            {trProvider === "microsoft" && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between">
                                    <label className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                                      {uiText("订阅密钥")}
                                    </label>
                                    {translationConfig?.provider ===
                                      "microsoft" &&
                                      translationConfig.hasApiKey && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void handleSaveTranslation(true)
                                          }
                                          className="text-[11px] text-[var(--waftmail-red)] hover:underline cursor-default"
                                        >
                                          {uiText("清除密钥")}
                                        </button>
                                      )}
                                  </div>
                                  <input
                                    type="password"
                                    value={trKeyInput}
                                    onChange={(e) =>
                                      setTrKeyInput(e.target.value)
                                    }
                                    placeholder={
                                      translationConfig?.provider ===
                                        "microsoft" &&
                                      translationConfig.hasApiKey
                                        ? uiText("••••••••（已保存）")
                                        : "Azure Translator Key"
                                    }
                                    className="w-full h-8 rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12.5px] text-[var(--waftmail-ink)] outline-none focus:border-[var(--waftmail-accent)]"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <label className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                                    {uiText("区域 Region（全局填 global）")}
                                  </label>
                                  <input
                                    value={trMsRegion}
                                    onChange={(e) =>
                                      setTrMsRegion(e.target.value)
                                    }
                                    placeholder="global / eastasia"
                                    className="w-full h-8 rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12.5px] text-[var(--waftmail-ink)] outline-none focus:border-[var(--waftmail-accent)]"
                                  />
                                </div>
                              </div>
                            )}

                            {trProvider === "custom_llm" && (
                              <div className="space-y-3">
                                <div className="space-y-1">
                                  <label className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                                    {uiText("API Base URL（OpenAI 兼容接口）")}
                                  </label>
                                  <input
                                    value={trCustomUrl}
                                    onChange={(e) =>
                                      setTrCustomUrl(e.target.value)
                                    }
                                    placeholder="https://api.deepseek.com/v1"
                                    className="w-full h-8 rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12.5px] text-[var(--waftmail-ink)] outline-none focus:border-[var(--waftmail-accent)]"
                                  />
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  <div className="space-y-1">
                                    <label className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                                      {uiText("模型名称")}
                                    </label>
                                    <input
                                      value={trCustomModel}
                                      onChange={(e) =>
                                        setTrCustomModel(e.target.value)
                                      }
                                      placeholder="gpt-4o-mini / qwen2.5:14b"
                                      className="w-full h-8 rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12.5px] text-[var(--waftmail-ink)] outline-none focus:border-[var(--waftmail-accent)]"
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <div className="flex items-center justify-between">
                                      <label className="text-[11.5px] text-[var(--waftmail-ink-3)]">
                                        {uiText("API 密钥")}
                                      </label>
                                      {translationConfig?.provider ===
                                        "custom_llm" &&
                                        translationConfig.hasApiKey && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void handleSaveTranslation(true)
                                            }
                                            className="text-[11px] text-[var(--waftmail-red)] hover:underline cursor-default"
                                          >
                                            {uiText("清除密钥")}
                                          </button>
                                        )}
                                    </div>
                                    <input
                                      type="password"
                                      value={trKeyInput}
                                      onChange={(e) =>
                                        setTrKeyInput(e.target.value)
                                      }
                                      placeholder={
                                        translationConfig?.provider ===
                                          "custom_llm" &&
                                        translationConfig.hasApiKey
                                          ? uiText("••••••••（已保存）")
                                          : uiText("本地模型可留空")
                                      }
                                      className="w-full h-8 rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12.5px] text-[var(--waftmail-ink)] outline-none focus:border-[var(--waftmail-accent)]"
                                    />
                                  </div>
                                </div>
                              </div>
                            )}

                            {trTestResult && (
                              <div
                                className={cn(
                                  "rounded-[8px] px-3 py-2 text-[11.5px] space-y-1",
                                  trTestResult.ok
                                    ? "bg-[rgba(22,163,74,0.1)] text-[var(--waftmail-green)]"
                                    : "bg-[rgba(220,38,38,0.1)] text-[var(--waftmail-red)]"
                                )}
                              >
                                <div className="flex items-center gap-2">
                                  {trTestResult.ok ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  ) : (
                                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                  )}
                                  <span className="flex-1 truncate font-medium">
                                    {uiDiagnostic(trTestResult.message)}
                                  </span>
                                  {trTestResult.latencyMs > 0 && (
                                    <span className="tabular-nums opacity-80">
                                      {trTestResult.latencyMs}ms
                                    </span>
                                  )}
                                </div>
                                {trTestResult.ok &&
                                  trTestResult.translatedSample && (
                                    <div className="text-[var(--waftmail-ink-2)] pl-5">
                                      {uiText("试译结果：{0}", trTestResult.translatedSample)}
                                    </div>
                                  )}
                              </div>
                            )}

                            <div className="flex items-center justify-end gap-2 pt-0.5">
                              <PressButton
                                variant="subtle"
                                size="sm"
                                disabled={trTesting}
                                onClick={() => void handleTestTranslation()}
                              >
                                {trTesting ? uiText("测试中…") : uiText("测试翻译")}
                              </PressButton>
                              <PressButton
                                variant="primary"
                                size="sm"
                                disabled={trSaving}
                                onClick={() => void handleSaveTranslation(false)}
                              >
                                {trSaving ? uiText("保存中…") : uiText("保存配置")}
                              </PressButton>
                            </div>
                          </div>
                        </SettingsCard>

                        <SettingsCard>
                          <div className="flex items-center justify-between gap-4 px-4 py-3 min-h-[46px]">
                            <div className="min-w-0">
                              <div className="text-[13px] text-[var(--waftmail-ink)]">
                                {uiText("本地翻译缓存")}
                              </div>
                              <div className="text-[11px] text-[var(--waftmail-ink-3)] mt-0.5">
                                {uiText("译文保存在本地 SQLite（30 天自动过期，上限 1 万条），切换回原文零延迟")}
                              </div>
                            </div>
                            <PressButton
                              size="sm"
                              className="shrink-0 whitespace-nowrap"
                              disabled={trClearingCache}
                              onClick={async () => {
                                setTrClearingCache(true);
                                try {
                                  const count =
                                    await api.clearTranslationCache();
                                  toast.success(
                                    count > 0
                                      ? uiText("已清除 {0} 条翻译缓存", count)
                                      : uiText("暂无本地翻译缓存")
                                  );
                                } catch (e) {
                                  toast.error(uiDiagnostic(e));
                                } finally {
                                  setTrClearingCache(false);
                                }
                              }}
                            >
                              {trClearingCache ? uiText("清理中…") : uiText("清除缓存")}
                            </PressButton>
                          </div>
                        </SettingsCard>
                      </>
                    )}

                    {tab === "shortcuts" && (
                      <>
                        <SettingsCard>
                          <SettingsSelectRow
                            title={uiText("快捷键方案")}
                            value={settings.shortcutPreset}
                            onChange={(v) =>
                              void updateSettings({
                                shortcutPreset: v as "modern" | "gmail",
                              })
                            }
                            options={[
                              { value: "modern", label: uiText("Waft 现代") },
                              { value: "gmail", label: uiText("Gmail 经典") },
                            ]}
                          />
                        </SettingsCard>

                        <SettingsCard>
                          {shortcutPairs.map(([label, key]) => (
                            <div
                              key={label}
                              className="flex items-center justify-between px-4 py-2.5 text-[12.5px]"
                            >
                              <span className="text-[var(--waftmail-ink)]">
                                {label}
                              </span>
                              <kbd className="rounded-[6px] bg-[var(--waftmail-settings-control)] px-2 py-0.5 font-mono text-[11px] text-[var(--waftmail-ink-2)]">
                                {key}
                              </kbd>
                            </div>
                          ))}
                        </SettingsCard>
                      </>
                    )}

                    {tab === "accounts" && (
                      <>
                        <SettingsCard>
                          {accounts.map((acc) => {
                            const isEditing = editingAccId === acc.id;
                            return (
                              <div key={acc.id} className="px-4 py-3 space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-3 min-w-0">
                                    <span className="w-8 h-8 rounded-[9px] bg-[var(--waftmail-settings-bg)] border border-[var(--waftmail-border-subtle)] flex items-center justify-center shrink-0">
                                      <ProviderIcon
                                        provider={acc.provider}
                                        size={19}
                                      />
                                    </span>
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[13px] font-medium text-[var(--waftmail-ink)] truncate">
                                          {acc.displayName}
                                        </span>
                                        {acc.needsReauth && (
                                          <span className="rounded bg-[rgba(217,119,6,0.14)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--waftmail-amber)]">
                                            {uiText("需重新授权")}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11.5px] text-[var(--waftmail-ink-3)] truncate">
                                        {acc.email}
                                        {acc.lastSyncedAt
                                          ? uiText(" · 同步于 {0}", new Date(
                                              acc.lastSyncedAt
                                            ).toLocaleTimeString(locale, {
                                              hour: "2-digit",
                                              minute: "2-digit",
                                            }))
                                          : ""}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-0.5 shrink-0">
                                    {acc.authMethod === "oauth" && acc.needsReauth && (
                                      <PressButton
                                        size="icon"
                                        tooltip={reauthorizingId === acc.id ? uiText("等待浏览器授权") : uiText("重新授权")}
                                        disabled={reauthorizingId !== null}
                                        onClick={() => void reauthorizeAccount(acc)}
                                      >
                                        <KeyRound className="w-3.5 h-3.5" />
                                      </PressButton>
                                    )}
                                    <PressButton
                                      size="icon"
                                      tooltip={uiText("立即同步")}
                                      onClick={() => void syncNow(acc.id)}
                                    >
                                      <RefreshCw className="w-3.5 h-3.5" />
                                    </PressButton>
                                    <PressButton
                                      size="icon"
                                      tooltip={uiText("编辑资料与签名")}
                                      onClick={() => {
                                        if (isEditing) {
                                          setEditingAccId(null);
                                        } else {
                                          setEditingAccId(acc.id);
                                          setEditDisplayName(acc.displayName);
                                          setEditSignature(acc.signature);
                                        }
                                      }}
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </PressButton>
                                    <PressButton
                                      variant="danger"
                                      size="icon"
                                      tooltip={uiText("移除账号")}
                                      onClick={async () => {
                                        try {
                                          setRemoval({
                                            id: acc.id,
                                            counts:
                                              await api.accountRemovalCounts(
                                                acc.id
                                              ),
                                          });
                                        } catch (error) {
                                          toast.error(uiDiagnostic(error));
                                        }
                                      }}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </PressButton>
                                  </div>
                                </div>

                                {reviewOps
                                  .filter((op) => op.accountId === acc.id)
                                  .map((op) => (
                                    <div
                                      key={op.id}
                                      className="space-y-1 rounded-lg border border-[var(--waftmail-border-subtle)] p-3 text-sm"
                                    >
                                      <p>
                                        {uiText(
                                          "{0} · 待核对的操作：{1}",
                                          op.subject,
                                          ({
                                            read: uiText("设为已读"),
                                            unread: uiText("设为未读"),
                                            star: uiText("加星标"),
                                            unstar: uiText("取消星标"),
                                            archive: uiText("归档"),
                                            unarchive: uiText("移回收件箱"),
                                            trash: uiText("移至废纸篓"),
                                            spam: uiText("标为垃圾邮件"),
                                            notSpam: uiText("移回收件箱"),
                                            move: uiText("移动"),
                                          } as Record<string, string>)[op.action] ?? uiText("邮件操作"),
                                        )}
                                      </p>
                                      <p>{uiDiagnostic(op.reason)}</p>
                                      <PressButton
                                        size="sm"
                                        onClick={async () => {
                                          try {
                                            await api.dismissReviewOp(op.id);
                                            setReviewOps((items) =>
                                              items.filter(
                                                (item) => item.id !== op.id
                                              )
                                            );
                                          } catch (error) {
                                            toast.error(uiDiagnostic(error));
                                          }
                                        }}
                                      >
                                        {uiText("关闭这条旧操作")}
                                      </PressButton>
                                    </div>
                                  ))}
                                {removal?.id === acc.id && (
                                  <div
                                    role="alert"
                                    className="space-y-2 rounded-lg border border-[var(--waftmail-border-subtle)] p-3 text-sm"
                                  >
                                    <p>
                                      {uiText("移除 {0} 将清除本机缓存，包括 {1} 封草稿、{2} 封待处理投递和 {3} 项同步任务。", acc.email, ...removal.counts)}
                                    </p>
                                    <div className="flex gap-2">
                                      <PressButton
                                        size="sm"
                                        disabled={removing}
                                        onClick={() => setRemoval(null)}
                                      >
                                        {uiText("保留账号")}
                                      </PressButton>
                                      <PressButton
                                        size="sm"
                                        variant="danger"
                                        disabled={removing}
                                        onClick={async () => {
                                          setRemoving(true);
                                          try {
                                            await api.removeAccount(acc.id);
                                            setRemoval(null);
                                            await refreshAll();
                                            toast.success(
                                              uiText("已移除 {0}", acc.email)
                                            );
                                          } catch (error) {
                                            toast.error(uiDiagnostic(error));
                                          } finally {
                                            setRemoving(false);
                                          }
                                        }}
                                      >
                                        {uiText("确认移除")}
                                      </PressButton>
                                    </div>
                                  </div>
                                )}

                                <AnimatePresence initial={false}>
                                  {isEditing && (
                                    <motion.div
                                      initial={{ opacity: 0, height: 0 }}
                                      animate={{ opacity: 1, height: "auto" }}
                                      exit={{ opacity: 0, height: 0 }}
                                      transition={{ duration: 0.15, ease: EASE_APPLE }}
                                      className="overflow-hidden"
                                    >
                                      <div className="pt-2.5 border-t border-[var(--waftmail-border-subtle)] space-y-2.5">
                                        <div className="space-y-1">
                                          <label className="text-[11px] text-[var(--waftmail-ink-3)]">
                                            {uiText("发件人显示名称")}
                                          </label>
                                          <input
                                            value={editDisplayName}
                                            onChange={(e) =>
                                              setEditDisplayName(e.target.value)
                                            }
                                            className="w-full h-8 rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 text-[12.5px] outline-none focus:border-[var(--waftmail-accent)]"
                                          />
                                        </div>
                                        <div className="space-y-1">
                                          <label className="text-[11px] text-[var(--waftmail-ink-3)]">
                                            {uiText("默认邮件签名")}
                                          </label>
                                          <textarea
                                            rows={2}
                                            value={editSignature}
                                            onChange={(e) =>
                                              setEditSignature(e.target.value)
                                            }
                                            placeholder={uiText("此致\nAlex Chen")}
                                            className="w-full rounded-[8px] border border-[var(--waftmail-border)] bg-[var(--waftmail-settings-bg)] px-2.5 py-1.5 text-[12px] outline-none focus:border-[var(--waftmail-accent)] resize-none"
                                          />
                                        </div>
                                        <div className="flex justify-end gap-1.5">
                                          <PressButton
                                            size="sm"
                                            onClick={() => setEditingAccId(null)}
                                          >
                                            {uiText("取消")}
                                          </PressButton>
                                          <PressButton
                                            variant="primary"
                                            size="sm"
                                            onClick={async () => {
                                              await api.updateAccountProfile(
                                                acc.id,
                                                editDisplayName.trim() || acc.email,
                                                acc.color,
                                                editSignature
                                              );
                                              await refreshAll();
                                              setEditingAccId(null);
                                              toast.success(uiText("账号资料与签名已更新"));
                                            }}
                                          >
                                            {uiText("保存资料")}
                                          </PressButton>
                                        </div>
                                      </div>
                                    </motion.div>
                                  )}
                                </AnimatePresence>
                              </div>
                            );
                          })}
                        </SettingsCard>

                        <div>
                          <PressButton
                            variant="subtle"
                            size="sm"
                            onClick={() => {
                              setSettingsOpen(false);
                              setAddAccountOpen(true);
                            }}
                            className="rounded-full px-3.5"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>{uiText("添加邮箱账号")}</span>
                          </PressButton>
                        </div>
                      </>
                    )}

                    {tab === "about" && (
                      <>
                        <SettingsCard>
                          <div className="px-4 py-4 flex items-center gap-3.5">
                            <img src={waftIcon} alt="" width={52} height={52} className="shrink-0" />
                            <div>
                              <div className="text-[14px] font-semibold text-[var(--waftmail-ink)]">
                                Waft
                              </div>
                              {updater.version && (
                                <div className="text-[12px] text-[var(--waftmail-ink-3)]">
                                  {uiText("版本 {0} · 安静的桌面邮箱客户端", updater.version)}
                                </div>
                              )}
                            </div>
                          </div>
                          {updater.supported && (
                            <div className="px-4 pb-3">
                              <PressButton
                                variant="subtle"
                                size="sm"
                                disabled={updater.checking || updater.installing}
                                onClick={() => void updater.checkForUpdate(true)}
                              >
                                {updater.checking ? uiText("正在检查更新…") : uiText("检查更新")}
                              </PressButton>
                            </div>
                          )}
                          <div className="flex items-center justify-between px-4 py-2.5 text-[13px]">
                            <span className="text-[var(--waftmail-ink)]">{uiText("本地已索引邮件")}</span>
                            <span className="text-[var(--waftmail-ink-2)] tabular-nums">
                              {uiText("{0} 封", cacheStats[0])}
                            </span>
                          </div>
                          <div className="flex items-center justify-between px-4 py-2.5 text-[13px]">
                            <span className="text-[var(--waftmail-ink)]">{uiText("本地正文缓存")}</span>
                            <span className="text-[var(--waftmail-ink-2)] tabular-nums">
                              {formatBytes(cacheStats[1])}
                            </span>
                          </div>
                        </SettingsCard>

                        <SettingsCard>
                          <div className="px-4 py-3 text-[12px] text-[var(--waftmail-ink-2)] leading-relaxed">
                            {uiText("邮箱凭据与 AI API Key 均由本机系统加密保存，邮件同步直连对应服务商 IMAP/SMTP 或官方 API，不经过任何第三方中转服务器。")}
                          </div>
                        </SettingsCard>
                      </>
                    )}
                  </motion.div>
              </div>
            </div>
    </ModalDialog>
  );
}
