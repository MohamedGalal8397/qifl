//! Vault files on disk: atomic writes, automatic backups and damage recovery.
//!
//! Only already-encrypted text reaches this module.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use time::macros::format_description;
use time::{Date, Duration, OffsetDateTime};

use crate::error::{Error, Result};

pub const MAX_VAULT_BYTES: usize = 50 * 1024 * 1024;
const VAULT_FILE: &str = "vault.daftar";
const PREVIOUS_FILE: &str = "vault.previous.daftar";
const BACKUP_DIR: &str = "backups";
const DAILY_KEPT: usize = 7;
const WEEKLY_KEPT: usize = 4;

/// One encrypted vault file and its backups.
pub struct Store {
    directory: PathBuf,
    file: PathBuf,
    previous: PathBuf,
}

/// A successful read, noting whether a backup had to be used.
#[derive(Debug, PartialEq, Eq)]
pub struct Loaded {
    pub text: String,
    pub recovered_from: Option<String>,
}

impl Store {
    pub fn new(directory: impl Into<PathBuf>) -> Self {
        let directory = directory.into();
        Store { file: directory.join(VAULT_FILE), previous: directory.join(PREVIOUS_FILE), directory }
    }

    pub fn directory(&self) -> &Path {
        &self.directory
    }

    pub fn file(&self) -> &Path {
        &self.file
    }

    pub fn exists(&self) -> bool {
        self.file.is_file()
    }

    /// Reads the vault. If the file is damaged it falls back to the copy from the previous save,
    /// then to the newest readable daily backup.
    /// A fallback never overwrites anything; the damaged file stays until the next save.
    pub fn load(&self) -> Result<Option<Loaded>> {
        if !self.exists() {
            return Ok(None);
        }
        if let Some(text) = readable(&self.file) {
            return Ok(Some(Loaded { text, recovered_from: None }));
        }
        let previous = Some(self.previous.clone()).filter(|p| p.is_file());
        for backup in previous.into_iter().chain(self.backups()?.into_iter().rev()) {
            if let Some(text) = readable(&backup) {
                let name = backup.file_name().map(|n| n.to_string_lossy().into_owned());
                return Ok(Some(Loaded { text, recovered_from: name }));
            }
        }
        Err(Error::Corrupt)
    }

    /// Replaces the vault in one step: write and flush a temporary file, then rename it.
    /// A crash at any point leaves the previous complete vault in place.
    pub fn write(&self, text: &str) -> Result<()> {
        check(text)?;
        fs::create_dir_all(&self.directory)?;
        let temporary = self.directory.join(format!("{VAULT_FILE}.tmp"));
        let result = write_synced(&temporary, text).and_then(|()| {
            // A damaged current file must not overwrite the last good copy.
            if readable(&self.file).is_some() {
                fs::copy(&self.file, &self.previous)?;
            }
            replace(&temporary, &self.file)
        });
        if result.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        result
    }

    /// Copies the current vault to a dated backup at most once a day, then prunes old ones.
    pub fn daily_backup(&self, now: OffsetDateTime) -> Result<()> {
        // A damaged file (opened from a fallback copy) must never become the day's backup.
        if readable(&self.file).is_none() {
            return Ok(());
        }
        let folder = self.directory.join(BACKUP_DIR);
        fs::create_dir_all(&folder)?;
        let target = folder.join(format!("auto-{}.daftar", stamp(now.date())?));
        if !target.exists() {
            fs::copy(&self.file, &target)?;
        }
        self.prune()
    }

    /// Copies the current vault aside before a risky operation. These are never pruned.
    pub fn safety_copy(&self, now: OffsetDateTime) -> Result<PathBuf> {
        let folder = self.directory.join(BACKUP_DIR);
        fs::create_dir_all(&folder)?;
        let time = now
            .format(format_description!("[year][month][day]-[hour][minute][second]"))
            .map_err(|_| Error::Storage)?;
        let target = folder.join(format!("before-restore-{time}.daftar"));
        fs::copy(&self.file, &target)?;
        Ok(target)
    }

    /// Automatic backups, oldest first.
    fn backups(&self) -> Result<Vec<PathBuf>> {
        let folder = self.directory.join(BACKUP_DIR);
        if !folder.is_dir() {
            return Ok(Vec::new());
        }
        let mut found: Vec<PathBuf> = fs::read_dir(folder)?
            .filter_map(|entry| entry.ok().map(|e| e.path()))
            .filter(|path| backup_date(path).is_some())
            .collect();
        found.sort();
        Ok(found)
    }

    /// Keeps the latest seven days plus one backup from each of the four calendar weeks before.
    /// Weeks are absolute, not relative to today, so kept copies age instead of being replaced.
    fn prune(&self) -> Result<()> {
        let mut weeks_seen = Vec::new();
        let mut daily = 0;
        for path in self.backups()?.into_iter().rev() {
            let Some(date) = backup_date(&path) else { continue };
            if daily < DAILY_KEPT {
                daily += 1;
                continue;
            }
            let week = date.to_julian_day() / 7;
            if weeks_seen.len() < WEEKLY_KEPT && !weeks_seen.contains(&week) {
                weeks_seen.push(week);
                continue;
            }
            fs::remove_file(path)?;
        }
        Ok(())
    }
}

fn check(text: &str) -> Result<()> {
    if text.len() > MAX_VAULT_BYTES {
        return Err(Error::TooLarge);
    }
    let value: serde_json::Value = serde_json::from_str(text)?;
    if value.get("version").and_then(|v| v.as_u64()).is_none() || value.get("data").is_none() {
        return Err(Error::Corrupt);
    }
    Ok(())
}

fn readable(path: &Path) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    check(&text).ok()?;
    Some(text)
}

fn write_synced(path: &Path, text: &str) -> Result<()> {
    let mut file = fs::File::create(path)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()?;
    Ok(())
}

/// Antivirus and indexers can hold a file briefly on Windows, so a failed rename is retried.
fn replace(from: &Path, to: &Path) -> Result<()> {
    let mut last = fs::rename(from, to);
    for attempt in 1..=5u64 {
        if last.is_ok() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20 * attempt));
        last = fs::rename(from, to);
    }
    last.map_err(Error::from)
}

fn stamp(date: Date) -> Result<String> {
    date.format(format_description!("[year][month][day]")).map_err(|_| Error::Storage)
}

fn backup_date(path: &Path) -> Option<Date> {
    let name = path.file_name()?.to_str()?;
    let digits = name.strip_prefix("auto-")?.strip_suffix(".daftar")?;
    Date::parse(digits, format_description!("[year][month][day]")).ok()
}

/// Days between now and a date, for tests of rotation.
pub fn days_ago(now: OffsetDateTime, days: i64) -> OffsetDateTime {
    now - Duration::days(days)
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::macros::datetime;

    const VALID: &str = r#"{"version":2,"data":"AAAA"}"#;
    const NEWER: &str = r#"{"version":2,"data":"BBBB"}"#;

    #[test]
    fn missing_vault_is_none() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Store::new(dir.path()).load().unwrap(), None);
    }

    #[test]
    fn write_replaces_and_leaves_no_temporary_file() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.write(VALID).unwrap();
        store.write(NEWER).unwrap();
        assert_eq!(store.load().unwrap().unwrap().text, NEWER);
        assert!(!dir.path().join("vault.daftar.tmp").exists());
        assert_eq!(fs::read_to_string(dir.path().join(PREVIOUS_FILE)).unwrap(), VALID);
    }

    #[test]
    fn invalid_write_is_rejected_and_keeps_the_vault() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.write(VALID).unwrap();
        assert!(store.write("not json").is_err());
        assert!(store.write(r#"{"plain":"text"}"#).is_err());
        assert_eq!(store.load().unwrap().unwrap().text, VALID);
    }

    #[test]
    fn oversized_write_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let text = format!(r#"{{"version":2,"data":"{}"}}"#, "A".repeat(MAX_VAULT_BYTES));
        assert!(matches!(Store::new(dir.path()).write(&text), Err(Error::TooLarge)));
    }

    #[test]
    fn interrupted_write_keeps_the_previous_vault() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.write(VALID).unwrap();
        // A crash before the rename leaves only a partial temporary file.
        fs::write(dir.path().join("vault.daftar.tmp"), &NEWER[..10]).unwrap();
        assert_eq!(store.load().unwrap().unwrap().text, VALID);
        store.write(NEWER).unwrap();
        assert_eq!(store.load().unwrap().unwrap().text, NEWER);
    }

    #[test]
    fn damaged_vault_falls_back_to_newest_backup() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.write(VALID).unwrap();
        store.daily_backup(datetime!(2026-11-01 10:00 UTC)).unwrap();
        store.daily_backup(datetime!(2026-11-02 10:00 UTC)).unwrap();
        fs::write(store.file(), "{ damaged").unwrap();
        let loaded = store.load().unwrap().unwrap();
        assert_eq!(loaded.text, VALID);
        assert_eq!(loaded.recovered_from.as_deref(), Some("auto-20261102.daftar"));
    }

    #[test]
    fn damaged_vault_prefers_the_previous_save() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.write(VALID).unwrap();
        store.daily_backup(datetime!(2026-11-01 10:00 UTC)).unwrap();
        store.write(NEWER).unwrap();
        store.write(r#"{"version":2,"data":"CCCC"}"#).unwrap();
        fs::write(store.file(), "{ damaged").unwrap();
        let loaded = store.load().unwrap().unwrap();
        assert_eq!(loaded.text, NEWER);
        assert_eq!(loaded.recovered_from.as_deref(), Some(PREVIOUS_FILE));
    }

    #[test]
    fn a_damaged_file_never_replaces_the_previous_copy() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.write(VALID).unwrap();
        store.write(NEWER).unwrap();
        fs::write(store.file(), "{ damaged").unwrap();
        store.write(VALID).unwrap();
        assert_eq!(fs::read_to_string(&store.previous).unwrap(), VALID);
    }

    #[test]
    fn damaged_vault_without_backup_reports_corruption() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        fs::write(store.file(), "{ damaged").unwrap();
        assert!(matches!(store.load(), Err(Error::Corrupt)));
    }

    #[test]
    fn one_backup_per_day() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.write(VALID).unwrap();
        store.daily_backup(datetime!(2026-11-01 10:00 UTC)).unwrap();
        store.write(NEWER).unwrap();
        store.daily_backup(datetime!(2026-11-01 23:00 UTC)).unwrap();
        assert_eq!(store.backups().unwrap().len(), 1);
        let kept = fs::read_to_string(&store.backups().unwrap()[0]).unwrap();
        assert_eq!(kept, VALID);
    }

    #[test]
    fn rotation_keeps_seven_days_and_four_weeks() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.write(VALID).unwrap();
        let today = datetime!(2026-11-30 10:00 UTC);
        for day in (0..60).rev() {
            store.daily_backup(days_ago(today, day)).unwrap();
        }
        let kept = store.backups().unwrap();
        assert_eq!(kept.len(), DAILY_KEPT + WEEKLY_KEPT);
        let newest: Vec<Date> = kept.iter().rev().take(7).filter_map(|p| backup_date(p)).collect();
        assert_eq!(newest[0], today.date());
        assert_eq!(newest[6], days_ago(today, 6).date());
    }

    #[test]
    fn safety_copies_survive_rotation() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.write(VALID).unwrap();
        let copy = store.safety_copy(datetime!(2026-11-01 10:00 UTC)).unwrap();
        for day in 0..40 {
            store.daily_backup(days_ago(datetime!(2026-12-30 10:00 UTC), day)).unwrap();
        }
        assert!(copy.exists());
    }
}
