import { escapeText, latestReplyMessage, replyFields, type ReplyMode } from "@/lib/reply";
import { readMessageBody } from "@/lib/messageBody";
import { confirmMailAction } from "@/lib/mailConfirmation";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { toast } from "sonner";
import { api } from "@/lib/tauri";
import { uiDiagnostic, applyUiLanguage, getUiLanguage, uiText } from "@/i18n";
import type {
  Account,
  AiConfig,
  AppSettings,
  ComposeRequest,
  FocusArea,
  Folder,
  MessageDetail,
  ProviderPreset,
  SyncDataChange,
  SyncStatusPayload,
  ThreadAction,
  ThreadCursor,
  ThreadDetail,
  ThreadSummary,
  TranslationConfig,
} from "@/types/mail";

export type SettingsTab =
  | "general"
  | "accounts"
  | "reading"
  | "compose"
  | "ai"
  | "translation"
  | "shortcuts"
  | "about"
  | "privacy";

export interface ComposeDraftState {
  open: boolean;
  fullscreen: boolean;
  session: string;
  attachments: ComposeRequest["attachments"];
  mode: "new" | "reply" | "replyAll" | "forward";
  replyNotice?: string;
  accountId: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  htmlBody: string;
  inReplyTo?: string | null;
  references?: string | null;
  threadId?: string | null;
  draftId?: string | null;
}

type SettingsChange = Partial<AppSettings> | ((saved: AppSettings) => Partial<AppSettings>);

interface WaftmailState {
  presets: ProviderPreset[];
  accounts: Account[];
  folders: Folder[];
  threads: ThreadSummary[];
  listStatus: "loading" | "ready" | "error";
  listLimit: number;
  hasMoreThreads: boolean;
  loadMoreThreads: () => Promise<void>;
  selectedThreadId: string | null;
  activeDetail: ThreadDetail | null;
  selectedIds: string[];

  // Navigation & layout
  viewMode: "inbox" | "flow";
  activeAccountId: string | null; // null = unified inbox across all accounts
  activeFolderRole: string;
  activeFolderId: string | null;
  onlyUnread: boolean;
  hasAttachment: boolean;
  sidebarCollapsed: boolean;
  listWidth: number;
  viewportWidth: number;

  // Flow queue state
  flowIndex: number;
  flowHandledToday: number;
  flowActionPending: boolean;

  // Modals & focus stack
  focusStack: FocusArea[];
  commandOpen: boolean;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  addAccountOpen: boolean;
  compose: ComposeDraftState;

  // Settings & sync
  settings: AppSettings;
  resolvedTheme: "light" | "dark";
  aiConfig: AiConfig | null;
  translationConfig: TranslationConfig | null;
  syncStatus: Record<string, SyncStatusPayload>;
  openReply: (source: MessageDetail | string, mode: ReplyMode) => Promise<void>;

  // Actions
  bootstrap: () => Promise<void>;
  refreshAll: (changes?: SyncDataChange[]) => Promise<void>;
  refreshThreads: (changes?: SyncDataChange[]) => Promise<void>;
  selectThread: (threadId: string | null) => Promise<void>;
  selectFolder: (role: string, folderId?: string | null) => Promise<void>;
  selectAccount: (accountId: string | null) => Promise<void>;
  setViewMode: (mode: "inbox" | "flow") => void;
  toggleFilterUnread: () => Promise<void>;
  toggleFilterAttachment: () => Promise<void>;
  toggleSidebar: () => void;
  setListWidth: (w: number) => void;
  setViewportWidth: (w: number) => void;
  toggleSelection: (threadId: string) => void;
  clearSelection: () => void;
  selectAllVisible: () => void;

  // Mutations
  mutateThreads: (
    threadIds: string[],
    action: ThreadAction,
    opts?: { targetFolderId?: string; snoozeUntil?: number; silent?: boolean }
  ) => Promise<boolean>;
  syncNow: (accountId?: string | null) => Promise<void>;

  // Focus & modals
  pushFocus: (area: FocusArea) => void;
  popFocus: () => void;
  setCommandOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean, tab?: SettingsTab) => void;
  setAiConfig: (cfg: AiConfig) => void;
  setTranslationConfig: (cfg: TranslationConfig) => void;
  setAddAccountOpen: (open: boolean) => void;
  openCompose: (partial?: Partial<ComposeDraftState>) => void;
  closeCompose: () => void;
  toggleComposeFullscreen: () => void;
  sendCompose: (req: ComposeRequest) => Promise<void>;

  // Settings
  updateSettings: (change: SettingsChange) => Promise<void>;
  setSyncStatus: (payload: SyncStatusPayload) => void;
  stepFlow: (action: "archive" | "snooze", snoozeUntil?: number) => Promise<void>;
}

// The saved theme lives in the database, which answers a moment after first paint. Remember
// the last choice locally so the window opens in the right theme instead of flashing light.
const THEME_KEY = "waftmail.theme";

function readCachedTheme(): AppSettings["theme"] {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    if (value === "light" || value === "dark" || value === "system")
      return value;
  } catch {
    // Fall through to the system preference.
  }
  return "system";
}

function cacheTheme(theme: AppSettings["theme"]) {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Best-effort only.
  }
}

const DEFAULT_SETTINGS: AppSettings = {
  language: getUiLanguage(),
  theme: typeof window !== "undefined" ? readCachedTheme() : "system",
  listDensity: "card",
  shortcutPreset: "modern",
  // Keep automatic image requests off until the saved preference is loaded.
  blockRemoteImages: true,
  blockTrackers: true,
  darkenMessages: true,
  sendDelaySeconds: 5,
  markReadOnOpen: true,
  archiveAfterReply: false,
  confirmBeforeTrash: false,
  textZoom: 1.0,
};

function resolveThemeMode(theme: AppSettings["theme"]): "light" | "dark" {
  if (theme === "dark") return "dark";
  if (theme === "light") return "light";
  if (typeof window !== "undefined") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return "light";
}

function applyThemeClass(theme: AppSettings["theme"]): "light" | "dark" {
  const mode = resolveThemeMode(theme);
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", mode === "dark");
  }
  return mode;
}

let settingsLoad: Promise<void> | undefined;
let settingsWrites = Promise.resolve();

function showSettings(settings: AppSettings) {
  const resolvedTheme = applyThemeClass(settings.theme);
  cacheTheme(settings.theme);
  const language = applyUiLanguage(settings.language);
  useWaftmailStore.setState({ settings: { ...settings, language }, resolvedTheme });
}

function loadSettings() {
  settingsLoad ??= api.getSettings().then(showSettings).catch((error) => {
    settingsLoad = undefined;
    throw error;
  });
  return settingsLoad;
}

if (typeof window !== "undefined") {
  applyThemeClass(DEFAULT_SETTINGS.theme);
  window
    .matchMedia("(prefers-color-scheme: dark)")
    .addEventListener("change", () => {
      const state = useWaftmailStore.getState();
      if (state.settings.theme === "system") {
        const resolved = applyThemeClass("system");
        useWaftmailStore.setState({ resolvedTheme: resolved });
      }
    });
}

let composeIntent = 0;

const ACTION_LABELS: Record<ThreadAction, string> = {
  archive: "已归档",
  unarchive: "已移回收件箱",
  trash: "已移至废纸篓",
  spam: "已标记为垃圾邮件",
  notSpam: "已移出垃圾邮件",
  read: "已标记为已读",
  unread: "已标记为未读",
  star: "已添加星标",
  unstar: "已取消星标",
  snooze: "已设稍后提醒",
  unsnooze: "已取消稍后提醒",
  move: "已移动会话",
};

const UNDO_ACTION: Partial<Record<ThreadAction, ThreadAction>> = {
  archive: "unarchive",
  trash: "unarchive",
  read: "unread",
  unread: "read",
  star: "unstar",
  unstar: "star",
  snooze: "unsnooze",
};

export const NARROW_BREAKPOINT = 860;
export const DEFAULT_LIST_WIDTH = 368;

const THREAD_PAGE_SIZE = 150;
let listVersion = 0;
let listScopeVersion = 0;
let loadedListScope = -1;
let listRead: Promise<ThreadSummary[]> | undefined;
let pageCursor: ThreadCursor | undefined;
let detailVersion = 0;
let accountsVersion = 0;
let foldersVersion = 0;
let lastRefreshStartedAt = 0;

/** When the last full refresh began; lets event-driven refreshes skip work already done. */
export function getLastRefreshStartedAt(): number {
  return lastRefreshStartedAt;
}

// ---- Layout memory (survives restarts; purely local UI state) ----
const LAYOUT_KEY = "waftmail.layout.v1";

function readLayout(): { listWidth?: number; sidebarCollapsed?: boolean } {
  try {
    const raw = window.localStorage.getItem(LAYOUT_KEY);
    return raw ? (JSON.parse(raw) as ReturnType<typeof readLayout>) : {};
  } catch {
    return {};
  }
}

function writeLayout(patch: ReturnType<typeof readLayout>) {
  try {
    window.localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({ ...readLayout(), ...patch })
    );
  } catch {
    // Storage can be unavailable; layout memory is best-effort.
  }
}

const savedLayout = typeof window !== "undefined" ? readLayout() : {};

// ---- Structural sharing ----
// Every refresh returns freshly deserialized objects. Reusing the previous object when
// nothing changed keeps memoized rows and the sanitized mail body from re-rendering.
function sameJson(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function shareList<T extends { id: string }>(prev: T[], next: T[]): T[] {
  if (prev.length === 0) return next;
  const byId = new Map(prev.map((item) => [item.id, item]));
  let identical = prev.length === next.length;
  const out = next.map((item, i) => {
    const old = byId.get(item.id);
    const kept = old && sameJson(old, item) ? old : item;
    if (kept !== prev[i]) identical = false;
    return kept;
  });
  return identical ? prev : out;
}

function shareDetail(
  prev: ThreadDetail | null,
  next: ThreadDetail | null
): ThreadDetail | null {
  if (!prev || !next || prev.summary.id !== next.summary.id) return next;
  const messages = shareList(prev.messages, next.messages);
  const summary = sameJson(prev.summary, next.summary)
    ? prev.summary
    : next.summary;
  return messages === prev.messages && summary === prev.summary
    ? prev
    : { messages, summary };
}

// ---- Recently opened threads ----
// Shown instantly when a thread is reopened, then replaced by the fresh copy from disk.
const DETAIL_CACHE_MAX = 12;
const detailCache = new Map<string, ThreadDetail>();

function detailKey(id: string, spam: boolean) {
  return `${spam ? "spam" : "regular"}:${id}`;
}

function cacheDetail(detail: ThreadDetail | null | undefined) {
  if (!detail) return;
  const key = detailKey(detail.summary.id, detail.summary.isSpam);
  detailCache.delete(key);
  detailCache.set(key, detail);
  while (detailCache.size > DETAIL_CACHE_MAX) {
    const oldest = detailCache.keys().next().value;
    if (oldest === undefined) break;
    detailCache.delete(oldest);
  }
}

let prefetchTimer: number | undefined;

/** Warm the neighbours of the open thread so ↑/↓ navigation opens without a round trip. */
function prefetchNeighbours(threads: ThreadSummary[], threadId: string, spam: boolean) {
  window.clearTimeout(prefetchTimer);
  prefetchTimer = window.setTimeout(() => {
    const idx = threads.findIndex((t) => t.id === threadId);
    if (idx < 0) return;
    for (const neighbour of [threads[idx + 1], threads[idx - 1]]) {
      if (!neighbour || detailCache.has(detailKey(neighbour.id, spam))) continue;
      void api
        .getThreadDetail(neighbour.id, spam)
        .then(cacheDetail)
        .catch(() => {});
    }
  }, 160);
}

// A thread opened from search may live outside the current folder; keep it open across
// refreshes instead of jumping back to the first row of the list.
let detachedSelection: string | null = null;

function threadListQuery(state: WaftmailState) {
  return {
    accountId: state.activeAccountId,
    folderRole: state.activeFolderRole,
    folderId: state.activeFolderId,
    onlyUnread: state.onlyUnread,
    hasAttachment: state.hasAttachment,
  };
}

function cursorFor(thread: ThreadSummary | undefined): ThreadCursor | undefined {
  return thread && { id: thread.id, lastDate: thread.lastDate };
}

function hasChangedThreads(change: SyncDataChange) {
  return change.threadIds === null || change.threadIds.length > 0;
}

function changedThread(changes: SyncDataChange[], id: string, accountId?: string | null) {
  return changes.some((change) =>
    change.threadIds === null
      ? !accountId || change.accountId === accountId
      : change.threadIds.includes(id)
  );
}

async function refreshAccounts() {
  const version = ++accountsVersion;
  const accounts = await api.listAccounts();
  if (version === accountsVersion) {
    useWaftmailStore.setState((s) => ({ accounts: shareList(s.accounts, accounts) }));
  }
}

async function refreshFolders(accountId: string | null) {
  const version = ++foldersVersion;
  const folders = await api.listFolders(accountId);
  if (version === foldersVersion && accountId === useWaftmailStore.getState().activeAccountId) {
    useWaftmailStore.setState((s) => ({ folders: shareList(s.folders, folders) }));
  }
}

async function refreshOpenThread(id: string, spam: boolean) {
  const request = ++detailVersion;
  const detail = await api.getThreadDetail(id, spam);
  const state = useWaftmailStore.getState();
  if (request !== detailVersion || id !== state.selectedThreadId) return;
  if (!detail) {
    detailCache.delete(detailKey(id, spam));
    if (id === detachedSelection) {
      // The detached thread is gone for good; fall back to the list.
      detachedSelection = null;
      useWaftmailStore.setState({ selectedThreadId: null, activeDetail: null });
      return;
    }
  }
  const shared = shareDetail(state.activeDetail, detail);
  cacheDetail(shared);
  if (shared !== state.activeDetail) useWaftmailStore.setState({ activeDetail: shared });
  prefetchNeighbours(state.threads, id, spam);
}

const REMOVING_ACTIONS: ThreadAction[] = [
  "archive",
  "trash",
  "spam",
  "snooze",
  "move",
];

/** Folders where the action leaves the thread in place, so it must not vanish optimistically. */
const ACTION_HOME_ROLE: Partial<Record<ThreadAction, string>> = {
  archive: "archive",
  trash: "trash",
  spam: "spam",
  snooze: "snoozed",
};

function optimisticPatch(
  action: ThreadAction
): Partial<ThreadSummary> | null {
  switch (action) {
    case "read":
      return { isUnread: false };
    case "unread":
      return { isUnread: true };
    case "star":
      return { isStarred: true };
    case "unstar":
      return { isStarred: false };
    default:
      return null;
  }
}

export const useWaftmailStore = create<WaftmailState>((set, get) => ({
  presets: [],
  accounts: [],
  folders: [],
  threads: [],
  listStatus: "loading",
  listLimit: THREAD_PAGE_SIZE,
  hasMoreThreads: false,
  loadMoreThreads: async () => {
    const scope = listScopeVersion;
    while (scope === listScopeVersion) {
      if (listRead) {
        await listRead;
        continue;
      }
      const before = pageCursor;
      if (loadedListScope !== scope || !before || !get().hasMoreThreads) return;
      const version = listVersion;
      const result = await api.listThreads({
        ...threadListQuery(get()),
        limit: THREAD_PAGE_SIZE + 1,
        before,
      });
      if (scope !== listScopeVersion) return;
      // A sync may have replaced the prefix while this page was being read.
      if (version !== listVersion) continue;
      if (before !== pageCursor) return;
      const page = result.slice(0, THREAD_PAGE_SIZE);
      pageCursor = cursorFor(page.at(-1));
      const state = get();
      const loaded = new Set(state.threads.map((thread) => thread.id));
      const older = page.filter((thread) => !loaded.has(thread.id));
      const hasMoreThreads = result.length > THREAD_PAGE_SIZE;
      set({
        hasMoreThreads,
        threads: older.length ? [...state.threads, ...older] : state.threads,
        listLimit: state.listLimit + (older.length ? THREAD_PAGE_SIZE : 0),
      });
      if (older.length || !hasMoreThreads) return;
    }
  },
  selectedThreadId: null,
  activeDetail: null,
  selectedIds: [],

  viewMode: "inbox",
  activeAccountId: null,
  activeFolderRole: "inbox",
  activeFolderId: null,
  onlyUnread: false,
  hasAttachment: false,
  sidebarCollapsed: savedLayout.sidebarCollapsed ?? false,
  listWidth:
    typeof savedLayout.listWidth === "number"
      ? savedLayout.listWidth
      : DEFAULT_LIST_WIDTH,
  viewportWidth: typeof window !== "undefined" ? window.innerWidth : 1280,

  flowIndex: 0,
  flowHandledToday: 0,
  flowActionPending: false,

  focusStack: ["list"],
  commandOpen: false,
  settingsOpen: false,
  settingsTab: "general",
  addAccountOpen: false,
  compose: {
    open: false,
    fullscreen: false,
    session: "",
    attachments: [],
    mode: "new",
    accountId: "",
    to: [],
    cc: [],
    bcc: [],
    subject: "",
    htmlBody: "",
  },

  settings: DEFAULT_SETTINGS,
  resolvedTheme: resolveThemeMode(DEFAULT_SETTINGS.theme),
  aiConfig: null,
  translationConfig: null,
  syncStatus: {},

  bootstrap: async () => {
    // The thread list does not depend on settings; fetch it alongside everything else.
    const threadsDone = get().refreshThreads().catch(() => {
      toast.error(uiText("暂时无法加载邮件正文，请稍后重试"));
    });
    const [presets, aiConfig, translationConfig] = await Promise.all([
      api.listProviderPresets(),
      api.getAiConfig().catch(() => null),
      api.getTranslationConfig().catch(() => null),
      loadSettings().catch(() => { toast.error(uiText("无法读取设置，请稍后重试")); }),
      refreshAccounts(),
      refreshFolders(null),
    ]);
    set({ presets, aiConfig, translationConfig });
    await threadsDone;
  },

  refreshAll: async (changes) => {
    if (!changes) lastRefreshStartedAt = performance.now();
    const state = get();
    const accountId = state.activeAccountId;
    const visible = changes?.filter((change) => !accountId || change.accountId === accountId);
    if (changes) {
      for (const [key, { summary }] of detailCache) {
        if (changedThread(changes, summary.id, summary.accountId)) detailCache.delete(key);
      }
    }

    const reads: Promise<void>[] = [];
    if (!changes || changes.some((change) => change.accountChanged || hasChangedThreads(change))) {
      reads.push(refreshAccounts());
    }
    if (!visible || visible.some((change) => change.foldersChanged || hasChangedThreads(change))) {
      reads.push(refreshFolders(accountId));
    }
    if (!visible || visible.some((change) =>
      hasChangedThreads(change) || (change.foldersChanged && state.activeFolderId !== null)
    )) {
      reads.push(get().refreshThreads(changes));
    } else if (changes && state.selectedThreadId && changedThread(
      changes, state.selectedThreadId, state.activeDetail?.summary.accountId ?? accountId,
    )) {
      reads.push(refreshOpenThread(state.selectedThreadId, state.activeFolderRole === "spam"));
    }
    await Promise.all(reads);
  },

  refreshThreads: async (changes) => {
    const version = ++listVersion;
    const scope = listScopeVersion;
    const state = get();
    const { listLimit } = state;
    if (loadedListScope !== scope || state.listStatus === "error") {
      set({ listStatus: "loading" });
    }
    const read = api.listThreads({
      ...threadListQuery(state),
      limit: listLimit + 1,
    });
    listRead = read;
    let result: ThreadSummary[];
    try {
      result = await read;
    } catch {
      if (version === listVersion) {
        if (loadedListScope === scope) {
          set({ listStatus: "error" });
        } else {
          pageCursor = undefined;
          set({ listStatus: "error", threads: [], hasMoreThreads: false });
        }
      }
      return;
    } finally {
      if (listRead === read) listRead = undefined;
    }
    if (version !== listVersion) return;
    loadedListScope = listScopeVersion;
    const spam = state.activeFolderRole === "spam";
    const threads = shareList(get().threads, result.slice(0, listLimit));
    pageCursor = cursorFor(threads.at(-1));
    const selected = get().selectedThreadId;
    const keepSelected =
      selected !== null &&
      (threads.some((t) => t.id === selected) ||
        selected === detachedSelection);
    const id = keepSelected
      ? selected
      : get().viewportWidth < NARROW_BREAKPOINT
        ? null
        : (threads[0]?.id ?? null);
    if (!keepSelected) detachedSelection = null;
    const current = get().activeDetail;
    set({
      threads,
      listStatus: "ready",
      hasMoreThreads: result.length > listLimit,
      selectedThreadId: id,
      activeDetail:
        current?.summary.id === id
          ? current
          : id
            ? (detailCache.get(detailKey(id, spam)) ?? null)
            : null,
    });
    if (id && (id !== selected || !changes || changedThread(
      changes, id, current?.summary.accountId ?? state.activeAccountId,
    ))) {
      await refreshOpenThread(id, spam);
    }
  },

  selectThread: async (threadId) => {
    const request = ++detailVersion;
    const spam = get().activeFolderRole === "spam";
    const current = get().activeDetail;
    detachedSelection =
      threadId && !get().threads.some((t) => t.id === threadId)
        ? threadId
        : null;
    set({
      selectedThreadId: threadId,
      // Reopened threads paint from memory at once; the fresh copy replaces it below.
      activeDetail: threadId
        ? current?.summary.id === threadId
          ? current
          : (detailCache.get(detailKey(threadId, spam)) ?? null)
        : null,
    });
    if (!threadId) return;
    let detail: ThreadDetail | null;
    try {
      detail = await api.getThreadDetail(threadId, spam);
    } catch (e) {
      if (request === detailVersion) toast.error(uiDiagnostic(e));
      return;
    }
    if (request !== detailVersion || threadId !== get().selectedThreadId) {
      cacheDetail(detail);
      return;
    }
    if (!detail) detailCache.delete(detailKey(threadId, spam));
    const shared = shareDetail(get().activeDetail, detail);
    cacheDetail(shared);
    if (shared !== get().activeDetail) set({ activeDetail: shared });
    prefetchNeighbours(get().threads, threadId, spam);

    if (detail?.summary.isUnread && get().settings.markReadOnOpen) {
      // Clear the unread dot right away; the write and the count refresh follow.
      set((s) => ({
        threads: s.threads.map((t) =>
          t.id === threadId ? { ...t, isUnread: false } : t
        ),
        activeDetail:
          s.activeDetail?.summary.id === threadId
            ? {
                ...s.activeDetail,
                summary: { ...s.activeDetail.summary, isUnread: false },
              }
            : s.activeDetail,
      }));
      cacheDetail(
        get().activeDetail?.summary.id === threadId ? get().activeDetail : null
      );
      try {
        // The backend announces the change, which refreshes folder and account counts.
        await api.mutateThreads({ threadIds: [threadId], action: "read" }, spam);
      } catch (e) {
        toast.error(uiDiagnostic(e));
        void get().refreshAll().catch(() => {});
      }
    }
  },

  selectFolder: async (role, folderId = null) => {
    ++listScopeVersion;
    set({
      activeFolderRole: role,
      listLimit: THREAD_PAGE_SIZE,
      activeFolderId: folderId,
      selectedIds: [],
      selectedThreadId: null,
      activeDetail: null,
      viewMode: "inbox",
    });
    await get().refreshThreads();
  },

  selectAccount: async (accountId) => {
    ++listScopeVersion;
    set({
      activeAccountId: accountId,
      listLimit: THREAD_PAGE_SIZE,
      activeFolderRole: "inbox",
      activeFolderId: null,
      selectedIds: [],
      selectedThreadId: null,
      activeDetail: null,
    });
    await Promise.all([get().refreshThreads(), refreshFolders(accountId)]);
  },

  setViewMode: (mode) => {
    set(() => ({
      viewMode: mode,
      flowIndex: 0,
      focusStack: mode === "flow" ? ["flow"] : ["list"],
    }));
  },

  toggleFilterUnread: async () => {
    ++listScopeVersion;
    set((s) => ({ onlyUnread: !s.onlyUnread }));
    await get().refreshThreads();
  },

  toggleFilterAttachment: async () => {
    ++listScopeVersion;
    set((s) => ({ hasAttachment: !s.hasAttachment }));
    await get().refreshThreads();
  },

  toggleSidebar: () => {
    set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed }));
    writeLayout({ sidebarCollapsed: get().sidebarCollapsed });
  },

  setListWidth: (w) => {
    if (w === get().listWidth) return;
    set({ listWidth: w });
    writeLayout({ listWidth: w });
  },

  setViewportWidth: (w) => {
    if (w === get().viewportWidth) return;
    set({
      viewportWidth: w,
      sidebarCollapsed: w <= 740 ? true : get().sidebarCollapsed,
    });
  },

  toggleSelection: (threadId) => {
    set((s) => {
      const exists = s.selectedIds.includes(threadId);
      return {
        selectedIds: exists
          ? s.selectedIds.filter((id) => id !== threadId)
          : [...s.selectedIds, threadId],
      };
    });
  },

  clearSelection: () => set({ selectedIds: [] }),

  selectAllVisible: () => {
    set((s) => ({ selectedIds: s.threads.map((t) => t.id) }));
  },

  mutateThreads: async (threadIds, action, opts) => {
    if (threadIds.length === 0) return false;
    if (action === "spam" && !opts?.silent) {
      const selected = get().threads.filter((t) => threadIds.includes(t.id));
      const count = selected.reduce((sum, t) => sum + t.messageCount, 0);
      const confirmed = await confirmMailAction({
        title: uiText("将选中的会话移入垃圾邮件？"),
        reason: uiText("此操作会移动选中会话中的邮件。"),
        rows: [
          { label: uiText("会话"), value: String(threadIds.length) },
          ...(selected.length === threadIds.length ? [{ label: uiText("邮件"), value: String(count) }] : []),
        ],
        cancel: uiText("返回邮件"),
        accept: uiText("移动会话"),
      });
      if (!confirmed) return false;
    }
    if (
      action === "trash" &&
      !opts?.silent &&
      get().settings.confirmBeforeTrash &&
      !window.confirm(uiText("确定将选中的 {0} 封邮件移至废纸篓吗？", threadIds.length))
    ) {
      return false;
    }

    const origin = get();
    const originScope = listScopeVersion;
    const refreshAfterCommit = () => get().refreshAll().catch(() => {
      toast.error(uiText("操作已保存，刷新邮箱失败"));
    });
    const commit = async () => {
      try {
        await api.mutateThreads({
          threadIds,
          action,
          targetFolderId: opts?.targetFolderId ?? null,
          snoozeUntil: opts?.snoozeUntil ?? null,
        }, origin.activeFolderRole === "spam");
        return true;
      } catch (error) {
        toast.error(uiText("操作未完成：{0}", String(error)));
        return false;
      }
    };
    // Keep the current Flow card in place until its archive or snooze is committed.
    const waitForCommit = origin.viewMode === "flow" && (action === "archive" || action === "snooze");
    if (waitForCommit && !(await commit())) return false;
    if (waitForCommit && originScope !== listScopeVersion) {
      await refreshAfterCommit();
      return true;
    }

    // Select next thread smoothly if removing current one from current list
    const before = get();
    const spam = before.activeFolderRole === "spam";
    const removing =
      REMOVING_ACTIONS.includes(action) &&
      !(
        before.activeFolderId === null &&
        ACTION_HOME_ROLE[action] === before.activeFolderRole
      );
    const idSet = new Set(threadIds);
    const currentIdx = before.threads.findIndex(
      (t) => t.id === before.selectedThreadId
    );
    let nextThreadId = before.selectedThreadId;
    if (removing && nextThreadId !== null && idSet.has(nextThreadId)) {
      const remaining = before.threads.filter((t) => !idSet.has(t.id));
      nextThreadId =
        remaining[Math.min(Math.max(currentIdx, 0), remaining.length - 1)]
          ?.id ?? null;
    }

    // Reflect the result at once: the list reacts on the same frame as the key press,
    // and the authoritative state from disk replaces it right after.
    const patch = optimisticPatch(action);
    const selectionMoved = nextThreadId !== before.selectedThreadId;
    if (selectionMoved) {
      detailVersion += 1;
      detachedSelection = null;
    }
    set((s) => ({
      selectedIds: [],
      selectedThreadId: nextThreadId,
      threads: removing
        ? s.threads.filter((t) => !idSet.has(t.id))
        : patch
          ? s.threads.map((t) => (idSet.has(t.id) ? { ...t, ...patch } : t))
          : s.threads,
      activeDetail: selectionMoved
        ? nextThreadId
          ? (detailCache.get(detailKey(nextThreadId, spam)) ?? null)
          : null
        : patch && s.activeDetail && idSet.has(s.activeDetail.summary.id)
          ? {
              ...s.activeDetail,
              summary: { ...s.activeDetail.summary, ...patch },
            }
          : s.activeDetail,
    }));
    for (const id of threadIds) {
      const key = detailKey(id, spam);
      detailCache.delete(detailKey(id, !spam));
      const cached = detailCache.get(key);
      if (removing || !patch || !cached) detailCache.delete(key);
      else
        detailCache.set(key, {
          ...cached,
          summary: { ...cached.summary, ...patch },
        });
    }
    if (selectionMoved && nextThreadId && !get().activeDetail) {
      // Not in memory yet: load the next thread now rather than after the write lands.
      const request = detailVersion;
      const id = nextThreadId;
      void api
        .getThreadDetail(id, spam)
        .then((detail) => {
          cacheDetail(detail);
          if (
            request === detailVersion &&
            id === get().selectedThreadId &&
            !get().activeDetail
          )
            set({ activeDetail: detail });
        })
        .catch(() => {});
    }

    if (!waitForCommit && !(await commit())) {
      // Put the list back to what is really stored.
      await get()
        .refreshAll()
        .catch(() => {});
      return false;
    }

    await refreshAfterCommit();

    if (!opts?.silent) {
      const undo = UNDO_ACTION[action];
      toast.success(uiText(ACTION_LABELS[action] || "操作已完成"), {
        action: undo
          ? {
              label: uiText("撤销"),
              onClick: () => {
                void get().mutateThreads(threadIds, undo, { silent: true });
              },
            }
          : undefined,
      });
    }
    return true;
  },

  syncNow: async (accountId = null) => {
    try {
      const count = await api.syncAccount(accountId);
      toast.success(count > 0 ? uiText("已同步 {0} 封新邮件", count) : uiText("邮箱已是最新状态"));
    } catch (e) {
      // Paused actions are not retried by syncing again; point to where they are resolved.
      const paused = Object.values(get().syncStatus).some(
        (status) => status.state === "error" && status.needsReview
      );
      toast.error(uiDiagnostic(e), paused ? {
        action: {
          label: uiText("去处理"),
          onClick: () => get().setSettingsOpen(true, "accounts"),
        },
      } : undefined);
    }
  },

  pushFocus: (area) => {
    set((s) => ({ focusStack: [...s.focusStack, area] }));
  },

  popFocus: () => {
    set((s) => ({
      focusStack: s.focusStack.length > 1 ? s.focusStack.slice(0, -1) : ["list"],
    }));
  },

  setCommandOpen: (open) => {
    if (get().commandOpen === open) return;
    set({ commandOpen: open });
    if (open) get().pushFocus("command");
    else get().popFocus();
  },

  setSettingsOpen: (open, tab) => {
    const wasOpen = get().settingsOpen;
    set((s) => ({
      settingsOpen: open,
      settingsTab: tab ?? s.settingsTab,
    }));
    if (open && !wasOpen) get().pushFocus("settings");
    else if (!open && wasOpen) get().popFocus();
  },

  setAiConfig: (cfg) => set({ aiConfig: cfg }),

  setTranslationConfig: (cfg) => set({ translationConfig: cfg }),

  setAddAccountOpen: (open) => {
    if (get().addAccountOpen === open) return;
    set({ addAccountOpen: open });
    if (open) get().pushFocus("addAccount");
    else get().popFocus();
  },

  openReply: async (source, mode) => {
    const intent = ++composeIntent;
    const start = get();
    let loading;
    try {
      const thread = typeof source === "string"
        ? await api.getThreadDetail(source, start.activeFolderRole === "spam")
        : null;
      const msg = typeof source === "string" ? latestReplyMessage(thread?.messages ?? []) : source;
      if (!msg) throw new Error(uiText("找不到要回复或转发的原邮件"));
      const own = start.accounts.find((a) => a.id === msg.accountId)?.email ||
        thread?.summary.accountEmail || start.threads.find((t) => t.id === msg.threadId)?.accountEmail;
      if (mode !== "forward" && !own) throw new Error(uiText("找不到原邮件的发件账号，请刷新后重试"));
      const original = mode === "forward" ? await readMessageBody(msg) : msg;
      if (mode === "forward" && msg.attachments.length) loading = toast.loading(uiText("正在准备转发的原附件…"));
      const attachments = mode === "forward" ? await api.prepareForwardAttachments(msg.id) : [];
      const current = get();
      if (intent !== composeIntent || start.viewMode !== current.viewMode ||
          start.selectedThreadId !== current.selectedThreadId ||
          (start.viewMode === "flow" && start.threads[start.flowIndex]?.id !== current.threads[current.flowIndex]?.id)) return;
      current.openCompose({ ...replyFields(original, mode, own), attachments });
    } catch (e) {
      toast.error(uiDiagnostic(e));
    } finally {
      if (loading !== undefined) toast.dismiss(loading);
    }
  },

  openCompose: (partial) => {
    ++composeIntent;
    if (get().compose.open) {
      window.dispatchEvent(
        new CustomEvent("waftmail:close-compose", {
          detail: { afterSave: () => get().openCompose(partial) },
        })
      );
      return;
    }
    const defaultAcc =
      partial?.accountId ||
      get().activeAccountId ||
      get().accounts.find((a) => a.provider !== "demo")?.id ||
      get().accounts[0]?.id ||
      "";
    const acc = get().accounts.find((a) => a.id === defaultAcc);
    const sigHtml = acc?.signature
      ? `<br/><br/><div style="color:#6e6e73;font-size:13px;">${escapeText(acc.signature).replace(/\n/g, "<br/>")}</div>`
      : "";
    set({
      compose: {
        open: true,
        fullscreen: false,
        session: crypto.randomUUID(),
        attachments: partial?.attachments ?? [],
        mode: partial?.mode ?? (partial?.inReplyTo != null ? "reply" : "new"),
        replyNotice: partial?.replyNotice,
        accountId: defaultAcc,
        to: partial?.to ?? [],
        cc: partial?.cc ?? [],
        bcc: partial?.bcc ?? [],
        subject: partial?.subject ?? "",
        htmlBody: partial?.htmlBody ?? sigHtml,
        inReplyTo: partial?.inReplyTo ?? null,
        references: partial?.references ?? null,
        threadId: partial?.threadId ?? null,
        draftId: partial?.draftId ?? "draft:" + crypto.randomUUID(),
      },
    });
    get().pushFocus("compose");
  },

  closeCompose: () => {
    set((s) => ({ compose: { ...s.compose, open: false } }));
    get().popFocus();
  },

  toggleComposeFullscreen: () => {
    set((s) => ({
      compose: { ...s.compose, fullscreen: !s.compose.fullscreen },
    }));
  },

  sendCompose: async (req) => {
    const { settings, compose } = get();
    const delay = settings.sendDelaySeconds;
    const isReply = compose.mode === "reply" || compose.mode === "replyAll";
    const archiveThreadId =
      settings.archiveAfterReply && isReply ? req.threadId : null;
    const id = await api.queueDelivery(req, delay);
    get().closeCompose();
    if (archiveThreadId) {
      await get().mutateThreads([archiveThreadId], "archive", { silent: true });
    }
    if (delay > 0)
      toast(uiText("邮件将在 {0} 秒后发出", delay), {
        duration: delay * 1000,
        action: {
          label: uiText("撤销发送"),
          onClick: async () => {
            try {
              const saved = await api.editLocalDraft(id);
              if (!saved) {
                toast.info(uiText("邮件已进入投递流程"));
                return;
              }
              get().openCompose({ ...saved, draftId: id });
              toast.info(uiText("已撤销发送，返回草稿编辑"));
            } catch (e) {
              toast.error(uiDiagnostic(e));
            }
          },
        },
      });
    void get()
      .refreshAll()
      .catch((e) => toast.error(uiDiagnostic(e)));
  },

  updateSettings: (change) => {
    // Read the persisted snapshot first, then apply queued changes in order.
    settingsWrites = settingsWrites.then(async () => {
      await loadSettings();
      const saved = get().settings;
      const patch = typeof change === "function" ? change(saved) : change;
      const next = { ...saved, ...patch };
      showSettings(next);
      try {
        await api.saveSettings(next);
      } catch (error) {
        showSettings(saved);
        throw error;
      }
    }).catch(() => { toast.error(uiText("无法保存设置，请稍后重试")); });
    return settingsWrites;
  },

  setSyncStatus: (payload) => {
    set((s) => ({
      syncStatus: { ...s.syncStatus, [payload.accountId]: payload },
    }));
  },

  stepFlow: async (action, snoozeUntil) => {
    const { threads, flowIndex, flowActionPending } = get();
    const current = threads[flowIndex];
    if (!current || flowActionPending) return;
    set({ flowActionPending: true });
    try {
      if (await get().mutateThreads([current.id], action, { snoozeUntil, silent: true })) {
        set((s) => ({
          flowHandledToday: s.flowHandledToday + 1,
          flowIndex: Math.min(s.flowIndex, Math.max(0, s.threads.length - 1)),
        }));
      }
    } finally {
      set({ flowActionPending: false });
    }
  },
}));

/**
 * Subscribe to just the named slices of the store. A component re-renders only when one
 * of them changes, instead of on every store write (sync progress, resize, typing…).
 */
export function useWaftmailSelect<K extends keyof WaftmailState>(
  ...keys: K[]
): Pick<WaftmailState, K> {
  return useWaftmailStore(
    useShallow((s) => {
      const out = {} as Pick<WaftmailState, K>;
      for (const key of keys) out[key] = s[key];
      return out;
    })
  );
}
