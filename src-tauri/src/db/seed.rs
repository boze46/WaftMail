use crate::db::{Database, UpsertMessageInput};
use crate::models::{
    Account, AttachmentInfo, AuthMethod, Participant, ProviderKind, ServerConfig,
};
use crate::providers::presets::capabilities_for;
use chrono::Utc;
use std::collections::BTreeMap;

pub(super) const DEMO_ACCOUNT_ID: &str = "demo-waftmail";

pub fn populate_demo(db: &Database) -> Result<(), String> {
    let now = Utc::now().timestamp_millis();
    let day = 86_400_000_i64;

    let account_id = DEMO_ACCOUNT_ID.to_string();
    let account = Account {
        id: account_id.clone(),
        email: "alex@waft.example".into(),
        display_name: "Alex Chen".into(),
        provider: ProviderKind::Demo,
        auth_method: AuthMethod::Demo,
        color: "#0090FF".into(),
        signature: "Best,\nAlex Chen · Waft Design".into(),
        server_config: ServerConfig::default(),
        capabilities: capabilities_for(&ProviderKind::Demo),
        needs_reauth: false,
        last_synced_at: Some(now),
        unread_count: 0,
        created_at: now - 30 * day,
    };

    db.insert_account(&account)?;
    db.ensure_default_folders(&account_id)?;
    for message in sample_messages(now) {
        db.upsert_message(message)?;
    }
    db.mutate_threads(&crate::models::ThreadMutationRequest {
        thread_ids: vec![format!("{account_id}:th:th-arch-1")],
        action: "archive".into(),
        target_folder_id: None,
        snooze_until: None,
    })?;
    Ok(())
}

pub(super) fn sample_contact_counts() -> BTreeMap<String, (i64, i64)> {
    let mut counts = BTreeMap::<_, (i64, i64)>::new();
    for message in sample_messages(0) {
        if message.is_sent {
            for recipient in message.to {
                counts.entry(recipient.email.to_lowercase()).or_default().0 += 1;
            }
        } else {
            counts.entry(message.from.email.to_lowercase()).or_default().1 += 1;
        }
    }
    counts
}

fn sample_messages(now: i64) -> Vec<UpsertMessageInput> {
    let hour = 3_600_000_i64;
    let day = 86_400_000_i64;
    let account_id = DEMO_ACCOUNT_ID.to_string();
    let inbox_id = format!("{account_id}:inbox");
    let sent_id = format!("{account_id}:sent");
    let archive_id = format!("{account_id}:archive");
    let drafts_id = format!("{account_id}:drafts");

    vec![
        // 1. OTP Email (English + Chinese code banner showcase)
        UpsertMessageInput {
            id: "demo-msg-otp".into(),
            account_id: account_id.clone(),
            folder_id: inbox_id.clone(),
            remote_uid: Some(1001),
            uid_validity: Some(1),
            provider_msg_id: Some("demo-1001".into()),
            provider_thread_id: Some("th-otp".into()),
            rfc_message_id: "<otp-849201@auth.linear.app>".into(),
            in_reply_to: String::new(),
            reply_to: Vec::new(),
            references_header: String::new(),
            subject: "Linear 登录验证码：849201".into(),
            snippet: "您的一次性登录验证码是 849201，请在 10 分钟内完成验证。".into(),
            from: Participant {
                name: "Linear Security".into(),
                email: "security@linear.app".into(),
            },
            to: vec![Participant {
                name: "Alex Chen".into(),
                email: "alex@waft.example".into(),
            }],
            cc: vec![],
            bcc: vec![],
            date: now - 14 * 60_000,
            is_unread: true,
            is_starred: false,
            is_draft: false,
            is_sent: false,
            is_trash: false,
            is_spam: false,
            in_inbox: true,
            html_body: r#"<div style="font-family:-apple-system,sans-serif;max-width:520px;padding:16px 0;color:#1f2937;">
                <p style="font-size:15px;margin:0 0 12px;">你好 Alex，</p>
                <p style="font-size:14px;color:#4b5563;line-height:1.6;">您正在尝试从 macOS 桌面客户端登录 Linear 工作区，请使用下方一次性验证码（10 分钟内有效）：</p>
                <div style="margin:20px 0;padding:18px 24px;border-radius:12px;background:#f3f4f6;text-align:center;font-family:ui-monospace,SFMono-Regular,monospace;font-size:28px;font-weight:700;letter-spacing:6px;color:#111827;">849201</div>
                <p style="font-size:12px;color:#9ca3af;">如果这不是您的操作，请忽略此邮件并检查账号安全设置。</p>
            </div>"#.into(),
            text_body: "您的一次性登录验证码为 849201，请在 10 分钟内完成验证。".into(),
            list_unsubscribe: None,
            list_unsubscribe_post: None,
            labels: vec!["安全".into()],
            attachments: vec![],
            local_state: None,
        },
        // 2. Multi-message Thread (message 1 of 3) — Q4 产品路线图与设计走查
        UpsertMessageInput {
            id: "demo-msg-roadmap-1".into(),
            account_id: account_id.clone(),
            folder_id: inbox_id.clone(),
            remote_uid: Some(1002),
            uid_validity: Some(1),
            provider_msg_id: Some("demo-1002".into()),
            provider_thread_id: Some("th-roadmap".into()),
            rfc_message_id: "<roadmap-1@waft.example>".into(),
            in_reply_to: String::new(),
            reply_to: Vec::new(),
            references_header: String::new(),
            subject: "Q4 产品路线图与设计走查 — Waft 2.0 动效与排版规范".into(),
            snippet: "附上最新的三栏自适应宽度规范和 Flow 待读流原型，请查收并确认邮件列表行高。".into(),
            from: Participant {
                name: "林知夏".into(),
                email: "zhixia@studio-aura.design".into(),
            },
            to: vec![Participant {
                name: "Alex Chen".into(),
                email: "alex@waft.example".into(),
            }],
            cc: vec![Participant {
                name: "陈默".into(),
                email: "mo.chen@waft.example".into(),
            }],
            bcc: vec![],
            date: now - 5 * hour,
            is_unread: false,
            is_starred: true,
            is_draft: false,
            is_sent: false,
            is_trash: false,
            is_spam: false,
            in_inbox: true,
            html_body: r#"<div style="font-family:-apple-system,PingFang SC,sans-serif;line-height:1.7;color:#202020;">
                <p>Hi Alex &amp; 陈默，</p>
                <p>我把这周打磨的 <strong>Waft 2.0 桌面端布局走查文档</strong> 整理好了，重点参考了 Fog 的纸质阅读排版和 Filo 的响应式算式：</p>
                <ul>
                  <li>全应用头像统一 <code>24px</code>，未读状态采用外环高亮，避免整行涂色造成视觉疲劳；</li>
                  <li>列表行在卡片模式与传统紧凑模式间一键切换，支持虚拟滚动；</li>
                  <li>Flow 待读模式保留 <code>E</code>（归档完成）和 <code>L</code>（稍后提醒）双键极速流。</li>
                </ul>
                <p>附件里是 PDF 走查表与财务预算表（含测试包体积评估），明天上午 10 点我们过一遍细节。</p>
            </div>"#.into(),
            text_body: "附上最新的三栏自适应宽度规范和 Flow 待读流原型，以及财务预算表与 Q4 产品路线图，明天上午 10 点过一遍细节。".into(),
            list_unsubscribe: None,
            list_unsubscribe_post: None,
            labels: vec!["设计".into(), "重点".into()],
            attachments: vec![
                AttachmentInfo {
                    id: "att-roadmap-pdf".into(),
                    message_id: "demo-msg-roadmap-1".into(),
                    filename: "Waft_Q4_产品路线图与视觉走查规范_v2.4.pdf".into(),
                    mime_type: "application/pdf".into(),
                    size: 2_480_120,
                    is_inline: false,
                    content_id: None,
                    local_path: None,
                    preview_data_url: None,
                },
                AttachmentInfo {
                    id: "att-budget-xlsx".into(),
                    message_id: "demo-msg-roadmap-1".into(),
                    filename: "2026_Q4_研发与财务预算评估表.xlsx".into(),
                    mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet".into(),
                    size: 384_920,
                    is_inline: false,
                    content_id: None,
                    local_path: None,
                    preview_data_url: None,
                },
            ],
            local_state: None,
        },
        // 2b. Reply from Alex
        UpsertMessageInput {
            id: "demo-msg-roadmap-2".into(),
            account_id: account_id.clone(),
            folder_id: inbox_id.clone(),
            remote_uid: Some(1003),
            uid_validity: Some(1),
            provider_msg_id: Some("demo-1003".into()),
            provider_thread_id: Some("th-roadmap".into()),
            rfc_message_id: "<roadmap-2@waft.example>".into(),
            in_reply_to: "<roadmap-1@waft.example>".into(),
            reply_to: Vec::new(),
            references_header: "<roadmap-1@waft.example>".into(),
            subject: "Re: Q4 产品路线图与设计走查 — Waft 2.0 动效与排版规范".into(),
            snippet: "Rust SQLite FTS5 的中文分词我已经跑通了，正文沙箱也加上了零脚本 CSP。".into(),
            from: Participant {
                name: "Alex Chen".into(),
                email: "alex@waft.example".into(),
            },
            to: vec![Participant {
                name: "林知夏".into(),
                email: "zhixia@studio-aura.design".into(),
            }],
            cc: vec![Participant {
                name: "陈默".into(),
                email: "mo.chen@waft.example".into(),
            }],
            bcc: vec![],
            date: now - 3 * hour,
            is_unread: false,
            is_starred: false,
            is_draft: false,
            is_sent: true,
            is_trash: false,
            is_spam: false,
            in_inbox: true,
            html_body: r#"<div><p>收到！Rust 侧 SQLite WAL + FTS5 中文双字切分已经测通了，搜索「财务」「路线图」都是毫秒级出结果。</p>
            <p>邮件正文渲染我也改成了零脚本沙箱 iframe + 亮度反转暗色模式，明早走查可以直接用真机 Demo 演示。</p>
            <div class="gmail_quote"><blockquote style="border-left:2px solid #d1d5db;padding-left:12px;color:#6b7280;">在 5 小时前，林知夏 &lt;zhixia@studio-aura.design&gt; 写道：<br/>我把这周打磨的 Waft 2.0 桌面端布局走查文档整理好了...</blockquote></div></div>"#.into(),
            text_body: "收到！Rust 侧 SQLite WAL + FTS5 中文双字切分已经测通了。".into(),
            list_unsubscribe: None,
            list_unsubscribe_post: None,
            labels: vec!["设计".into(), "重点".into()],
            attachments: vec![],
            local_state: None,
        },
        // 2c. Latest unread message in thread
        UpsertMessageInput {
            id: "demo-msg-roadmap-3".into(),
            account_id: account_id.clone(),
            folder_id: inbox_id.clone(),
            remote_uid: Some(1004),
            uid_validity: Some(1),
            provider_msg_id: Some("demo-1004".into()),
            provider_thread_id: Some("th-roadmap".into()),
            rfc_message_id: "<roadmap-3@waft.example>".into(),
            in_reply_to: "<roadmap-2@waft.example>".into(),
            reply_to: Vec::new(),
            references_header: "<roadmap-1@waft.example> <roadmap-2@waft.example>".into(),
            subject: "Re: Q4 产品路线图与设计走查 — Waft 2.0 动效与排版规范".into(),
            snippet: "太棒了！我刚把 macOS 毛玻璃侧栏和 Command+K 搜索面板的动效参数也同步更新到 Figma。".into(),
            from: Participant {
                name: "陈默".into(),
                email: "mo.chen@waft.example".into(),
            },
            to: vec![
                Participant {
                    name: "Alex Chen".into(),
                    email: "alex@waft.example".into(),
                },
                Participant {
                    name: "林知夏".into(),
                    email: "zhixia@studio-aura.design".into(),
                },
            ],
            cc: vec![],
            bcc: vec![],
            date: now - 42 * 60_000,
            is_unread: true,
            is_starred: true,
            is_draft: false,
            is_sent: false,
            is_trash: false,
            is_spam: false,
            in_inbox: true,
            html_body: r#"<div><p>太棒了！👍 我刚把 macOS 毛玻璃侧栏（<code>NSVisualEffectMaterial::Sidebar</code>）和 <code>⌘K</code> 命令面板的 spring 阻尼参数也同步进 Figma。</p>
            <p>另外请确认下：QQ 邮箱、163 邮箱的 <code>IMAP ID</code> 握手以及 Gmail / Outlook OAuth2 PKCE 是否已经全部接入预设目录？</p>
            <div class="gmail_quote"><blockquote style="border-left:2px solid #d1d5db;padding-left:12px;color:#6b7280;">在 3 小时前，Alex Chen 写道：<br/>收到！Rust 侧 SQLite WAL + FTS5 中文双字切分已经测通了...</blockquote></div></div>"#.into(),
            text_body: "太棒了！我刚把 macOS 毛玻璃侧栏和 Command+K 命令面板的 spring 参数更新进 Figma。请确认 QQ、163、Gmail、Outlook 是否全部接入预设目录？".into(),
            list_unsubscribe: None,
            list_unsubscribe_post: None,
            labels: vec!["设计".into(), "重点".into()],
            attachments: vec![],
            local_state: None,
        },
        // 3. Newsletter with Remote Images + Trackers + One-Click Unsubscribe
        UpsertMessageInput {
            id: "demo-msg-newsletter".into(),
            account_id: account_id.clone(),
            folder_id: inbox_id.clone(),
            remote_uid: Some(1005),
            uid_validity: Some(1),
            provider_msg_id: Some("demo-1005".into()),
            provider_thread_id: Some("th-newsletter".into()),
            rfc_message_id: "<issue-142@designengineering.substack.com>".into(),
            in_reply_to: String::new(),
            reply_to: Vec::new(),
            references_header: String::new(),
            subject: "Design Engineering Weekly #142: Tactile Micro-interactions & Native Vibrancy".into(),
            snippet: "Why 150ms spring physics, zero-shift accordions, and calm typography define modern desktop software.".into(),
            from: Participant {
                name: "Design Engineering".into(),
                email: "digest@designengineering.substack.com".into(),
            },
            to: vec![Participant {
                name: "Alex Chen".into(),
                email: "alex@waft.example".into(),
            }],
            cc: vec![],
            bcc: vec![],
            date: now - 2 * hour,
            is_unread: true,
            is_starred: false,
            is_draft: false,
            is_sent: false,
            is_trash: false,
            is_spam: false,
            in_inbox: true,
            html_body: r#"<div style="font-family:Georgia,serif;max-width:600px;background:#ffffff;color:#1c1917;padding:24px;border-radius:12px;border:1px solid #e7e5e4;">
                <p style="font-family:-apple-system,sans-serif;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#78716c;margin:0 0 8px;">Issue #142 · Craft &amp; Motion</p>
                <h2 style="font-size:22px;line-height:1.3;margin:0 0 14px;color:#0c0a09;">Why Zero-Shift Accordions Feel So Good</h2>
                <img src="https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&q=80" alt="Fluid Glass Illustration" style="width:100%;border-radius:10px;margin:12px 0 18px;" />
                <p style="font-size:16px;line-height:1.75;color:#292524;">Great desktop tools respect spatial memory. When a collapsed email card shares the exact two-line header geometry of an expanded card, your eye never loses its anchor.</p>
                <p style="font-size:16px;line-height:1.75;color:#292524;">Combine that with hue-preserving dark mode luminance inversion and tracker stripping, and reading newsletters feels like turning clean paper pages.</p>
                <img src="https://email.mg1.substack.com/o/eJw9zEEKwyAQRuHT1M4g" width="1" height="1" alt="" />
                <img src="https://t.hubspotemail.net/e2t/o/track" width="1" height="1" alt="" />
            </div>"#.into(),
            text_body: "Design Engineering Weekly #142: Why 150ms spring physics, zero-shift accordions, and calm typography define modern desktop software.".into(),
            list_unsubscribe: Some("<https://designengineering.substack.com/action/unsubscribe>".into()),
            list_unsubscribe_post: Some("List-Unsubscribe=One-Click".into()),
            labels: vec!["订阅".into()],
            attachments: vec![],
            local_state: None,
        },
        // 4. Stripe Financial Settlement
        UpsertMessageInput {
            id: "demo-msg-stripe".into(),
            account_id: account_id.clone(),
            folder_id: inbox_id.clone(),
            remote_uid: Some(1006),
            uid_validity: Some(1),
            provider_msg_id: Some("demo-1006".into()),
            provider_thread_id: Some("th-stripe".into()),
            rfc_message_id: "<payout-4821@stripe.com>".into(),
            in_reply_to: String::new(),
            reply_to: Vec::new(),
            references_header: String::new(),
            subject: "Stripe 结算通知：本月 $12,480.00 USD 已发起打款 (#4821)".into(),
            snippet: "Your payout of $12,480.00 USD for Waft Pro subscriptions is on the way to Mercury •••• 4019.".into(),
            from: Participant {
                name: "Stripe".into(),
                email: "notifications@stripe.com".into(),
            },
            to: vec![Participant {
                name: "Alex Chen".into(),
                email: "alex@waft.example".into(),
            }],
            cc: vec![],
            bcc: vec![],
            date: now - 7 * hour,
            is_unread: true,
            is_starred: false,
            is_draft: false,
            is_sent: false,
            is_trash: false,
            is_spam: false,
            in_inbox: true,
            html_body: r#"<div style="font-family:-apple-system,sans-serif;max-width:540px;color:#1e293b;">
                <div style="padding:16px 20px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">
                  <div style="font-size:12px;color:#64748b;">Payout #po_1Q9x8H</div>
                  <div style="font-size:26px;font-weight:700;margin:6px 0;color:#0f172a;">$12,480.00 USD</div>
                  <div style="font-size:13px;color:#16a34a;">预计到账时间：2 个工作日内 → Mercury Checking •••• 4019</div>
                </div>
                <p style="font-size:14px;line-height:1.65;margin-top:14px;">本期财务对账单包含 312 笔 Waft Pro 年度订阅与 18 笔团队授权，净结算明细请查看附件 CSV 报表。</p>
            </div>"#.into(),
            text_body: "Stripe 结算通知：本月 $12,480.00 USD 已发起打款，附带财务对账单明细。".into(),
            list_unsubscribe: None,
            list_unsubscribe_post: None,
            labels: vec!["财务".into()],
            attachments: vec![AttachmentInfo {
                id: "att-stripe-csv".into(),
                message_id: "demo-msg-stripe".into(),
                filename: "stripe_settlement_2026_11_detail.csv".into(),
                mime_type: "text/csv".into(),
                size: 64_210,
                is_inline: false,
                content_id: None,
                local_path: None,
                preview_data_url: None,
            }],
            local_state: None,
        },
        // 5. Yesterday — Figma Comment
        UpsertMessageInput {
            id: "demo-msg-figma".into(),
            account_id: account_id.clone(),
            folder_id: inbox_id.clone(),
            remote_uid: Some(1007),
            uid_validity: Some(1),
            provider_msg_id: Some("demo-1007".into()),
            provider_thread_id: Some("th-figma".into()),
            rfc_message_id: "<comment-9921@figma.com>".into(),
            in_reply_to: String::new(),
            reply_to: Vec::new(),
            references_header: String::new(),
            subject: "林知夏 在「Waft Desktop — Message Card」中提到了你".into(),
            snippet: "@Alex 这里的暗色卡片边框建议降到 8% 透明度，毛玻璃叠加才不会显得生硬。".into(),
            from: Participant {
                name: "Figma".into(),
                email: "notifications@figma.com".into(),
            },
            to: vec![Participant {
                name: "Alex Chen".into(),
                email: "alex@waft.example".into(),
            }],
            cc: vec![],
            bcc: vec![],
            date: now - day - 2 * hour,
            is_unread: false,
            is_starred: false,
            is_draft: false,
            is_sent: false,
            is_trash: false,
            is_spam: false,
            in_inbox: true,
            html_body: r#"<div style="font-family:-apple-system,sans-serif;line-height:1.65;">
                <p><strong>林知夏</strong> 在文件 <em>Waft Desktop 2.0</em> 的画板 <strong>Message Card</strong> 留下评论：</p>
                <blockquote style="margin:12px 0;padding:12px 16px;border-left:3px solid #a855f7;background:#faf5ff;border-radius:0 8px 8px 0;">
                  “@Alex 这里的暗色卡片边框建议降到 8% 透明度，配合 macOS Sidebar Vibrancy 才足够通透。”
                </blockquote>
                <p><a href="https://figma.com" style="color:#0d74ce;">在 Figma 中查看评论 →</a></p>
            </div>"#.into(),
            text_body: "@Alex 这里的暗色卡片边框建议降到 8% 透明度，毛玻璃叠加才不会显得生硬。".into(),
            list_unsubscribe: Some("<https://www.figma.com/email/unsubscribe>".into()),
            list_unsubscribe_post: None,
            labels: vec!["设计".into()],
            attachments: vec![],
            local_state: None,
        },
        // 6. Yesterday — Flight Itinerary
        UpsertMessageInput {
            id: "demo-msg-flight".into(),
            account_id: account_id.clone(),
            folder_id: inbox_id.clone(),
            remote_uid: Some(1008),
            uid_validity: Some(1),
            provider_msg_id: Some("demo-1008".into()),
            provider_thread_id: Some("th-flight".into()),
            rfc_message_id: "<ca1832@airchina.com>".into(),
            in_reply_to: String::new(),
            reply_to: Vec::new(),
            references_header: String::new(),
            subject: "行程确认单：北京首都 PEK → 上海虹桥 SHA (CA1832)".into(),
            snippet: "电子客票已出票 · 12月02日 09:30 T3航站楼起飞，座位 32A 靠窗。".into(),
            from: Participant {
                name: "中国国际航空 Air China".into(),
                email: "service@airchina.com".into(),
            },
            to: vec![Participant {
                name: "Alex Chen".into(),
                email: "alex@waft.example".into(),
            }],
            cc: vec![],
            bcc: vec![],
            date: now - day - 6 * hour,
            is_unread: false,
            is_starred: true,
            is_draft: false,
            is_sent: false,
            is_trash: false,
            is_spam: false,
            in_inbox: true,
            html_body: r#"<div style="font-family:-apple-system,PingFang SC,sans-serif;line-height:1.7;">
                <p>尊敬的 Alex Chen 旅客，您的航班已出票：</p>
                <table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:14px;">
                  <tr style="background:#f8fafc;"><td style="padding:8px 12px;border:1px solid #e2e8f0;">航班号</td><td style="padding:8px 12px;border:1px solid #e2e8f0;"><strong>CA1832</strong> (Airbus A350)</td></tr>
                  <tr><td style="padding:8px 12px;border:1px solid #e2e8f0;">航段</td><td style="padding:8px 12px;border:1px solid #e2e8f0;">北京首都 T3 (09:30) → 上海虹桥 T2 (11:45)</td></tr>
                  <tr style="background:#f8fafc;"><td style="padding:8px 12px;border:1px solid #e2e8f0;">客票号 / 座位</td><td style="padding:8px 12px;border:1px solid #e2e8f0;">999-2184930124 · 32A</td></tr>
                </table>
            </div>"#.into(),
            text_body: "电子客票已出票：CA1832 北京首都 PEK → 上海虹桥 SHA，12月02日 09:30 起飞。".into(),
            list_unsubscribe: None,
            list_unsubscribe_post: None,
            labels: vec!["行程".into()],
            attachments: vec![],
            local_state: None,
        },
        // 7. This Week — Cloudflare Invoice
        UpsertMessageInput {
            id: "demo-msg-cf".into(),
            account_id: account_id.clone(),
            folder_id: inbox_id.clone(),
            remote_uid: Some(1009),
            uid_validity: Some(1),
            provider_msg_id: Some("demo-1009".into()),
            provider_thread_id: Some("th-cf".into()),
            rfc_message_id: "<invoice-cf@cloudflare.com>".into(),
            in_reply_to: String::new(),
            reply_to: Vec::new(),
            references_header: String::new(),
            subject: "Cloudflare 账单发票 #IN-2026-1198 ($45.00)".into(),
            snippet: "Your November invoice for waft.example (Workers & R2 Storage) is ready to download.".into(),
            from: Participant {
                name: "Cloudflare Billing".into(),
                email: "billing@cloudflare.com".into(),
            },
            to: vec![Participant {
                name: "Alex Chen".into(),
                email: "alex@waft.example".into(),
            }],
            cc: vec![],
            bcc: vec![],
            date: now - 3 * day,
            is_unread: false,
            is_starred: false,
            is_draft: false,
            is_sent: false,
            is_trash: false,
            is_spam: false,
            in_inbox: true,
            html_body: r#"<div style="font-family:-apple-system,sans-serif;line-height:1.65;">
                <p>感谢使用 Cloudflare 服务。<code>waft.example</code> 本月账单总额 <strong>$45.00</strong> 已从尾号 8821 的信用卡扣款成功。</p>
                <p>包含项目：Cloudflare Workers Pro ($5)、R2 Object Storage ($18)、Zero Trust ($22)。PDF 财务发票见附件。</p>
            </div>"#.into(),
            text_body: "Cloudflare 账单发票 #IN-2026-1198 ($45.00) 已扣款成功，PDF 财务发票见附件。".into(),
            list_unsubscribe: None,
            list_unsubscribe_post: None,
            labels: vec!["财务".into()],
            attachments: vec![AttachmentInfo {
                id: "att-cf-inv".into(),
                message_id: "demo-msg-cf".into(),
                filename: "Cloudflare_Invoice_2026_11_IN20261198.pdf".into(),
                mime_type: "application/pdf".into(),
                size: 142_800,
                is_inline: false,
                content_id: None,
                local_path: None,
                preview_data_url: None,
            }],
            local_state: None,
        },
        // 8. Earlier — GitHub PR Review
        UpsertMessageInput {
            id: "demo-msg-gh".into(),
            account_id: account_id.clone(),
            folder_id: inbox_id.clone(),
            remote_uid: Some(1010),
            uid_validity: Some(1),
            provider_msg_id: Some("demo-1010".into()),
            provider_thread_id: Some("th-gh".into()),
            rfc_message_id: "<pr-418@github.com>".into(),
            in_reply_to: String::new(),
            reply_to: Vec::new(),
            references_header: String::new(),
            subject: "[waft/core] feat(imap): add QRESYNC & UIDPLUS draft reconciliation (#418)".into(),
            snippet: "@rust-reviewer approved this pull request: Clean state machine & solid uncertain-delivery safeguard.".into(),
            from: Participant {
                name: "GitHub".into(),
                email: "notifications@github.com".into(),
            },
            to: vec![Participant {
                name: "Alex Chen".into(),
                email: "alex@waft.example".into(),
            }],
            cc: vec![],
            bcc: vec![],
            date: now - 9 * day,
            is_unread: false,
            is_starred: false,
            is_draft: false,
            is_sent: false,
            is_trash: false,
            is_spam: false,
            in_inbox: true,
            html_body: r#"<div style="font-family:-apple-system,sans-serif;line-height:1.65;">
                <p><strong>@rust-reviewer</strong> approved pull request <strong>#418</strong> in <code>waft/core</code>:</p>
                <pre style="background:#f6f8fa;padding:12px;border-radius:8px;font-size:13px;overflow:auto;">+ Enables IMAP ID ("name" "Waft") for 163/QQ compatibility
+ Handles SMTP_DELIVERY_UNCERTAIN without duplicate resend
+ Separates FTS5 search index from LRU message_bodies</pre>
            </div>"#.into(),
            text_body: "@rust-reviewer approved #418 in waft/core: IMAP ID & SMTP uncertain safeguard.".into(),
            list_unsubscribe: Some("<https://github.com/notifications/unsubscribe/demo>".into()),
            list_unsubscribe_post: None,
            labels: vec!["工程".into()],
            attachments: vec![],
            local_state: None,
        },
        // 9. Sent item
        UpsertMessageInput {
            id: "demo-msg-sent".into(),
            account_id: account_id.clone(),
            folder_id: sent_id.clone(),
            remote_uid: Some(2001),
            uid_validity: Some(1),
            provider_msg_id: Some("demo-2001".into()),
            provider_thread_id: Some("th-sent-1".into()),
            rfc_message_id: "<sent-1@waft.example>".into(),
            in_reply_to: String::new(),
            reply_to: Vec::new(),
            references_header: String::new(),
            subject: "Re: Waft 内测 TestFlight 与 macOS 公证进度".into(),
            snippet: "已完成 Developer ID 签名与公证，这周会把 DMG 分发链接发给首批 200 位内测用户。".into(),
            from: Participant {
                name: "Alex Chen".into(),
                email: "alex@waft.example".into(),
            },
            to: vec![Participant {
                name: "周远".into(),
                email: "yuan.zhou@venture.vc".into(),
            }],
            cc: vec![],
            bcc: vec![],
            date: now - 2 * day,
            is_unread: false,
            is_starred: false,
            is_draft: false,
            is_sent: true,
            is_trash: false,
            is_spam: false,
            in_inbox: false,
            html_body: r#"<p>Hi 周远，已完成 macOS Developer ID 公证，这周会将安装包发给首批体验用户，欢迎随时反馈！</p>"#.into(),
            text_body: "已完成 macOS Developer ID 公证，这周会将安装包发给首批体验用户。".into(),
            list_unsubscribe: None,
            list_unsubscribe_post: None,
            labels: vec![],
            attachments: vec![],
            local_state: None,
        },
        // 10. Archived item
        UpsertMessageInput {
            id: "demo-msg-archived".into(),
            account_id: account_id.clone(),
            folder_id: archive_id.clone(),
            remote_uid: Some(3001),
            uid_validity: Some(1),
            provider_msg_id: Some("demo-3001".into()),
            provider_thread_id: Some("th-arch-1".into()),
            rfc_message_id: "<arch-1@apple.com>".into(),
            in_reply_to: String::new(),
            reply_to: Vec::new(),
            references_header: String::new(),
            subject: "Apple Developer Program Membership Renewed".into(),
            snippet: "Your Apple Developer Program membership has been renewed through November 2027.".into(),
            from: Participant {
                name: "Apple Developer".into(),
                email: "developer@apple.com".into(),
            },
            to: vec![Participant {
                name: "Alex Chen".into(),
                email: "alex@waft.example".into(),
            }],
            cc: vec![],
            bcc: vec![],
            date: now - 12 * day,
            is_unread: false,
            is_starred: false,
            is_draft: false,
            is_sent: false,
            is_trash: false,
            is_spam: false,
            in_inbox: false,
            html_body: r#"<p>Your Apple Developer Program annual membership for Waft has been renewed.</p>"#.into(),
            text_body: "Your Apple Developer Program annual membership has been renewed.".into(),
            list_unsubscribe: None,
            list_unsubscribe_post: None,
            labels: vec![],
            attachments: vec![],
            local_state: None,
        },
        // 11. Draft item
        UpsertMessageInput {
            id: "demo-msg-draft".into(),
            account_id: account_id.clone(),
            folder_id: drafts_id.clone(),
            remote_uid: None,
            uid_validity: None,
            provider_msg_id: Some("demo-draft-1".into()),
            provider_thread_id: Some("th-draft-1".into()),
            rfc_message_id: "<draft-1@waft.example>".into(),
            in_reply_to: String::new(),
            reply_to: Vec::new(),
            references_header: String::new(),
            subject: "Waft 0.1.0 发布说明草稿".into(),
            snippet: "亮点功能：支持 Gmail / Outlook / iCloud / QQ / 163 / 企业邮、本地 SQLite FTS5 秒搜、Flow 待读模式...".into(),
            from: Participant {
                name: "Alex Chen".into(),
                email: "alex@waft.example".into(),
            },
            to: vec![Participant {
                name: "Beta Testers".into(),
                email: "beta@waft.example".into(),
            }],
            cc: vec![],
            bcc: vec![],
            date: now - 6 * hour,
            is_unread: false,
            is_starred: false,
            is_draft: true,
            is_sent: false,
            is_trash: false,
            is_spam: false,
            in_inbox: false,
            html_body: r#"<p>亮点功能：</p><ul><li>支持 Gmail、Outlook、iCloud、QQ、163、Fastmail、飞书/腾讯/阿里企业邮</li><li>本地 SQLite WAL + FTS5 毫秒级中英双语全文检索</li><li>零脚本沙箱阅读器 + 30+ 厂商追踪像素拦截</li></ul>"#.into(),
            text_body: "Waft 0.1.0 发布说明草稿：支持主流邮箱、本地 FTS5 检索与追踪像素拦截。".into(),
            list_unsubscribe: None,
            list_unsubscribe_post: None,
            labels: vec![],
            attachments: vec![],
            local_state: None,
        },
        phishing_message(now),
    ]
}

fn phishing_message(now: i64) -> UpsertMessageInput {
    let account_id = DEMO_ACCOUNT_ID.to_string();
    let inbox_id = format!("{account_id}:inbox");

    UpsertMessageInput {
        id: "demo-msg-phishing".into(),
        account_id,
        folder_id: inbox_id,
        remote_uid: Some(1011),
        uid_validity: Some(1),
        provider_msg_id: Some("demo-1011".into()),
        provider_thread_id: Some("th-phishing".into()),
        rfc_message_id: "<alert-9182@xn--pple-id-verify-123.xyz>".into(),
        in_reply_to: String::new(),
        reply_to: Vec::new(),
        references_header: String::new(),
        subject: "【紧急通知】您的 Apple ID 已在新设备登录，请于 24 小时内验证以防冻结".into(),
        snippet: "检测到异常登录尝试，请立即访问 appleid.apple.com 核验您的账户密码与付款方式，否则将永久停用。".into(),
        from: Participant {
            name: "Apple ID 安全中心".into(),
            // Contains Cyrillic small letter a (U+0430) in "аpple" as a realistic homoglyph spoofing demo
            email: "security@аpple-id-verify.xyz".into(),
        },
        to: vec![Participant {
            name: "Alex Chen".into(),
            email: "alex@waft.example".into(),
        }],
        cc: vec![],
        bcc: vec![],
        date: now - 35 * 60_000,
        is_unread: true,
        is_starred: false,
        is_draft: false,
        is_sent: false,
        is_trash: false,
        is_spam: false,
        in_inbox: true,
        html_body: r#"<div style="font-family:-apple-system,PingFang SC,sans-serif;max-width:560px;line-height:1.7;color:#1f2937;">
            <p>尊敬的 Apple 用户：</p>
            <p>系统检测到您的 Apple ID 刚刚在未知设备完成登录。为保障您的账户资金与 iCloud 数据安全，请在 <strong>24 小时内</strong> 点击下方安全链接重新验证您的账号密码与绑定银行卡信息，逾期账户将被永久锁定。</p>
            <p style="margin:18px 0;">
              <a href="http://198.51.100.42/appleid-unlock?token=9182" style="color:#0070d6;font-weight:600;">https://appleid.apple.com/account/verify</a>
            </p>
            <p style="font-size:12px;color:#6b7280;">（此邮件为本地内置的钓鱼欺诈检测演示样本，用于展示同形字伪装、域名校验与链接劫持识别）</p>
        </div>"#.into(),
        text_body: "系统检测到您的 Apple ID 在未知设备登录，请在 24 小时内访问 https://appleid.apple.com/account/verify 验证密码与付款信息，否则账户将被冻结。".into(),
        list_unsubscribe: None,
        list_unsubscribe_post: None,
        labels: vec!["安全演示".into()],
        attachments: vec![],
        local_state: None,
    }
}
