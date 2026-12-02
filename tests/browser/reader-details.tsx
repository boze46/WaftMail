import * as Tooltip from "@radix-ui/react-tooltip";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { FlowView } from "@/components/FlowView";
import { ThreadReader } from "@/components/ThreadReader";
import { applyUiLanguage } from "@/i18n";
import type { UiLanguage } from "@/i18n/languages";
import "@/styles/index.css";
import { api } from "@/lib/tauri";
import { useWaftmailStore } from "@/store/useWaftmailStore";
import type { MessageDetail, ThreadDetail, ThreadSummary } from "@/types/mail";

const from = { name: "Mira Chen", email: "mira@example.test" };
const subject = "Design review on Friday";
const text = "Hello everyone, please find the proposed schedule for Friday's design review below.";
const recipients = Array.from({ length: 32 }, (_, n) => ({
  name: n === 31 ? "" : "Review " + (n + 1),
  email: n === 31 ? "long-recipient-address-for-the-final-design-review@example.test" : "review-" + (n + 1) + "@example.test",
}));

function example(id: string, conversation = false): ThreadDetail {
  const summary = {
    id, subject, accountId: "example", participants: [from], snippet: text, labels: [],
    lastDate: 1764486000000, messageCount: conversation ? 2 : 1, folderId: "inbox",
  } as ThreadSummary;
  const message = {
    id, threadId: id, accountId: "example", from, subject, date: summary.lastDate, snippet: text,
    to: [{ name: "Ari", email: "ari@example.test" }], cc: recipients,
    bcc: [{ name: "Sam", email: "sam@example.test" }], attachments: [], trackerVendors: [],
    htmlBody: "<p>" + text + "</p>", textBody: text,
    securityAnalysis: { messageId: id, riskLevel: "safe", score: 0, summary: "", findings: [], domainHealth: { domain: "example.test", checkedLive: true } },
  } as MessageDetail;
  return { summary, messages: conversation ? [{ ...message, id: id + "-earlier", cc: [], bcc: [] }, message] : [message] };
}

const first = example("first");
const next = example("second");
const thread = example("thread", true);
let root: Root | undefined;
let requests: string[] = [];
export const translations = () => requests;
export function open(view = "reader", mode = "suggest", { conversation = false, hasLocalResult = true } = {}) {
  if (root) flushSync(() => root!.unmount());
  applyUiLanguage("zh-CN");
  const source = conversation ? thread : first;
  const detail = hasLocalResult ? source : {
    ...source, messages: source.messages.map((message) => ({ ...message, securityAnalysis: undefined })),
  };
  requests = [];
  api.getThreadDetail = async (id) => id === next.summary.id ? next : detail;
  api.analyzeEmailSecurity = async () => { throw new Error("Local check unavailable"); };
  api.getMessageTriage = async (id) => ({ source: "fixture", phishing: {
    urgent: id === next.summary.id ? 0 : 0.96, credentials: 0, impersonation: 0,
  } });
  api.translateSegments = async (req) => {
    requests.push(req.messageId);
    return { provider: "fixture", providerLabel: "Fixture", translations: req.segments.map(() => "译文"), fromCache: false };
  };
  useWaftmailStore.setState({
    activeDetail: detail, selectedThreadId: detail.summary.id, threads: [detail.summary, next.summary],
    flowIndex: 0, listStatus: "ready", resolvedTheme: "light",
    translationConfig: { provider: "google", targetLanguage: "zh-CN", autoTranslate: mode, deeplEndpoint: "", microsoftRegion: "global", customBaseUrl: "", customModel: "", hasApiKey: false },
    decisionConfig: { enabled: true, hasApiKey: true, baseUrl: "https://model.example.test", model: "synthetic", provider: "custom", protocol: "chat", reply: false, categories: false, sendCheck: false, phishing: true },
  });
  const host = document.getElementById("root") ?? document.body.appendChild(document.createElement("div"));
  host.id = "root";
  root = createRoot(host);
  flushSync(() => root!.render(<Tooltip.Provider>{view === "flow" ? <FlowView /> : <ThreadReader />}</Tooltip.Provider>));
}

export function nextMail() {
  flushSync(() => useWaftmailStore.setState({ activeDetail: next, selectedThreadId: next.summary.id, flowIndex: 1 }));
}

export function openHeaderMessage(language: UiLanguage, single = false, localState: MessageDetail["localState"] = null, subscription = false) {
  open("reader", "manual", { conversation: !single });
  applyUiLanguage(language);
  const detail = example("layout", !single);
  const message = detail.messages[detail.messages.length - 1];
  Object.assign(message, {
    id: subscription ? "layout:newsletter" : "layout:draft:reply", isDraft: !subscription, localState,
    listUnsubscribe: subscription ? "<mailto:unsubscribe@example.invalid>" : undefined,
    from: { name: "Morgan Chen", email: "customer-relations-and-project-updates@example.invalid" },
  });
  flushSync(() => useWaftmailStore.setState({ activeDetail: detail, selectedThreadId: detail.summary.id }));
  api.editLocalDraft = async () => null;
  api.openComposeWindow = async (draft) => { openedDraft = draft.draftId; };
  openedDraft = null;
}
let openedDraft: string | null | undefined;
export const editing = () => openedDraft;
