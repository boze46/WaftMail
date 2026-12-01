import type { UiLanguage } from "@/i18n/languages";

export type ProviderKind =
  | "gmail"
  | "outlook"
  | "icloud"
  | "qq"
  | "netease163"
  | "netease126"
  | "fastmail"
  | "yahoo"
  | "zoho"
  | "exmailQq"
  | "aliyunQiye"
  | "feishu"
  | "customImap"
  | "demo";

export type AuthMethod = "oauth" | "password" | "demo";

export interface ProviderCapabilities {
  labels: boolean;
  threading: string;
  serverSearch: boolean;
  drafts: boolean;
  sendAs: boolean;
  changeStream: string;
  realtime: string;
}

export interface ProviderPreset {
  id: ProviderKind;
  name: string;
  category: "global" | "china" | "enterprise" | "custom";
  authMethod: AuthMethod;
  oauthConfigured?: boolean;
  imapHost: string;
  imapPort: number;
  imapTls: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpTls: "tls" | "starttls";
  needsImapId: boolean;
  authHint: string;
  capabilities: ProviderCapabilities;
  accentColor: string;
}

export interface ServerConfig {
  imapHost: string;
  imapPort: number;
  imapTls: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpTls: string;
  needsImapId: boolean;
  oauthClientId?: string | null;
}

export interface Account {
  id: string;
  email: string;
  displayName: string;
  provider: ProviderKind;
  authMethod: AuthMethod;
  color: string;
  signature: string;
  serverConfig: ServerConfig;
  capabilities: ProviderCapabilities;
  needsReauth: boolean;
  lastSyncedAt?: number | null;
  unreadCount: number;
  createdAt: number;
}

export interface Folder {
  id: string;
  accountId: string;
  name: string;
  remoteName: string;
  role: string;
  color?: string | null;
  unreadCount: number;
  totalCount: number;
  isPinned: boolean;
  sortOrder: number;
}

export interface Participant {
  name: string;
  email: string;
}

export interface ThreadSummary {
  id: string;
  accountId: string;
  accountColor: string;
  accountEmail: string;
  subject: string;
  snippet: string;
  participants: Participant[];
  lastDate: number;
  messageCount: number;
  isUnread: boolean;
  isStarred: boolean;
  isImportant: boolean;
  inInbox: boolean;
  isArchived: boolean;
  isTrash: boolean;
  isSpam: boolean;
  isSent: boolean;
  isDraft: boolean;
  snoozeUntil?: number | null;
  hasAttachments: boolean;
  trackerCount: number;
  otpCode?: string | null;
  labels: string[];
  folderId: string;
  securityRisk?: "safe" | "caution" | "danger" | null;
}

export type ThreadCursor = Pick<ThreadSummary, "id" | "lastDate">;

export interface AttachmentInfo {
  id: string;
  messageId: string;
  filename: string;
  mimeType: string;
  size: number;
  isInline: boolean;
  contentId?: string | null;
  localPath?: string | null;
  previewDataUrl?: string | null;
}

export interface MessageDetail {
  id: string;
  threadId: string;
  accountId: string;
  remoteUid?: number | null;
  rfcMessageId: string;
  subject: string;
  snippet: string;
  from: Participant;
  replyTo: Participant[] | null;
  securityAnalysis?: SecurityAnalysis;
  to: Participant[];
  cc: Participant[];
  bcc: Participant[];
  date: number;
  isUnread: boolean;
  isStarred: boolean;
  isDraft: boolean;
  isSpam?: boolean;
  bodyVersion?: number;
  htmlBody: string;
  textBody: string;
  trackerCount: number;
  trackerVendors: string[];
  otpCode?: string | null;
  listUnsubscribe?: string | null;
  listUnsubscribePost?: string | null;
  attachments: AttachmentInfo[];
  localState?: string | null;
}

export interface MessageBody {
  htmlBody: string;
  textBody: string;
  inlinePreviews: Record<string, string>;
}

export interface ThreadDetail {
  summary: ThreadSummary;
  messages: MessageDetail[];
}

export interface ContactSuggestion {
  email: string;
  name: string;
  score: number;
}

export interface SearchResultItem {
  threadId: string;
  messageId: string;
  accountId: string;
  accountColor: string;
  subject: string;
  fromName: string;
  fromEmail: string;
  highlightedSnippet: string;
  date: number;
  isUnread: boolean;
  hasAttachments: boolean;
}

export interface ComposeAttachment {
  filename: string;
  mimeType: string;
  /** Inline bytes. Empty once the file is staged on disk (see `stagedId`). */
  dataBase64: string;
  /** Token of the file kept by the backend; sent instead of the bytes on every save. */
  stagedId?: string | null;
  size?: number | null;
}

export interface StagedAttachment {
  stagedId: string;
  size: number;
}

export interface ComposeRequest {
  accountId: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  htmlBody: string;
  textBody: string;
  inReplyTo?: string | null;
  references?: string | null;
  threadId?: string | null;
  draftId?: string | null;
  attachments: ComposeAttachment[];
}

export interface SendResponse {
  outcome: "sent" | "uncertain" | "queued" | "failed";
  messageId?: string | null;
  detail: string;
}

export interface SyncStatusPayload {
  accountId: string;
  state: "idle" | "syncing" | "error";
  detail: string;
  pendingOpsCount: number;
  /** The detail describes paused actions that the user resolves in Settings > Accounts. */
  needsReview?: boolean;
}

export interface SyncDataChange {
  accountId: string;
  accountChanged: boolean;
  foldersChanged: boolean;
  threadIds: string[] | null;
}

export interface AppSettings {
  language: UiLanguage;
  theme: "system" | "light" | "dark";
  listDensity: "card" | "list";
  shortcutPreset: "modern" | "gmail";
  blockRemoteImages: boolean;
  blockTrackers: boolean;
  darkenMessages: boolean;
  sendDelaySeconds: number;
  markReadOnOpen: boolean;
  archiveAfterReply: boolean;
  confirmBeforeTrash: boolean;
  textZoom: number;
}

export interface TestConnectionResult {
  ok: boolean;
  message: string;
  capabilities: string[];
}

export interface AutoconfigResult {
  found: boolean;
  imapHost: string;
  imapPort: number;
  imapTls: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpTls: string;
  /** "builtin" | "autoconfig" | "dns" | "mx" | "probe" | "pop3" | "heuristic" | "invalid-domain" */
  source: string;
  /** The IMAP server answered with a valid certificate during detection. */
  imapVerified: boolean;
  smtpVerified: boolean;
  /** The domain answers POP3 but offers no IMAP server. */
  pop3Only: boolean;
  pop3Host?: string | null;
  pop3Port?: number | null;
  /** The sign-in option whose servers these are, when there is one. */
  provider?: ProviderKind | null;
  /** The server expects the IMAP ID command (NetEase, Tencent). */
  needsImapId: boolean;
  /**
   * An IMAP server answered but cannot be used safely: "certificate" when its certificate
   * cannot be trusted, "outdated" when it only offers obsolete encryption.
   */
  tlsProblem?: "certificate" | "outdated" | null;
  /** Hosted by a service without IMAP access: "proton" | "tuta". */
  unsupported?: string | null;
}

export type FocusArea =
  | "list"
  | "detail"
  | "flow"
  | "compose"
  | "command"
  | "settings"
  | "addAccount";

export type ThreadAction =
  | "archive"
  | "unarchive"
  | "trash"
  | "spam"
  | "notSpam"
  | "read"
  | "unread"
  | "star"
  | "unstar"
  | "snooze"
  | "unsnooze"
  | "move";

export interface SecurityFinding {
  id: string;
  category: "sender" | "homoglyph" | "domain" | "link" | "content" | "ai";
  severity: "info" | "warn" | "danger";
  title: string;
  detail: string;
}

export interface DomainHealth {
  domain: string;
  punycode?: string | null;
  hasMx?: boolean | null;
  hasSpf?: boolean | null;
  dmarcPolicy?: string | null;
  /** false = looked up and absent; null = lookup failed (unknown). */
  dmarcFound?: boolean | null;
  checkedLive: boolean;
}

export type SenderDomainAuth = "providerDmarcPass" | "providerDmarcFail" | "alignedDkimPass" | "unknown";

export interface SecurityAnalysis {
  messageId: string;
  riskLevel: "safe" | "caution" | "danger";
  score: number;
  summary: string;
  senderVerdict: string;
  domainVerdict: string;
  recommendation: string;
  findings: SecurityFinding[];
  domainHealth: DomainHealth;
  aiReview?: { cacheKey: string; note: string };
  analyzedAt: number;
}

export interface AiConfig {
  enabled: boolean;
  providerPreset: string;
  baseUrl: string;
  model: string;
  autoAnalyzePhishing: boolean;
  hasApiKey: boolean;
}

export interface SaveAiConfigRequest {
  enabled: boolean;
  providerPreset: string;
  baseUrl: string;
  model: string;
  autoAnalyzePhishing: boolean;
  apiKey?: string | null;
}

export interface AiReplyRequest {
  threadId: string;
  intent: string;
  tone: string;
  customInstruction: string;
}

export interface AiReplyResponse {
  subject: string;
  htmlBody: string;
  textBody: string;
}

export interface AiPolishRequest {
  subject: string;
  draftText: string;
  action: string;
  customInstruction: string;
  tone: string;
}

export interface AiPolishResponse {
  revisedSubject?: string | null;
  revisedHtml: string;
  revisedText: string;
  changeSummary: string;
}

export interface AiTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
}

export type TranslationProvider =
  | "google"
  | "ai"
  | "deepl"
  | "microsoft"
  | "custom_llm";

export type AutoTranslateMode = "manual" | "suggest" | "always";

export interface TranslationConfig {
  provider: TranslationProvider | string;
  targetLanguage: string;
  autoTranslate: AutoTranslateMode | string;
  deeplEndpoint: string;
  microsoftRegion: string;
  customBaseUrl: string;
  customModel: string;
  hasApiKey: boolean;
}

export interface SaveTranslationConfigRequest {
  provider: string;
  targetLanguage: string;
  autoTranslate: string;
  deeplEndpoint: string;
  microsoftRegion: string;
  customBaseUrl: string;
  customModel: string;
  apiKey?: string | null;
}

export interface TranslateSegmentsRequest {
  messageId: string;
  targetLang: string;
  segments: string[];
  forceRefresh?: boolean;
}

export interface TranslateSegmentsResponse {
  translations: Array<string | null>;
  detectedLanguage?: string | null;
  provider: string;
  providerLabel: string;
  fromCache: boolean;
}

export interface TranslationTestResult {
  ok: boolean;
  translatedSample: string;
  detectedLanguage?: string | null;
  message: string;
  latencyMs: number;
}
