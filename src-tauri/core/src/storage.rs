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
const EXTENSION: &str = "qifl";
/// Files written before the rename to Qifl end in `.daftar`; they are renamed when a store opens.
const OLD_EXTENSION: &str = "daftar";
const VAULT_FILE: &str = "vault.qifl";
const PREVIOUS_FILE: &str = "vault.previous.qifl";
const BACKUP_DIR: &str = "backups";
/// Left in the old data folder once its files are copied to the new one.
pub const MOVED_NOTE: &str = "MOVED-TO-QIFL.txt";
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
        rename_old_files(&directory);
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
        let target = folder.join(format!("auto-{}.{EXTENSION}", stamp(now.date())?));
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
        let target = folder.join(format!("before-restore-{time}.{EXTENSION}"));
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
    let rest = name.strip_prefix("auto-")?;
    let digits = rest.strip_suffix(".qifl").or_else(|| rest.strip_suffix(".daftar"))?;
    Date::parse(digits, format_description!("[year][month][day]")).ok()
}

/// Renames files from before the rename to Qifl (`vault.daftar`, `backups/auto-….daftar`) to
/// `.qifl`. Best effort: when the vault file can't be renamed it is copied instead, and a backup
/// that keeps its old name is still found by its date.
fn rename_old_files(directory: &Path) {
    for name in ["vault", "vault.previous"] {
        let old = directory.join(format!("{name}.{OLD_EXTENSION}"));
        let new = directory.join(format!("{name}.{EXTENSION}"));
        if old.is_file() && !new.exists() && fs::rename(&old, &new).is_err() {
            let _ = fs::copy(&old, &new);
        }
    }
    let Ok(entries) = fs::read_dir(directory.join(BACKUP_DIR)) else { return };
    for path in entries.filter_map(|e| e.ok().map(|e| e.path())) {
        if path.extension().is_some_and(|e| e == OLD_EXTENSION) {
            let new = path.with_extension(EXTENSION);
            if !new.exists() {
                let _ = fs::rename(&path, &new);
            }
        }
    }
}

/// Copies a vault folder from the old app name (`%LOCALAPPDATA%\Daftar`) to the new one, once:
/// the vault, its previous copy, the backups and the duress vault. Nothing is deleted; the old
/// folder gets a note saying where the vault went. Returns whether anything was copied.
pub fn move_folder(old: &Path, new: &Path) -> Result<bool> {
    let has_vault = |dir: &Path| [VAULT_FILE, "vault.daftar"].iter().any(|f| dir.join(f).is_file());
    if has_vault(new) || !has_vault(old) {
        return Ok(false);
    }
    fs::create_dir_all(new)?;
    for entry in fs::read_dir(old)? {
        let path = entry?.path();
        let Some(name) = path.file_name() else { continue };
        let vault_file = path.is_file() && path.extension().is_some_and(|e| e == EXTENSION || e == OLD_EXTENSION);
        if vault_file {
            fs::copy(&path, new.join(name))?;
        } else if path.is_dir() && (name == BACKUP_DIR || name == "duress") {
            copy_tree(&path, &new.join(name))?;
        }
    }
    let note = format!(
        "Your vault was copied to {} when Qifl started for the first time.\r\n\
         This folder is a spare copy. Once Qifl opens your vault, you can uninstall Daftar and delete it.\r\n",
        new.display()
    );
    let _ = fs::write(old.join(MOVED_NOTE), note);
    Ok(true)
}

fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let path = entry?.path();
        let Some(name) = path.file_name() else { continue };
        if path.is_dir() {
            copy_tree(&path, &to.join(name))?;
        } else {
            fs::copy(&path, to.join(name))?;
        }
    }
    Ok(())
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
        assert!(!dir.path().join("vault.qifl.tmp").exists());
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
        fs::write(dir.path().join("vault.qifl.tmp"), &NEWER[..10]).unwrap();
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
        assert_eq!(loaded.recovered_from.as_deref(), Some("auto-20261102.qifl"));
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

    #[test]
    fn files_from_before_the_rename_are_renamed_and_still_open() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("vault.daftar"), VALID).unwrap();
        fs::create_dir_all(dir.path().join("backups")).unwrap();
        fs::write(dir.path().join("backups").join("auto-20261101.daftar"), VALID).unwrap();
        let store = Store::new(dir.path());
        assert_eq!(store.load().unwrap().unwrap().text, VALID);
        assert!(dir.path().join("vault.qifl").is_file());
        assert!(!dir.path().join("vault.daftar").exists());
        assert!(dir.path().join("backups").join("auto-20261101.qifl").is_file());
    }

    #[test]
    fn an_old_backup_name_still_counts_as_a_backup() {
        assert!(backup_date(Path::new("auto-20261101.daftar")).is_some());
        assert!(backup_date(Path::new("auto-20261101.qifl")).is_some());
        assert!(backup_date(Path::new("auto-20261101.txt")).is_none());
    }

    #[test]
    fn the_old_folder_is_copied_once_and_left_in_place() {
        let dir = tempfile::tempdir().unwrap();
        let (old, new) = (dir.path().join("Daftar"), dir.path().join("Qifl"));
        fs::create_dir_all(old.join("backups")).unwrap();
        fs::create_dir_all(old.join("duress")).unwrap();
        fs::write(old.join("vault.daftar"), VALID).unwrap();
        fs::write(old.join("backups").join("auto-20261101.daftar"), VALID).unwrap();
        fs::write(old.join("duress").join("vault.daftar"), NEWER).unwrap();
        fs::write(old.join("daftar.exe"), "program").unwrap();

        assert!(move_folder(&old, &new).unwrap());
        assert_eq!(Store::new(&new).load().unwrap().unwrap().text, VALID);
        assert_eq!(Store::new(new.join("duress")).load().unwrap().unwrap().text, NEWER);
        assert!(new.join("backups").join("auto-20261101.qifl").is_file());
        assert!(!new.join("daftar.exe").exists());
        assert!(old.join("vault.daftar").is_file(), "the old folder stays as a spare copy");
        assert!(old.join(MOVED_NOTE).is_file());

        // A second start, or a newer vault already in the new folder, copies nothing.
        Store::new(&new).write(NEWER).unwrap();
        assert!(!move_folder(&old, &new).unwrap());
        assert_eq!(Store::new(&new).load().unwrap().unwrap().text, NEWER);
    }

    #[test]
    fn nothing_is_copied_without_an_old_vault() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!move_folder(&dir.path().join("Daftar"), &dir.path().join("Qifl")).unwrap());
        assert!(!dir.path().join("Qifl").exists());
    }

}
