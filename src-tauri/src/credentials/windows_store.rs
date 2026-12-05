use super::{AccountSecret, SERVICE_NAME};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Write};
use std::path::PathBuf;
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};
use zeroize::Zeroize;

fn credential_path(account_id: &str) -> io::Result<PathBuf> {
    let local_data = dirs::data_local_dir().ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::NotFound,
            "Windows local app data is unavailable",
        )
    })?;
    let name = format!("{:x}.bin", Sha256::digest(account_id.as_bytes()));
    Ok(local_data
        .join(SERVICE_NAME)
        .join("account-secrets")
        .join(name))
}

enum Operation {
    Encrypt,
    Decrypt,
}

fn dpapi(bytes: &[u8], operation: Operation) -> io::Result<Vec<u8>> {
    let length = u32::try_from(bytes.len())
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "Credential is too large"))?;
    let input = CRYPT_INTEGER_BLOB {
        cbData: length,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };

    // DPAPI reads the input for the duration of the call and allocates the output.
    let ok = unsafe {
        match operation {
            Operation::Encrypt => CryptProtectData(
                &input,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            ),
            Operation::Decrypt => CryptUnprotectData(
                &input,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            ),
        }
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    if output.pbData.is_null() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "DPAPI returned no data",
        ));
    }

    // A successful call returns a blob of cbData bytes that must be freed with LocalFree.
    let data = unsafe {
        let output_bytes = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let data = output_bytes.to_vec();
        if matches!(operation, Operation::Decrypt) {
            output_bytes.zeroize();
        }
        LocalFree(output.pbData.cast());
        data
    };
    Ok(data)
}

pub(crate) fn account_has_secret(account_id: &str) -> Result<bool, String> {
    credential_path(account_id).and_then(|path| path.try_exists())
        .map_err(|_| super::WEBDAV_VAULT_ERROR.into())
}

pub fn save_secret(account_id: &str, secret: &AccountSecret) -> Result<(), String> {
    let payload = zeroize::Zeroizing::new(serde_json::to_vec(secret).map_err(|e| e.to_string())?);
    let write = || -> io::Result<()> {
        let encrypted = dpapi(&payload, Operation::Encrypt)?;
        let path = credential_path(account_id)?;
        let directory = path
            .parent()
            .expect("credential file has a parent directory");
        fs::create_dir_all(directory)?;
        let mut pending = tempfile::NamedTempFile::new_in(directory)?;
        pending.write_all(&encrypted)?;
        pending.as_file().sync_all()?;
        pending.persist(path)?;
        Ok(())
    };
    write().map_err(|e| format!("Failed to store Windows account credential: {e}"))
}

pub fn load_secret(account_id: &str) -> Result<AccountSecret, String> {
    let read = || -> io::Result<Vec<u8>> {
        let encrypted = fs::read(credential_path(account_id)?)?;
        dpapi(&encrypted, Operation::Decrypt)
    };
    let payload = zeroize::Zeroizing::new(read().map_err(|e| format!("Failed to read Windows account credential: {e}"))?);
    serde_json::from_slice(&payload).map_err(|e| format!("Corrupted credential payload: {e}"))
}

pub fn delete_secret(account_id: &str) -> Result<(), String> {
    match credential_path(account_id).and_then(fs::remove_file) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Failed to delete Windows account credential: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_account_store_encrypts_and_replaces_long_credentials() {
        let id = format!("ci-test-{}", uuid::Uuid::new_v4());
        let mut secret = AccountSecret {
            password: None,
            access_token: Some("test-access-token-".repeat(512)),
            refresh_token: Some("test-refresh-token-".repeat(256)),
            expires_at: Some(1),
            client_id: Some("test-client".into()),
        };

        save_secret(&id, &secret).unwrap();
        let original = load_secret(&id);
        let stored = fs::read(credential_path(&id).unwrap());
        secret.access_token = Some("replacement".into());
        secret.expires_at = Some(2);
        let replacement = save_secret(&id, &secret);
        let updated = load_secret(&id);
        let deleted = delete_secret(&id);

        deleted.unwrap();
        assert_eq!(
            original.unwrap().access_token,
            Some("test-access-token-".repeat(512))
        );
        assert!(!stored
            .unwrap()
            .windows(b"test-refresh-token-".len())
            .any(|bytes| bytes == b"test-refresh-token-"));
        replacement.unwrap();
        let updated = updated.unwrap();
        assert_eq!(updated.access_token.as_deref(), Some("replacement"));
        assert_eq!(updated.expires_at, Some(2));
        assert!(load_secret(&id).is_err());
        assert!(delete_secret(&id).is_ok());
    }

    #[test]
    fn windows_credential_manager_persists_keys_between_entries() {
        let provider = format!("ci-test-{}", uuid::Uuid::new_v4());
        super::super::save_translation_api_key(&provider, "test-key").unwrap();
        let reloaded = super::super::load_translation_api_key(&provider);
        super::super::delete_translation_api_key(&provider).unwrap();
        assert_eq!(reloaded.as_deref(), Some("test-key"));
        assert!(super::super::load_translation_api_key(&provider).is_none());
    }
}
