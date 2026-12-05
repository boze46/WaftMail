use windows::{
    Data::Xml::Dom::XmlDocument,
    UI::Notifications::{ToastNotification, ToastNotificationManager},
    core::HSTRING,
};

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--control") {
        send_control().expect("Native control notification must be accepted");
        return;
    }
    if let Err(error) = observe() {
        println!("windows_history=unavailable error={error}");
    }
}

fn send_control() -> windows::core::Result<()> {
    let xml = XmlDocument::new()?;
    xml.LoadXml(&HSTRING::from(
        r#"<toast><visual><binding template="ToastGeneric"><text>Waft native control</text><text>Independent Windows notification</text></binding></visual></toast>"#,
    ))?;
    let toast = ToastNotification::CreateToastNotification(&xml)?;
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from("app.waftmail.desktop"))?
        .Show(&toast)?;
    println!("windows_native_control=accepted");
    Ok(())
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
        let toast = records.GetAt(i)?;
        let xml = toast.Content()?.GetXml()?.to_string();
        if xml.contains("You have new mail.") {
            println!(
                "windows_history=received explicit_silent={} popup_suppressed={}",
                xml.contains("silent=\"true\""),
                toast.SuppressPopup()?
            );
            return Ok(());
        }
    }
    println!("windows_history=not_observed entries={}", records.Size()?);
    Ok(())
}
