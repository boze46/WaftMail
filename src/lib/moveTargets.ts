import { uiText } from "@/i18n";
import { folderSegments, mailboxName, usesGmailLabels } from "@/lib/mailboxOrganization";
import type { Account, AppSettings, Folder, ThreadSummary } from "@/types/mail";

export type MoveDestination =
  | { kind: "inbox" }
  | { kind: "archive" }
  /** A verified folder for each source mailbox, using its own folder ID. */
  | { kind: "folder"; name: string; folderIds: Record<string, string> };

export interface MoveOption {
  key: string;
  name: string;
  mailbox?: string;
  color?: string | null;
  destination: MoveDestination;
}

const RECENT_KEY = "waftmail.moveTargets.v1";
const RECENT_MAX = 12;

/** Destination keys, most recently used first: "inbox", "archive" or folder ids. */
export function recentMoveTargets(): string[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

function destinationKeys(destination: MoveDestination): string[] {
  return destination.kind === "folder" ? Object.values(destination.folderIds) : [destination.kind];
}

export function rememberMoveTarget(destination: MoveDestination) {
  const keys = destinationKeys(destination);
  const next = [...keys, ...recentMoveTargets().filter((key) => !keys.includes(key))];
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next.slice(0, RECENT_MAX)));
  } catch {
    // Ordering by recent use is a convenience only.
  }
}

/** Position in the recent list, or Infinity when never used. */
export function recentRank(option: MoveOption, recent: string[]): number {
  const ranks = destinationKeys(option.destination)
    .map((key) => recent.indexOf(key))
    .filter((rank) => rank >= 0);
  return ranks.length ? Math.min(...ranks) : Infinity;
}

export function destinationName(destination: MoveDestination): string {
  if (destination.kind === "inbox") return uiText("收件箱");
  if (destination.kind === "archive") return uiText("归档邮件");
  return destination.name;
}

/**
 * Only offer a shared custom destination when its full path is unambiguous in
 * every source mailbox. Preserve each account's own folder ID.
 */
export function moveOptions(
  targets: ThreadSummary[],
  folders: Folder[],
  currentFolderId: string | null = null,
  mailboxes: Account[] = [],
  organization: AppSettings["accountOrganization"] = {},
): MoveOption[] {
  if (!targets.length) return [];
  const accounts = [...new Set(targets.map((t) => t.accountId))];
  const options: MoveOption[] = [];
  if (targets.some((t) => !t.inInbox || t.isTrash || t.isSpam)) {
    options.push({ key: "inbox", name: uiText("收件箱"), destination: { kind: "inbox" } });
  }
  if (targets.some((t) => !t.isArchived || t.isTrash || t.isSpam)) {
    options.push({ key: "archive", name: uiText("归档邮件"), destination: { kind: "archive" } });
  }
  const byPath = new Map<string, Map<string, Folder[]>>();
  const gmail = new Set(mailboxes.filter(usesGmailLabels).map((account) => account.id));
  for (const folder of folders) {
    if (folder.role !== "label" || !accounts.includes(folder.accountId)) continue;
    const gmailLabel = gmail.has(folder.accountId) && !folder.isSystem;
    // A legacy catalog can contain only the leaf name. Wait for a server listing
    // before treating that name as a path shared across mailboxes.
    if (accounts.length > 1 && !gmailLabel && !folder.pathSegments?.length) continue;
    if (accounts.length > 1 && folder.pathSegments?.some((segment) => !segment)) continue;
    const path = JSON.stringify(folderSegments(folder, gmailLabel));
    const owners = byPath.get(path) ?? new Map<string, Folder[]>();
    const matches = owners.get(folder.accountId) ?? [];
    matches.push(folder);
    owners.set(folder.accountId, matches);
    byPath.set(path, owners);
  }
  for (const owners of byPath.values()) {
    if (!accounts.every((id) => owners.get(id)?.length === 1)) continue;
    const matched = accounts.map((id) => owners.get(id)![0]);
    const folderIds = Object.fromEntries(matched.map((folder) => [folder.accountId, folder.id]));
    const ids = Object.values(folderIds);
    if (ids.length === 1 && currentFolderId === ids[0]) continue;
    if (targets.every((t) => t.folderId === folderIds[t.accountId])) continue;
    const account = accounts.length === 1 ? mailboxes.find((item) => item.id === accounts[0]) : undefined;
    const folder = matched[0];
    const name = folderSegments(folder, gmail.has(folder.accountId) && !folder.isSystem).join(" › ");
    options.push({
      key: "folder:" + ids.join("|"),
      name,
      mailbox: account ? mailboxName(account, organization) : accounts.length > 1 ? uiText("{0} 个账号", accounts.length) : undefined,
      color: matched[0].color,
      destination: { kind: "folder", name, folderIds },
    });
  }
  return options;
}
