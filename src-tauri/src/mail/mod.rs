pub(crate) mod authentication;
pub(crate) mod cache;
pub(crate) mod files;
pub(crate) mod folders;
pub mod gmail;
pub mod graph;
pub mod imap;
pub(crate) mod mime;
pub mod oauth;
pub(crate) mod pop3;
pub mod smtp;
pub mod sync;
pub(crate) mod tls;
pub mod unsubscribe;
pub(crate) mod watch;

use crate::db::{Database, SyncWindow};

/// 登录名。老内网服务器只认不带域名的账号（`zhaorundong@bwave` 要用 `zhaorundong` 登录），
/// 域名不含点时取本地部分，其余情况原样返回。
pub(crate) fn login_name(email: &str) -> &str {
    match email.rsplit_once('@') {
        Some((local, domain)) if !local.is_empty() && !domain.contains('.') => local,
        _ => email,
    }
}

/// How far back the last complete listing of a mailbox (Gmail) or folder (Outlook) reached.
/// Mail listed since then arrives through the provider's change feed, which only follows
/// what the listing covered; a longer download range than this needs a new listing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RangeFloor {
    All,
    Since(i64),
}

impl RangeFloor {
    /// Nothing saved: the listing was made before download ranges existed, so it covered all mail.
    pub(crate) fn read(db: &Database, account_id: &str, scope: &str) -> Result<Self, String> {
        Ok(match db.get_sync_cursor(account_id, scope)?.and_then(|raw| raw.parse::<i64>().ok()) {
            Some(since) => Self::Since(since),
            None => Self::All,
        })
    }

    pub(crate) fn covered(window: Option<SyncWindow>) -> Self {
        window.map_or(Self::All, |window| Self::Since(window.since_ms))
    }

    pub(crate) fn save(self, db: &Database, account_id: &str, scope: &str) -> Result<(), String> {
        match self {
            Self::All => db.clear_sync_cursor(account_id, scope),
            Self::Since(since) => db.set_sync_cursor(account_id, scope, &since.to_string()),
        }
    }

    /// Whether `window` reaches further back than this listing did.
    pub(crate) fn needs_relisting(self, window: Option<SyncWindow>) -> bool {
        match (self, window) {
            (Self::All, _) => false,
            (Self::Since(_), None) => true,
            (Self::Since(floor), Some(window)) => window.since_ms < floor,
        }
    }
}
