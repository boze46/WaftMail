use crate::db::UpsertMessageInput;
use crate::models::{AttachmentInfo, Participant};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use mail_parser::{Addr, Message, MimeHeaders};
use std::path::Path;

pub(super) fn incoming_message(
    parsed: &Message<'_>,
    msg_id: String,
    account_id: &str,
    folder_id: &str,
    attachments_dir: &Path,
    attachment_limit: usize,
    fallback_date: Option<i64>,
) -> Result<UpsertMessageInput, String> {
    let date = parsed
        .date()
        .map(|date| date.to_timestamp() * 1000)
        .or(fallback_date)
        .unwrap_or_else(|| chrono::Utc::now().timestamp_millis());

    let rfc_message_id = parsed
        .message_id()
        .map(|s| format!("<{s}>"))
        .unwrap_or_else(|| format!("<{msg_id}@waftmail.local>"));
    let in_reply_to = addr_or_header_str(parsed.in_reply_to());
    let references_header = addr_or_header_str(parsed.references());

    let html_body = (0..parsed.html_body_count())
        .filter_map(|i| parsed.body_html(i))
        .collect::<Vec<_>>()
        .join("\n");
    let text_body = (0..parsed.text_body_count())
        .filter_map(|i| parsed.body_text(i))
        .collect::<Vec<_>>()
        .join("\n");
    let snippet = build_snippet(&text_body, &html_body);

    let html_final = if html_body.is_empty() && !text_body.is_empty() {
        format!(
            "<pre style=\"white-space:pre-wrap;font-family:-apple-system,sans-serif;\">{}</pre>",
            html_escape(&text_body)
        )
    } else {
        html_body
    };

    let list_unsub = parsed
        .header_raw("List-Unsubscribe")
        .map(|s| s.trim().to_string());
    let list_unsub_post = parsed
        .header_raw("List-Unsubscribe-Post")
        .map(|s| s.trim().to_string());

    let mut attachments = Vec::new();
    for (idx, part) in parsed.attachments().enumerate() {
        let filename = part
            .attachment_name()
            .unwrap_or("attachment.bin")
            .to_string();
        let mime_type = part
            .content_type()
            .map(|ct| format!("{}/{}", ct.ctype(), ct.subtype().unwrap_or("octet-stream")))
            .unwrap_or_else(|| "application/octet-stream".into());
        let data = part.contents();
        let preview_data_url = if mime_type.starts_with("image/") && data.len() <= 512_000 {
            Some(format!("data:{mime_type};base64,{}", BASE64.encode(data)))
        } else {
            None
        };
        let att_id = format!("{msg_id}:att:{idx}");
        let local_path = if data.len() <= attachment_limit {
            let dir = attachments_dir
                .join(super::files::cache_key(account_id))
                .join(super::files::cache_key(&msg_id));
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let dest = dir.join(format!("{idx}_{}", super::files::filename(&filename)));
            if !dest.is_file() {
                let tmp = dir.join(format!(".{}", uuid::Uuid::new_v4()));
                std::fs::write(&tmp, data)
                    .and_then(|_| std::fs::rename(&tmp, &dest))
                    .map_err(|e| {
                        let _ = std::fs::remove_file(&tmp);
                        e.to_string()
                    })?;
            }
            Some(dest.to_string_lossy().into_owned())
        } else {
            None
        };
        attachments.push(AttachmentInfo {
            id: att_id,
            message_id: msg_id.clone(),
            filename,
            mime_type,
            size: data.len() as i64,
            is_inline: part.content_id().is_some(),
            content_id: part.content_id().map(|s| s.to_string()),
            local_path,
            preview_data_url,
        });
    }

    Ok(UpsertMessageInput {
        id: msg_id,
        account_id: account_id.to_string(),
        folder_id: folder_id.to_string(),
        remote_uid: None,
        uid_validity: None,
        provider_msg_id: None,
        provider_thread_id: None,
        rfc_message_id,
        reply_to: collect_participants(parsed.reply_to()),
        in_reply_to,
        references_header,
        subject: parsed.subject().unwrap_or("(无主题)").to_string(),
        snippet,
        from: first_participant(parsed.from()),
        to: collect_participants(parsed.to()),
        cc: collect_participants(parsed.cc()),
        bcc: collect_participants(parsed.bcc()),
        date,
        is_unread: true,
        is_starred: false,
        is_draft: false,
        is_sent: false,
        is_trash: false,
        is_spam: false,
        in_inbox: true,
        html_body: html_final,
        text_body,
        list_unsubscribe: list_unsub,
        list_unsubscribe_post: list_unsub_post,
        labels: vec![],
        attachments,
        local_state: None,
    })
}

fn first_participant(addrs: Option<&mail_parser::Address<'_>>) -> Participant {
    if let Some(a) = addrs {
        if let Some(first) = a.first() {
            return addr_to_participant(first);
        }
    }
    Participant {
        name: "未知发件人".into(),
        email: String::new(),
    }
}

pub(super) fn collect_participants(addrs: Option<&mail_parser::Address<'_>>) -> Vec<Participant> {
    let Some(a) = addrs else { return vec![] };
    a.iter().map(addr_to_participant).collect()
}

fn addr_to_participant(addr: &Addr<'_>) -> Participant {
    let email = addr.address().unwrap_or("").to_string();
    let name = addr
        .name()
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| email.clone());
    Participant { name, email }
}

fn addr_or_header_str(val: &mail_parser::HeaderValue<'_>) -> String {
    match val {
        mail_parser::HeaderValue::Text(s) => s.to_string(),
        mail_parser::HeaderValue::TextList(list) => list
            .iter()
            .map(|s| format!("<{s}>"))
            .collect::<Vec<_>>()
            .join(" "),
        _ => String::new(),
    }
}

fn build_snippet(text: &str, html: &str) -> String {
    let source = if !text.trim().is_empty() {
        text.to_string()
    } else {
        let mut out = String::new();
        let mut in_tag = false;
        for c in html.chars() {
            match c {
                '<' => in_tag = true,
                '>' => {
                    in_tag = false;
                    out.push(' ');
                }
                _ if !in_tag => out.push(c),
                _ => {}
            }
        }
        out
    };
    let normalized = source.split_whitespace().collect::<Vec<_>>().join(" ");
    let clipped: String = normalized.chars().take(160).collect();
    if clipped.is_empty() {
        "(无正文)".into()
    } else {
        clipped
    }
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}
