//! Temporary GitHub-hosted probe for the inbox-to-notification path.
use crate::{
    db::{Database, UpsertMessageInput},
    models::Participant,
};
use chrono::Utc;
use std::{
    fs::OpenOptions,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{AppHandle, Manager};

pub(crate) fn start(app: &AppHandle, db: &Database) {
    let (Ok(dir), Ok(temp)) = (
        std::env::var("WAFT_NOTIFICATION_QA_DIR"),
        std::env::var("RUNNER_TEMP"),
    ) else {
        return;
    };
    let dir = PathBuf::from(dir);
    if std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true") || !dir.starts_with(temp) {
        return;
    }
    let (app, db) = (app.clone(), db.clone());
    tauri::async_runtime::spawn(async move {
        let file = dir.join("inbox-notification.log");
        if let Err(error) = run(&app, &db, &file).await {
            let _ = record(&file, &format!("error={error}"));
        }
    });
}

fn record(path: &Path, text: &str) -> Result<(), String> {
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    writeln!(file, "{text}").map_err(|e| e.to_string())
}

async fn run(app: &AppHandle, db: &Database, file: &Path) -> Result<(), String> {
    let accounts = db.list_accounts()?;
    if accounts.len() != 1 || accounts[0].id != "demo-waftmail" {
        return Err("Expected a fresh install with one sample mailbox".into());
    }
    let account = &accounts[0].id;
    let mut settings = db.get_settings()?;
    settings.language = "en".into();
    settings.new_mail_notifications = true;
    db.save_settings(&settings)?;
    #[cfg(target_os = "macos")]
    macos_control::query(app, file, false)?;
    let initial = db.track_sync_changes(account).track_new_inbox(None);
    let now = Utc::now().timestamp_millis();
    initial.upsert_received_message(message(account, "initial", now), Some(now))?;
    let announced = crate::mail_notifications::announce(app, &initial);
    record(file, &format!("initial_sync_announced={announced}"))?;
    if announced {
        return Err("Initial download unexpectedly announced".into());
    }
    db.mark_account_synced(account)?;
    db.set_sync_cursor(account, "inbox_notification_round", &now.to_string())?;
    let window = app
        .get_webview_window("main")
        .ok_or("Missing main window")?;
    tokio::time::sleep(Duration::from_secs(3)).await;
    window.minimize().map_err(|e| e.to_string())?;
    let deadline = std::time::Instant::now() + Duration::from_secs(8);
    while !window.is_minimized().map_err(|e| e.to_string())? {
        if std::time::Instant::now() >= deadline {
            return Err("Waft did not minimize".into());
        }
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
    record(file, "window_minimized=true")?;
    tokio::time::sleep(Duration::from_secs(2)).await;
    let checkpoint = db
        .get_sync_cursor(account, "inbox_notification_round")?
        .and_then(|value| value.parse::<i64>().ok())
        .ok_or("Missing completed-sync checkpoint")?;
    let inbox = db
        .track_sync_changes(account)
        .track_new_inbox(Some(checkpoint));
    let received = Utc::now().timestamp_millis();
    let thread =
        inbox.upsert_received_message(message(account, "incremental", received), Some(received))?;
    if inbox.get_thread_detail(&thread)?.is_none() {
        return Err("Incremental email did not commit".into());
    }
    record(file, "incremental_mail_committed=true")?;
    record(file, &format!("incremental_mail_received_ms={received}"))?;
    crate::mail::sync::emit_data_changes(app, &inbox);
    let announced = crate::mail_notifications::announce(app, &inbox);
    record(file, &format!("incremental_mail_announced={announced}"))?;
    if !announced {
        return Err("The production mail notifier skipped a qualifying arrival".into());
    }
    #[cfg(target_os = "macos")]
    {
        tokio::time::sleep(Duration::from_secs(5)).await;
        macos_control::query(app, file, true)?;
        let file = file.to_owned();
        app.run_on_main_thread(move || {
            let report = macos_delivery();
            let _ = record(&file, &report);
            let _ = record(&file, "fixture_completed=true");
        })
        .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "windows")]
    record(file, "fixture_completed=true")?;
    Ok(())
}

#[cfg(target_os = "macos")]
mod macos_control {
    use super::record;
    use block2::RcBlock;
    use objc2::{define_class, msg_send, rc::Retained, runtime::{Bool, ProtocolObject}, AnyThread};
    use objc2_foundation::{NSError, NSObject, NSObjectProtocol, NSString};
    use objc2_user_notifications::*;
    use std::{path::Path, ptr::NonNull};
    use tauri::AppHandle;

    define_class!(
        #[unsafe(super(NSObject))]
        struct WaftMacQANotificationDelegate;
        unsafe impl NSObjectProtocol for WaftMacQANotificationDelegate {}
        unsafe impl UNUserNotificationCenterDelegate for WaftMacQANotificationDelegate {
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: &UNNotification,
                completion: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                tracing::info!("modern foreground presentation delegate invoked");
                completion.call((UNNotificationPresentationOptions::Sound |
                    UNNotificationPresentationOptions::List |
                    UNNotificationPresentationOptions::Banner,));
            }
        }
    );

    thread_local! {
        static DELEGATE: Retained<WaftMacQANotificationDelegate> =
            unsafe { msg_send![WaftMacQANotificationDelegate::alloc(), init] };
    }

    pub(super) fn query(app: &AppHandle, log: &Path, send_control: bool) -> Result<(), String> {
        let log = log.to_owned();
        app.run_on_main_thread(move || {
            let center = UNUserNotificationCenter::currentNotificationCenter();
            DELEGATE.with(|delegate| {
                center.setDelegate(Some(ProtocolObject::from_ref(&**delegate)));
            });
            let callback = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
                let settings = unsafe { settings.as_ref() };
                let status = settings.authorizationStatus();
                let _ = record(&log, &format!(
                    "macos_settings control={send_control} authorization={} alerts={} sound={} alert_style={} center={}",
                    status.0, settings.alertSetting().0, settings.soundSetting().0,
                    settings.alertStyle().0, settings.notificationCenterSetting().0
                ));
                if !send_control {
                    return;
                }
                let center = UNUserNotificationCenter::currentNotificationCenter();
                if status == UNAuthorizationStatus::NotDetermined {
                    let log = log.clone();
                    let grant = RcBlock::new(move |granted: Bool, error: *mut NSError| {
                        let _ = record(&log, &format!("modern_request_authorization granted={} error={}", granted.as_bool(), !error.is_null()));
                        if granted.as_bool() {
                            deliver_control(&log);
                        }
                    });
                    center.requestAuthorizationWithOptions_completionHandler(
                        UNAuthorizationOptions::Sound | UNAuthorizationOptions::Alert, &grant
                    );
                } else {
                    deliver_control(&log);
                }
            });
            center.getNotificationSettingsWithCompletionHandler(&callback);
        }).map_err(|error| error.to_string())
    }

    fn deliver_control(log: &Path) {
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str("Waft system notification check"));
        content.setBody(&NSString::from_str("This is a synthetic macOS notification."));
        content.setSound(Some(&UNNotificationSound::defaultSound()));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str("waft-test-control"), &content, None
        );
        let log = log.to_owned();
        let callback = RcBlock::new(move |error: *mut NSError| {
            let _ = record(&log, &format!("modern_delivery_error={}",
                unsafe { error.as_ref() }.map_or("none".into(), |e| e.localizedDescription().to_string())
            ));
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .addNotificationRequest_withCompletionHandler(&request, Some(&callback));
    }
}

#[cfg(target_os = "macos")]
fn macos_delivery() -> String {
    use objc2::{
        msg_send,
        runtime::{AnyClass, AnyObject},
    };
    use objc2_foundation::NSString;
    let Some(class) = AnyClass::get(c"NSUserNotificationCenter") else {
        return "macos_history=unavailable".into();
    };
    unsafe {
        let center: *const AnyObject = msg_send![class, defaultUserNotificationCenter];
        if center.is_null() {
            return "macos_history=unavailable".into();
        }
        let delivered: *const AnyObject = msg_send![&*center, deliveredNotifications];
        if delivered.is_null() {
            return "macos_history=unavailable".into();
        }
        let count: usize = msg_send![&*delivered, count];
        for index in 0..count {
            let note: *const AnyObject = msg_send![&*delivered, objectAtIndex: index];
            let body: *const NSString = msg_send![&*note, informativeText];
            if body
                .as_ref()
                .is_some_and(|body| body.to_string() == "You have new mail.")
            {
                let sound: *const NSString = msg_send![&*note, soundName];
                let presented: objc2::runtime::Bool = msg_send![&*note, isPresented];
                return format!(
                    "macos_history=received sound_configured={} presented={}",
                    sound
                        .as_ref()
                        .is_some_and(|name| !name.to_string().is_empty()),
                    presented.as_bool()
                );
            }
        }
        format!("macos_history=not_observed entries={count}")
    }
}

fn message(account: &str, marker: &str, date: i64) -> UpsertMessageInput {
    UpsertMessageInput {
        id: format!("notification-qa-{marker}"),
        account_id: account.into(),
        folder_id: format!("{account}:inbox"),
        remote_uid: None,
        uid_validity: None,
        provider_msg_id: Some(format!("notification-qa-{marker}")),
        provider_thread_id: None,
        rfc_message_id: format!("<notification-qa-{marker}@example.test>"),
        in_reply_to: String::new(),
        references_header: String::new(),
        subject: format!("Synthetic mail {marker}"),
        snippet: "Waft notification test".into(),
        from: Participant {
            name: "Example sender".into(),
            email: "mail@example.test".into(),
        },
        reply_to: vec![],
        to: vec![],
        cc: vec![],
        bcc: vec![],
        date,
        is_unread: true,
        is_starred: false,
        is_answered: false,
        is_draft: false,
        is_sent: false,
        is_trash: false,
        is_spam: false,
        in_inbox: true,
        html_body: "<p>Waft notification test</p>".into(),
        text_body: "Waft notification test".into(),
        list_unsubscribe: None,
        list_unsubscribe_post: None,
        labels: vec![],
        attachments: vec![],
        local_state: None,
    }
}
