import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { App } from "@/App";
import { applyUiLanguage } from "@/i18n";
import { useWaftmailStore } from "@/store/useWaftmailStore";
import type { Account, AppSettings, Folder, MailTodo, ThreadDetail } from "@/types/mail";
import { open as openComposer, paste, pasteImage, stagedImages } from "./mail-interactions";

const work = {
  id: "work", email: "team@example.test", displayName: "林舟", provider: "gmail",
  authMethod: "password", serverConfig: { imapHost: "imap.gmail.com" },
  color: "#3875ff", signature: "", unreadCount: 3,
} as Account;
const personal = {
  ...work, id: "personal", email: "personal@example.test", displayName: "周晴",
  provider: "outlook", authMethod: "oauth", serverConfig: { imapHost: "" },
} as Account;
const accounts = [work, personal];
const labels = ["官方邮件", "github", "google", "Nintendo", "openai", "steam", "青龙面板"];
const folders: Folder[] = labels.map((label, index) => ({
  id: "label-" + index, accountId: work.id, name: label, role: "label",
  remoteName: index > 0 && index < 6 ? "官方邮件/" + label : label,
  imapPath: index > 0 && index < 6 ? "官方邮件/" + label : undefined,
  unreadCount: 0, totalCount: 0, isPinned: false, sortOrder: index, isSystem: false, isHidden: false,
}));
const subjects = ["供应商合同确认", "项目评审材料", "报销单已受理"];
const actions = ["确认合同的交付日期", "提交项目评审反馈"];
const sender = { name: "示例团队", email: "projects@example.test" };
const letters = subjects.map((subject, index): ThreadDetail => {
  const id = "thread-" + index;
  const date = Date.now() - index * 3600_000;
  const text = index < 2 ? "请在本周内" + actions[index] + "。" : "已收到你的申请。";
  return {
    summary: {
      id, subject, accountId: work.id, accountEmail: work.email, accountColor: work.color,
      snippet: text, participants: [sender], lastDate: date, messageCount: 1, isUnread: true,
      inInbox: true, isStarred: false, isDraft: false, isSent: false, isTrash: false, isImportant: false,
      isArchived: false, isSpam: false, hasAttachments: false, folderId: "inbox", trackerCount: 0, labels: [],
    },
    messages: [{
      id: "message-" + index, subject, threadId: id, accountId: work.id,
      rfcMessageId: id + "@example.test", from: sender, replyTo: null, to: [], cc: [], bcc: [],
      snippet: text, date, isUnread: true, isStarred: false, isDraft: false,
      htmlBody: "<p>" + text + "</p>", textBody: text, trackerCount: 0, trackerVendors: [], attachments: [],
    }],
  };
});

let root: Root | undefined;
let settings: AppSettings = {
  ...useWaftmailStore.getState().settings, language: "zh-CN", theme: "light", markReadOnOpen: false,
  accountOrganization: {
    work: { alias: "团队邮箱", group: "工作" },
    personal: { alias: "私人邮箱", group: "个人" },
  },
};
let todos: MailTodo[] = [];
const requests: { accountId: string | null; messageId: string | null }[] = [];
const profileUpdates: unknown[] = [];

export function mount() {
  const storage = new Map([["waftmail.firstRun.intro", "1"], ["waftmail.firstRun.tour", "1"]]);
  Object.defineProperty(window, "localStorage", { configurable: true, value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  }});
  applyUiLanguage("zh-CN");
  mockWindows("main");
  mockIPC((command, raw) => {
    const args = (raw ?? {}) as { accountId?: string; messageId?: string; threadId?: string; completed?: boolean; id?: string; settings?: AppSettings };
    switch (command) {
      case "get_settings": return settings;
      case "save_settings": settings = args.settings!; return null;
      case "list_accounts": return accounts;
      case "list_provider_presets": return [];
      case "list_folders": return folders;
      case "list_allowed_image_senders":
      case "review_sync_ops": return [];
      case "get_cache_stats": return [0, 0];
      case "list_threads": return !args.accountId || args.accountId === work.id ? letters.map((letter) => letter.summary) : [];
      case "get_thread_detail": return letters.find((letter) => letter.summary.id === args.threadId) ?? null;
      case "get_ai_config": return { enabled: true, hasApiKey: true, providerPreset: "custom", baseUrl: "https://ai.example.test", model: "sample" };
      case "list_mail_todos":
        return (!args.accountId || args.accountId === work.id) ? todos.filter((todo) =>
          !args.messageId || letters.find((letter) => letter.summary.id === todo.threadId)?.messages[0].id === args.messageId
        ) : [];
      case "extract_mail_todos": {
        requests.push({ accountId: args.accountId ?? null, messageId: args.messageId ?? null });
        const newest = actions.flatMap((title, index): MailTodo[] => {
          if (args.messageId && args.messageId !== letters[index].messages[0].id) return [];
          return [{ id: "todo-" + index, threadId: "thread-" + index, sourceSubject: subjects[index],
            title, dueOn: index ? null : "2026-12-10", completed: false }];
        });
        const additions = newest.filter((row) => !todos.some((saved) => saved.id === row.id));
        todos = [...todos, ...additions];
        return { scanned: args.messageId ? 1 : 3, added: additions.length };
      }
      case "update_mail_todo":
        todos = args.completed == null ? todos.filter((row) => row.id !== args.id) :
          todos.map((row) => row.id === args.id ? { ...row, completed: Boolean(args.completed) } : row);
        return null;
      case "update_account_profile": profileUpdates.push(args); return null;
      default: return null;
    }
  }, { shouldMockEvents: true });
  document.title = "WaftMail community QA";
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  flushSync(() => root!.render(<App />));
}

export function click(text: string, scope = "body") {
  const button = [...document.querySelectorAll<HTMLButtonElement>(scope + " button")]
    .find((item) => item.textContent?.trim() === text || item.getAttribute("aria-label") === text);
  if (!button) throw new Error("Missing button " + text);
  button.click();
}

export function edit(label: string, value: string) {
  const input = [...document.querySelectorAll("label")].find((item) => item.textContent?.trim() === label)!.querySelector("input")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

export const openAccounts = () => useWaftmailStore.getState().setSettingsOpen(true, "accounts");
export const darkMode = () => useWaftmailStore.getState().updateSettings({ theme: "dark" });
export const clearToasts = () => toast.dismiss();
export const state = () => ({ requests, profileUpdates, settings, selected: useWaftmailStore.getState().selectedThreadId });

export function compose() {
  root?.unmount();
  openComposer("compose");
}

export const editor = ".tiptap";
export const pastePlain = (text: string) => paste(editor, text);
export const pasteScreenshot = () => pasteImage(editor);
export { stagedImages };
