use std::{
    error::Error,
    thread,
    time::{Duration, Instant},
};
use windows::{
    Data::Xml::Dom::XmlDocument,
    UI::Notifications::{NotificationSetting, ToastNotification, ToastNotificationManager},
    core::HSTRING,
};

fn main() -> Result<(), Box<dyn Error>> {
    let app_id = HSTRING::from("app.waftmail.desktop");
    let tag = HSTRING::from("waft-qa-0213");
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&app_id)
        .map_err(|error| format!("CreateToastNotifierWithId failed: {error}"))?;
    println!("Windows found a notifier for installed Waft.");
    let setting = notifier
        .Setting()
        .map_err(|error| format!("Reading the notifier setting failed: {error}"))?;
    if setting != NotificationSetting::Enabled {
        return Err(format!("The Windows runner notification setting is {}.", setting.0).into());
    }
    let xml = XmlDocument::new()?;
    xml.LoadXml(&HSTRING::from(
        r#"<toast><visual><binding template="ToastGeneric"><text>Waft</text><text>Synthetic new-mail notification</text></binding></visual></toast>"#,
    ))?;
    let toast = ToastNotification::CreateToastNotification(&xml)?;
    toast.SetTag(&tag)?;
    notifier
        .Show(&toast)
        .map_err(|error| format!("Showing the toast failed: {error}"))?;
    println!("The Windows shell accepted the synthetic Waft toast.");

    let history = ToastNotificationManager::History()?;
    let cutoff = Instant::now() + Duration::from_secs(15);
    while Instant::now() < cutoff {
        let records = history.GetHistoryWithId(&app_id)?;
        for index in 0..records.Size()? {
            if records.GetAt(index)?.Tag()? == tag {
                println!("Windows Notification Center received the synthetic Waft toast.");
                return Ok(());
            }
        }
        thread::sleep(Duration::from_millis(500));
    }
    Err("The synthetic Waft toast did not arrive in Windows Notification Center.".into())
}
