use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    XChaCha20Poly1305, XNonce,
};
use zeroize::Zeroizing;

use super::{Snapshot, INVALID_DATA};

const MAGIC: &[u8; 8] = b"WAFTDAV1";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 24;
const HEADER_LEN: usize = MAGIC.len() + SALT_LEN + NONCE_LEN;
pub(super) const MAX_FILE: usize = 1024 * 1024;
pub(super) type Salt = [u8; SALT_LEN];
pub(super) type Key = Zeroizing<[u8; 32]>;

pub(super) fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|_| "无法生成 WebDAV 加密密钥")?;
    Ok(bytes)
}

pub(super) fn salt(blob: &[u8]) -> Result<Salt, String> {
    if !(HEADER_LEN + 16..=MAX_FILE).contains(&blob.len()) || !blob.starts_with(MAGIC) {
        return Err(INVALID_DATA.into());
    }
    let mut salt = Salt::default();
    salt.copy_from_slice(&blob[MAGIC.len()..MAGIC.len() + SALT_LEN]);
    Ok(salt)
}

pub(super) fn derive(passphrase: &str, salt: &Salt) -> Result<Key, String> {
    // RFC 9106's memory-constrained profile. Run off the async worker.
    let params = Params::new(64 * 1024, 3, 4, Some(32)).map_err(|_| INVALID_DATA)?;
    let mut key = Zeroizing::new([0u8; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(passphrase.as_bytes(), salt, &mut *key)
        .map_err(|_| "无法生成 WebDAV 加密密钥")?;
    Ok(key)
}

pub(super) fn seal(snapshot: &Snapshot, key: &Key, salt: &Salt) -> Result<Vec<u8>, String> {
    let plain = Zeroizing::new(serde_json::to_vec(snapshot).map_err(|_| INVALID_DATA)?);
    if plain.len() > MAX_FILE - HEADER_LEN - 16 {
        return Err("WebDAV 同步文件超出大小限制".into());
    }
    let nonce = random::<NONCE_LEN>()?;
    let mut blob = Vec::with_capacity(HEADER_LEN + plain.len() + 16);
    blob.extend_from_slice(MAGIC);
    blob.extend_from_slice(salt);
    blob.extend_from_slice(&nonce);
    let ciphertext = XChaCha20Poly1305::new_from_slice(&**key)
        .map_err(|_| INVALID_DATA)?
        .encrypt(
            (&nonce).into(),
            Payload {
                msg: &plain,
                aad: &blob,
            },
        )
        .map_err(|_| INVALID_DATA)?;
    blob.extend(ciphertext);
    Ok(blob)
}

pub(super) fn open(blob: &[u8], key: &Key, expected_salt: &Salt) -> Result<Snapshot, String> {
    if &salt(blob)? != expected_salt {
        return Err("WebDAV 加密配置已更改，请重新连接".into());
    }
    let plain = Zeroizing::new(
        XChaCha20Poly1305::new_from_slice(&**key)
            .map_err(|_| INVALID_DATA)?
            .decrypt(
                XNonce::from_slice(&blob[MAGIC.len() + SALT_LEN..HEADER_LEN]),
                Payload {
                    msg: &blob[HEADER_LEN..],
                    aad: &blob[..HEADER_LEN],
                },
            )
            .map_err(|_| "同步密码错误或 WebDAV 文件已损坏")?,
    );
    let snapshot: Snapshot = serde_json::from_slice(&plain).map_err(|_| INVALID_DATA)?;
    snapshot.validate()?;
    Ok(snapshot)
}
