//! The vault session: unlocking, saving, password changes, recovery, duress and migration.
//!
//! The data key (DEK) never changes when a password changes. Each password or recovery code only
//! wraps that key, so changing a password leaves every saved item readable.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

use crate::crypto::{self, Kdf, Key, Sealed};
use crate::error::{Error, Result};
use crate::masar::{self, ExportReport, Removed};
use crate::model;
use crate::storage::Store;

/// Part of every existing vault's encryption (from the app's old name), so it never changes.
const PAYLOAD_AAD: &[u8] = b"daftar:payload:v2";
const MIN_PASSWORD: usize = 8;
const MAX_PASSWORD: usize = 1024;
const SNAPSHOTS_KEPT: usize = 40;
/// How long a Production re-authentication lasts.
pub const GRANT_MS: i64 = 5 * 60_000;

/// Milliseconds since the Unix epoch. Injected so expiry can be tested.
pub type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;

pub fn system_clock() -> Clock {
    Arc::new(|| (OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000) as i64)
}

#[derive(Clone, Serialize, Deserialize)]
struct Wrap {
    kdf: Kdf,
    salt: String,
    #[serde(flatten)]
    sealed: Sealed,
}

#[derive(Clone, Serialize, Deserialize)]
struct Envelope {
    version: u32,
    password: Wrap,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    recovery: Option<Wrap>,
    #[serde(flatten)]
    payload: Sealed,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Real,
    Duress,
}

struct Session {
    mode: Mode,
    dek: Key,
    envelope: Envelope,
    data: Value,
}

struct Grant {
    token: String,
    expires: i64,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    /// First run: nothing on this device yet.
    Empty,
    /// A notebook from the old app is available to import.
    Legacy,
    Locked,
    Unlocked,
}

/// Result of importing an old vault.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyImport {
    /// The old recovery code and duress password no longer apply and must be set up again.
    pub recovery_reset: bool,
    pub duress_reset: bool,
}

pub struct Vault {
    main: Store,
    duress: Store,
    legacy_file: Option<PathBuf>,
    kdf: Kdf,
    clock: Clock,
    session: Option<Session>,
    failures: u32,
    next_attempt: i64,
    grants: HashMap<String, Grant>,
    snapshots: BTreeMap<u64, Value>,
    revision: u64,
    recovered_from: Option<String>,
    /// Wrong passwords typed at the lock screen since the last open, for the security audit.
    failed_unlocks: u32,
}

impl Vault {
    pub fn new(directory: impl Into<PathBuf>, legacy_file: Option<PathBuf>, kdf: Kdf, clock: Clock) -> Self {
        let directory: PathBuf = directory.into();
        Vault {
            duress: Store::new(directory.join("duress")),
            main: Store::new(directory),
            legacy_file,
            kdf,
            clock,
            session: None,
            failures: 0,
            next_attempt: 0,
            grants: HashMap::new(),
            snapshots: BTreeMap::new(),
            revision: 0,
            recovered_from: None,
            failed_unlocks: 0,
        }
    }

    pub fn data_folder(&self) -> &Path {
        self.main.directory()
    }

    pub fn is_real(&self) -> bool {
        self.session.as_ref().is_some_and(|s| s.mode == Mode::Real)
    }

    /// Backup file name used to open the vault, when the main file was damaged.
    pub fn recovered_from(&self) -> Option<&str> {
        self.recovered_from.as_deref()
    }

    pub fn status(&self) -> Status {
        if self.session.is_some() {
            Status::Unlocked
        } else if self.main.exists() {
            Status::Locked
        } else if self.legacy_file.as_deref().is_some_and(Path::is_file) {
            Status::Legacy
        } else {
            Status::Empty
        }
    }

    // ---- Creating and opening ----------------------------------------------------------------

    pub fn create(&mut self, password: &str) -> Result<Value> {
        if self.main.exists() {
            return Err(Error::VaultExists);
        }
        check_new_password(password)?;
        self.start_real(password, Key::random(), model::empty_notebook())?;
        self.public()
    }

    pub fn unlock(&mut self, password: &str) -> Result<Value> {
        self.check_rate()?;
        self.clear();
        if password.len() < MIN_PASSWORD || password.len() > MAX_PASSWORD {
            return self.fail();
        }
        let loaded = self.main.load()?.ok_or(Error::NoVault)?;
        let envelope: Envelope = serde_json::from_str(&loaded.text)?;
        // Both candidates cost the same, so timing does not reveal which vault opened.
        let real = unwrap(&envelope.password, password, "password");
        let decoy = match self.duress.load().ok().flatten() {
            Some(text) => serde_json::from_str::<Envelope>(&text.text).ok(),
            None => None,
        };
        let duress_key = match &decoy {
            Some(e) => unwrap(&e.password, password, "password").ok().map(|k| (k, e.clone())),
            None => {
                let _ = envelope.password.kdf.derive(password.as_bytes(), b"daftar-timing-salt");
                None
            }
        };
        let (mode, dek, envelope) = match (real, duress_key) {
            (Ok(key), _) => (Mode::Real, key, envelope),
            (_, Some((key, e))) => (Mode::Duress, key, e),
            _ => {
                self.failed_unlocks = self.failed_unlocks.saturating_add(1);
                return self.fail();
            }
        };
        let mut data: Value = serde_json::from_slice(&crypto::open(&dek, &envelope.payload, PAYLOAD_AAD)?)?;
        model::validate(&mut data)?;
        let failed_before = std::mem::take(&mut self.failed_unlocks);
        self.failures = 0;
        self.next_attempt = 0;
        self.recovered_from = loaded.recovered_from.filter(|_| mode == Mode::Real);
        self.session = Some(Session { mode, dek, envelope, data });
        self.remember();
        // Failed tries can't be written while locked (there is no key), so the next open says how many.
        let metadata = if failed_before > 0 { json!({"failedBefore": failed_before}) } else { Value::Null };
        self.record_with("UNLOCK", "local", metadata)?;
        self.public()
    }

    /// Imports the old app's vault. The old file is only ever read.
    pub fn import_legacy(&mut self, password: &str) -> Result<LegacyImport> {
        if self.main.exists() {
            return Err(Error::VaultExists);
        }
        self.check_rate()?;
        let path = self.legacy_file.clone().ok_or(Error::NoVault)?;
        let text = std::fs::read_to_string(path).map_err(|_| Error::NoVault)?;
        let Ok(mut data) = decrypt_legacy(&text, password) else { return self.fail() };
        model::validate(&mut data)?;
        let old: Value = serde_json::from_str(&text)?;
        let report = LegacyImport {
            recovery_reset: old.pointer("/security/recovery").is_some(),
            duress_reset: old.pointer("/security/duress").is_some(),
        };
        self.failures = 0;
        self.next_attempt = 0;
        self.start_real(password, Key::random(), data)?;
        Ok(report)
    }

    pub fn lock(&mut self) {
        self.clear();
    }

    fn start_real(&mut self, password: &str, dek: Key, data: Value) -> Result<()> {
        let password_wrap = wrap(self.kdf, &dek, password, "password")?;
        let payload = seal_data(&dek, &data)?;
        let envelope = Envelope { version: 2, password: password_wrap, recovery: None, payload };
        self.main.write(&serde_json::to_string(&envelope)?)?;
        self.clear();
        self.session = Some(Session { mode: Mode::Real, dek, envelope, data });
        self.remember();
        Ok(())
    }

    // ---- Reading and saving --------------------------------------------------------------------

    pub fn public(&self) -> Result<Value> {
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        Ok(model::public_view(&session.data, self.revision))
    }

    /// Saves the UI's copy of the notebook on top of the revision it was based on.
    pub fn save(&mut self, mut incoming: Value, tokens: &HashMap<String, String>) -> Result<Value> {
        let now_ms = (self.clock)();
        let current = self.session.as_ref().ok_or(Error::Locked)?.data.clone();
        model::validate(&mut incoming)?;
        let revision = incoming.get("_revision").and_then(Value::as_u64).unwrap_or(self.revision);
        let base = self.snapshots.get(&revision).cloned().ok_or(Error::Stale)?;
        let locked: Vec<Value> =
            base["entries"].as_array().into_iter().flatten().filter(|e| model::is_production_secret(e)).cloned().collect();
        for old in locked {
            let id = old["id"].as_str().unwrap_or_default().to_string();
            let entries = incoming["entries"].as_array_mut().ok_or(Error::Corrupt)?;
            let Some(next) = entries.iter_mut().find(|e| e["id"].as_str() == Some(id.as_str())) else {
                if !self.grant_valid(&id, tokens.get(&id).map(String::as_str), now_ms) {
                    return Err(Error::ReauthRequired);
                }
                continue;
            };
            if next.get("lockedProduction").is_some() {
                if next["kind"] != old["kind"] || next["environment"] != old["environment"] {
                    return Err(Error::ReauthRequired);
                }
                let favorite = next["favorite"].clone();
                *next = old;
                next["favorite"] = favorite;
            } else if !self.grant_valid(&id, tokens.get(&id).map(String::as_str), now_ms) {
                return Err(Error::ReauthRequired);
            }
        }
        for entry in incoming["entries"].as_array_mut().ok_or(Error::Corrupt)? {
            if let Some(item) = entry.as_object_mut() {
                item.remove("lockedProduction");
            }
        }
        let mut merged = model::merge(&base, &incoming, &current)?;
        if let Some(root) = merged.as_object_mut() {
            root.remove("_revision");
        }
        model::track(&current, &mut merged)?;
        self.persist(merged)?;
        self.public()
    }

    fn persist(&mut self, mut data: Value) -> Result<()> {
        model::validate(&mut data)?;
        let now = self.now_datetime();
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        let mut envelope = session.envelope.clone();
        envelope.payload = seal_data(&session.dek, &data)?;
        let text = serde_json::to_string(&envelope)?;
        if session.mode == Mode::Real {
            // Taken first, so the day's backup holds the state from before this change.
            let _ = self.main.daily_backup(now);
            self.main.write(&text)?;
        } else {
            self.duress.write(&text)?;
        }
        let session = self.session.as_mut().ok_or(Error::Locked)?;
        session.envelope = envelope;
        session.data = data;
        self.revision += 1;
        self.remember();
        Ok(())
    }

    // ---- Production credentials ------------------------------------------------------------------

    pub fn reauthenticate(&mut self, id: &str, password: &str) -> Result<Value> {
        self.verify_active(password)?;
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        let entry = find_entry(&session.data, id).filter(|e| model::is_production_secret(e));
        entry.ok_or(Error::Forbidden)?;
        let token = crypto::random_b64(32);
        let expires = (self.clock)() + GRANT_MS;
        self.grants.insert(id.to_string(), Grant { token: token.clone(), expires });
        Ok(json!({"token": token, "expiresAt": expires}))
    }

    pub fn reveal(&mut self, id: &str, token: &str) -> Result<Value> {
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        if !self.grant_valid(id, Some(token), (self.clock)()) {
            return Err(Error::ReauthRequired);
        }
        let entry =
            find_entry(&session.data, id).filter(|e| model::is_production_secret(e)).cloned().ok_or(Error::Forbidden)?;
        let expires = self.grants[id].expires;
        self.record("REVEAL", id)?;
        Ok(json!({"entry": entry, "expiresAt": expires}))
    }

    fn grant_valid(&self, id: &str, token: Option<&str>, now_ms: i64) -> bool {
        match (self.grants.get(id), token) {
            (Some(grant), Some(token)) => {
                grant.expires > now_ms && crypto::constant_eq(grant.token.as_bytes(), token.as_bytes())
            }
            _ => false,
        }
    }

    // ---- Passwords, recovery and duress ----------------------------------------------------------

    /// Re-wraps the data key only. Stored data is not re-encrypted, so everything stays readable.
    pub fn change_password(&mut self, current: &str, new_password: &str, code: Option<&str>) -> Result<()> {
        self.require_real()?;
        self.verify_active(current)?;
        self.require_second_factor(code)?;
        check_new_password(new_password)?;
        if self.is_duress_password(new_password) {
            return Err(Error::WeakPassword);
        }
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        let password = wrap(self.kdf, &session.dek, new_password, "password")?;
        self.update_envelope(|envelope| envelope.password = password)?;
        self.audit_security("PASSWORD_CHANGED")
    }

    /// Creates or replaces the recovery code. It is shown once and never stored.
    pub fn new_recovery_code(&mut self, password: &str) -> Result<String> {
        self.require_real()?;
        self.verify_active(password)?;
        let code = crypto::new_recovery_code();
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        let recovery = wrap(self.kdf, &session.dek, &crypto::normalize_recovery_code(&code), "recovery")?;
        self.update_envelope(|envelope| envelope.recovery = Some(recovery))?;
        self.audit_security("RECOVERY_CODE_CREATED")?;
        Ok(code)
    }

    /// Inactivity limit for the open notebook, or None when locked or turned off.
    pub fn auto_lock_minutes(&self) -> Option<u64> {
        let session = self.session.as_ref()?;
        let minutes = session.data.pointer("/settings/autoLockMinutes").and_then(Value::as_u64);
        Some(minutes.unwrap_or(model::AUTO_LOCK_DEFAULT)).filter(|m| *m > 0)
    }

    pub fn has_recovery(&self) -> bool {
        self.main.load().ok().flatten().and_then(|l| serde_json::from_str::<Envelope>(&l.text).ok()).is_some_and(|e| e.recovery.is_some())
    }

    /// Sets a new password with the recovery code, and issues a fresh code: each works only once.
    /// Everything stays readable because the code unwraps the same data key.
    pub fn recover(&mut self, code: &str, new_password: &str, phone_code: Option<&str>) -> Result<String> {
        self.check_rate()?;
        check_new_password(new_password)?;
        let loaded = self.main.load()?.ok_or(Error::NoVault)?;
        let mut envelope: Envelope = serde_json::from_str(&loaded.text)?;
        let Some(recovery) = envelope.recovery.clone() else { return self.fail_with(Error::InvalidCode) };
        let normalized = crypto::normalize_recovery_code(code);
        let Ok(dek) = unwrap(&recovery, &normalized, "recovery") else { return self.fail_with(Error::InvalidCode) };
        let mut data: Value = serde_json::from_slice(&crypto::open(&dek, &envelope.payload, PAYLOAD_AAD)?)?;
        model::validate(&mut data)?;
        if !self.second_factor_ok(&data, phone_code) {
            return self.fail_with(Error::InvalidCode);
        }
        self.failures = 0;
        self.next_attempt = 0;
        let fresh = crypto::new_recovery_code();
        envelope.password = wrap(self.kdf, &dek, new_password, "password")?;
        envelope.recovery = Some(wrap(self.kdf, &dek, &crypto::normalize_recovery_code(&fresh), "recovery")?);
        model::push_audit(&mut data, model::security_row(new_id(), "PASSWORD_RESET", "local", &self.now_text(), Value::Null))?;
        envelope.payload = seal_data(&dek, &data)?;
        self.main.write(&serde_json::to_string(&envelope)?)?;
        self.clear();
        Ok(fresh)
    }

    /// Sets the duress password. Its notebook starts empty and is a separate encrypted vault.
    pub fn set_duress(&mut self, password: &str, duress_password: &str) -> Result<()> {
        self.require_real()?;
        self.verify_active(password)?;
        check_new_password(duress_password)?;
        if password == duress_password {
            return Err(Error::WeakPassword);
        }
        let dek = Key::random();
        let data = model::empty_notebook();
        let envelope = Envelope {
            version: 2,
            password: wrap(self.kdf, &dek, duress_password, "password")?,
            recovery: None,
            payload: seal_data(&dek, &data)?,
        };
        self.duress.write(&serde_json::to_string(&envelope)?)?;
        self.audit_security("DURESS_CONFIGURED")
    }

    pub fn disable_duress(&mut self, password: &str) -> Result<()> {
        self.require_real()?;
        self.verify_active(password)?;
        match std::fs::remove_file(self.duress.file()) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(Error::Storage),
            _ => {}
        }
        self.audit_security("DURESS_DISABLED")
    }

    // ---- Phone authenticator ---------------------------------------------------------------------

    /// True once a phone has been linked and confirmed.
    pub fn phone_linked(&self) -> bool {
        self.session.as_ref().is_some_and(|s| !phone_secret(&s.data).is_empty())
    }

    fn second_factor_ok(&self, data: &Value, code: Option<&str>) -> bool {
        let secret = phone_secret(data);
        if secret.is_empty() {
            return true;
        }
        let Ok(bytes) = crypto::base32_decode(secret) else { return false };
        code.is_some_and(|c| crypto::totp_verify(&bytes, c, (self.clock)() / 1000))
    }

    fn require_second_factor(&mut self, code: Option<&str>) -> Result<()> {
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        if self.second_factor_ok(&session.data, code) {
            return Ok(());
        }
        self.fail_with(Error::InvalidCode)
    }

    // ---- Backups ---------------------------------------------------------------------------------

    /// A portable backup, protected by the current password.
    pub fn export(&mut self, password: &str, code: Option<&str>) -> Result<String> {
        self.verify_active(password)?;
        self.require_second_factor(code)?;
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        let mut envelope = session.envelope.clone();
        envelope.recovery = None;
        envelope.payload = seal_data(&session.dek, &session.data)?;
        let text = serde_json::to_string(&envelope)?;
        self.note_done("lastBackupAt", "BACKUP_EXPORTED")?;
        Ok(text)
    }

    // ---- Masar (D3) ------------------------------------------------------------------------------

    /// The plain export Masar's one-time import reads (SM.1): the work parts only, never an account,
    /// money, the audit or anything that looks like a secret. Needs the password, like a backup.
    pub fn export_masar(&mut self, password: &str) -> Result<(String, ExportReport)> {
        self.require_real()?;
        self.verify_active(password)?;
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        let (file, report) = masar::export(&session.data, &self.now_text());
        let text = serde_json::to_string_pretty(&file)?;
        self.note_done("masarExportAt", "MASAR_EXPORTED")?;
        Ok((text, report))
    }

    /// Removes the parts that moved to Masar (SM.3), only after an export, and only after a copy of
    /// the whole vault is kept in `backups`.
    pub fn remove_moved(&mut self, password: &str) -> Result<Removed> {
        self.require_real()?;
        self.verify_active(password)?;
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        if session.data.pointer("/vaultInfo/masarExportAt").and_then(Value::as_str).is_none() {
            return Err(Error::Forbidden);
        }
        let mut data = session.data.clone();
        self.main.safety_copy(self.now_datetime())?;
        let removed = masar::remove_moved(&mut data);
        let row = model::security_row(new_id(), "MOVED_TO_MASAR", "local", &self.now_text(), Value::Null);
        model::push_audit(&mut data, row)?;
        self.persist(data)?;
        Ok(removed)
    }

    /// Replaces this device's notebook with a backup.
    ///
    /// When a notebook exists its own password is required, so nobody at the lock screen can
    /// overwrite it. The replaced vault is first copied into `backups`.
    pub fn restore(&mut self, text: &str, backup_password: &str, current_password: Option<&str>) -> Result<()> {
        self.check_rate()?;
        if self.session.as_ref().is_some_and(|s| s.mode == Mode::Duress) {
            return Err(Error::Forbidden);
        }
        if self.main.exists() {
            let loaded = self.main.load()?.ok_or(Error::NoVault)?;
            let envelope: Envelope = serde_json::from_str(&loaded.text)?;
            let current = current_password.ok_or(Error::WrongPassword)?;
            if unwrap(&envelope.password, current, "password").is_err() {
                return self.fail();
            }
        }
        let Ok((dek, mut data)) = open_backup(text, backup_password) else { return self.fail() };
        model::validate(&mut data)?;
        model::push_audit(&mut data, model::security_row(new_id(), "RESTORED", "local", &self.now_text(), Value::Null))?;
        self.failures = 0;
        self.next_attempt = 0;
        if self.main.exists() {
            self.main.safety_copy(self.now_datetime())?;
        }
        self.start_real(backup_password, dek, data)?;
        self.clear();
        Ok(())
    }

    // ---- Internals -------------------------------------------------------------------------------

    fn update_envelope(&mut self, change: impl FnOnce(&mut Envelope)) -> Result<()> {
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        let mut envelope = session.envelope.clone();
        change(&mut envelope);
        self.main.write(&serde_json::to_string(&envelope)?)?;
        self.session.as_mut().ok_or(Error::Locked)?.envelope = envelope;
        Ok(())
    }

    fn audit_security(&mut self, action: &str) -> Result<()> {
        self.record(action, "local")
    }

    /// Writes one security event (SM.7): open, reveal, copy, export, restore, password changes.
    /// It holds the action, the time and at most an item id, never a name or a value.
    pub fn record(&mut self, action: &str, entity: &str) -> Result<()> {
        self.record_with(action, entity, Value::Null)
    }

    fn record_with(&mut self, action: &str, entity: &str, metadata: Value) -> Result<()> {
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        let mut data = session.data.clone();
        model::push_audit(&mut data, model::security_row(new_id(), action, entity, &self.now_text(), metadata))?;
        self.persist(data)
    }

    /// Notes when something was last done (a backup, a Masar export), with its audit row. Kept
    /// apart from settings so the UI can't change it.
    fn note_done(&mut self, field: &str, action: &str) -> Result<()> {
        let now = self.now_text();
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        let mut data = session.data.clone();
        if !data.get("vaultInfo").is_some_and(Value::is_object) {
            data["vaultInfo"] = json!({});
        }
        data["vaultInfo"][field] = json!(now);
        model::push_audit(&mut data, model::security_row(new_id(), action, "local", &now, Value::Null))?;
        self.persist(data)
    }

    fn require_real(&self) -> Result<()> {
        match &self.session {
            Some(s) if s.mode == Mode::Real => Ok(()),
            Some(_) => Err(Error::Forbidden),
            None => Err(Error::Locked),
        }
    }

    fn verify_active(&mut self, password: &str) -> Result<()> {
        self.check_rate()?;
        let session = self.session.as_ref().ok_or(Error::Locked)?;
        if password.len() > MAX_PASSWORD || unwrap(&session.envelope.password, password, "password").is_err() {
            return self.fail();
        }
        self.failures = 0;
        self.next_attempt = 0;
        Ok(())
    }

    fn is_duress_password(&self, password: &str) -> bool {
        let envelope = self.duress.load().ok().flatten().and_then(|l| serde_json::from_str::<Envelope>(&l.text).ok());
        envelope.is_some_and(|e| unwrap(&e.password, password, "password").is_ok())
    }

    fn check_rate(&self) -> Result<()> {
        if (self.clock)() < self.next_attempt {
            return Err(Error::RateLimited);
        }
        Ok(())
    }

    fn fail<T>(&mut self) -> Result<T> {
        self.fail_with(Error::WrongPassword)
    }

    fn fail_with<T>(&mut self, error: Error) -> Result<T> {
        self.failures = self.failures.saturating_add(1);
        let delay = (250i64 << self.failures.min(7)).min(30_000);
        self.next_attempt = (self.clock)() + delay;
        Err(error)
    }

    fn clear(&mut self) {
        self.session = None;
        self.grants.clear();
        self.snapshots.clear();
        self.revision = 0;
        self.recovered_from = None;
    }

    fn remember(&mut self) {
        if let Some(session) = &self.session {
            self.snapshots.insert(self.revision, session.data.clone());
        }
        while self.snapshots.len() > SNAPSHOTS_KEPT {
            self.snapshots.pop_first();
        }
    }

    fn now_datetime(&self) -> OffsetDateTime {
        OffsetDateTime::from_unix_timestamp((self.clock)() / 1000).unwrap_or(OffsetDateTime::UNIX_EPOCH)
    }

    fn now_text(&self) -> String {
        self.now_datetime().format(&Rfc3339).unwrap_or_default()
    }
}

fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

fn phone_secret(data: &Value) -> &str {
    data.pointer("/security/totp/secret").and_then(Value::as_str).unwrap_or("")
}

fn find_entry<'a>(data: &'a Value, id: &str) -> Option<&'a Value> {
    data["entries"].as_array()?.iter().find(|e| e["id"].as_str() == Some(id))
}

fn check_new_password(password: &str) -> Result<()> {
    if password.chars().count() < MIN_PASSWORD || password.len() > MAX_PASSWORD {
        return Err(Error::WeakPassword);
    }
    Ok(())
}

fn wrap(kdf: Kdf, dek: &Key, secret: &str, purpose: &str) -> Result<Wrap> {
    let salt = crypto::random_b64(16);
    let wrapping = kdf.derive(secret.as_bytes(), &crypto::b64_decode(&salt)?)?;
    let sealed = crypto::seal(&wrapping, dek.as_bytes(), kdf.aad(purpose, &salt).as_bytes())?;
    Ok(Wrap { kdf, salt, sealed })
}

fn unwrap(wrapped: &Wrap, secret: &str, purpose: &str) -> Result<Key> {
    let wrapping = wrapped.kdf.derive(secret.as_bytes(), &crypto::b64_decode(&wrapped.salt)?)?;
    let bytes = crypto::open(&wrapping, &wrapped.sealed, wrapped.kdf.aad(purpose, &wrapped.salt).as_bytes())?;
    Key::from_slice(&bytes)
}

fn seal_data(dek: &Key, data: &Value) -> Result<Sealed> {
    crypto::seal(dek, serde_json::to_string(data)?.as_bytes(), PAYLOAD_AAD)
}

/// Opens a backup in the current format, or in the old app's format.
fn open_backup(text: &str, password: &str) -> Result<(Key, Value)> {
    let raw: Value = serde_json::from_str(text)?;
    if raw["version"].as_u64() == Some(1) {
        return Ok((Key::random(), decrypt_legacy(text, password)?));
    }
    let envelope: Envelope = serde_json::from_value(raw)?;
    let dek = unwrap(&envelope.password, password, "password")?;
    let data = serde_json::from_slice(&crypto::open(&dek, &envelope.payload, PAYLOAD_AAD)?)?;
    Ok((dek, data))
}

/// Reads the original format: PBKDF2-SHA256, AES-256-GCM, no additional data.
fn decrypt_legacy(text: &str, password: &str) -> Result<Value> {
    let raw: Value = serde_json::from_str(text)?;
    if raw["version"].as_u64() != Some(1) {
        return Err(Error::Corrupt);
    }
    let salt = crypto::b64_decode(raw["salt"].as_str().ok_or(Error::Corrupt)?)?;
    let sealed = Sealed {
        iv: raw["iv"].as_str().ok_or(Error::Corrupt)?.to_string(),
        data: raw["data"].as_str().ok_or(Error::Corrupt)?.to_string(),
    };
    let key = crypto::legacy_pbkdf2(password.as_bytes(), &salt);
    Ok(serde_json::from_slice(&crypto::open(&key, &sealed, b"")?)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicI64, Ordering};

    const PASSWORD: &str = "correct-horse-1";

    struct Fixture {
        dir: tempfile::TempDir,
        time: Arc<AtomicI64>,
    }

    impl Fixture {
        fn new() -> Self {
            Fixture { dir: tempfile::tempdir().unwrap(), time: Arc::new(AtomicI64::new(1_800_000_000_000)) }
        }
        fn vault(&self) -> Vault {
            let time = self.time.clone();
            let legacy = self.dir.path().join("old").join("vault.json");
            Vault::new(self.dir.path().join("data"), Some(legacy), Kdf::TEST, Arc::new(move || time.load(Ordering::SeqCst)))
        }
        fn advance(&self, ms: i64) {
            self.time.fetch_add(ms, Ordering::SeqCst);
        }
        fn write_legacy(&self, text: &str) {
            std::fs::create_dir_all(self.dir.path().join("old")).unwrap();
            std::fs::write(self.dir.path().join("old").join("vault.json"), text).unwrap();
        }
        fn legacy_text(&self) -> String {
            std::fs::read_to_string(self.dir.path().join("old").join("vault.json")).unwrap()
        }
    }

    fn note(id: &str, title: &str) -> Value {
        json!({"id": id, "kind": "note", "noteType": "other", "title": title, "body": "saved text", "updated": "2026-11-05T10:00:00Z"})
    }

    fn production(id: &str) -> Value {
        json!({"id": id, "kind": "credential", "title": "Prod DB", "body": "b", "secret": "hunter2", "username": "root",
               "url": "", "environment": "Production", "favorite": false, "updated": "2026-11-05T10:00:00Z"})
    }

    fn add(vault: &mut Vault, entry: Value) {
        let mut view = vault.public().unwrap();
        view["entries"].as_array_mut().unwrap().push(entry);
        vault.save(view, &HashMap::new()).unwrap();
    }

    fn titles(view: &Value) -> Vec<String> {
        view["entries"].as_array().unwrap().iter().map(|e| e["title"].as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn first_run_is_empty_then_locked_after_create() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        assert_eq!(vault.status(), Status::Empty);
        vault.create(PASSWORD).unwrap();
        assert_eq!(vault.status(), Status::Unlocked);
        vault.lock();
        assert_eq!(vault.status(), Status::Locked);
    }

    #[test]
    fn create_refuses_to_replace_an_existing_vault() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        vault.lock();
        assert!(matches!(vault.create("another-password"), Err(Error::VaultExists)));
    }

    #[test]
    fn unlock_never_creates_a_vault() {
        let fx = Fixture::new();
        assert!(matches!(fx.vault().unlock(PASSWORD), Err(Error::NoVault)));
    }

    #[test]
    fn data_survives_a_restart_and_the_file_is_encrypted() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, note("n", "Private title"));
        let raw = std::fs::read_to_string(fx.dir.path().join("data").join("vault.qifl")).unwrap();
        assert!(!raw.contains("Private title"));
        assert!(!raw.contains("saved text"));
        let mut reopened = fx.vault();
        assert_eq!(titles(&reopened.unlock(PASSWORD).unwrap()), ["Private title"]);
    }

    #[test]
    fn two_devices_never_share_data() {
        let (a, b) = (Fixture::new(), Fixture::new());
        let (mut first, mut second) = (a.vault(), b.vault());
        first.create(PASSWORD).unwrap();
        add(&mut first, note("n", "Only on device A"));
        assert_eq!(second.status(), Status::Empty);
        second.create(PASSWORD).unwrap();
        assert!(titles(&second.public().unwrap()).is_empty());
    }

    #[test]
    fn wrong_password_is_rejected_and_slowed() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        vault.lock();
        assert!(matches!(vault.unlock("wrong-password"), Err(Error::WrongPassword)));
        assert!(matches!(vault.unlock(PASSWORD), Err(Error::RateLimited)));
        fx.advance(31_000);
        vault.unlock(PASSWORD).unwrap();
    }

    #[test]
    fn auto_lock_defaults_on_and_can_be_turned_off() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        assert_eq!(vault.auto_lock_minutes(), None);
        vault.create(PASSWORD).unwrap();
        assert_eq!(vault.auto_lock_minutes(), Some(model::AUTO_LOCK_DEFAULT));
        let mut view = vault.public().unwrap();
        view["settings"]["autoLockMinutes"] = json!(0);
        vault.save(view, &HashMap::new()).unwrap();
        assert_eq!(vault.auto_lock_minutes(), None);
    }

    #[test]
    fn locking_clears_access() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        vault.lock();
        assert!(matches!(vault.public(), Err(Error::Locked)));
        assert!(matches!(vault.save(json!({}), &HashMap::new()), Err(Error::Locked)));
    }

    #[test]
    fn changing_the_password_keeps_all_data_readable() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, note("n", "Still here"));
        vault.change_password(PASSWORD, "brand-new-password", None).unwrap();
        add(&mut vault, note("m", "Added after change"));
        vault.lock();
        fx.advance(60_000);
        assert!(vault.unlock(PASSWORD).is_err());
        fx.advance(60_000);
        let view = vault.unlock("brand-new-password").unwrap();
        assert_eq!(titles(&view), ["Still here", "Added after change"]);
        assert_eq!(view["entries"][0]["body"], "saved text");
    }

    #[test]
    fn changing_the_password_needs_the_current_one() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        assert!(matches!(vault.change_password("wrong-password", "brand-new-password", None), Err(Error::WrongPassword)));
        fx.advance(31_000);
        vault.lock();
        vault.unlock(PASSWORD).unwrap();
    }

    #[test]
    fn short_passwords_are_refused() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        assert!(matches!(vault.create("short"), Err(Error::WeakPassword)));
        vault.create(PASSWORD).unwrap();
        assert!(matches!(vault.change_password(PASSWORD, "short", None), Err(Error::WeakPassword)));
    }

    #[test]
    fn linked_phone_is_required_to_change_the_password() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        let secret = crypto::base32_encode(b"12345678901234567890");
        let mut data = vault.session.as_ref().unwrap().data.clone();
        data["security"] = json!({"totp": {"secret": secret}});
        vault.persist(data).unwrap();
        assert!(matches!(vault.change_password(PASSWORD, "brand-new-password", None), Err(Error::InvalidCode)));
        fx.advance(31_000);
        assert!(matches!(vault.change_password(PASSWORD, "brand-new-password", Some("000000")), Err(Error::InvalidCode)));
        fx.advance(31_000);
        let code = crypto::totp(b"12345678901234567890", (vault.clock)() / 1000);
        vault.change_password(PASSWORD, "brand-new-password", Some(&code)).unwrap();
        assert!(!vault.public().unwrap().to_string().contains(&secret), "the phone secret must stay out of the UI");
    }

    #[test]
    fn recovery_code_resets_the_password_and_keeps_data() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, note("n", "Recover me"));
        let code = vault.new_recovery_code(PASSWORD).unwrap();
        vault.lock();
        let fresh = vault.recover(&code.to_lowercase(), "after-recovery-1", None).unwrap();
        assert_ne!(code, fresh);
        assert_eq!(titles(&vault.unlock("after-recovery-1").unwrap()), ["Recover me"]);
        vault.lock();
        assert!(matches!(vault.recover(&code, "again-recovery-1", None), Err(Error::InvalidCode)), "codes work once");
        fx.advance(31_000);
        vault.recover(&fresh, "again-recovery-1", None).unwrap();
        assert_eq!(titles(&vault.unlock("again-recovery-1").unwrap()), ["Recover me"]);
    }

    #[test]
    fn recovery_without_setup_fails() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        vault.lock();
        assert!(matches!(vault.recover("AAAA-BBBB", "after-recovery-1", None), Err(Error::InvalidCode)));
    }

    #[test]
    fn duress_password_opens_a_separate_empty_notebook() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, note("n", "Real secret"));
        vault.set_duress(PASSWORD, "panic-password").unwrap();
        vault.lock();
        let decoy = vault.unlock("panic-password").unwrap();
        assert!(titles(&decoy).is_empty());
        assert!(!vault.is_real());
        add(&mut vault, note("d", "Decoy note"));
        assert!(matches!(vault.new_recovery_code("panic-password"), Err(Error::Forbidden)));
        assert!(matches!(vault.restore("{}", "x", None), Err(Error::Forbidden)));
        vault.lock();
        assert_eq!(titles(&vault.unlock(PASSWORD).unwrap()), ["Real secret"]);
    }

    #[test]
    fn duress_password_must_differ_and_can_be_disabled() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        assert!(matches!(vault.set_duress(PASSWORD, PASSWORD), Err(Error::WeakPassword)));
        vault.set_duress(PASSWORD, "panic-password").unwrap();
        vault.disable_duress(PASSWORD).unwrap();
        vault.lock();
        assert!(matches!(vault.unlock("panic-password"), Err(Error::WrongPassword)));
    }

    #[test]
    fn production_credentials_stay_masked_until_reauthenticated() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, production("p"));
        let view = vault.public().unwrap();
        assert!(!view.to_string().contains("hunter2"));
        assert!(matches!(vault.reveal("p", "made-up"), Err(Error::ReauthRequired)));
        assert!(vault.reauthenticate("p", "wrong-password").is_err());
        fx.advance(31_000);
        let grant = vault.reauthenticate("p", PASSWORD).unwrap();
        let token = grant["token"].as_str().unwrap();
        assert_eq!(vault.reveal("p", token).unwrap()["entry"]["secret"], "hunter2");
        fx.advance(GRANT_MS + 1);
        assert!(matches!(vault.reveal("p", token), Err(Error::ReauthRequired)));
    }

    #[test]
    fn saving_a_masked_card_keeps_the_hidden_secret() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, production("p"));
        add(&mut vault, note("n", "other"));
        let grant = vault.reauthenticate("p", PASSWORD).unwrap();
        let revealed = vault.reveal("p", grant["token"].as_str().unwrap()).unwrap();
        assert_eq!(revealed["entry"]["secret"], "hunter2");
    }

    #[test]
    fn editing_production_needs_a_valid_grant() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, production("p"));
        let mut view = vault.public().unwrap();
        view["entries"][0] = json!({"id": "p", "kind": "credential", "title": "x", "body": "", "environment": "Personal"});
        assert!(matches!(vault.save(view, &HashMap::new()), Err(Error::ReauthRequired)));
    }

    #[test]
    fn deleting_production_needs_a_valid_grant() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, production("p"));
        let mut view = vault.public().unwrap();
        view["entries"] = json!([]);
        assert!(matches!(vault.save(view.clone(), &HashMap::new()), Err(Error::ReauthRequired)));
        let grant = vault.reauthenticate("p", PASSWORD).unwrap();
        let tokens = HashMap::from([("p".to_string(), grant["token"].as_str().unwrap().to_string())]);
        assert!(titles(&vault.save(view, &tokens).unwrap()).is_empty());
    }

    #[test]
    fn ui_cannot_forge_audit_or_phone_settings() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, note("n", "x"));
        let mut view = vault.public().unwrap();
        let real_audit = view["audit"].clone();
        view["audit"] = json!([]);
        view["security"] = json!({"totp": {"secret": "AAAA"}});
        let saved = vault.save(view, &HashMap::new()).unwrap();
        assert_eq!(saved["audit"], real_audit);
        assert!(!vault.phone_linked());
    }

    #[test]
    fn stale_or_conflicting_saves_are_refused() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, note("n", "first"));
        let mut older = vault.public().unwrap();
        let mut newer = vault.public().unwrap();
        newer["entries"][0]["title"] = json!("window one");
        vault.save(newer, &HashMap::new()).unwrap();
        older["entries"][0]["title"] = json!("window two");
        assert!(matches!(vault.save(older, &HashMap::new()), Err(Error::Conflict)));
        let mut unknown = vault.public().unwrap();
        unknown["_revision"] = json!(999_999);
        assert!(matches!(vault.save(unknown, &HashMap::new()), Err(Error::Stale)));
    }

    fn actions(view: &Value) -> Vec<String> {
        view["audit"].as_array().unwrap().iter().map(|r| r["action"].as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn opening_is_audited_with_the_failed_tries_before_it() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        vault.lock();
        assert!(vault.unlock("wrong-password").is_err());
        fx.advance(31_000);
        let view = vault.unlock(PASSWORD).unwrap();
        assert_eq!(actions(&view), ["UNLOCK"]);
        assert_eq!(view["audit"][0]["metadata"]["failedBefore"], 1);
        add(&mut vault, note("n", "edited"));
        assert_eq!(actions(&vault.public().unwrap()), ["UNLOCK"], "editing writes no audit row");
    }

    #[test]
    fn reveal_copy_and_backup_are_audited_without_names() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, production("p"));
        let grant = vault.reauthenticate("p", PASSWORD).unwrap();
        vault.reveal("p", grant["token"].as_str().unwrap()).unwrap();
        vault.record("COPY_SECRET", "p").unwrap();
        vault.export(PASSWORD, None).unwrap();
        let view = vault.public().unwrap();
        assert_eq!(actions(&view), ["REVEAL", "COPY_SECRET", "BACKUP_EXPORTED"]);
        assert!(view["vaultInfo"]["lastBackupAt"].is_string());
        assert!(!view["audit"].to_string().contains("Prod DB"));
    }

    #[test]
    fn the_masar_export_needs_the_password_and_holds_no_secret() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, json!({"id": "l", "kind": "link", "title": "Jira", "body": "", "url": "https://jira.example.com"}));
        add(&mut vault, json!({"id": "c", "kind": "credential", "title": "Bank", "body": "", "username": "me", "secret": "pass-value", "environment": "Personal"}));
        assert!(matches!(vault.export_masar("wrong-password"), Err(Error::WrongPassword)));
        fx.advance(31_000);
        let (text, report) = vault.export_masar(PASSWORD).unwrap();
        assert!(text.contains("Jira") && !text.contains("pass-value") && !text.contains("Bank"));
        assert_eq!((report.links, report.kept_here), (1, 1));
        assert!(vault.public().unwrap()["vaultInfo"]["masarExportAt"].is_string());
    }

    #[test]
    fn moved_parts_are_removed_only_after_an_export_and_a_copy() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, json!({"id": "l", "kind": "link", "title": "Jira", "body": "", "url": "https://jira.example.com"}));
        add(&mut vault, note("n", "Plain note"));
        assert!(matches!(vault.remove_moved(PASSWORD), Err(Error::Forbidden)), "export first");
        vault.export_masar(PASSWORD).unwrap();
        let removed = vault.remove_moved(PASSWORD).unwrap();
        assert_eq!(removed.entries, 1);
        let view = vault.public().unwrap();
        assert_eq!(titles(&view), ["Plain note"]);
        assert_eq!(view["entries"][0]["noteType"], "text");
        let copies = std::fs::read_dir(fx.dir.path().join("data").join("backups")).unwrap();
        assert!(copies.flatten().any(|f| f.file_name().to_string_lossy().starts_with("before-restore-")));
    }

    #[test]
    fn the_ui_cannot_forge_when_the_last_backup_was() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        let mut view = vault.public().unwrap();
        view["vaultInfo"] = json!({"masarExportAt": "2026-01-01T00:00:00Z"});
        let saved = vault.save(view, &HashMap::new()).unwrap();
        assert!(saved.get("vaultInfo").is_none());
        assert!(matches!(vault.remove_moved(PASSWORD), Err(Error::Forbidden)));
    }

    #[test]
    fn backup_restores_on_another_device() {
        let (a, b) = (Fixture::new(), Fixture::new());
        let mut first = a.vault();
        first.create(PASSWORD).unwrap();
        add(&mut first, note("n", "Moved"));
        let backup = first.export(PASSWORD, None).unwrap();
        assert!(!backup.contains("Moved"));
        let mut second = b.vault();
        second.restore(&backup, PASSWORD, None).unwrap();
        assert_eq!(titles(&second.unlock(PASSWORD).unwrap()), ["Moved"]);
    }

    #[test]
    fn restore_at_the_lock_screen_needs_the_notebook_password() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, note("n", "Owner data"));
        vault.lock();
        let attacker = Fixture::new();
        let mut other = attacker.vault();
        other.create("attacker-password").unwrap();
        let backup = other.export("attacker-password", None).unwrap();

        assert!(matches!(vault.restore(&backup, "attacker-password", None), Err(Error::WrongPassword)));
        assert!(vault.restore(&backup, "attacker-password", Some("wrong-guess-1")).is_err());
        fx.advance(31_000);
        assert_eq!(titles(&vault.unlock(PASSWORD).unwrap()), ["Owner data"], "the attack changed nothing");
    }

    #[test]
    fn restore_keeps_a_copy_of_what_it_replaced() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, note("n", "Before"));
        let backup = vault.export(PASSWORD, None).unwrap();
        add(&mut vault, note("m", "After"));
        vault.lock();
        vault.restore(&backup, PASSWORD, Some(PASSWORD)).unwrap();
        assert_eq!(titles(&vault.unlock(PASSWORD).unwrap()), ["Before"]);
        let copies = std::fs::read_dir(fx.dir.path().join("data").join("backups")).unwrap();
        assert!(copies.flatten().any(|f| f.file_name().to_string_lossy().starts_with("before-restore-")));
    }

    #[test]
    fn a_damaged_file_opens_from_backup_and_says_so() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        add(&mut vault, note("n", "Backed up"));
        add(&mut vault, note("m", "Second save"));
        vault.lock();
        std::fs::write(fx.dir.path().join("data").join("vault.qifl"), "{ damaged").unwrap();
        let view = vault.unlock(PASSWORD).unwrap();
        assert!(titles(&view).contains(&"Backed up".to_string()));
        assert!(vault.recovered_from().is_some());
    }

    #[test]
    fn real_old_vault_imports_and_the_old_file_is_untouched() {
        let fx = Fixture::new();
        // Written by the old app's own encrypt(): see tests/fixtures/README.md.
        let old = include_str!("../tests/fixtures/v1-vault.json");
        fx.write_legacy(old);
        let mut vault = fx.vault();
        assert_eq!(vault.status(), Status::Legacy);
        let report = vault.import_legacy("fixture-password").unwrap();
        assert_eq!(report, LegacyImport { recovery_reset: true, duress_reset: true });
        let view = vault.public().unwrap();
        assert_eq!(view["entries"][0]["title"], "ملاحظة عربية");
        assert_eq!(view["entries"][1]["secret"], "synthetic-secret");
        assert_eq!(view["expenses"][0]["paid"]["2026-09-01"], "2026-09-02T00:00:00Z");
        assert_eq!(fx.legacy_text(), old);
        vault.lock();
        assert_eq!(vault.unlock("fixture-password").unwrap()["entries"][0]["title"], "ملاحظة عربية");
    }

    #[test]
    fn old_vault_rejects_a_wrong_password() {
        let fx = Fixture::new();
        fx.write_legacy(include_str!("../tests/fixtures/v1-vault.json"));
        let mut vault = fx.vault();
        assert!(matches!(vault.import_legacy("wrong-password"), Err(Error::WrongPassword)));
        assert_eq!(vault.status(), Status::Legacy);
    }

    #[test]
    fn old_backups_can_be_restored() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.restore(include_str!("../tests/fixtures/v1-vault.json"), "fixture-password", None).unwrap();
        assert_eq!(vault.unlock("fixture-password").unwrap()["entries"][1]["title"], "Synthetic account");
    }

    #[test]
    fn tampered_kdf_settings_are_rejected() {
        let fx = Fixture::new();
        let mut vault = fx.vault();
        vault.create(PASSWORD).unwrap();
        vault.lock();
        let path = fx.dir.path().join("data").join("vault.qifl");
        let mut file: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        file["password"]["kdf"]["t"] = json!(2);
        std::fs::write(&path, file.to_string()).unwrap();
        assert!(vault.unlock(PASSWORD).is_err());
    }
}
