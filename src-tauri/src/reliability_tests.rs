use crate::{
    commands::persist_draft,
    db::{Database, UpsertMessageInput},
    mail::{files, gmail, graph, smtp},
    models::*,
};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn account(db: &Database) -> String {
    db.seed_demo_if_empty().unwrap();
    let mut a = db.list_accounts().unwrap().remove(0);
    a.id = "test-account".into();
    a.email = "sender@example.invalid".into();
    a.provider = ProviderKind::CustomImap;
    db.insert_account(&a).unwrap();
    db.ensure_default_folders(&a.id).unwrap();
    a.id
}
fn req(id: &str) -> ComposeRequest {
    ComposeRequest {
        account_id: id.into(),
        to: vec!["to@example.invalid".into()],
        cc: vec!["cc@example.invalid".into()],
        bcc: vec!["private@example.invalid".into()],
        subject: "report".into(),
        html_body: "<p>contents</p>".into(),
        text_body: "contents".into(),
        draft_id: Some("draft:fixture".into()),
        thread_id: None,
        in_reply_to: None,
        references: None,
        attachments: vec![ComposeAttachment {
            filename: "notes.txt".into(),
            mime_type: "text/plain".into(),
            data_base64: "aGVsbG8=".into(),
            staged_id: None,
            size: None,
        }],
    }
}
fn source(id: &str, folder: &str, epoch: i64, subject: &str) -> UpsertMessageInput {
    let provider = format!("{folder}:{epoch}:7");
    UpsertMessageInput {
        id: format!("{id}:{provider}"),
        account_id: id.into(),
        folder_id: folder.into(),
        remote_uid: Some(7),
        uid_validity: Some(epoch),
        provider_msg_id: Some(provider),
        provider_thread_id: None,
        rfc_message_id: format!("<{subject}@example.invalid>"),
        in_reply_to: String::new(),
        reply_to: Vec::new(),
        references_header: String::new(),
        subject: subject.into(),
        snippet: subject.into(),
        from: Participant {
            name: subject.into(),
            email: format!("{subject}@example.invalid"),
        },
        to: vec![],
        cc: vec![],
        bcc: vec![],
        date: 100,
        is_unread: true,
        is_starred: false,
        is_draft: false,
        is_sent: false,
        is_trash: false,
        is_spam: false,
        in_inbox: true,
        html_body: String::new(),
        text_body: subject.into(),
        list_unsubscribe: None,
        list_unsubscribe_post: None,
        labels: vec![],
        attachments: vec![],
        local_state: None,
    }
}

#[test]
fn thread_cursor_preserves_order_and_filters_across_equal_dates() {
    let db = Database::open_in_memory().unwrap();
    let account = account(&db);
    let folder = db.upsert_folder(&account, "Project", "Project", "label", None, 10).unwrap();
    for uid in 1..=16 {
        let mut mail = source(&account, &folder, 1, &format!("cursor-{uid}"));
        mail.id = format!("{account}:cursor:{uid}");
        mail.remote_uid = Some(uid);
        mail.provider_msg_id = Some(format!("cursor-{uid}"));
        mail.date = if uid <= 8 { 100 } else { 200 };
        mail.is_spam = uid % 2 == 0;
        mail.in_inbox = !mail.is_spam;
        mail.is_unread = uid % 3 != 0;
        if uid % 4 != 0 {
            mail.attachments.push(AttachmentInfo {
                id: format!("{}:attachment", mail.id),
                message_id: mail.id.clone(),
                filename: "notes.txt".into(),
                mime_type: "text/plain".into(),
                size: 5,
                is_inline: false,
                content_id: None,
                local_path: None,
                preview_data_url: None,
            });
        }
        if uid == 2 || uid == 11 {
            mail.provider_thread_id = Some("mixed-spam-and-inbox".into());
        }
        db.upsert_message(mail).unwrap();
    }

    for (scope, role, folder_id, unread, attachments) in [
        (None, "inbox", None, false, false),
        (Some(account.as_str()), "inbox", None, true, true),
        (Some(account.as_str()), "label", Some(folder.as_str()), false, false),
        (Some(account.as_str()), "spam", None, false, false),
        (Some(account.as_str()), "spam", None, true, true),
    ] {
        let full = db.list_threads(scope, role, folder_id, unread, attachments, 100, None).unwrap();
        assert!(full.len() > 2, "{role}");
        let expected: Vec<_> = full.iter().map(|t| (t.last_date, t.id.clone())).collect();
        assert!(expected.windows(2).all(|pair| pair[0] > pair[1]));
        let mut actual = Vec::new();
        let mut cursor = None;
        for _ in 0..=full.len() {
            let page = db.list_threads(scope, role, folder_id, unread, attachments, 2, cursor.as_ref()).unwrap();
            let Some(tail) = page.last() else { break };
            cursor = Some(ThreadCursor { last_date: tail.last_date, id: tail.id.clone() });
            actual.extend(page.into_iter().map(|t| (t.last_date, t.id)));
        }
        assert_eq!(actual, expected, "{role}, unread={unread}, attachments={attachments}");
    }
}

#[test]
fn sync_changes_are_drained_once_and_include_folder_and_uid_removals() {
    let db = Database::open_in_memory().unwrap();
    let account = account(&db);
    let tracked = db.track_sync_changes(&account);
    let other = db.track_sync_changes("demo-waftmail");
    let folder = tracked.upsert_folder(&account, "Project", "Project", "label", None, 10).unwrap();
    let created = tracked.take_sync_changes().unwrap();
    assert!(created.folders_changed);
    assert!(created.thread_ids.unwrap().is_empty());
    tracked.upsert_folder(&account, "Project", "Project", "label", None, 10).unwrap();
    assert!(tracked.take_sync_changes().is_none());

    let mail = source(&account, &folder, 1, "sync-tracked");
    let thread = tracked.upsert_message(mail.clone()).unwrap();
    tracked.upsert_message(mail).unwrap();
    let batch = tracked.take_sync_changes().unwrap();
    assert_eq!(batch.account_id, account);
    assert_eq!(batch.thread_ids.unwrap().into_iter().collect::<Vec<_>>(), [thread.clone()]);
    assert!(!batch.account_changed && !batch.folders_changed);
    assert!(tracked.take_sync_changes().is_none());
    assert!(other.take_sync_changes().is_none());

    tracked.mark_account_synced(&account).unwrap();
    let checkpoint = tracked.take_sync_changes().unwrap();
    assert!(checkpoint.account_changed && !checkpoint.folders_changed);
    assert!(checkpoint.thread_ids.unwrap().is_empty());

    tracked.finish_imap_folder(&folder, 2, 1, &[], &[]).unwrap();
    assert_eq!(tracked.take_sync_changes().unwrap().thread_ids.unwrap().into_iter().collect::<Vec<_>>(), [thread]);
    tracked.reconcile_provider_folders(&account, &[], ProviderKind::Gmail).unwrap();
    assert!(tracked.take_sync_changes().unwrap().folders_changed);
    assert!(tracked.take_sync_changes().is_none());
}

#[test]
fn moves_only_the_selected_incoming_message_to_spam() {
    let db = Database::open_in_memory().unwrap();
    let account = account(&db);
    let inbox = format!("{account}:inbox");
    let mut first = source(&account, &inbox, 51, "first");
    first.provider_thread_id = Some("same-conversation".into());
    let mut second = first.clone();
    second.id = format!("{account}:scoped-second");
    second.subject = "second".into();
    second.rfc_message_id = "<second@example.invalid>".into();
    second.remote_uid = Some(8);
    second.in_inbox = false;
    second.date += 1;
    let thread = db.upsert_message(first.clone()).unwrap();
    assert_eq!(db.upsert_message(second.clone()).unwrap(), thread);
    let op = db.set_message_spam(&second.id, true).unwrap().unwrap();
    let payload: crate::db::MutationOpPayload = serde_json::from_str(&op.payload_json).unwrap();
    assert_eq!(payload.remote_uids.len(), 1);
    assert_eq!(payload.remote_uids[0].1, 8);
    assert!(db.get_message_for_security(&second.id).unwrap().unwrap().is_spam);
    assert!(!db.get_message_for_security(&first.id).unwrap().unwrap().is_spam);
    let inbox_view = db.get_thread_view(&thread, false).unwrap().unwrap();
    let spam_view = db.get_thread_view(&thread, true).unwrap().unwrap();
    assert_eq!(inbox_view.messages[0].id, first.id);
    assert_eq!(spam_view.messages[0].id, second.id);
    assert_eq!(inbox_view.messages.len(), 1);
    assert_eq!(spam_view.messages.len(), 1);
    assert_eq!(db.list_threads(Some(&account), "inbox", None, false, false, 20, None).unwrap().len(), 1);
    let spam_rows = db.list_threads(Some(&account), "spam", None, false, false, 20, None).unwrap();
    assert_eq!(spam_rows.len(), 1);
    assert_eq!(spam_rows[0].subject, "second");
    assert_eq!(spam_rows[0].message_count, 1);
    assert!(db.list_due_pending_ops(&account).unwrap().is_empty());
    // Provider flags arriving during the undo window don't change the optimistic move.
    db.upsert_message(second.clone()).unwrap();
    assert!(db.get_message_for_security(&second.id).unwrap().unwrap().is_spam);
    let in_spam = db.mutate_thread_scope(&ThreadMutationRequest {
        thread_ids: vec![thread.clone()],
        action: "read".into(),
        target_folder_id: None,
        snooze_until: None,
    }, Some(true)).unwrap();
    let read: crate::db::MutationOpPayload = serde_json::from_str(&in_spam[0].payload_json).unwrap();
    assert_eq!(read.remote_uids.iter().map(|(_, uid)| *uid).collect::<Vec<_>>(), vec![8]);
    assert!(db.get_message_for_security(&first.id).unwrap().unwrap().is_unread);
    assert!(db.undo_message_spam(&second.id).unwrap());
    assert_eq!(db.get_thread_view(&thread, false).unwrap().unwrap().messages.len(), 2);
    assert!(db.set_message_spam(&first.id, true).unwrap().is_some());
    // The archived second message is restored to its original location, not pushed into Inbox.
    assert!(db.list_threads(Some(&account), "inbox", None, false, false, 20, None).unwrap().is_empty());
}

#[test]
fn reading_overview_omits_body_and_versions_only_content_changes() {
    let db = Database::open_in_memory().unwrap();
    let account = account(&db);
    let mut mail = source(&account, &format!("{account}:inbox"), 51, "overview");
    mail.html_body = "<p>Long email content.</p>".repeat(512);
    mail.text_body = "Long email content.".repeat(512);
    let thread = db.upsert_message(mail.clone()).unwrap();
    let overview = || db.get_thread_view(&thread, false).unwrap().unwrap().messages.remove(0);
    let header = overview();
    assert!(header.html_body.is_empty() && header.text_body.is_empty());
    let version = header.body_version.unwrap();
    assert_eq!(db.get_message_body(&mail.id, version).unwrap().unwrap().html_body, mail.html_body);
    mail.is_unread = false;
    db.upsert_message(mail.clone()).unwrap();
    assert_eq!(overview().body_version, Some(version));
    mail.html_body.push_str("<p>Correction.</p>");
    db.upsert_message(mail.clone()).unwrap();
    let updated = overview().body_version.unwrap();
    assert_ne!(updated, version);
    assert!(db.get_message_body(&mail.id, version).unwrap().is_none());
    assert_eq!(db.get_message_body(&mail.id, updated).unwrap().unwrap().html_body, mail.html_body);
}
fn scratch() -> PathBuf {
    let parent = std::env::var_os("SSD_DEV_TMP_DIR")
        .or_else(|| std::env::var_os("SSD_DEV_RUN_DIR"))
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let path = parent.join(format!("waftmail-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&path).unwrap();
    path
}

#[test]
fn damaged_database_and_failed_migration_leave_the_original_data_available_for_recovery() {
    let dir = scratch();
    let path = dir.join("waftmail.sqlite");
    let invalid = b"An unreadable local data file";
    std::fs::write(&path, invalid).unwrap();
    let issue = crate::open_startup_database(&path).err().expect("startup must stop");
    assert_eq!(issue.stage, "打开邮件数据库");
    assert_eq!(issue.database_path.as_deref(), path.to_str());
    assert_eq!(std::fs::read(&path).unwrap(), invalid);
    assert!(crate::open_startup_database(&path.join("unavailable.sqlite")).is_err());

    let migration_path = dir.join("migration.sqlite");
    {
        let db = Database::open(&migration_path).unwrap();
        let id = account(&db);
        db.upsert_message(source(&id, &format!("{id}:inbox"), 1, "original")).unwrap();
    }
    let conn = rusqlite::Connection::open(&migration_path).unwrap();
    // Simulate a failed upgrade caused by a mismatched schema.
    conn.execute_batch("PRAGMA user_version=2").unwrap();
    assert!(crate::open_startup_database(&migration_path).is_err());
    assert_eq!(conn.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0)).unwrap(), 2);
    let original_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM messages WHERE subject=?1",
        ["original"],
        |row| row.get(0),
    ).unwrap();
    assert_eq!(original_count, 1);
}

#[test]
fn imap_folders_epochs_and_failed_upsert_keep_independent_messages() {
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    let inbox = format!("{a}:inbox");
    let sent = format!("{a}:sent");
    let t1 = db.upsert_message(source(&a, &inbox, 51, "alpha")).unwrap();
    let t2 = db.upsert_message(source(&a, &sent, 51, "bravo")).unwrap();
    assert_ne!(t1, t2);
    let mut update = source(&a, &inbox, 51, "alpha");
    update.text_body = "alpha updated".into();
    db.upsert_message(update).unwrap();
    let first = db
        .get_thread_detail(&t1)
        .unwrap()
        .unwrap()
        .messages
        .remove(0);
    let second = db
        .get_thread_detail(&t2)
        .unwrap()
        .unwrap()
        .messages
        .remove(0);
    assert_eq!(
        (first.text_body, first.from.name),
        ("alpha updated".into(), "alpha".into())
    );
    assert_eq!(second.text_body, "bravo");
    let mut broken = source(&a, &inbox, 52, "new-epoch");
    let f = req(&a).attachment_info(&broken.id).remove(0);
    broken.attachments = vec![f.clone(), f];
    assert!(db.upsert_message(broken).is_err());
    assert!(db.imap_flags(&inbox, 52).unwrap().is_empty());
    let newer = db
        .upsert_message(source(&a, &inbox, 52, "replacement"))
        .unwrap();
    db.finish_imap_folder(&inbox, 52, 8, &[], &[(7, (false, true, false))])
        .unwrap();
    assert!(db.get_thread_detail(&t1).unwrap().is_none());
    let now = db.get_thread_detail(&newer).unwrap().unwrap();
    assert!(now.summary.is_starred);
    assert!(!now.summary.is_unread);
    assert!(db.get_thread_detail(&t2).unwrap().is_some());
}

#[test]
fn draft_reopen_undo_and_crash_recovery_preserve_addresses_and_attachments() {
    let dir = scratch();
    let path = dir.join("mail.sqlite");
    let db = Database::open(&path).unwrap();
    let a = account(&db);
    let mut q = req(&a);
    let id = persist_draft(&db, q.clone(), None).unwrap();
    let msg = db.get_message_for_security(&id).unwrap().unwrap();
    let thread = msg.thread_id.clone();
    q.thread_id = Some(thread.clone());
    q.to = vec!["changed@example.invalid".into()];
    q.subject = "changed".into();
    persist_draft(&db, q.clone(), None).unwrap();
    let detail = db.get_thread_detail(&thread).unwrap().unwrap();
    assert_eq!(detail.messages.len(), 1);
    assert_eq!(detail.messages[0].to[0].email, q.to[0]);
    assert_eq!(detail.messages[0].attachments.len(), 1);
    persist_draft(&db, q.clone(), Some(20)).unwrap();
    assert!(db.claim_delivery(19).unwrap().is_none());
    let cancelled = db.edit_draft(&id, false).unwrap().unwrap();
    assert_eq!(cancelled.attachments[0].data_base64, "aGVsbG8=");
    assert!(db.claim_delivery(30).unwrap().is_none());
    persist_draft(&db, q, Some(40)).unwrap();
    drop(db);
    let db = Database::open(&path).unwrap();
    db.recover_deliveries().unwrap();
    let (_, q) = db.claim_delivery(40).unwrap().unwrap();
    assert_eq!(q.bcc, ["private@example.invalid"]);
    assert_eq!(q.to, ["changed@example.invalid"]);
    drop(db);
    let db = Database::open(&path).unwrap();
    db.recover_deliveries().unwrap();
    assert!(db.claim_delivery(90).unwrap().is_none());
    assert!(db.edit_draft(&id, false).is_err());
    let q = db.edit_draft(&id, true).unwrap().unwrap();
    assert_eq!(q.subject, "changed");
    persist_draft(&db, q, Some(90)).unwrap();
    assert!(db.claim_delivery(90).unwrap().is_some());
    db.finish_delivery(
        &id,
        &SendResponse {
            outcome: SendOutcome::Sent,
            detail: "ok".into(),
            message_id: None,
        },
    )
    .unwrap();
    assert!(db.get_thread_detail(&thread).unwrap().is_none());
    drop(db);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn recipient_encodings_and_download_collision() {
    let q = req("test");
    let m = smtp::build_rfc5322_message("Sender", "sender@example.invalid", &q).unwrap();
    assert_eq!(m.envelope().to().len(), 3);
    assert!(!String::from_utf8(m.formatted())
        .unwrap()
        .contains("private@example.invalid"));
    let m = smtp::build_mime("Sender", "sender@example.invalid", &q, true).unwrap();
    assert!(String::from_utf8(m.formatted())
        .unwrap()
        .contains("Bcc: private@example.invalid"));
    let msg = graph::graph_send_payload(&q);
    assert_eq!(
        msg["message"]["bccRecipients"][0]["emailAddress"]["address"],
        q.bcc[0]
    );
    let dir = scratch();
    let a = files::write_new(&dir, "Documents/notes.txt", &b"one"[..]).unwrap();
    let b = files::write_new(&dir, "notes.txt", &b"two"[..]).unwrap();
    assert_eq!(a.parent(), Some(dir.as_path()));
    assert_ne!(a, b);
    assert_eq!(std::fs::read(a).unwrap(), b"one");
    assert_eq!(std::fs::read(b).unwrap(), b"two");
    assert!(crate::credentials::ai_endpoint("http://mail.example.invalid/v1").is_err());
    assert!(crate::credentials::ai_endpoint("http://127.0.0.1:11434/v1").is_ok());
    std::fs::remove_dir_all(dir).unwrap();
}

// A localhost provider doubles as the HTTP boundary. All addresses and message bodies are synthetic.
async fn server(
    handler: impl Fn(&str, &str) -> (u16, Value) + Send + Sync + 'static,
) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let root = base.clone();
    let h = Arc::new(handler);
    let task = tokio::spawn(async move {
        loop {
            let (mut c, _) = listener.accept().await.unwrap();
            let h = h.clone();
            let root = root.clone();
            tokio::spawn(async move {
                let mut header = Vec::new();
                let mut buf = [0; 1024];
                let header_end = loop {
                    if let Some(end) = header.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                        break end + 4;
                    }
                    let n = c.read(&mut buf).await.unwrap();
                    if n == 0 {
                        return;
                    }
                    header.extend_from_slice(&buf[..n]);
                };
                let request = std::str::from_utf8(&header[..header_end]).unwrap();
                let path = request.split_whitespace().nth(1).unwrap();
                assert!(request
                    .to_lowercase()
                    .contains("authorization: bearer fixture-token"));
                let content_length = request
                    .lines()
                    .filter_map(|line| line.split_once(':'))
                    .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
                    .map(|(_, value)| value.trim().parse::<u64>().unwrap())
                    .unwrap_or(0);
                let remaining = content_length.saturating_sub((header.len() - header_end) as u64);
                // Closing a socket with an unread request body can reset the response on Windows.
                let drained = tokio::io::copy(&mut (&mut c).take(remaining), &mut tokio::io::sink())
                    .await
                    .unwrap();
                assert_eq!(drained, remaining);
                let (status, data) = h(path, &root);
                let body = data.to_string();
                c.write_all(format!("HTTP/1.1 {status} Response\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();
            });
        }
    });
    (base, task)
}

#[tokio::test]
async fn graph_reply_sends_only_after_confirmed_addresses_match_the_remote_draft() {
    let matching = Arc::new(AtomicBool::new(true));
    let sent = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let (draft_matches, deliveries) = (matching.clone(), sent.clone());
    let (base, task) = server(move |path, _| {
        if path == "/me/messages/original/createReply" {
            (201, json!({"id":"reply-draft"}))
        } else if path.starts_with("/me/messages/reply-draft?") {
            let recipient = |address: &str| json!({"emailAddress":{"address":address}});
            let to = if draft_matches.load(Ordering::SeqCst) { "to@example.invalid" } else { "other@example.invalid" };
            (200, json!({
                "isDraft": true, "toRecipients":[recipient(to)],
                "ccRecipients":[recipient("cc@example.invalid")],
                "bccRecipients":[recipient("private@example.invalid")],
            }))
        } else if path == "/me/messages/reply-draft/send" {
            deliveries.fetch_add(1, Ordering::SeqCst);
            (202, json!({}))
        } else {
            (404, json!({}))
        }
    }).await;
    let mut q = req("fixture");
    q.html_body = "<p>synthetic reply body</p>".repeat(512);
    let send = || graph::send_graph_reply_at(&base, "fixture-token", "original", "Sender", "sender@example.invalid", &q);
    let accepted = send().await;
    assert_eq!(accepted.outcome, SendOutcome::Sent, "{}", accepted.detail);
    matching.store(false, Ordering::SeqCst);
    assert_eq!(send().await.outcome, SendOutcome::Failed);
    assert_eq!(sent.load(Ordering::SeqCst), 1);
    task.abort();
}

#[test]
fn outlook_oversize_attachment_stays_a_draft() {
    let db = Database::open_in_memory().unwrap();
    let id = account(&db);
    let mut outlook = db.get_account(&id).unwrap().unwrap();
    outlook.id = "fixture-outlook".into();
    outlook.provider = ProviderKind::Outlook;
    outlook.auth_method = AuthMethod::Oauth;
    db.insert_account(&outlook).unwrap();
    db.ensure_default_folders(&outlook.id).unwrap();
    let mut q = req(&outlook.id);
    q.attachments[0].data_base64 = "A".repeat(4_000_000);
    assert!(persist_draft(&db, q.clone(), Some(1)).unwrap_err().contains("3 MB"));
    assert!(persist_draft(&db, q, None).is_ok());
    assert!(db.claim_delivery(100).unwrap().is_none());
}
#[tokio::test]
async fn gmail_pages_retry_from_committed_history_and_delete() {
    let fail = Arc::new(AtomicBool::new(true));
    let toggle = fail.clone();
    let (base,srv)=server(move|path,_|{
        let id=path.split('?').next().unwrap().rsplit('/').next().unwrap();
        if path=="/labels"{(200,json!({"labels":[{"id":"Label_A","type":"user","name":"Projects"}]}))}
        else if path.starts_with("/profile"){(200,json!({"historyId":"100"}))}
        else if path.starts_with("/messages?") {
            if path.contains("pageToken=p2"){(200,json!({"messages":[{"id":"m45"}]}))}
            else{(200,json!({"messages":(0..45).map(|i|json!({"id":format!("m{i}")})).collect::<Vec<_>>(),"nextPageToken":"p2"}))}
        }else if path.starts_with("/history") {(200,json!({"historyId":"101","history":[{"messagesDeleted":[{"message":{"id":"m0"}}],"labelsAdded":[{"message":{"id":"m1"}}]}]}))}
        else if id=="m45"&&toggle.swap(false,Ordering::SeqCst){(503,json!({}))}
        else if id=="m0"&&!toggle.load(Ordering::SeqCst){(404,json!({}))}
        else{let labels=if id=="m1" && toggle.load(Ordering::SeqCst){vec!["INBOX","Label_A"]}else{vec!["INBOX"]};
            (200,json!({"id":id,"threadId":id,"labelIds":labels,"snippet":id,"payload":{"headers":[{"name":"Subject","value":id},{"name":"Reply-To","value":"\"Desk, Team\" <desk@example.invalid>, owner@example.invalid"}]}}))}
    }).await;
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    assert!(gmail::sync_gmail_at(&db, &a, "fixture-token", &base)
        .await
        .is_err());
    assert!(db.get_sync_cursor(&a, "gmail_history").unwrap().is_none());
    gmail::sync_gmail_at(&db, &a, "fixture-token", &base)
        .await
        .unwrap();
    assert_eq!(
        db.get_sync_cursor(&a, "gmail_history").unwrap().as_deref(),
        Some("100")
    );
    let msg = db.get_message_for_security(&format!("{a}:gmail:m45")).unwrap().unwrap();
    let reply_to = msg.reply_to.unwrap();
    assert_eq!(reply_to.len(), 2);
    assert_eq!(reply_to[0].name, "Desk, Team");
    assert_eq!(reply_to[0].email, "desk@example.invalid");
    assert_eq!(reply_to[1].email, "owner@example.invalid");
    gmail::sync_gmail_at(&db, &a, "fixture-token", &base)
        .await
        .unwrap();
    assert_eq!(
        db.get_sync_cursor(&a, "gmail_history").unwrap().as_deref(),
        Some("101")
    );
    assert!(db.remote_ids(&a, None, "gmail").unwrap().len() >= 45);
    assert!(db
        .get_message_for_security(&format!("{a}:gmail:m0"))
        .unwrap()
        .is_none());
    let folder = db
        .list_folders(Some(&a))
        .unwrap()
        .into_iter()
        .find(|f| f.remote_name == "Label_A")
        .unwrap();
    assert!(db
        .list_threads(Some(&a), "label", Some(&folder.id), false, false, 10, None)
        .unwrap()
        .is_empty());
    assert_eq!(folder.total_count, 0);
    srv.abort();
}
#[tokio::test]
async fn graph_consumes_nextlink_attachments_tombstones_and_failure() {
    let fail = Arc::new(AtomicBool::new(true));
    let toggle = fail.clone();
    let visits = Arc::new(Mutex::new(Vec::new()));
    let log = visits.clone();
    let (base,srv)=server(move|path,root|{
        log.lock().unwrap().push(path.to_owned());
        let m=|id:&str,att:bool|json!({"id":id,"conversationId":id,"subject":id,"body":{"contentType":"html","content":"hello"},"replyTo":[{"emailAddress":{"name":"Desk","address":"desk@example.invalid"}}],"hasAttachments":att});
        if path.contains("/attachments"){(200,json!({"value":[{"id":"attached","name":"report.pdf","size":4}]}))}
        else if path=="/p2"&&toggle.swap(false,Ordering::SeqCst){(503,json!({}))}
        else if path=="/p2"{(200,json!({"value":[m("two",true)],"@odata.deltaLink":format!("{root}/done")}))}
        else if path=="/done"{(200,json!({"value":[{"id":"one","@removed":{"reason":"deleted"}}],"@odata.deltaLink":format!("{root}/latest")}))}
        else{(200,json!({"value":[m("one",false)],"@odata.nextLink":format!("{root}/p2")}))}
    }).await;
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    let f = format!("{a}:inbox");
    let sync = || graph::sync_graph_folder(&db, &a, "fixture-token", "inbox", &f, "inbox", &base);
    assert!(sync().await.is_err());
    assert!(db
        .get_sync_cursor(&a, "graph_delta:inbox")
        .unwrap()
        .is_none());
    assert_eq!(sync().await.unwrap(), 2);
    assert!(db
        .get_attachment_for_open(&format!("{a}:graph:two:att:attached"))
        .unwrap()
        .is_some());
    assert_eq!(sync().await.unwrap(), 0);
    assert!(db
        .get_message_for_security(&format!("{a}:graph:one"))
        .unwrap()
        .is_none());
    let msg = db.get_message_for_security(&format!("{a}:graph:two")).unwrap().unwrap();
    assert_eq!(msg.reply_to.unwrap()[0].email, "desk@example.invalid");
    assert!(visits.lock().unwrap().iter().any(|p| p.contains("replyTo")));
    assert!(visits.lock().unwrap().iter().any(|p| p == "/done"));
    srv.abort();
}

#[tokio::test]
async fn smtp_session_delivers_three_envelopes_and_private_headers_stay_out_of_data() {
    use lettre::{AsyncSmtpTransport, Tokio1Executor};
    use tokio::io::{AsyncBufReadExt, BufReader};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let capture = tokio::spawn(async move {
        let (socket, _) = listener.accept().await.unwrap();
        let (rx, mut tx) = socket.into_split();
        let mut rx = BufReader::new(rx);
        tx.write_all(b"220 localhost test SMTP\r\n").await.unwrap();
        let mut recipients = Vec::new();
        let mut body = String::new();
        let mut data = false;
        loop {
            let mut line = String::new();
            assert!(rx.read_line(&mut line).await.unwrap() > 0);
            let reply = if data {
                if line != ".\r\n" {
                    body.push_str(&line);
                    continue;
                }
                tx.write_all(b"250 queued\r\n").await.unwrap();
                break;
            } else if line.starts_with("EHLO") {
                "250 localhost\r\n"
            } else if line.starts_with("RCPT TO:") {
                recipients.push(line.trim().to_owned());
                "250 ok\r\n"
            } else if line.starts_with("DATA") {
                data = true;
                "354 go ahead\r\n"
            } else {
                "250 ok\r\n"
            };
            tx.write_all(reply.as_bytes()).await.unwrap();
        }
        (recipients, body)
    });
    let q = req("fixture");
    let message = smtp::build_rfc5322_message("Sender", "sender@example.invalid", &q).unwrap();
    let transport = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1")
        .port(port)
        .build();
    assert_eq!(
        smtp::deliver_smtp(&transport, message).await.outcome,
        SendOutcome::Sent
    );
    let (envelope, data) = capture.await.unwrap();
    assert_eq!(envelope.len(), 3);
    for address in [&q.to[0], &q.cc[0], &q.bcc[0]] {
        assert!(envelope.iter().any(|r| r.contains(address)));
    }
    assert!(!data.contains(&q.bcc[0]));
    assert!(data.contains("notes.txt"));
}

#[tokio::test]
async fn oauth_send_requests_preserve_blind_only_delivery_and_unknown_outcomes() {
    use base64::Engine;
    use tokio::io::{AsyncBufReadExt, BufReader};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let capture = tokio::spawn(async move {
        let mut sent = Vec::new();
        for code in [200, 202, 503] {
            let (socket, _) = listener.accept().await.unwrap();
            let (rx, mut tx) = socket.into_split();
            let mut rx = BufReader::new(rx);
            let mut n = None;
            let mut auth = false;
            loop {
                let mut line = String::new();
                assert!(rx.read_line(&mut line).await.unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
                let header = line.trim().to_ascii_lowercase();
                if let Some(v) = header.strip_prefix("content-length:") {
                    n = Some(v.trim().parse::<usize>().unwrap());
                }
                auth |= header == "authorization: bearer fixture-token";
            }
            assert!(auth);
            let mut buf = vec![0; n.unwrap()];
            rx.read_exact(&mut buf).await.unwrap();
            sent.push(serde_json::from_slice::<Value>(&buf).unwrap());
            tx.write_all(
                format!(
                    "HTTP/1.1 {code} Response\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        }
        sent
    });
    let mut q = req("fixture");
    q.to.clear();
    q.cc.clear();
    assert_eq!(
        gmail::send_gmail_at(
            &base,
            "fixture-token",
            "Sender",
            "sender@example.invalid",
            &q,
            Some("gmail-fixture-thread"),
        )
        .await
        .outcome,
        SendOutcome::Sent
    );
    assert_eq!(
        graph::send_graph_at(&base, "fixture-token", &q)
            .await
            .outcome,
        SendOutcome::Sent
    );
    assert_eq!(
        graph::send_graph_at(&base, "fixture-token", &q)
            .await
            .outcome,
        SendOutcome::Uncertain
    );
    let requests = capture.await.unwrap();
    assert_eq!(requests[0]["threadId"], "gmail-fixture-thread");
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(requests[0]["raw"].as_str().unwrap())
        .unwrap();
    assert!(String::from_utf8(bytes)
        .unwrap()
        .contains("Bcc: private@example.invalid"));
    let msg = &requests[1]["message"];
    assert_eq!(msg["toRecipients"], json!([]));
    assert_eq!(msg["bccRecipients"][0]["emailAddress"]["address"], q.bcc[0]);
}

#[test]
fn normal_remote_images_are_enabled_by_default_and_saved_blocking_is_respected() {
    let db = Database::open_in_memory().unwrap();
    let mut settings = db.get_settings().unwrap();
    assert!(!settings.block_remote_images);
    assert!(settings.block_trackers);
    settings.block_remote_images = true;
    settings.theme = "dark".into();
    db.save_settings(&settings).unwrap();
    assert!(db.get_settings().unwrap().block_remote_images);

    let mut legacy = serde_json::to_value(settings).unwrap();
    legacy.as_object_mut().unwrap().remove("blockRemoteImages");
    let restored: AppSettings = serde_json::from_value(legacy).unwrap();
    assert!(!restored.block_remote_images);
    assert!(restored.block_trackers);
    assert_eq!(restored.theme, "dark");
}

#[test]
fn interface_language_defaults_for_legacy_settings_and_round_trips() {
    let mut legacy = serde_json::to_value(AppSettings::default()).unwrap();
    legacy.as_object_mut().unwrap().remove("language");
    legacy["theme"] = json!("dark");
    let mut settings: AppSettings = serde_json::from_value(legacy).unwrap();
    assert_eq!(settings.language, "zh-CN");
    assert_eq!(settings.theme, "dark");

    let db = Database::open_in_memory().unwrap();
    settings.language = "zh-Hant".into();
    db.save_settings(&settings).unwrap();
    let restored = db.get_settings().unwrap();
    assert_eq!(restored.language, "zh-Hant");
    assert_eq!(restored.theme, "dark");
}

#[test]
fn upgrading_mailboxes_restores_automatic_images_after_the_old_blocking_migration() {
    let dir = scratch();
    let settings = AppSettings {
        block_remote_images: true,
        block_trackers: false,
        theme: "dark".into(),
        ..AppSettings::default()
    };
    for version in [2, 3, 4] {
        let path = dir.join(format!("legacy-v{version}.sqlite"));
        let db = Database::open(&path).unwrap();
        db.save_settings(&settings).unwrap();
        drop(db);

        let raw = rusqlite::Connection::open(&path).unwrap();
        if version == 2 {
            raw.execute_batch("ALTER TABLE message_bodies DROP COLUMN body_version;")
                .unwrap();
        }
        raw.pragma_update(None, "user_version", version).unwrap();
        drop(raw);

        let db = Database::open(&path).unwrap();
        let mut expected = serde_json::to_value(&settings).unwrap();
        expected["blockRemoteImages"] = json!(version == 2);
        assert_eq!(
            serde_json::to_value(db.get_settings().unwrap()).unwrap(),
            expected,
            "upgraded from schema {version}"
        );

        db.save_settings(&settings).unwrap();
        drop(db);
        let reopened = Database::open(&path).unwrap();
        assert!(reopened.get_settings().unwrap().block_remote_images);
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn migrating_old_mail_rebuilds_references_and_search_without_losing_drafts() {
    let dir = scratch();
    let path = dir.join("legacy.sqlite");
    let db = Database::open(&path).unwrap();
    let a = account(&db);
    let inbox = format!("{a}:inbox");
    let sent = format!("{a}:sent");
    let original = db.upsert_message(source(&a, &inbox, 9, "first")).unwrap();
    let q = req(&a);
    let draft = persist_draft(&db, q, None).unwrap();
    db.save_settings(&AppSettings { block_remote_images: false, ..AppSettings::default() }).unwrap();
    drop(db);
    let raw = rusqlite::Connection::open(&path).unwrap();
    raw.execute_batch("ALTER TABLE messages DROP COLUMN reply_to_json; ALTER TABLE message_bodies DROP COLUMN body_version; DROP TRIGGER remove_search_row; DROP TRIGGER remove_thread_refs; DROP TABLE search_keys; PRAGMA user_version=0;
        INSERT INTO message_search(message_id,thread_id,account_id,subject) SELECT message_id,thread_id,account_id,subject FROM message_search LIMIT 1;
        INSERT INTO message_search(message_id,thread_id) VALUES ('absent','stale');").unwrap();
    raw.execute(
        "INSERT INTO message_references VALUES (?1,'second@example.invalid',?2)",
        rusqlite::params![a, original],
    )
    .unwrap();
    drop(raw);
    let db = Database::open(&path).unwrap();
    assert!(!db.get_settings().unwrap().block_remote_images);
    let first = db.upsert_message(source(&a, &inbox, 9, "first")).unwrap();
    let second = db.upsert_message(source(&a, &sent, 9, "second")).unwrap();
    assert_ne!(first, second);
    assert_eq!(
        db.get_thread_detail(&first).unwrap().unwrap().messages[0].subject,
        "first"
    );
    assert_eq!(
        db.draft_request(&draft).unwrap().unwrap().attachments[0].data_base64,
        "aGVsbG8="
    );
    drop(db);
    let conn = rusqlite::Connection::open(&path).unwrap();
    assert_eq!(
        conn.query_row(
            "SELECT count(*)-count(distinct message_id) FROM message_search",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        0
    );
    assert_eq!(
        conn.query_row(
            "SELECT count(*) FROM message_search WHERE message_id='absent'",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        0
    );
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn queue_orders_related_operations_and_keeps_other_mail_usable() {
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    let inbox = format!("{a}:inbox");
    let t = db.upsert_message(source(&a, &inbox, 10, "one")).unwrap();
    let other = db
        .upsert_message(source(&a, &format!("{a}:sent"), 10, "two"))
        .unwrap();
    let enqueue = |id: &str, action: &str| {
        db.mutate_threads(&ThreadMutationRequest {
            thread_ids: vec![id.to_owned()],
            action: action.into(),
            target_folder_id: None,
            snooze_until: None,
        })
        .unwrap()
        .remove(0)
    };
    let oldest = enqueue(&t, "read");
    db.fail_pending_op(&oldest.op_id, "offline").unwrap();
    let newer = enqueue(&t, "unread");
    let separate = enqueue(&other, "star");
    let due = db.list_due_pending_ops(&a).unwrap();
    assert!(due.iter().any(|o| o.op_id == separate.op_id));
    assert!(due.iter().all(|o| o.op_id != newer.op_id));
    db.dismiss_review_op(&oldest.op_id).unwrap();
    assert_eq!(db.count_pending_ops(Some(&a)).unwrap(), 3);
    db.mark_op_for_review(&oldest.op_id, "folder changed")
        .unwrap();
    let review = db.sync_review_items().unwrap().remove(0);
    assert_eq!(
        (review.subject.as_str(), review.action.as_str()),
        ("one", "read")
    );
    assert!(db
        .list_due_pending_ops(&a)
        .unwrap()
        .iter()
        .any(|o| o.op_id == newer.op_id));
    db.mark_op_for_review(&oldest.op_id, crate::mail::imap::MOVE_OUTCOME_UNKNOWN)
        .unwrap();
    let due = db.list_due_pending_ops(&a).unwrap();
    assert!(due.iter().all(|op| op.op_id != newer.op_id));
    assert!(due.iter().any(|op| op.op_id == separate.op_id));
    assert_eq!(db.removal_counts(&a).unwrap(), [0, 0, 3]);
    db.dismiss_review_op(&oldest.op_id).unwrap();
    assert!(db.sync_review_items().unwrap().is_empty());
    let mut draft = req(&a);
    draft.draft_id = Some("draft:scheduled".into());
    persist_draft(&db, draft.clone(), Some(600)).unwrap();
    assert_eq!(db.next_delivery_at().unwrap(), Some(600));
    assert_eq!(db.removal_counts(&a).unwrap(), [0, 1, 2]);
    db.edit_draft("draft:scheduled", false).unwrap();
    assert_eq!(db.next_delivery_at().unwrap(), None);
    assert_eq!(db.removal_counts(&a).unwrap(), [1, 0, 2]);
}

#[tokio::test]
async fn graph_discovers_paged_and_nested_folders_and_resets_expired_delta() {
    let (base,srv)=server(|path,base|{
        if path.contains("/messages/delta"){
            let id=path.split('/').nth(3).unwrap();
            (200,json!({"value":[{"id":id,"conversationId":id,"subject":id,"body":{"contentType":"text","content":"hello"}}],"@odata.deltaLink":format!("{base}/done-{id}")}))
        }else if path=="/expired"{(410,json!({}))}
        else if path=="/expired-coded"{(400,json!({"error":{"code":"SyncStateNotFound"}}))}
        else if path=="/unrelated-error"{(404,json!({"error":{"code":"ErrorItemNotFound"}}))}
        else if path.starts_with("/done-"){(200,json!({"value":[],"@odata.deltaLink":format!("{base}{path}")}))}
        else if path.contains("/childFolders"){(200,json!({"value":[{"id":"leaf","displayName":"Nested","childFolderCount":0}]}))}
        else if path.starts_with("/me/mailFolders?"){(200,json!({"value":[{"id":"in","displayName":"Inbox","childFolderCount":0}],"@odata.nextLink":format!("{base}/folders2")}))}
        else if path=="/folders2"{(200,json!({"value":[{"id":"parent","displayName":"Projects","childFolderCount":1}]}))}
        else if path.starts_with("/me/mailFolders/inbox?"){(200,json!({"id":"in"}))}
        else{(404,json!({}))}
    }).await;
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    let old = db
        .upsert_folder(&a, "Old folder", "gone", "label", None, 50)
        .unwrap();
    let mut old_message = source(&a, &old, 9, "old");
    old_message.id = format!("{a}:graph:old");
    old_message.remote_uid = None;
    db.upsert_message(old_message).unwrap();
    db.set_sync_cursor(&a, "graph_delta:gone", &format!("{base}/gone-before"))
        .unwrap();
    db.set_sync_cursor(&a, "graph_delta:in", &format!("{base}/expired"))
        .unwrap();
    assert_eq!(
        graph::sync_graph_folders_at(&db, &a, "fixture-token", &base)
            .await
            .unwrap(),
        3
    );
    let folder = db
        .list_folders(Some(&a))
        .unwrap()
        .into_iter()
        .find(|f| f.name == "Nested")
        .unwrap();
    assert_eq!(folder.total_count, 1);
    assert!(db
        .get_message_for_security(&format!("{a}:graph:leaf"))
        .unwrap()
        .is_some());
    assert!(db
        .get_message_for_security(&format!("{a}:graph:old"))
        .unwrap()
        .is_none());
    assert!(db
        .get_sync_cursor(&a, "graph_delta:gone")
        .unwrap()
        .is_none());
    db.set_sync_cursor(&a, "graph_delta:in", &format!("{base}/expired-coded"))
        .unwrap();
    graph::sync_graph_folders_at(&db, &a, "fixture-token", &base)
        .await
        .unwrap();
    assert_eq!(
        db.get_sync_cursor(&a, "graph_delta:in").unwrap(),
        Some(format!("{base}/done-in"))
    );
    let still_saved = format!("{base}/unrelated-error");
    db.set_sync_cursor(&a, "graph_delta:in", &still_saved).unwrap();
    assert!(graph::sync_graph_folders_at(&db, &a, "fixture-token", &base).await.is_err());
    assert_eq!(db.get_sync_cursor(&a, "graph_delta:in").unwrap(), Some(still_saved));
    srv.abort();
}

#[test]
fn folder_counts_match_independent_per_folder_queries() {
    let dir = scratch();
    let path = dir.join("counts.sqlite");
    if let Some(input) = std::env::var_os("WAFTMAIL_FOLDER_FIXTURE") {
        std::fs::copy(input, &path).unwrap();
    }
    let db = Database::open(&path).unwrap();
    db.seed_demo_if_empty().unwrap();
    let conn = rusqlite::Connection::open(&path).unwrap();
    let folders = db.list_folders(None).unwrap();
    for f in &folders {
        let predicate = match f.role.as_str() {
            "inbox" => "in_inbox AND NOT is_trash AND NOT is_spam AND snooze_until IS NULL",
            "starred" => "is_starred AND NOT is_trash AND NOT is_spam",
            "snoozed" => "snooze_until IS NOT NULL AND NOT is_trash",
            "sent" => "is_sent AND NOT is_trash",
            "drafts" => "is_draft AND NOT is_trash",
            "archive" => "is_archived AND NOT is_trash AND NOT is_spam",
            "spam" => "is_spam AND NOT is_trash",
            "trash" => "is_trash",
            _ => "folder_id=:folder AND NOT is_trash",
        };
        let sql=format!("SELECT COALESCE(SUM(is_unread),0),COUNT(*) FROM threads WHERE account_id=:account AND {predicate}");
        let mut q = conn.prepare(&sql).unwrap();
        let mut params: Vec<(&str, &dyn rusqlite::ToSql)> = vec![(":account", &f.account_id)];
        if predicate.contains(":folder") {
            params.push((":folder", &f.id));
        }
        let reference: (i64, i64) = q
            .query_row(params.as_slice(), |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(
            (f.unread_count, f.total_count),
            reference,
            "folder {}",
            f.name
        );
    }
    let thread_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM threads", [], |r| r.get(0))
        .unwrap();
    let version: String = conn
        .query_row("SELECT sqlite_version()", [], |r| r.get(0))
        .unwrap();
    let times: Vec<_> = (0..9)
        .map(|_| {
            let started = std::time::Instant::now();
            std::hint::black_box(db.list_folders(None).unwrap());
            started.elapsed().as_secs_f64() * 1000.0
        })
        .collect();
    println!(
        "folder-counts {}",
        json!({"threads":thread_count,"folders":folders.len(),"sqlite":version,"warmMs":times})
    );
    drop(conn);
    drop(db);
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn gmail_incremental_history_keeps_all_46_additions_and_recovers_an_expired_cursor() {
    let fail = Arc::new(AtomicBool::new(true));
    let pending = fail.clone();
    let (base,srv)=server(move |path,_|{
        let msg_id=path.split('?').next().unwrap().rsplit('/').next().unwrap();
        if path=="/labels" {(200,json!({"labels":[]}))}
        else if path.contains("startHistoryId=20"){(404,json!({}))}
        else if path.starts_with("/history") {
            let next=path.contains("pageToken=second");let range=if next {43..46}else{0..43};
            let mut page=json!({"historyId":"20","history":[{"messagesAdded":range.map(|i|json!({"message":{"id":format!("m{i}")}})).collect::<Vec<_>>()}]});
            if !next {page["nextPageToken"]=json!("second");}(200,page)
        }else if path=="/profile"{(200,json!({"historyId":"30"}))}
        else if path.starts_with("/messages?"){(200,json!({"messages":[{"id":"m45"}]}))}
        else if msg_id=="m44" && pending.swap(false,Ordering::SeqCst){(503,json!({}))}
        else{(200,json!({"id":msg_id,"threadId":msg_id,"labelIds":["INBOX"],"payload":{"headers":[{"name":"Subject","value":msg_id}]}}))}
    }).await;
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    db.set_sync_cursor(&a, "gmail_history", "10").unwrap();
    let sync = || gmail::sync_gmail_at(&db, &a, "fixture-token", &base);
    assert!(sync().await.is_err());
    assert_eq!(
        db.get_sync_cursor(&a, "gmail_history").unwrap().as_deref(),
        Some("10")
    );
    assert_eq!(sync().await.unwrap(), 46);
    assert_eq!(db.remote_ids(&a, None, "gmail").unwrap().len(), 46);
    assert_eq!(
        db.get_sync_cursor(&a, "gmail_history").unwrap().as_deref(),
        Some("20")
    );
    assert_eq!(sync().await.unwrap(), 1);
    assert_eq!(
        db.remote_ids(&a, None, "gmail").unwrap(),
        ["m45".to_owned()].into_iter().collect()
    );
    assert_eq!(
        db.get_sync_cursor(&a, "gmail_history").unwrap().as_deref(),
        Some("30")
    );
    srv.abort();
}

#[tokio::test]
async fn gmail_first_sync_resumes_without_downloading_stored_mail_again() {
    let broken = Arc::new(AtomicBool::new(true));
    let fail = broken.clone();
    let fetched = Arc::new(Mutex::new(Vec::<String>::new()));
    let log = fetched.clone();
    let (base, srv) = server(move |path, _| {
        let id = path
            .split('?')
            .next()
            .unwrap()
            .rsplit('/')
            .next()
            .unwrap()
            .to_owned();
        if path == "/labels" {
            (200, json!({"labels": []}))
        } else if path.starts_with("/profile") {
            (200, json!({"historyId": "7"}))
        } else if path.starts_with("/messages?") {
            if path.contains("pageToken=p2") {
                (200, json!({"messages": [{"id": "last"}]}))
            } else {
                let page: Vec<_> = (0..30).map(|i| json!({"id": format!("m{i}")})).collect();
                (200, json!({"messages": page, "nextPageToken": "p2"}))
            }
        } else {
            log.lock().unwrap().push(id.clone());
            if id == "last" && fail.swap(false, Ordering::SeqCst) {
                (503, json!({}))
            } else {
                (
                    200,
                    json!({"id": id, "threadId": id, "labelIds": ["INBOX"],
                        "payload": {"headers": [{"name": "Subject", "value": id}]}}),
                )
            }
        }
    })
    .await;
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    // The first page is stored, then the run breaks on the second.
    assert!(gmail::sync_gmail_at(&db, &a, "fixture-token", &base)
        .await
        .is_err());
    assert_eq!(db.remote_ids(&a, None, "gmail").unwrap().len(), 30);
    assert!(db.get_sync_cursor(&a, "gmail_history").unwrap().is_none());
    // The next run keeps those thirty and downloads only what was missing.
    assert_eq!(
        gmail::sync_gmail_at(&db, &a, "fixture-token", &base)
            .await
            .unwrap(),
        1
    );
    assert_eq!(db.remote_ids(&a, None, "gmail").unwrap().len(), 31);
    assert_eq!(
        db.get_sync_cursor(&a, "gmail_history").unwrap().as_deref(),
        Some("7")
    );
    assert!(db.get_sync_cursor(&a, "gmail_baseline").unwrap().is_none());
    let fetched = fetched.lock().unwrap();
    assert_eq!(fetched.iter().filter(|id| id.as_str() == "m0").count(), 1);
    assert_eq!(fetched.len(), 32);
    srv.abort();
}

#[test]
fn risk_belongs_to_each_message_before_reading_and_survives_refresh() {
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    let inbox = format!("{a}:inbox");
    let sample = db
        .get_message_for_security("demo-msg-phishing")
        .unwrap()
        .unwrap();
    let mut first = source(&a, &inbox, 2, "first");
    first.provider_thread_id = Some("paired".into());
    first.subject = sample.subject;
    first.from = sample.from;
    first.html_body = sample.html_body;
    first.text_body = sample.text_body;
    let thread = db.upsert_message(first.clone()).unwrap();
    let mut last = source(&a, &inbox, 2, "meeting");
    last.remote_uid = Some(8);
    last.id.push_str("-8");
    last.provider_msg_id = Some(last.id.clone());
    last.date += 1;
    last.provider_thread_id = first.provider_thread_id.clone();
    last.from.email = "team@acme.com".into();
    assert_eq!(db.upsert_message(last.clone()).unwrap(), thread);
    let detail = db.get_thread_detail(&thread).unwrap().unwrap();
    assert_eq!(
        detail.messages[0]
            .security_analysis
            .as_ref()
            .unwrap()
            .risk_level,
        "danger"
    );
    assert_eq!(
        detail.messages[1]
            .security_analysis
            .as_ref()
            .unwrap()
            .risk_level,
        "safe"
    );
    assert_eq!(detail.summary.security_risk.as_deref(), Some("danger"));
    assert_eq!(
        db.list_threads(Some(&a), "inbox", None, false, false, 10, None)
            .unwrap()[0]
            .security_risk
            .as_deref(),
        Some("danger")
    );
    assert!(crate::commands::open_warning(&db, &first.id, None)
        .unwrap()
        .is_some());
    assert!(crate::commands::open_warning(&db, &last.id, None)
        .unwrap()
        .is_none());
    for id in [&first.id, &last.id] {
        let source = db.get_message_for_security(id).unwrap().unwrap();
        let before = db.local_verdict(id).unwrap();
        let commented = db.save_security_review(&source, None, Some(AiSecurityReview {
            cache_key: "fixture".into(), note: "证据不足，需查看语境".into(),
        })).unwrap();
        assert_eq!(commented.score, before.score);
        assert_eq!(commented.risk_level, before.risk_level);
        let measured = db.save_security_review(&source, Some(DomainHealth::default()), None).unwrap();
        assert!(measured.ai_review.is_some());
        assert_eq!(measured.risk_level, before.risk_level);
        assert_eq!(crate::commands::open_warning(&db, id, None).unwrap().is_some(), before.risk_level == "danger");
    }

    // A flag-only sync keeps the verdict, a changed message rejects an in-flight old result.
    let source = db.get_message_for_security(&last.id).unwrap().unwrap();
    let verdict = source.security_analysis.as_ref().unwrap();
    last.is_unread = false;
    db.upsert_message(last.clone()).unwrap();
    assert_eq!(
        db.local_verdict(&last.id).unwrap().analyzed_at,
        verdict.analyzed_at
    );
    last.attachments.push(AttachmentInfo {
        id: "attachment".into(),
        message_id: last.id.clone(),
        filename: "review.docm".into(),
        mime_type: "application/octet-stream".into(),
        size: 3,
        is_inline: false,
        content_id: None,
        local_path: None,
        preview_data_url: None,
    });
    db.upsert_message(last.clone()).unwrap();
    assert!(db.save_security_review(&source, Some(verdict.domain_health.clone()), None).is_err());
    assert!(db
        .local_verdict(&last.id)
        .unwrap()
        .findings
        .iter()
        .any(|f| f.id == "active-attachment"));
    db.ensure_security_ruleset(999).unwrap();
    assert!(db.get_security_analysis(&first.id).unwrap().is_none());
    let mut cursor = String::new();
    while let Some(next) = db.backfill_security_batch(&cursor).unwrap() {
        cursor = next;
    }
    assert_eq!(db.local_verdict(&first.id).unwrap().risk_level, "danger");
    assert_eq!(
        db.get_thread_detail(&thread)
            .unwrap()
            .unwrap()
            .summary
            .security_risk
            .as_deref(),
        Some("danger")
    );
    last.attachments.clear();
    db.upsert_message(last.clone()).unwrap();
    assert_eq!(db.local_verdict(&last.id).unwrap().risk_level, "safe");
}

#[test]
fn validate_final_recipients_including_cc_and_bcc_before_queueing() {
    let mut draft = req("account");
    assert!(draft.validate_recipients().is_ok());
    draft.to.clear();
    draft.cc.clear();
    assert!(draft.validate_recipients().is_ok());
    draft.bcc = vec!["incomplete@".into()];
    assert!(draft.validate_recipients().is_err());
    draft.bcc.clear();
    assert!(draft.validate_recipients().is_err());
}

#[test]
fn previous_imports_refresh_bodies_and_recount_message_and_thread_pixels() {
    let path = scratch().join("legacy-body.sqlite");
    let db = Database::open(&path).unwrap();
    let id = account(&db);
    let folder = format!("{id}:inbox");
    let mut original = source(&id, &folder, 11, "team-calendar");
    original.html_body =
        "<img width='160' height='40' src='https://cdn.example.test/logo.png'>".into();
    let thread = db.upsert_message(original.clone()).unwrap();
    let mut gmail = source(&id, &folder, 11, "daily-agenda");
    gmail.id = format!("{id}:gmail:one");
    gmail.provider_msg_id = Some("one".into());
    gmail.remote_uid = None;
    gmail.uid_validity = None;
    db.upsert_message(gmail.clone()).unwrap();
    db.set_sync_cursor(&id, "gmail_history", "50").unwrap();
    db.set_sync_cursor(&id, "graph_delta:inbox", "old-select")
        .unwrap();
    drop(db);
    let sql = rusqlite::Connection::open(&path).unwrap();
    sql.execute(
        "UPDATE messages SET tracker_count=1,tracker_vendors_json='[\"obsolete\"]' WHERE id=?1",
        [&original.id],
    )
    .unwrap();
    sql.execute("UPDATE threads SET tracker_count=1 WHERE id=?1", [&thread])
        .unwrap();
    sql.execute_batch("DROP TABLE pending_body_refresh; PRAGMA user_version=3;")
        .unwrap();
    drop(sql);

    let db = Database::open(&path).unwrap();
    assert_eq!(
        db.get_sync_cursor(&id, "gmail_history").unwrap().as_deref(),
        Some("50")
    );
    assert!(db
        .get_sync_cursor(&id, "graph_delta:inbox")
        .unwrap()
        .is_none());
    assert_eq!(db.pending_gmail_bodies(&id).unwrap(), ["one"]);
    assert!(db.legacy_imap_uids(&folder, 11).unwrap().contains(&7));
    db.ensure_security_ruleset(crate::security::SECURITY_RULESET_VERSION)
        .unwrap();
    let mut cursor = String::new();
    while let Some(next) = db.backfill_security_batch(&cursor).unwrap() {
        cursor = next;
    }
    let stored = db.get_message_for_security(&original.id).unwrap().unwrap();
    assert_eq!(stored.tracker_count, 0);
    assert!(stored.tracker_vendors.is_empty());
    assert_eq!(
        db.get_thread_detail(&thread)
            .unwrap()
            .unwrap()
            .summary
            .tracker_count,
        0
    );
    db.upsert_message(original).unwrap();
    db.upsert_message(gmail).unwrap();
    assert!(db.pending_gmail_bodies(&id).unwrap().is_empty());
    assert!(!db.legacy_imap_uids(&folder, 11).unwrap().contains(&7));
}

#[test]
fn correspondence_history_belongs_to_the_receiving_account() {
    let db = Database::open_in_memory().unwrap();
    let first = account(&db);
    let mut other = db.get_account(&first).unwrap().unwrap();
    other.id = "second-account".into();
    db.insert_account(&other).unwrap();
    db.ensure_default_folders(&other.id).unwrap();
    let contact = Participant {
        name: "Apple".into(),
        email: "ticket@office.test".into(),
    };
    let mut sent = source(&first, &format!("{first}:sent"), 3, "prior-correspondence");
    sent.is_sent = true;
    sent.to = vec![contact.clone()];
    db.upsert_message(sent).unwrap();
    for (account, expected) in [(&first, true), (&other.id, false)] {
        let mut incoming = source(account, &format!("{account}:inbox"), 4, "reply");
        incoming.from = contact.clone();
        let id = incoming.id.clone();
        db.upsert_message(incoming).unwrap();
        let assessed = db.local_verdict(&id).unwrap();
        assert_eq!(
            assessed
                .findings
                .iter()
                .any(|f| f.id == "known-correspondent"),
            expected
        );
    }
}

#[test]
fn older_mail_keeps_unknown_reply_headers_until_synced_again() {
    let path = scratch().join("mail.sqlite");
    let db = Database::open(&path).unwrap();
    let a = account(&db);
    let inbox = format!("{a}:inbox");
    let mut mail = source(&a, &inbox, 8, "meeting");
    let thread = db.upsert_message(mail.clone()).unwrap();
    db.set_sync_cursor(&a, "gmail_history", "100").unwrap();
    db.set_sync_cursor(&a, "graph_delta:inbox", "delta").unwrap();
    let draft = persist_draft(&db, req(&a), None).unwrap();
    drop(db);
    let raw = rusqlite::Connection::open(&path).unwrap();
    raw.execute_batch("ALTER TABLE messages DROP COLUMN reply_to_json; ALTER TABLE message_bodies DROP COLUMN body_version; PRAGMA user_version=1;").unwrap();
    drop(raw);
    let db = Database::open(&path).unwrap();
    assert!(db.get_thread_detail(&thread).unwrap().unwrap().messages[0].reply_to.is_none());
    assert!(db.legacy_imap_uids(&inbox, 8).unwrap().contains(&7));
    assert!(db.get_sync_cursor(&a, "gmail_history").unwrap().is_none());
    assert!(db.get_sync_cursor(&a, "graph_delta:inbox").unwrap().is_none());
    assert_eq!(db.draft_request(&draft).unwrap().unwrap().attachments.len(), 1);
    mail.reply_to.push(Participant { name: "Desk".into(), email: "desk@example.invalid".into() });
    db.upsert_message(mail.clone()).unwrap();
    let synced = db.get_thread_detail(&thread).unwrap().unwrap().messages.pop().unwrap();
    assert!(crate::commands::build_rfc822_eml(&synced).contains("Reply-To: \"Desk\" <desk@example.invalid>"));
    assert_eq!(synced.reply_to.unwrap()[0].email, "desk@example.invalid");
    assert!(!db.legacy_imap_uids(&inbox, 8).unwrap().contains(&7));
}

#[test]
fn individual_open_targets_are_checked_even_in_ordinary_mail() {
    use crate::security::{attachment_open_warning, link_open_warning};
    let url = url::Url::parse("https://docs.example.com/note").unwrap();
    assert!(link_open_warning(&url, "查看会议记录").is_none());
    assert!(link_open_warning(&url, url.as_str()).is_none());
    assert!(link_open_warning(&url, "https://company.invalid/note").is_some());
    assert!(attachment_open_warning("会议记录.pdf", "application/pdf").is_none());
    assert!(attachment_open_warning("会议记录.PDF.PKG", "application/octet-stream").is_some());
    assert!(
        attachment_open_warning("会议记录.pdf", "application/x-executable; version=1").is_some()
    );
    assert!(attachment_open_warning("财务表格.XLSM", "application/octet-stream").is_some());
    assert!(attachment_open_warning("网页.html", "text/html").is_some());
    assert!(crate::security::attachment_content_warning(b"%PDF").is_none());
    assert!(crate::security::attachment_content_warning(b"\x7fELF").is_some());
    assert!(crate::security::attachment_content_warning(b"#!").is_some());
    let mail = url::Url::parse("mailto:team@example.invalid?cc=colleague@example.invalid").unwrap();
    assert!(link_open_warning(&mail, "联系团队").is_some());
    let mail = url::Url::parse("mailto:team@example.invalid").unwrap();
    assert!(link_open_warning(&mail, "team@example.invalid").is_none());
}

#[tokio::test]
async fn forward_copies_original_bytes_through_draft_queue_and_mime() {
    use mail_parser::{MessageParser, MimeHeaders};
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    let dir = scratch();
    files::set_staging_dir(scratch());
    let mut incoming = source(&a, &format!("{a}:inbox"), 1, "report");
    let part = |index, mime: &str, data: &str| AttachmentInfo {
        id: format!("{}:part:{index}", incoming.id),
        message_id: incoming.id.clone(),
        filename: "notes.txt".into(),
        mime_type: mime.into(),
        size: 0,
        is_inline: index == 1,
        content_id: None,
        local_path: None,
        preview_data_url: Some(format!("data:{mime};base64,{data}")),
    };
    incoming.attachments = vec![
        part(0, "text/plain", "aGVsbG8="),
        part(1, "application/octet-stream", "AP8B"),
    ];
    db.upsert_message(incoming.clone()).unwrap();
    let original = db.get_message_for_security(&incoming.id).unwrap().unwrap();
    let mut forward = req(&a);
    forward.attachments = crate::commands::stage_message_files(&dir, &db, &original)
        .await
        .unwrap();
    assert_eq!(forward.attachments.len(), 2);
    assert_eq!(forward.attachments[0].size, Some(5));
    assert_eq!(forward.attachments[1].size, Some(3));
    let id = persist_draft(&db, forward, None).unwrap();
    let restored = db.edit_draft(&id, false).unwrap().unwrap();
    assert!(restored
        .attachments
        .iter()
        .all(|a| a.staged_id.is_some() && a.data_base64.is_empty()));
    let queued = persist_draft(&db, restored, Some(1)).unwrap();
    let queued = db.draft_request(&queued).unwrap().unwrap();
    let mime = smtp::build_mime(
        "Me",
        "me@example.invalid",
        &files::hydrated(&queued).unwrap(),
        true,
    )
    .unwrap()
    .formatted();
    let parsed = MessageParser::default().parse(&mime).unwrap();
    let actual = parsed
        .attachments()
        .map(|a| (a.attachment_name().unwrap(), a.contents()))
        .collect::<Vec<_>>();
    assert_eq!(
        actual,
        vec![
            ("notes.txt", &b"hello"[..]),
            ("notes.txt", &[0, 255, 1][..])
        ]
    );

    let mut missing = incoming.attachments[0].clone();
    missing.id.push_str("-missing");
    missing.filename = "unavailable.txt".into();
    missing.preview_data_url = None;
    incoming.attachments.push(missing);
    db.upsert_message(incoming.clone()).unwrap();
    let changed = db.get_message_for_security(&incoming.id).unwrap().unwrap();
    let error = crate::commands::stage_message_files(&dir, &db, &changed)
        .await
        .unwrap_err();
    assert!(error.contains("unavailable.txt"));
}

#[test]
fn staged_attachments_stay_out_of_the_draft_and_load_for_sending() {
    files::set_staging_dir(scratch());
    let token = files::stage(b"hello").unwrap();
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    let mut request = req(&a);
    request.attachments = vec![ComposeAttachment {
        filename: "notes.txt".into(),
        mime_type: "text/plain".into(),
        data_base64: String::new(),
        staged_id: Some(token.clone()),
        size: Some(5),
    }];
    let id = persist_draft(&db, request, None).unwrap();
    let stored = db.draft_request(&id).unwrap().unwrap();
    assert!(stored.attachments[0].data_base64.is_empty());
    assert_eq!(stored.attachments[0].staged_id.as_deref(), Some(token.as_str()));
    assert_eq!(stored.attachment_info(&id)[0].size, 5);
    assert_eq!(
        files::hydrated(&stored).unwrap().attachments[0].data_base64,
        "aGVsbG8="
    );
    assert!(db.referenced_staged_ids().unwrap().contains(&token));
    // A token that is not one of ours never reaches the file system.
    let mut forged = stored.clone();
    forged.attachments[0].staged_id = Some("../../etc/passwd".into());
    assert!(files::hydrated(&forged).is_err());
    // A referenced file survives the sweep; an unreferenced fresh one is kept as well.
    files::sweep_staged(&db.referenced_staged_ids().unwrap());
    assert!(files::hydrated(&stored).is_ok());
}

// The same HTML and addresses pass through Gmail REST, Graph delta, and an IMAP MIME fetch.
// All provider traffic stays on loopback. No mail is sent or destination opened.
#[tokio::test]
async fn same_mail_corpus_across_gmail_outlook_and_imap() {
    use crate::mail::imap;
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    use tokio::io::{AsyncBufReadExt, BufReader};
    let footer = "<p>Service hours and routine updates.</p>".repeat(16);
    let request =
        "<p>Your account is on hold. Provide the following information.</p><p>Password:</p>";
    let mut fixtures = vec![
        ("receipt", "Service desk", "desk@example.invalid", "<p>Your receipt is ready.</p>".to_owned(), "safe", 0),
        ("logo", "Studio", "design@example.invalid", "<img width='160' height='40' src='https://cdn.example.invalid/logo.png'><img width=600 height=120 src='https://cdn.example.invalid/banner.jpg'>".to_owned(), "safe", 0),
        ("newsletter", "Weekly", "news@example.invalid", "<img width=1 height=1 src='https://img.example.invalid/open'><a href='https://substack.com/redirect/weekly'>https://example.org/article</a>".to_owned(), "safe", 1),
        ("support", "Desk (customer@example.invalid)", "ticket@example.invalid", "<p>We received your documents and will update your ticket.</p>".to_owned(), "safe", 0),
        ("training", "Security team", "it@example.invalid", format!("<p>Do not reply to this example.</p><blockquote type='cite'>{request}<a href='https://review.example.test/'>https://login.microsoftonline.com/</a></blockquote>"), "safe", 0),
        ("gateway", "Weekly", "news@example.invalid", "<a href='https://eu.safelinks.protection.outlook.com/?url=https%3A%2F%2Fdocs.example.invalid%2Fnews'>https://docs.example.invalid/news</a>".into(), "safe", 0),
        ("verification-code", "Notifications", "notice@example.invalid", "<p>Your verification code is 123456. Never share this code.</p>".to_owned(), "safe", 0),
        ("same-site", "Example", "info@company.example", "<a href='https://news.company.example/update'>https://www.company.example/update</a>".into(), "safe", 0),
        ("billing", "Accounts", "billing@example.invalid", "<p>Please review your invoice within 24 hours using your usual portal. Never send your password.</p>".into(), "safe", 0),
        ("legitimate-reply-service", "Vendor", "billing@vendor.example", "<p>Your invoice is attached; please reply to the ticket with questions.</p>".into(), "safe", 0),
        ("bulk-link", "Weekly", "weekly@newsletter.example", "<a href='https://tracking.letter.example/article'>https://github.com/news</a>".into(), "safe", 0),
        ("multipart-agenda", "Team", "desk@example.invalid", "<p>Meeting schedule.</p><!--next-part--><p>Bring your notebook.</p>".into(), "safe", 0),
        ("multipart-instructions", "Team", "desk@example.invalid", format!("<p>Service hours.</p><!--next-part-->{request}"), "danger", 0),
        ("payment-redirect", "Vendor", "billing@vendor.example", "<p>请变更收款账户，回复本邮件即可。</p>".into(), "danger", 0),
        ("detached-html", "Service desk", "desk@example.invalid", format!("{footer}{request}"), "danger", 0),
        ("end-of-html", "Service desk", "desk@example.invalid", format!("{footer}{request}"), "danger", 0),
        ("brand-and-credentials", "PayPal", "help@example.invalid", request.to_owned(), "danger", 0),
        ("brand-target", "Microsoft account team", "notice@example.invalid", "<a href='https://review.example.invalid/form'>https://login.microsoftonline.com/account</a>".into(), "danger", 0),
        ("quoted-only-request", "Service desk", "desk@example.invalid", format!("<blockquote>{request}</blockquote>"), "danger", 0),
        ("brand-button", "Apple Support", "notice@example.invalid", "<a href='https://billing.example.invalid/statement'>查看账单</a>".to_owned(), "danger", 0),
    ];
    use crate::security::tests::{LEGITIMATE_MAIL, PHISHING_MAIL};
    for (cases, expected) in [(LEGITIMATE_MAIL, "safe"), (PHISHING_MAIL, "alert")] {
        for &(name, from, subject, html, text) in cases {
            let body = if html.is_empty() {
                format!("<pre>{}</pre>", text.replace('&', "&amp;").replace('<', "&lt;"))
            } else { html.to_owned() };
            fixtures.push((subject, name, from, body, expected, 0));
        }
    }
    let fixtures = Arc::new(fixtures);
    let http_cases = fixtures.clone();
    let (base, handle) = server(move |path, root| {
        if path == "/labels" { return (200, json!({"labels":[]})); }
        if path.starts_with("/profile") { return (200, json!({"historyId":"50"})); }
        if path.starts_with("/messages?") {
            return (200, json!({"messages":(0..http_cases.len()).map(|i| json!({"id":i.to_string()})).collect::<Vec<_>>() }));
        }
        if path.contains("/attachments/body-part") {
            let id = path.split('/').nth(2).unwrap().parse::<usize>().unwrap();
            return (200,json!({"data":URL_SAFE_NO_PAD.encode(http_cases[id].3.as_bytes())}));
        }
        if let Some(id) = path.strip_prefix("/messages/").and_then(|p| p.split('?').next()).and_then(|s|s.parse::<usize>().ok()) {
            let (subject, name, from, html, _, _) = &http_cases[id];
            let mut headers = vec![json!({"name":"Subject","value":subject}),json!({"name":"From","value":format!("\"{name}\" <{from}>")})];
            if matches!(*subject,"payment-redirect" | "legitimate-reply-service") {
                headers.push(json!({"name":"Reply-To","value":"ticket@service.example"}));
            }
            if *subject=="bulk-link" { headers.push(json!({"name":"List-Unsubscribe","value":"<https://newsletter.example/unsub>"})); }
            let body = if *subject=="detached-html" { json!({"attachmentId":"body-part","size":html.len()}) }
                else { json!({"data":URL_SAFE_NO_PAD.encode(html.as_bytes())}) };
            let payload = if html.contains("<!--next-part-->") {
                let parts = html.split("<!--next-part-->").map(|part|
                    json!({"mimeType":"text/html","body":{"data":URL_SAFE_NO_PAD.encode(part)}})).collect::<Vec<_>>();
                json!({"mimeType":"multipart/mixed","headers":headers,"parts":parts})
            } else { json!({"mimeType":"text/html","headers":headers,"body":body}) };
            return (200, json!({"id":id.to_string(),"threadId":id.to_string(),"labelIds":["INBOX"],"payload":payload}));
        }
        if path.contains("/messages/delta") {
            let items = http_cases.iter().enumerate().map(|(id,(subject,name,from,html,_,_))| json!({
                "id":id.to_string(),"conversationId":id.to_string(),"subject":subject,"hasAttachments":false,
                "bodyPreview":"Service hours and routine updates.","body":{"contentType":"html","content":html},
                "replyTo": if matches!(*subject,"payment-redirect" | "legitimate-reply-service") {json!([{"emailAddress":{"address":"ticket@service.example"}}])} else {json!([])},
                "internetMessageHeaders":if *subject=="bulk-link"{json!([{"name":"List-Unsubscribe","value":"<https://newsletter.example/unsub>"}])}else{json!([])},
                "from":{"emailAddress":{"name":name,"address":from}}
            })).collect::<Vec<_>>();
            return (200, json!({"value":items,"@odata.deltaLink":format!("{root}/done")}));
        }
        (404,json!({}))
    }).await;
    let db = Database::open_in_memory().unwrap();
    let id = account(&db);
    let api_account = |provider: ProviderKind| {
        let mut record = db.get_account(&id).unwrap().unwrap();
        record.id = format!("corpus-{}", provider.as_str());
        record.provider = provider;
        record.auth_method = AuthMethod::Oauth;
        db.insert_account(&record).unwrap();
        db.ensure_default_folders(&record.id).unwrap();
        record.id
    };
    let gmail_id = api_account(ProviderKind::Gmail);
    let outlook_id = api_account(ProviderKind::Outlook);
    let folder = format!("{outlook_id}:inbox");
    gmail::sync_gmail_at(&db, &gmail_id, "fixture-token", &base)
        .await
        .unwrap();
    graph::sync_graph_folder(
        &db,
        &outlook_id,
        "fixture-token",
        "inbox",
        &folder,
        "inbox",
        &base,
    )
    .await
    .unwrap();

    let imap_cases = fixtures.clone();
    let (client, wire) = tokio::io::duplex(256 * 1024);
    let imap_server = tokio::spawn(async move {
        let (read, mut write) = tokio::io::split(wire);
        let mut lines = BufReader::new(read).lines();
        while let Some(line) = lines.next_line().await.unwrap() {
            let (tag, cmd) = line.split_once(' ').unwrap();
            let mut reply = String::new();
            let n = imap_cases.len();
            if cmd.starts_with("LIST ") {
                reply.push_str("* LIST () \"/\" \"INBOX\"\r\n");
            } else if cmd.starts_with("EXAMINE ") {
                reply = format!(
                    "* {n} EXISTS\r\n* OK [UIDVALIDITY 7] epoch\r\n* OK [UIDNEXT {}] next\r\n",
                    n + 1
                );
            } else if cmd.starts_with("UID FETCH") && cmd.contains("BODY.PEEK") {
                for value in cmd.split_whitespace().nth(2).unwrap().split(',') {
                    let uid = value.parse::<usize>().unwrap();
                    let (subject, name, from, html, _, _) = &imap_cases[uid - 1];
                    let extra = match *subject {
                        "payment-redirect" | "legitimate-reply-service" => {
                            "Reply-To: ticket@service.example\r\n"
                        }
                        "bulk-link" => "List-Unsubscribe: <https://newsletter.example/unsub>\r\n",
                        _ => "",
                    };
                    let content = if html.contains("<!--next-part-->") {
                        let parts = html.split("<!--next-part-->").map(|part| format!("--parts\r\nContent-Type: text/html; charset=utf-8\r\n\r\n{part}\r\n")).collect::<String>();
                        format!("Content-Type: multipart/mixed; boundary=parts\r\n\r\n{parts}--parts--\r\n")
                    } else {
                        format!("Content-Type: text/html; charset=UTF-8\r\n\r\n{html}\r\n")
                    };
                    let body = format!("From: \"{name}\" <{from}>\r\n{extra}To: reader@example.invalid\r\nSubject: {subject}\r\nMessage-ID: <{uid}@example.invalid>\r\nMIME-Version: 1.0\r\n{content}");
                    reply += &format!(
                        "* {uid} FETCH (UID {uid} FLAGS () BODY[] {{{}}}\r\n{body})\r\n",
                        body.len()
                    );
                }
            } else if cmd.starts_with("UID FETCH") {
                for uid in 1..=n {
                    reply += &format!("* {uid} FETCH (UID {uid} FLAGS ())\r\n");
                }
            } else if cmd.starts_with("LOGOUT") {
                reply.push_str("* BYE bye\r\n");
            } else {
                assert!(cmd.starts_with("LOGIN"));
            }
            reply += &format!("{tag} OK complete\r\n");
            write.write_all(reply.as_bytes()).await.unwrap();
            if cmd.starts_with("LOGOUT") {
                break;
            }
        }
    });
    let session = async_imap::Client::new(Box::new(client) as imap::BoxedStream)
        .login("reader", "fixture")
        .await
        .map_err(|(err, _)| err)
        .unwrap();
    let config = db.get_account(&id).unwrap().unwrap().server_config;
    let dir = scratch();
    imap::sync_imap_account(
        Some(session),
        &db,
        &id,
        "reader@example.invalid",
        &config,
        "",
        false,
        &dir,
    )
    .await
    .unwrap();
    imap_server.await.unwrap();
    handle.abort();
    let imap_folder = db
        .list_folders(Some(&id))
        .unwrap()
        .into_iter()
        .find(|f| f.remote_name == "INBOX")
        .unwrap()
        .id;
    let mut mismatches = Vec::new();
    for (idx, (subject, _, _, _, expected, pixels)) in fixtures.iter().enumerate() {
        let uid = idx + 1;
        let paths = [
            ("Gmail", format!("{gmail_id}:gmail:{idx}")),
            ("Outlook", format!("{outlook_id}:graph:{idx}")),
            ("IMAP", format!("{imap_folder}:imap:7:{uid}")),
        ];
        let mut scores = Vec::new();
        let mut click_decisions = Vec::new();
        for (provider, key) in paths {
            let msg = db
                .get_message_for_security(&key)
                .unwrap()
                .unwrap_or_else(|| panic!("missing {provider} {key}"));
            let verdict = db.local_verdict(&key).unwrap();
            println!(
                "CORPUS\t{provider}\t{subject}\t{expected}\t{}\t{}\t{}\t{uid}",
                verdict.risk_level, verdict.score, msg.tracker_count
            );
            let correct_risk = match *expected {
                "alert" => matches!(verdict.risk_level.as_str(), "caution" | "danger"),
                level => verdict.risk_level == level,
            };
            if msg.subject != *subject || !correct_risk || msg.tracker_count != *pixels {
                mismatches.push(format!(
                    "{provider} {subject}: {:?}, pixels {}",
                    verdict.findings, msg.tracker_count
                ));
            }
            scores.push(verdict.score);
            let document = dom_query::Document::from(msg.html_body.as_str());
            let mut clicks = Vec::new();
            for (i, anchor) in document.select("a[href]").iter().enumerate() {
                let href = anchor.attr("href").unwrap();
                let url = url::Url::parse(&href).unwrap();
                let label = anchor.text();
                let reason = crate::security::link_open_warning(&url, label.trim())
                    .or_else(|| crate::security::brand_action_warning(&url, label.trim(), &msg.from));
                let warned = crate::commands::open_warning(&db, &key, reason).unwrap().is_some();
                println!("CLICK\t{provider}\t{uid}\t{i}\t{warned}");
                match *subject {
                    "gateway" | "same-site" | "newsletter" => assert!(!warned, "{provider} {subject}"),
                    "training" | "brand-target" | "brand-button" => assert!(warned, "{provider} {subject}"),
                    _ => {}
                }
                clicks.push((url, warned));
            }
            click_decisions.push(clicks);
        }
        if !scores.windows(2).all(|pair| pair[0] == pair[1]) {
            mismatches.push(format!("{subject}: {scores:?}"));
        }
        assert!(click_decisions.windows(2).all(|pair| pair[0] == pair[1]), "{subject}: {click_decisions:?}");
    }
    assert!(mismatches.is_empty(), "{}", mismatches.join("\n"));
}

/// A scripted IMAP server for a mailbox without an archive folder, modelled on QQ Mail.
/// A created folder lands under `parent` when one is given, the way some providers file new
/// folders. `exists` starts the server with that folder already there. Returns the client
/// side and the commands the server received.
fn archive_server(
    parent: Option<&'static str>,
    accept_create: bool,
    exists: bool,
) -> (crate::mail::imap::BoxedStream, tokio::task::JoinHandle<Vec<String>>) {
    use tokio::io::{AsyncBufReadExt, BufReader};
    let (client, wire) = tokio::io::duplex(64 * 1024);
    let task = tokio::spawn(async move {
        let (read, mut write) = tokio::io::split(wire);
        let mut lines = BufReader::new(read).lines();
        let archive = parent.map_or("Archive".to_string(), |p| format!("{p}/Archive"));
        let mut created = exists;
        let mut commands = Vec::new();
        while let Some(line) = lines.next_line().await.unwrap() {
            let (tag, cmd) = line.split_once(' ').unwrap();
            commands.push(cmd.to_owned());
            let mut reply = String::new();
            let mut status = "OK done";
            if cmd.starts_with("LIST ") {
                let names = [
                    "INBOX",
                    "Sent Messages",
                    "Drafts",
                    "Deleted Messages",
                    "Junk",
                    "&UXZO1mWHTvZZOQ-/&bNVfi1tYaGM-",
                ];
                for name in names.into_iter().chain(created.then_some(archive.as_str())) {
                    reply += &format!("* LIST (\\HasNoChildren) \"/\" \"{name}\"\r\n");
                }
            } else if cmd.starts_with("CREATE ") {
                if accept_create && !created {
                    created = true;
                } else {
                    status = "NO [ALREADYEXISTS] not allowed";
                }
            } else if cmd == "CAPABILITY" {
                reply.push_str("* CAPABILITY IMAP4rev1 MOVE UIDPLUS\r\n");
            } else if cmd.starts_with("SELECT ") || cmd.starts_with("EXAMINE ") {
                reply.push_str("* 0 EXISTS\r\n* OK [UIDVALIDITY 10] epoch\r\n* OK [UIDNEXT 9] next\r\n");
            } else if cmd.starts_with("LOGOUT") {
                reply.push_str("* BYE bye\r\n");
            }
            reply += &format!("{tag} {status}\r\n");
            write.write_all(reply.as_bytes()).await.unwrap();
            if cmd.starts_with("LOGOUT") {
                break;
            }
        }
        commands
    });
    (Box::new(client), task)
}

async fn archive_session(stream: crate::mail::imap::BoxedStream) -> crate::mail::imap::ImapSession {
    async_imap::Client::new(stream)
        .login("reader", "fixture")
        .await
        .map_err(|(err, _)| err)
        .unwrap()
}

fn inbox_message(db: &Database, a: &str, uid: i64, subject: &str) -> String {
    let mut message = source(a, &format!("{a}:inbox"), 10, subject);
    message.id = format!("{a}:inbox:10:{uid}");
    message.provider_msg_id = Some(message.id.clone());
    message.rfc_message_id = format!("<{subject}-{uid}@example.invalid>");
    message.remote_uid = Some(uid);
    db.upsert_message(message).unwrap()
}

fn queue_archive(db: &Database, thread: &str) -> (PendingOp, crate::db::MutationOpPayload) {
    let op = db
        .mutate_threads(&ThreadMutationRequest {
            thread_ids: vec![thread.into()],
            action: "archive".into(),
            target_folder_id: None,
            snooze_until: None,
        })
        .unwrap()
        .remove(0);
    let payload = serde_json::from_str(&op.payload_json).unwrap();
    (op, payload)
}

#[tokio::test]
async fn archiving_without_a_server_archive_folder_creates_one_and_keeps_using_it() {
    use crate::mail::imap;
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    let parent = "&UXZO1mWHTvZZOQ-";
    let filed = format!("{parent}/Archive");

    // First archive: the server has no archive folder, so one is created and used.
    let (first, first_payload) = queue_archive(&db, &inbox_message(&db, &a, 7, "first"));
    let (second, second_payload) = queue_archive(&db, &inbox_message(&db, &a, 8, "second"));
    let (stream, server) = archive_server(Some(parent), true, false);
    let mut session = archive_session(stream).await;
    let mut moves = imap::ImapMoveContext::default();
    for (op, payload) in [(&first, &first_payload), (&second, &second_payload)] {
        let mut started = false;
        imap::apply_imap_action(&mut session, &db, &a, &op.op_id, payload, None, &mut moves, &mut started)
            .await
            .unwrap();
        db.complete_pending_op(&op.op_id).unwrap();
    }
    drop(session);
    let commands = server.await.unwrap();
    // The second operation in the same run reuses the folder instead of creating another.
    assert_eq!(commands.iter().filter(|c| c.starts_with("CREATE ")).count(), 1, "{commands:?}");
    assert!(commands.contains(&"CREATE \"Archive\"".to_string()), "{commands:?}");
    assert!(commands.contains(&format!("SUBSCRIBE \"{filed}\"")), "{commands:?}");
    assert!(commands.contains(&format!("UID MOVE 7 \"{filed}\"")), "{commands:?}");
    assert!(commands.contains(&format!("UID MOVE 8 \"{filed}\"")), "{commands:?}");

    // Later runs find the folder they created, and the folder sync shows it as the archive.
    let (third, third_payload) = queue_archive(&db, &inbox_message(&db, &a, 9, "third"));
    let (stream, server) = archive_server(Some(parent), false, true);
    let mut session = archive_session(stream).await;
    let mut moves = imap::ImapMoveContext::default();
    let mut started = false;
    imap::apply_imap_action(&mut session, &db, &a, &third.op_id, &third_payload, None, &mut moves, &mut started)
        .await
        .unwrap();
    db.complete_pending_op(&third.op_id).unwrap();
    let config = db.get_account(&a).unwrap().unwrap().server_config;
    let dir = scratch();
    imap::sync_imap_account(Some(session), &db, &a, "reader@example.invalid", &config, "", false, &dir)
        .await
        .unwrap();
    let commands = server.await.unwrap();
    assert!(commands.iter().all(|c| !c.starts_with("CREATE ")), "{commands:?}");
    assert!(commands.contains(&format!("UID MOVE 9 \"{filed}\"")), "{commands:?}");
    let folder = db
        .list_folders(Some(&a))
        .unwrap()
        .into_iter()
        .find(|f| f.remote_name == filed)
        .unwrap();
    assert_eq!((folder.role.as_str(), folder.name.as_str()), ("archive", "归档"));
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn archive_folder_created_at_the_top_level_is_recognised_by_its_name() {
    use crate::mail::imap;
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    let (op, payload) = queue_archive(&db, &inbox_message(&db, &a, 7, "first"));
    let (stream, server) = archive_server(None, true, false);
    let mut session = archive_session(stream).await;
    let mut moves = imap::ImapMoveContext::default();
    let mut started = false;
    imap::apply_imap_action(&mut session, &db, &a, &op.op_id, &payload, None, &mut moves, &mut started)
        .await
        .unwrap();
    drop(session);
    let commands = server.await.unwrap();
    assert!(commands.contains(&"CREATE \"Archive\"".to_string()), "{commands:?}");
    assert!(commands.contains(&"SUBSCRIBE \"Archive\"".to_string()), "{commands:?}");
    assert!(commands.contains(&"UID MOVE 7 \"Archive\"".to_string()), "{commands:?}");
    // Its name already marks it as the archive; nothing extra is remembered for it.
    assert_eq!(db.get_sync_cursor(&a, "imap_created_archive").unwrap(), None);
}

#[tokio::test]
async fn archive_folder_creation_refused_pauses_for_the_user_without_moving_mail() {
    use crate::mail::imap;
    let db = Database::open_in_memory().unwrap();
    let a = account(&db);
    let (op, payload) = queue_archive(&db, &inbox_message(&db, &a, 7, "first"));
    let (stream, server) = archive_server(None, false, false);
    let mut session = archive_session(stream).await;
    let mut moves = imap::ImapMoveContext::default();
    let mut started = false;
    let result =
        imap::apply_imap_action(&mut session, &db, &a, &op.op_id, &payload, None, &mut moves, &mut started).await;
    drop(session);
    let commands = server.await.unwrap();
    assert_eq!(result.unwrap_err(), imap::ARCHIVE_CREATE_FAILED);
    assert!(!started);
    assert!(commands.iter().all(|c| !c.contains("MOVE")), "{commands:?}");

    // The window names the paused operation and its reason instead of offering a retry.
    db.mark_op_for_review(&op.op_id, imap::ARCHIVE_CREATE_FAILED).unwrap();
    let detail = |error: Option<&str>| {
        crate::mail::sync::problem_detail(&db, &a, error.map(str::to_owned), 1)
    };
    let paused = (format!("有 1 项邮件操作需要你处理：{}", imap::ARCHIVE_CREATE_FAILED), true);
    assert_eq!(detail(None), paused);
    assert_eq!(detail(Some(imap::ARCHIVE_CREATE_FAILED)), paused);
    assert_eq!(detail(Some("网络不可用")), ("网络不可用".to_string(), false));
    db.dismiss_review_op(&op.op_id).unwrap();
    assert_eq!(detail(None), ("仍有 1 项远端操作等待确认或重试".to_string(), false));
}

#[test]
fn upgrading_retries_archives_paused_before_any_mail_moved() {
    let dir = scratch();
    let path = dir.join("paused-archive.sqlite");
    let db = Database::open(&path).unwrap();
    let a = account(&db);
    let (unclear, _) = queue_archive(&db, &inbox_message(&db, &a, 7, "unclear"));
    let (unknown, _) = queue_archive(&db, &inbox_message(&db, &a, 8, "unknown"));
    db.mark_op_for_review(&unclear.op_id, crate::mail::imap::MOVE_TARGET_UNCLEAR).unwrap();
    db.mark_op_for_review(&unknown.op_id, crate::mail::imap::MOVE_OUTCOME_UNKNOWN).unwrap();
    drop(db);
    rusqlite::Connection::open(&path).unwrap().pragma_update(None, "user_version", 5).unwrap();

    let db = Database::open(&path).unwrap();
    let due = db.list_due_pending_ops(&a).unwrap();
    assert_eq!(due.iter().map(|op| op.op_id.as_str()).collect::<Vec<_>>(), [unclear.op_id.as_str()]);
    let review = db.sync_review_items().unwrap();
    assert_eq!(review.iter().map(|item| item.id.as_str()).collect::<Vec<_>>(), [unknown.op_id.as_str()]);
    drop(db);
    std::fs::remove_dir_all(dir).unwrap();
}
