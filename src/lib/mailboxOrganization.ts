import type { Account, AppSettings, Folder } from "@/types/mail";

type Organization = AppSettings["accountOrganization"];

export function mailboxName(account: Account, organization: Organization): string {
  return organization?.[account.id]?.alias || account.displayName || account.email;
}

export function mailboxGroups(accounts: Account[], organization: Organization) {
  const groups = new Map<string, Account[]>();
  for (const account of accounts) {
    const group = organization?.[account.id]?.group || "";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(account);
  }
  return [...groups].sort(([a], [b]) => Number(Boolean(a)) - Number(Boolean(b)));
}

export function usesGmailLabels(account: Account): boolean {
  const host = account.serverConfig?.imapHost?.trim().toLowerCase().replace(/\.+$/, "");
  return (account.provider === "gmail" && account.authMethod === "oauth") ||
    host === "imap.gmail.com" || host === "imap.googlemail.com";
}

interface LabelNode {
  key: string;
  label: string;
  folder?: Folder;
  children: Map<string, LabelNode>;
}

interface LabelRow {
  key: string;
  label: string;
  folder?: Folder;
  depth: number;
  hasChildren: boolean;
}

export function folderPath(folder: Folder): string {
  return folder.pathSegments?.join(" › ") ?? folder.imapPath ?? folder.name;
}

export function folderSegments(folder: Folder, gmail: boolean): string[] {
  const fallback = folder.imapPath ?? folder.name;
  const path = folder.pathSegments ?? (gmail ? fallback.split("/") : [fallback]);
  return path.length > 0 && path.every(Boolean) ? path : [fallback];
}

export function labelRows(folders: Folder[], accounts: Account[], collapsed: ReadonlySet<string>): LabelRow[] {
  const gmail = new Set(accounts.filter(usesGmailLabels).map((account) => account.id));
  const roots = new Map<string, LabelNode>();
  for (const folder of folders) {
    if (folder.isSystem || (!folder.pathSegments && !gmail.has(folder.accountId))) {
      roots.set(folder.id, { key: folder.id, label: folder.name, folder, children: new Map() });
      continue;
    }
    const segments = folderSegments(folder, gmail.has(folder.accountId));
    // OAuth returns the decoded path as the label name. IMAP has a separate decoded
    // path so its existing leaf display name and the server mailbox ID stay intact.
    let level = roots;
    let node: LabelNode | undefined;
    for (let i = 0; i < segments.length; i++) {
      const key = JSON.stringify([folder.accountId, ...segments.slice(0, i + 1)]);
      node = level.get(key);
      if (!node) {
        node = { key, label: segments[i], children: new Map() };
        level.set(key, node);
      }
      level = node.children;
    }
    if (node?.folder) {
      roots.set(folder.id, { key: folder.id, label: folderPath(folder), folder, children: new Map() });
    } else if (node) {
      node.folder = folder;
    }
  }

  const rows: LabelRow[] = [];
  function visit(nodes: Iterable<LabelNode>, depth: number) {
    for (const node of nodes) {
      const hasChildren = node.children.size > 0;
      rows.push({ key: node.key, label: node.label, folder: node.folder, depth, hasChildren });
      if (hasChildren && !collapsed.has(node.key)) visit(node.children.values(), depth + 1);
    }
  }
  visit(roots.values(), 0);
  return rows;
}
