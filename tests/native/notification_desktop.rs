// Included only in the GitHub acceptance build by prepare-notification-test.py.
use crate::{db::Database, mail_notifications, models::ProviderKind};
use super::notification_inbox;
use serde_json::json;
use std::{path::Path, time::Duration};
use tauri::{AppHandle, Manager};

fn record(dir: &Path, name: &str, value: serde_json::Value) {
    let file = dir.join(format!("{name}.tmp"));
    std::fs::write(&file, value.to_string()).unwrap();
    std::fs::rename(file, dir.join(format!("{name}.json"))).unwrap();
}

pub(crate) fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let dir = Path::new(env!("WAFT_NOTIFICATION_SMOKE_DIR"));
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            tauri::async_runtime::block_on(run(&app, dir))
        }));
        record(dir, "finished", json!({"ok": result.is_ok()}));
        app.exit(if result.is_ok() { 0 } else { 1 });
    });
}

async fn run(app: &AppHandle, dir: &Path) {
    assert!(!tauri::is_dev());
    let window = app.get_webview_window("main").unwrap();
    let window_state = || json!({"minimized": window.is_minimized().unwrap(),
        "focused": window.is_focused().unwrap(), "visible": window.is_visible().unwrap()});
    let read = || mail_notifications::permission::notification_permission(app.clone());
    let initial = read().await;
    record(dir, "permission-before", json!({"state": initial, "identifier": app.config().identifier}));
    if initial == mail_notifications::permission::Permission::NotDetermined {
        for _ in 0..120 {
            if dir.join("request-permission").exists() { break; }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        tauri::async_runtime::spawn(mail_notifications::permission::request_notification_permission(app.clone()));
    }
    #[cfg(target_os = "macos")]
    for _ in 0..130 {
        if read().await == mail_notifications::permission::Permission::Allowed { break; }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    record(dir, "permission-after", json!({"state": read().await}));

    let db = Database::open_in_memory().unwrap();
    db.seed_demo_if_empty().unwrap();
    let mut account = db.list_accounts().unwrap().remove(0);
    account.id = "notification-acceptance".into();
    account.email = "inbox@example.invalid".into();
    account.provider = ProviderKind::CustomImap;
    account.last_synced_at = None;
    db.insert_account(&account).unwrap();
    db.ensure_default_folders(&account.id).unwrap();
    let mut settings = db.get_settings().unwrap();
    settings.language = "en".into();
    db.save_settings(&settings).unwrap();
    window.minimize().unwrap();
    for _ in 0..80 {
        if window.is_minimized().unwrap() { break; }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    // Let the independent recorder see the historical import, then trigger one new arrival.
    for (n, trigger) in [(1, "import"), (2, "deliver")] {
        record(dir, &format!("ready-{trigger}"), window_state());
        for _ in 0..240 {
            if dir.join(trigger).exists() { break; }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        assert!(dir.join(trigger).exists(), "recorder did not trigger {trigger}");
        let (tracked, result) = notification_inbox::receive(&db, &account.id, n, true, dir).await;
        assert!(result.unwrap_err().contains("Other"));
        let rows = db.list_threads(Some(&account.id), "inbox", None, false, false, 10, None).unwrap();
        assert_eq!(rows.len(), n);
        assert!(window.is_minimized().unwrap());
        let timestamp = chrono::Utc::now().timestamp_millis();
        let requested = mail_notifications::announce(app, &tracked);
        record(dir, trigger, json!({"rows": n, "otherFolderFailed": true, "window": window_state(),
            "requested": requested, "timeMs": timestamp, "duplicate": mail_notifications::announce(app, &tracked)}));
        assert_eq!(requested, n == 2);
    }
    tokio::time::sleep(Duration::from_secs(10)).await;
}
