import * as Tooltip from "@radix-ui/react-tooltip";
import { createRoot } from "react-dom/client";
import { MessageList } from "@/components/MessageList";
import { SettingsModal } from "@/components/SettingsModal";
import type { DesktopUpdater } from "@/hooks/useDesktopUpdater";
import { applyUiLanguage } from "@/i18n";
import { api } from "@/lib/tauri";
import { useWaftmailStore } from "@/store/useWaftmailStore";
import type { Account, ThreadSummary } from "@/types/mail";

const root = createRoot(document.body.appendChild(document.createElement("div")));

export function open() {
  applyUiLanguage("zh-CN");
  const threads = ["Ari", "Bea", "Cam"].map((name) => ({
    id: name, accountId: "work", participants: [{ name, email: name + "@example.test" }],
    subject: name + " update", snippet: "Synthetic mail", lastDate: Date.now(), labels: [], messageCount: 1,
  } as ThreadSummary));
  api.getThreadDetail = async (id) => ({ summary: threads.find((t) => t.id === id)!, messages: [] });
  useWaftmailStore.setState({ threads, listStatus: "ready", activeFolderRole: "inbox" });
  document.head.appendChild(document.createElement("style")).textContent =
    ".waftmail-scroll { width: 400px; height: 480px; overflow-y: auto; }";
  root.render(
    <Tooltip.Provider><MessageList /></Tooltip.Provider>,
  );
}

export function state() {
  const { activeDetail, selectedIds } = useWaftmailStore.getState();
  return [activeDetail?.summary.id ?? null, selectedIds];
}

export function openAccountSettings() {
  api.listAllowedImageSenders = async () => [];
  api.reviewSyncOps = async () => [];
  api.getCacheStats = async () => [0, 0];
  api.getAiConfig = async () => ({
    enabled: false, providerPreset: "", baseUrl: "", model: "", autoAnalyzePhishing: false, hasApiKey: false,
  });
  useWaftmailStore.setState({ settingsOpen: true, settingsTab: "accounts" });
  root.render(<Tooltip.Provider><SettingsModal updater={{} as DesktopUpdater} /></Tooltip.Provider>);
}

export function failAccountRead() {
  api.listAccounts = async () => { throw new Error("Temporary read error"); };
  return useWaftmailStore.getState().refreshAccounts().catch(() => {});
}

export function allowAccountRead() {
  api.listAccounts = async () => [{
    id: "work", email: "work@example.test", displayName: "Work", provider: "customImap",
    authMethod: "password", needsReauth: true, serverConfig: {}, capabilities: {},
  } as Account];
}
