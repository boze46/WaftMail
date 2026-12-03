import * as Tooltip from "@radix-ui/react-tooltip";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { MessageList } from "@/components/MessageList";
import { SettingsModal } from "@/components/SettingsModal";
import type { DesktopUpdater } from "@/hooks/useDesktopUpdater";
import { applyUiLanguage } from "@/i18n";
import { useWaftmailStore } from "@/store/useWaftmailStore";
import type { Account, SyncStatusPayload } from "@/types/mail";

const gmail: Account = {
  id: "gmail-test", displayName: "Gmail fixture", email: "gmail-fixture@example.test",
  provider: "gmail", authMethod: "password", needsReauth: false,
  serverConfig: { imapHost: "imap.example.test", imapPort: 993, imapTls: true,
    smtpHost: "smtp.example.test", smtpPort: 465, smtpTls: "tls", needsImapId: false },
  capabilities: { receiving: "imap", sending: "smtp" } as Account["capabilities"],
  color: "#4285F4", signature: "", unreadCount: 0, createdAt: 1,
};
const other = { ...gmail, id: "other", email: "other@example.test", provider: "customImap" as const };
const updater = { version: "0.2.12", supported: false } as DesktopUpdater;
const cleanups: unknown[] = [];
let attachmentBytes = 458_752;
let olderBodies = 2;

export function mount() {
  applyUiLanguage("zh-CN");
  mockWindows("main");
  mockIPC(async (command, args) => {
    if (command === "local_storage_info") return { canClear: true, attachmentBytes, olderBodies, olderBodyBytes: 2048 };
    if (command === "clear_local_storage") {
      cleanups.push(args);
      if ((args as { olderBodies: boolean }).olderBodies) olderBodies = 0;
      else attachmentBytes = 0;
      return { attachments: 1, bodies: 0, reclaimedBytes: 458_752 };
    }
    if (command === "review_sync_ops" || command === "list_folders" || command === "list_threads") return [];
    return null;
  }, { shouldMockEvents: true });
  useWaftmailStore.setState((state) => ({
    settings: { ...state.settings, syncWindowDays: 30 },
    accounts: [gmail, other], activeAccountId: gmail.id,
    settingsOpen: false, settingsTab: "accounts",
  }));
  const host = document.getElementById("root") ?? document.body.appendChild(document.createElement("div"));
  host.id = "root";
  const root = createRoot(host);
  flushSync(() => root.render(<Tooltip.Provider><MessageList /><SettingsModal updater={updater} /></Tooltip.Provider>));
}

export function setStatus(state: SyncStatusPayload["state"], count: number) {
  useWaftmailStore.getState().setSyncStatus({
    accountId: gmail.id, state, detail: state === "retrying" ? "Gmail temporary refusal" : "", pendingOpsCount: count,
  });
}
export function selectOther() { useWaftmailStore.setState({ activeAccountId: other.id }); }
export function openSettings() { useWaftmailStore.getState().setSettingsOpen(true, "accounts"); }
export function cleanupCalls() { return cleanups; }
export function click(text: string) {
  const button = [...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === text);
  if (!button) throw new Error("Missing button " + text);
  button.click();
}
