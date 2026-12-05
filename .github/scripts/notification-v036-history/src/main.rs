use windows::{UI::Notifications::ToastNotificationManager, core::HSTRING};

fn main() {
    if let Err(error) = observe() {
        println!("windows_history=unavailable error={error}");
    }
}

fn observe() -> windows::core::Result<()> {
    let id = HSTRING::from("app.waftmail.desktop");
    println!(
        "windows_setting={:?}",
        ToastNotificationManager::CreateToastNotifierWithId(&id)
            .and_then(|notifier| notifier.Setting())
    );
    let records = ToastNotificationManager::History()?.GetHistoryWithId(&id)?;
    for i in 0..records.Size()? {
        let xml = records.GetAt(i)?.Content()?.GetXml()?.to_string();
        if xml.contains("You have new mail.") {
            println!(
                "windows_history=received explicit_silent={}",
                xml.contains("silent=\"true\"")
            );
            return Ok(());
        }
    }
    println!("windows_history=not_observed entries={}", records.Size()?);
    Ok(())
}
