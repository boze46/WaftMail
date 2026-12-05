use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};

use super::*;

pub(super) const UNFINISHED: &str = "请先处理待确认的邮箱凭据备份";
const SELECTION_CHANGED: &str = "邮箱凭据已更改，请撤回备份后重新选择";

#[derive(Serialize, Deserialize)]
struct Upload {
    before: Option<Version>,
    ciphertext: String,
}

#[derive(Serialize, Deserialize)]
struct Version {
    anchor: Anchor,
    etag: String,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Phase {
    Backup,
    Withdraw,
    Cleanup,
    Discard,
}

impl Phase {
    pub(super) fn has_remote_work(self) -> bool {
        matches!(self, Self::Backup | Self::Withdraw)
    }
}

/// Persist the exact approved ciphertext before sending it. The key stays in the system vault.
#[derive(Serialize, Deserialize)]
pub(crate) struct BackupOperation {
    prefs: Preferences,
    upload: Option<Upload>,
    phase: Phase,
}

impl BackupOperation {
    pub(crate) fn connection_id(&self) -> &str {
        &self.prefs.connection_id
    }

    pub(super) fn phase(&self) -> Phase {
        self.phase
    }

    pub(super) fn key_slot(&self) -> String {
        self.prefs.key_slot()
    }

    pub(super) fn approved(
        connection: &Connection,
        selected: BTreeMap<String, [u8; 32]>,
        before: Option<&RemoteFile>,
        snapshot: &Snapshot,
        key: &Key,
    ) -> Result<Self, String> {
        let (blob, anchor) = format::seal(snapshot, key)?;
        let before = before
            .map(|file| {
                let (_, anchor) = open_remote(file, key, None)?;
                let etag = file.etag.clone().ok_or(CHANGED)?;
                Ok::<_, String>(Version { anchor, etag })
            })
            .transpose()?;
        Ok(Self {
            prefs: Preferences {
                connection_id: connection.vault_id.clone(),
                selected,
                scope_id: Some(snapshot.scope_id.clone()),
                anchor,
            },
            upload: Some(Upload {
                before,
                ciphertext: URL_SAFE_NO_PAD.encode(blob),
            }),
            phase: Phase::Backup,
        })
    }

    pub(super) fn begin_withdrawal(prefs: Preferences) -> Self {
        Self {
            prefs,
            upload: None,
            phase: Phase::Withdraw,
        }
    }

    pub(super) fn withdraw(&mut self) {
        if self.phase == Phase::Backup {
            self.phase = Phase::Withdraw;
        }
    }

    fn open_upload(&self, key: &Key) -> Result<(Vec<u8>, Snapshot), String> {
        let upload = self.upload.as_ref().ok_or(INVALID_DATA)?;
        let bytes = URL_SAFE_NO_PAD
            .decode(&upload.ciphertext)
            .map_err(|_| INVALID_DATA)?;
        let (snapshot, sealed) = format::open(&bytes, key, Some(&self.prefs.anchor))?;
        if sealed != self.prefs.anchor {
            return Err(INVALID_DATA.into());
        }
        Ok((bytes, snapshot))
    }

    pub(super) async fn read_or_recover_key(
        &self,
        code: Option<String>,
    ) -> Result<Option<Key>, String> {
        if let Some(code) = code {
            let key = format::parse_recovery_code(code)?;
            if self.upload.is_some() {
                self.open_upload(&key)?;
            }
            Ok(Some(key))
        } else {
            Ok(read_key(self.key_slot()).await.ok())
        }
    }

    pub(super) async fn publish(
        &self,
        db: &Database,
        service: &Service,
        key: &Key,
        read_entries: impl FnOnce(&Database, &BTreeMap<String, [u8; 32]>) -> Result<Entries, String>
            + Send
            + 'static,
    ) -> Result<(), String> {
        let upload = self.upload.as_ref().ok_or(INVALID_DATA)?;
        let remote = service.read().await?;
        let current = remote
            .as_ref()
            .map(|file| open_remote(file, key, None))
            .transpose()?
            .map(|(_, anchor)| anchor);
        if current.as_ref() != Some(&self.prefs.anchor) {
            let etag = remote.as_ref().and_then(|file| file.etag.as_deref());
            if current.as_ref() != upload.before.as_ref().map(|version| &version.anchor)
                || etag != upload.before.as_ref().map(|version| version.etag.as_str())
            {
                return Err(CHANGED.into());
            }
            let (bytes, snapshot) = self.open_upload(key)?;
            let database = db.clone();
            let selected = self.prefs.selected.clone();
            let entries = native(move || read_entries(&database, &selected))
                .await
                .map_err(|error| {
                    if error == LOCAL_CHANGED || error == MISSING_CREDENTIAL {
                        SELECTION_CHANGED.into()
                    } else {
                        error
                    }
                })?;
            if entries != snapshot.entries {
                return Err(SELECTION_CHANGED.into());
            }
            service.write_bytes(remote.as_ref(), bytes.clone()).await?;
            service.verify_write(&bytes).await?;
        }
        db.finish_mail_credential_backup(Some(&self.prefs))
    }

    pub(super) async fn clear_remote(
        &mut self,
        db: &Database,
        service: &Service,
        key: &Key,
        supplied: bool,
    ) -> Result<(), String> {
        let remote = service.read().await?;
        let pending = self.upload.as_ref();
        if let Some(file) = &remote {
            let opened = open_remote(file, key, None);
            if pending.is_some_and(|upload| {
                file.etag.as_ref().is_some_and(|observed| {
                    upload
                        .before
                        .as_ref()
                        .is_none_or(|before| observed != &before.etag)
                })
            }) && opened
                .as_ref()
                .map_or(true, |(_, anchor)| anchor.id != self.prefs.anchor.id)
            {
                // Another device won the initial create. Its file already blocks our
                // If-None-Match request, and our unused key must not become a rollback anchor.
                self.upload = None;
                self.phase = Phase::Discard;
                return db.save_mail_credential_backup(self);
            }
            let (mut snapshot, anchor) = opened?;
            let baseline = pending.map_or(Some(&self.prefs.anchor), |upload| {
                upload.before.as_ref().map(|version| &version.anchor)
            });
            anchor.check_against(baseline)?;
            if anchor.id != self.prefs.anchor.id {
                return Err(CHANGED.into());
            }
            let own = snapshot.publisher.as_deref() == Some(self.connection_id());
            // Advance a version that a delayed PUT could still replace, while retaining
            // the other publisher's entries and publishing rights.
            let fence = pending
                .and_then(|upload| upload.before.as_ref())
                .is_some_and(|before| file.etag.as_ref() == Some(&before.etag));
            self.prefs.anchor = if own || fence {
                if own {
                    snapshot.publisher = None;
                    snapshot.entries.clear();
                }
                snapshot.revision =
                    next_revision(snapshot.revision.max(self.prefs.anchor.revision))?;
                snapshot.updated_at = Utc::now().timestamp_millis();
                service.write_verified(Some(file), &snapshot, key).await?
            } else {
                anchor
            };
        } else {
            if supplied && pending.is_none() {
                return Err(NO_FILE.into());
            }
            // An empty version blocks any late create and advances the known
            // rollback anchor, including when the old file is in a recycle bin.
            let empty = Snapshot {
                id: self.prefs.anchor.id.clone(),
                revision: next_revision(self.prefs.anchor.revision)?,
                publisher: None,
                scope_id: Uuid::new_v4().to_string(),
                updated_at: Utc::now().timestamp_millis(),
                entries: Entries::new(),
            };
            self.prefs.anchor = service.write_verified(None, &empty, key).await?;
        }
        self.prefs.selected.clear();
        self.prefs.scope_id = None;
        self.upload = None;
        self.phase = Phase::Cleanup;
        db.save_mail_credential_backup(self)
    }

    pub(super) async fn cleanup(self, db: &Database) -> Result<(), String> {
        let slot = self.key_slot();
        native(move || delete_webdav_secret(&slot)).await?;
        db.finish_mail_credential_backup((self.phase != Phase::Discard).then_some(&self.prefs))
    }
}
