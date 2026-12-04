import assert from "node:assert/strict";
import test from "node:test";
import { labelRows, mailboxGroups, mailboxName } from "../../src/lib/mailboxOrganization.ts";

const gmail = { id: "gmail", displayName: "Sender", email: "work@example.test", provider: "gmail", authMethod: "password", serverConfig: { imapHost: "imap.gmail.com" } };
const oauth = { ...gmail, id: "oauth", authMethod: "oauth" };
const other = { ...gmail, id: "other", provider: "customImap", serverConfig: { imapHost: "imap.example.test" } };

test("mailbox aliases and grouping preserve the original account objects", () => {
  const settings = { gmail: { alias: "Work email", group: "Work" }, oauth: { alias: "", group: "Work" } };
  assert.equal(mailboxName(gmail, settings), "Work email");
  assert.equal(mailboxName(oauth, settings), "Sender");
  assert.deepEqual(mailboxGroups([gmail, oauth, other], settings), [["", [other]], ["Work", [gmail, oauth]]]);
  assert.equal(gmail.displayName, "Sender");
});

test("Gmail makes real and implicit parents, preserving folder ids and account boundaries", () => {
  const folders = [
    { id: "i-child", accountId: gmail.id, name: "github", imapPath: "官方邮件/github" },
    { id: "i-parent", accountId: gmail.id, name: "官方邮件" },
    { id: "o-child", accountId: oauth.id, name: "官方邮件/google" },
    { id: "other-folder", accountId: other.id, name: "Flat/name", imapPath: "Flat/name" },
    { id: "system", accountId: gmail.id, name: "Priority", imapPath: "[Gmail]/Priority", isSystem: true },
  ];
  const trace = (rows) => rows.map(({ label, depth, folder }) => [label, depth, folder?.id ?? null]);
  const rows = labelRows(folders, [gmail, oauth, other], new Set());
  assert.deepEqual(trace(rows), [
    ["官方邮件", 0, "i-parent"], ["github", 1, "i-child"],
    ["官方邮件", 0, null], ["google", 1, "o-child"], ["Flat/name", 0, "other-folder"], ["Priority", 0, "system"],
  ]);
  assert.deepEqual(trace(labelRows(folders, [gmail, oauth, other], new Set([rows[0].key]))), [
    ["官方邮件", 0, "i-parent"], ["官方邮件", 0, null], ["google", 1, "o-child"], ["Flat/name", 0, "other-folder"], ["Priority", 0, "system"],
  ]);
});
