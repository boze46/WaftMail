use std::sync::Mutex;

static UPDATE_GATE: UpdateGate = UpdateGate(Mutex::new(UpdateState {
    active: 0,
    reserved: false,
}));

#[derive(Default)]
struct UpdateState {
    active: usize,
    reserved: bool,
}

struct UpdateGate(Mutex<UpdateState>);

pub(crate) struct UpdateActivity<'a> {
    gate: &'a UpdateGate,
}

impl Drop for UpdateActivity<'_> {
    fn drop(&mut self) {
        self.gate.0.lock().expect("update gate poisoned").active -= 1;
    }
}

impl UpdateGate {
    fn begin(&self) -> Option<UpdateActivity<'_>> {
        let mut state = self.0.lock().expect("update gate poisoned");
        if state.reserved {
            return None;
        }
        state.active += 1;
        Some(UpdateActivity { gate: self })
    }

    fn reserve(&self) -> bool {
        let mut state = self.0.lock().expect("update gate poisoned");
        if state.active != 0 || state.reserved {
            return false;
        }
        state.reserved = true;
        true
    }

    fn release(&self) {
        self.0.lock().expect("update gate poisoned").reserved = false;
    }
}

pub(crate) fn begin_activity() -> Result<UpdateActivity<'static>, String> {
    UPDATE_GATE
        .begin()
        .ok_or_else(|| "Waft 正在安装更新。".into())
}

#[tauri::command]
pub(crate) fn desktop_update_target(app: tauri::AppHandle) -> Option<&'static str> {
    let target = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => "darwin-aarch64",
        ("windows", "x86_64") => "windows-x86_64",
        _ => return None,
    };

    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|config| config.get("pubkey"))
        .and_then(serde_json::Value::as_str)
        .filter(|key| !key.trim().is_empty())
        .map(|_| target)
}

#[tauri::command]
pub(crate) fn reserve_desktop_update(app: tauri::AppHandle) -> Result<bool, String> {
    if desktop_update_target(app).is_none() {
        return Err("当前安装包未配置应用内更新。".into());
    }
    Ok(UPDATE_GATE.reserve())
}

#[tauri::command]
pub(crate) fn release_desktop_update() {
    UPDATE_GATE.release();
    crate::DELIVERY_CHANGED.notify_one();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restart_waits_for_mail_and_account_activity_and_allows_retry() {
        let gate = UpdateGate(Mutex::new(UpdateState::default()));
        let send = gate.begin().unwrap();
        let account_change = gate.begin().unwrap();
        assert!(!gate.reserve());
        drop(send);
        assert!(!gate.reserve());
        drop(account_change);
        assert!(gate.reserve());
        assert!(gate.begin().is_none());
        assert!(!gate.reserve());
        gate.release();
        assert!(gate.begin().is_some());
    }
}
