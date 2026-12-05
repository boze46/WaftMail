use crate::models::{ComposeRequest, SendOutcome, SendResponse, ServerConfig};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use lettre::message::{header, Attachment, Mailbox, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::extension::ClientId;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};

pub fn build_rfc5322_message(
    from_name: &str,
    from_email: &str,
    req: &ComposeRequest,
) -> Result<Message, String> {
    build_mime(from_name, from_email, req, false)
}

// Gmail needs Bcc in its API request; the private IMAP copy keeps it for the sender.
pub(crate) fn build_mime(
    from_name: &str,
    from_email: &str,
    req: &ComposeRequest,
    keep_bcc: bool,
) -> Result<Message, String> {
    let from_mbox: Mailbox = match format!("{from_name} <{from_email}>").parse() {
        Ok(m) => m,
        Err(_) => from_email
            .parse()
            .map_err(|e| format!("发件人地址格式错误: {e}"))?,
    };

    let mut builder = Message::builder().from(from_mbox).subject(&req.subject);

    if keep_bcc {
        builder = builder.keep_bcc();
    }
    for addr in &req.to {
        let mb = addr
            .trim()
            .parse::<Mailbox>()
            .map_err(|_| format!("收件地址格式错误: {addr}"))?;
        builder = builder.to(mb);
    }
    for addr in &req.cc {
        let mb = addr
            .trim()
            .parse::<Mailbox>()
            .map_err(|_| format!("收件地址格式错误: {addr}"))?;
        builder = builder.cc(mb);
    }
    for addr in &req.bcc {
        let mb = addr
            .trim()
            .parse::<Mailbox>()
            .map_err(|_| format!("收件地址格式错误: {addr}"))?;
        builder = builder.bcc(mb);
    }
    if let Some(ref reply_to) = req.in_reply_to {
        if !reply_to.is_empty() {
            builder = builder.in_reply_to(reply_to.clone());
        }
    }
    if let Some(ref refs) = req.references {
        if !refs.is_empty() {
            builder = builder.references(refs.clone());
        }
    }

    let alt_part = MultiPart::alternative()
        .singlepart(SinglePart::plain(req.text_body.clone()))
        .singlepart(SinglePart::html(req.html_body.clone()));

    let email_msg = if req.attachments.is_empty() {
        builder.multipart(alt_part)
    } else {
        let mut mixed = MultiPart::mixed().multipart(alt_part);
        for att in &req.attachments {
            let bytes = BASE64
                .decode(&att.data_base64)
                .map_err(|_| format!("无法读取附件 {}", att.filename))?;
            let ct = att
                .mime_type
                .parse()
                .map_err(|_| format!("附件类型无效: {}", att.filename))?;
            mixed = mixed.singlepart(Attachment::new(att.filename.clone()).body(bytes, ct));
        }
        builder.multipart(mixed)
    };

    email_msg.map_err(|e| format!("构建邮件 MIME 失败: {e}"))
}

pub async fn test_smtp_connection(
    cfg: &ServerConfig,
    email: &str,
    password: &str,
) -> Result<String, String> {
    if cfg.smtp_host.trim().is_empty() {
        return Err("缺少 SMTP 主机地址".into());
    }
    let creds = Credentials::new(email.to_string(), password.to_string());
    let mailer_res = if cfg.smtp_tls == "starttls" || cfg.smtp_port == 587 {
        AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&cfg.smtp_host)
    } else {
        AsyncSmtpTransport::<Tokio1Executor>::relay(&cfg.smtp_host)
    };
    let mailer: AsyncSmtpTransport<Tokio1Executor> = mailer_res
        .map_err(|e| format!("创建 SMTP 连接失败: {e}"))?
        .port(cfg.smtp_port)
        .credentials(creds)
        .hello_name(ClientId::Domain("[127.0.0.1]".into()))
        .timeout(Some(std::time::Duration::from_secs(12)))
        .build();

    match mailer.test_connection().await {
        Ok(true) => Ok(format!("SMTP {}:{} 握手与认证正常", cfg.smtp_host, cfg.smtp_port)),
        Ok(false) => Err("SMTP NOOP 测试未通过".into()),
        Err(e) => Err(super::tls::connection_error("SMTP", "验证失败", &e)),
    }
}

pub(crate) fn identify_message(message: &mut Message, rfc_id: &str, timestamp_ms: i64) {
    let headers = message.headers_mut();
    headers.set(header::MessageId::from(rfc_id.to_owned()));
    if let Some(date) = chrono::DateTime::from_timestamp_millis(timestamp_ms) {
        headers.set(header::Date::from(std::time::SystemTime::from(date)));
    }
}

pub async fn send_via_smtp(
    cfg: &ServerConfig,
    from_name: &str,
    from_email: &str,
    password_or_token: &str,
    req: &ComposeRequest,
    identity: Option<(&str, i64)>,
) -> SendResponse {
    let mut message = match build_rfc5322_message(from_name, from_email, req) {
        Ok(m) => m,
        Err(detail) => {
            return SendResponse {
                outcome: SendOutcome::Failed,
                message_id: None,
                detail,
            }
        }
    };

    if let Some((rfc_id, date)) = identity {
        identify_message(&mut message, rfc_id, date);
    }

    let creds = Credentials::new(from_email.to_string(), password_or_token.to_string());
    let mailer_res = if cfg.smtp_tls == "starttls" || cfg.smtp_port == 587 {
        AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&cfg.smtp_host)
    } else {
        AsyncSmtpTransport::<Tokio1Executor>::relay(&cfg.smtp_host)
    };

    let mailer = match mailer_res {
        Ok(b) => b
            .port(cfg.smtp_port)
            .credentials(creds)
            .hello_name(ClientId::Domain("[127.0.0.1]".into()))
            .timeout(Some(std::time::Duration::from_secs(25)))
            .build(),
        Err(e) => {
            return SendResponse {
                outcome: SendOutcome::Failed,
                message_id: None,
                detail: format!("创建 SMTP 连接失败: {e}"),
            }
        }
    };

    deliver_smtp(&mailer, message).await
}

pub(crate) async fn deliver_smtp(
    mailer: &AsyncSmtpTransport<Tokio1Executor>,
    message: Message,
) -> SendResponse {
    match mailer.send(message).await {
        Ok(resp) => SendResponse {
            outcome: SendOutcome::Sent,
            message_id: None,
            detail: format!("已投递 (SMTP {})", resp.code()),
        },
        Err(e) => {
            let err_str = e.to_string();
            let certificate_error = super::tls::certificate_message("SMTP", &e);
            // Connection drop / timeout after DATA is treated as Uncertain — never blindly resend
            if certificate_error.is_none()
                && (err_str.contains("timed out")
                    || err_str.contains("connection reset")
                    || err_str.contains("unexpected EOF")
                    || err_str.contains("broken pipe"))
            {
                SendResponse {
                    outcome: SendOutcome::Uncertain,
                    message_id: None,
                    detail: "投递确认超时，请先检查「已发送」确认是否已发出，避免重复发送。".into(),
                }
            } else {
                SendResponse {
                    outcome: SendOutcome::Failed,
                    message_id: None,
                    detail: certificate_error.unwrap_or_else(|| format!("SMTP 发送失败: {err_str}")),
                }
            }
        }
    }
}
