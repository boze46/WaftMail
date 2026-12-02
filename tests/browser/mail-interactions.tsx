import * as Tooltip from "@radix-ui/react-tooltip";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { AddAccountModal } from "@/components/AddAccountModal";
import { ComposeWindowRoot } from "@/components/ComposeWindow";
import { SnoozePopover } from "@/components/SnoozePopover";
import { applyUiLanguage } from "@/i18n";
import { useWaftmailStore } from "@/store/useWaftmailStore";
import type { ProviderPreset } from "@/types/mail";

const account = { id: "demo", displayName: "Example", email: "sender@example.test", provider: "demo" };
const preset = { id: "customImap", name: "自定义 IMAP / SMTP", authMethod: "password",
  imapHost: "imap.example.test", imapPort: 993, smtpHost: "smtp.example.test", smtpPort: 465,
  imapTls: true, smtpTls: "tls", accentColor: "#2563eb" } as ProviderPreset;
const draft = { accountId: "demo", mode: "new", to: [], cc: [], bcc: [], subject: "", htmlBody: "<p>请查阅附件。</p>", attachments: [] };
let root: Root | undefined;
const sent: unknown[] = [];
const reminders: number[] = [];
export const deliveries = () => sent;
export const pickedTimes = () => reminders;

export function open(view: "compose" | "snooze" | "account") {
  root?.unmount();
  sent.length = reminders.length = 0;
  applyUiLanguage("zh-CN");
  mockWindows(view === "compose" ? "compose-fixture" : "main");
  mockIPC(async (command, args) => {
    switch (command) {
      case "get_settings": return { ...useWaftmailStore.getState().settings, language: "zh-CN" };
      case "list_accounts": return [account];
      case "compose_window_draft": return draft;
      case "suggest_contacts": {
        const { query } = args as { query: string };
        const address = query === "old" ? "stale" : "lin";
        if (query === "old") await new Promise((resolve) => setTimeout(resolve, 300));
        return [1, 2].map(n => ({ name: "林", email: address + n + "@example.test", score: 3 - n }));
      }
      case "queue_delivery": sent.push((args as { req: unknown }).req); return "demo-id";
      case "test_imap_connection": return { ok: false, message: "Fixture timeout" };
      default: return null;
    }
  }, { shouldMockEvents: true });
  useWaftmailStore.setState({ presets: [preset], addAccountOpen: view === "account" });
  const host = document.getElementById("root") ?? document.body.appendChild(document.createElement("div"));
  host.id = "root";
  root = createRoot(host);
  flushSync(() => root!.render(<Tooltip.Provider>
    {view === "compose" ? <ComposeWindowRoot /> : view === "account" ? <AddAccountModal /> :
      <SnoozePopover onSelect={(time) => reminders.push(time)}><button>稍后提醒</button></SnoozePopover>}
  </Tooltip.Provider>));
}

export function type(selector: string, value: string) {
  const node = document.querySelector<HTMLInputElement>(selector)!;
  node.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
  node.dispatchEvent(new Event("input", { bubbles: true }));
}
export function key(selector: string, key: string, composing = false) {
  document.querySelector(selector)!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing: composing }));
}
export function paste(selector: string, text: string) {
  const data = new DataTransfer();
  data.setData("text/plain", text);
  document.querySelector(selector)!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}
export function click(text: string) {
  const button = [...document.querySelectorAll("button")].find(item => (item.textContent ?? "").trim().startsWith(text));
  if (!button) throw new Error("Missing button " + text);
  button.click();
}
