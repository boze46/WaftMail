use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension};

use super::Database;
use crate::{
    account_sync::{vault::Preferences, Local, LocalAccount, Profile, Stored, LOCAL_CHANGED},
    models::{AccountOrganization, AppSettings},
};

const KEY: &str = "webdav_account_sync_v1";
const VAULT_KEY: &str = "webdav_mail_credential_sync_v1";
const VAULT_SETTINGS_ERROR: &str = "无法保存邮箱凭据同步设置";
const SYNC_ACCOUNTS: &str = "SELECT id, email, display_name, provider, auth_method, color,
    signature, server_config_json, needs_reauth, last_synced_at, created_at, 0
    FROM accounts WHERE provider <> 'demo' AND (?1 IS NULL OR id = ?1)";

fn local_profiles(conn: &Connection, settings: &AppSettings) -> Result<Local, String> {
    let mut local = Local::new();
    for account in Database::read_accounts_in(conn, SYNC_ACCOUNTS, None)? {
        let organization = settings
            .account_organization
            .get(&account.id)
            .cloned()
            .unwrap_or_default();
        if let Some(profile) = Profile::from_account(&account, organization) {
            if local
                .insert(
                    profile.identity(),
                    LocalAccount {
                        id: account.id,
                        profile,
                    },
                )
                .is_some()
            {
                return Err("有重复的邮箱账号，请先在设置中处理后再同步".into());
            }
        }
    }
    Ok(local)
}

fn set_organization(
    settings: &mut AppSettings,
    id: String,
    organization: Option<AccountOrganization>,
) {
    if let Some(organization) =
        organization.filter(|value| *value != AccountOrganization::default())
    {
        settings.account_organization.insert(id, organization);
    } else {
        settings.account_organization.remove(&id);
    }
}

impl Database {
    pub(crate) fn mail_credential_sync(&self) -> Result<Option<Preferences>, String> {
        let conn = self.quick.lock().map_err(|_| VAULT_SETTINGS_ERROR)?;
        let value: Option<String> = conn
            .query_row(
                "SELECT value_json FROM kv_settings WHERE key = ?1",
                [VAULT_KEY],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| VAULT_SETTINGS_ERROR)?;
        value
            .map(|json| serde_json::from_str(&json).map_err(|_| VAULT_SETTINGS_ERROR.into()))
            .transpose()
    }

    pub(crate) fn save_mail_credential_sync(&self, prefs: &Preferences) -> Result<(), String> {
        let value = serde_json::to_string(prefs).map_err(|_| VAULT_SETTINGS_ERROR)?;
        let conn = self.conn.lock().map_err(|_| VAULT_SETTINGS_ERROR)?;
        conn.execute(
            "INSERT INTO kv_settings (key, value_json) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            params![VAULT_KEY, value],
        )
        .map_err(|_| VAULT_SETTINGS_ERROR)?;
        Ok(())
    }

    pub(crate) fn clear_mail_credential_sync(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| VAULT_SETTINGS_ERROR)?;
        conn.execute("DELETE FROM kv_settings WHERE key = ?1", [VAULT_KEY])
            .map_err(|_| VAULT_SETTINGS_ERROR)?;
        Ok(())
    }

    pub(crate) fn account_sync_local(&self) -> Result<Local, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        local_profiles(&conn, &Self::get_settings_in(&conn)?)
    }

    pub(crate) fn account_sync_state(&self) -> Result<Option<Stored>, String> {
        let conn = self.quick.lock().map_err(|e| e.to_string())?;
        let json: Option<String> = conn
            .query_row(
                "SELECT value_json FROM kv_settings WHERE key = ?1",
                [KEY],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| "无法读取 WebDAV 同步设置")?;
        json.map(|value| {
            serde_json::from_str(&value).map_err(|_| "无法读取 WebDAV 同步设置".into())
        })
        .transpose()
    }

    pub(crate) fn clear_account_sync_state(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM kv_settings WHERE key = ?1", [KEY])
            .map_err(|_| "无法保存 WebDAV 同步设置")?;
        Ok(())
    }

    pub(crate) fn apply_account_sync(
        &self,
        expected: &Local,
        next: &mut Stored,
    ) -> Result<bool, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|_| "无法保存 WebDAV 同步设置")?;
        let mut settings = Self::get_settings_in(&tx)?;
        if local_profiles(&tx, &settings)? != *expected {
            return Err(LOCAL_CHANGED.into());
        }
        let mut changed = false;
        for (identity, profile) in &next.remote.profiles {
            let existing = expected.get(identity);
            let effective = profile.on_device(existing);
            let id = match existing {
                Some(account) => {
                    if account.profile != effective {
                        // Existing credentials, starting server, timestamps and data stay with the
                        // same local ID. No synchronized value can redirect its authentication.
                        tx.execute(
                            "UPDATE accounts SET display_name = ?1, color = ?2, signature = ?3 WHERE id = ?4",
                            params![effective.display_name, effective.color, effective.signature, account.id],
                        ).map_err(|_| "无法应用 WebDAV 邮箱配置")?;
                        changed = true;
                    }
                    account.id.clone()
                }
                None => {
                    let account = effective.disconnected_account();
                    Self::insert_account_in(&tx, &account)?;
                    Self::ensure_default_folders_in(&tx, &account.id)?;
                    changed = true;
                    account.id
                }
            };
            set_organization(&mut settings, id, Some(effective.organization.clone()));
            next.local.insert(identity.clone(), effective);
        }
        // An account deleted on another device stops being shared. Its local mail remains.
        for (identity, account) in expected {
            if !next.local.contains_key(identity) {
                next.local.insert(identity.clone(), account.profile.clone());
            }
        }
        if changed {
            Self::save_settings_in(&tx, &settings)?;
        }
        let value = serde_json::to_string(next).map_err(|_| "无法保存 WebDAV 同步设置")?;
        tx.execute(
            "INSERT INTO kv_settings (key, value_json) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            params![KEY, value],
        )
        .map_err(|_| "无法保存 WebDAV 同步设置")?;
        tx.commit().map_err(|_| "无法保存 WebDAV 同步设置")?;
        Ok(changed)
    }

    pub(crate) fn save_settings_with_organization_patch(
        &self,
        mut settings: AppSettings,
        patch: BTreeMap<String, Option<AccountOrganization>>,
    ) -> Result<AppSettings, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        settings.account_organization = Self::get_settings_in(&conn)?.account_organization;
        for (id, organization) in patch {
            set_organization(&mut settings, id, organization);
        }
        Self::save_settings_in(&conn, &settings)?;
        Ok(settings)
    }
}
