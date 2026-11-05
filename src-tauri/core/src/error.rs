//! Errors shown to the user. Messages never contain vault content.

use thiserror::Error;

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Error)]
pub enum Error {
    #[error("wrong_password")]
    WrongPassword,
    #[error("rate_limited")]
    RateLimited,
    #[error("locked")]
    Locked,
    #[error("vault_exists")]
    VaultExists,
    #[error("no_vault")]
    NoVault,
    #[error("corrupt")]
    Corrupt,
    #[error("too_large")]
    TooLarge,
    #[error("weak_password")]
    WeakPassword,
    #[error("reauth_required")]
    ReauthRequired,
    #[error("stale")]
    Stale,
    #[error("conflict")]
    Conflict,
    #[error("forbidden")]
    Forbidden,
    #[error("invalid_code")]
    InvalidCode,
    #[error("storage")]
    Storage,
    #[error("{0}")]
    Invalid(String),
}

impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        Error::Storage
    }
}

impl From<serde_json::Error> for Error {
    fn from(_: serde_json::Error) -> Self {
        Error::Corrupt
    }
}
