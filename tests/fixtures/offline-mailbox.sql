-- A connected-looking mailbox for installed UI tests, with background sync disabled.
BEGIN IMMEDIATE;
INSERT INTO accounts(id, email, display_name, provider, auth_method, needs_reauth, created_at)
VALUES ('fixture-offline', 'reader@example.invalid', 'Fixture Mail', 'customImap', 'password', 1, 1);
INSERT INTO folders(id, account_id, name, remote_name, role)
VALUES ('fixture-inbox', 'fixture-offline', 'Inbox', 'INBOX', 'inbox');
INSERT INTO threads(id, account_id, subject, snippet, participants_json, last_date, folder_id, message_count)
VALUES ('fixture-thread', 'fixture-offline', 'Project update', 'The draft is ready.',
        '[{"name":"Lee","email":"lee@example.invalid"}]', 1792591800000, 'fixture-inbox', 2);
INSERT INTO messages(id, thread_id, account_id, folder_id, subject, snippet, from_name, from_email, date)
VALUES ('fixture-message', 'fixture-thread', 'fixture-offline', 'fixture-inbox',
        'Project update', 'The draft is ready.', 'Lee', 'lee@example.invalid', 1792583520000);
INSERT INTO message_bodies(message_id, html, text, accessed_at)
VALUES ('fixture-message', '<p>The draft is ready.</p>', 'The draft is ready.', 1);
INSERT INTO messages(id, thread_id, account_id, folder_id, subject, from_name, from_email, date, is_draft, in_inbox)
VALUES ('fixture-offline:draft:reply', 'fixture-thread', 'fixture-offline', 'fixture-inbox', 'Re: Project update',
        'Morgan Chen', 'customer-relations-and-project-updates@example.invalid', 1792591800000, 1, 0);
INSERT INTO message_bodies(message_id, html, text, accessed_at)
VALUES ('fixture-offline:draft:reply', '<p>Notes for the next review.</p>', 'Notes for the next review.', 2);
COMMIT;
