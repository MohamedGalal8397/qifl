//! Data rules for the decrypted vault: migration, validation, the security audit and merging.
//!
//! The notebook stays JSON so older files and unknown fields survive upgrades untouched.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{json, Value};

use crate::error::{Error, Result};

pub const TRACKED: [&str; 7] =
    ["entries", "expenses", "scratchpads", "scratchFolders", "noteFolders", "transactions", "deployments"];
const COLLECTIONS: [&str; 7] =
    ["scratchpads", "scratchFolders", "noteFolders", "transactions", "deployments", "audit", "queryVersions"];
const PRIVACY_MODES: [&str; 3] = ["OFF", "SELECTIVE_BLUR", "REVERSE_REVEAL"];
const CURRENCIES: [&str; 5] = ["EGP", "USD", "EUR", "SAR", "AED"];
const ENTRY_KINDS: [&str; 7] = ["link", "credential", "meeting", "note", "query", "task", "social"];
/// Note types. "query", "task" and "other" are the old work notes, kept readable until they move to
/// Masar (D3); the rest are secure notes (SM.4).
const NOTE_TYPES: [&str; 7] = ["query", "task", "other", "recovery", "apikey", "license", "text"];

/// Minutes of inactivity before locking; zero turns it off.
pub const AUTO_LOCK_CHOICES: [u64; 5] = [0, 1, 5, 15, 30];
pub const AUTO_LOCK_DEFAULT: u64 = 5;
/// Audit rows kept. Older rows are dropped so the log can never block saving.
pub const MAX_AUDIT: usize = 5_000;
/// Upper bound for user collections, well above any personal use.
pub const MAX_RECORDS: usize = 100_000;

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or("")
}

fn invalid(message: &str) -> Error {
    Error::Invalid(message.to_string())
}

fn rows<'a>(data: &'a Value, key: &str) -> &'a [Value] {
    data.get(key).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

pub fn empty_notebook() -> Value {
    let mut data = json!({"entries": [], "expenses": []});
    migrate(&mut data);
    data
}

/// Fills anything missing and upgrades old record shapes. Safe to run repeatedly.
pub fn migrate(data: &mut Value) {
    let Some(root) = data.as_object_mut() else { return };
    root.entry("entries").or_insert_with(|| json!([]));
    root.entry("expenses").or_insert_with(|| json!([]));
    root.entry("settings").or_insert_with(|| json!({"defaultPrivacyMode": "OFF"}));
    for key in COLLECTIONS {
        root.entry(key).or_insert_with(|| json!([]));
    }
    if let Some(entries) = root.get_mut("entries").and_then(Value::as_array_mut) {
        entries.iter_mut().for_each(migrate_entry);
    }
    root.insert("schemaVersion".into(), json!(2));
}

fn migrate_entry(entry: &mut Value) {
    let Some(item) = entry.as_object_mut() else { return };
    let kind = item.get("kind").and_then(Value::as_str).unwrap_or("").to_string();
    if kind == "query" || kind == "task" {
        item.insert("noteType".into(), json!(kind));
        item.insert("kind".into(), json!("note"));
    } else if kind == "social" {
        item.insert("kind".into(), json!("credential"));
    }
    let kind = item.get("kind").and_then(Value::as_str).unwrap_or("").to_string();
    if kind == "note" {
        let note_type = item.get("noteType").and_then(Value::as_str).unwrap_or("");
        if !NOTE_TYPES.contains(&note_type) {
            item.insert("noteType".into(), json!("other"));
        }
    }
    if kind == "meeting" {
        let date = item.get("date").and_then(Value::as_str).unwrap_or("").to_string();
        item.entry("meetingFrequency").or_insert_with(|| json!("ONCE"));
        item.entry("meetingTime").or_insert_with(|| json!(date.get(11..16).unwrap_or("")));
        item.entry("meetingDate").or_insert_with(|| json!(date.get(..10).unwrap_or("")));
        item.entry("meetingStatus").or_insert_with(|| json!("PROCESSING"));
    }
}

pub fn is_date(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let number = |range: std::ops::Range<usize>| value.get(range).and_then(|s| s.parse::<u32>().ok());
    let (Some(year), Some(month), Some(day)) = (number(0..4), number(5..7), number(8..10)) else {
        return false;
    };
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let last = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    (1..=last).contains(&day)
}

pub fn is_time(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 5
        && bytes[2] == b':'
        && value[..2].parse::<u32>().is_ok_and(|h| h < 24)
        && value[3..].parse::<u32>().is_ok_and(|m| m < 60)
}

/// Rejects anything that must never reach disk.
pub fn validate(data: &mut Value) -> Result<()> {
    migrate(data);
    let mode = data.pointer("/settings/defaultPrivacyMode").and_then(Value::as_str).unwrap_or("");
    if !PRIVACY_MODES.contains(&mode) {
        return Err(invalid("Invalid privacy preference"));
    }
    if let Some(minutes) = data.pointer("/settings/autoLockMinutes") {
        if !minutes.as_u64().is_some_and(|m| AUTO_LOCK_CHOICES.contains(&m)) {
            return Err(invalid("Invalid auto-lock setting"));
        }
    }
    for key in ["entries", "expenses"].into_iter().chain(COLLECTIONS) {
        let list = data.get(key).and_then(Value::as_array).ok_or_else(|| invalid("Invalid collection"))?;
        if list.len() > MAX_RECORDS {
            return Err(invalid("Invalid collection"));
        }
        let mut ids = BTreeSet::new();
        for row in list {
            let id = row.get("id").and_then(Value::as_str);
            if !id.is_some_and(|id| ids.insert(id)) {
                return Err(invalid("Invalid or duplicate identifier"));
            }
        }
    }
    for row in rows(data, "transactions") {
        let amount = row.get("amount").and_then(Value::as_f64).unwrap_or(0.0);
        let whole_cents = (amount * 100.0 - (amount * 100.0).round()).abs() <= 0.001;
        if text(row, "title").trim().is_empty()
            || amount <= 0.0
            || amount > 1e12
            || !whole_cents
            || !is_date(text(row, "expenseDate"))
            || !CURRENCIES.contains(&text(row, "currency"))
        {
            return Err(invalid("Invalid expense"));
        }
    }
    for row in rows(data, "entries") {
        if !row.get("title").is_some_and(Value::is_string)
            || !row.get("body").is_some_and(Value::is_string)
            || !ENTRY_KINDS.contains(&text(row, "kind"))
        {
            return Err(invalid("Invalid entry"));
        }
    }
    for row in rows(data, "expenses") {
        let amount = row.get("amount").and_then(Value::as_f64).unwrap_or(0.0);
        if !row.get("title").is_some_and(Value::is_string)
            || amount <= 0.0
            || !is_date(text(row, "due"))
            || !["once", "monthly", "yearly"].contains(&text(row, "repeat"))
            || !row.get("paid").is_some_and(Value::is_object)
            || !(text(row, "endDate").is_empty() || is_date(text(row, "endDate")))
        {
            return Err(invalid("Invalid obligation"));
        }
    }
    for row in rows(data, "scratchpads") {
        let folder = text(row, "folderId");
        let known = folder.is_empty() || rows(data, "scratchFolders").iter().any(|f| text(f, "id") == folder);
        if !row.get("body").is_some_and(Value::is_string) || !known {
            return Err(invalid("Invalid scratchpad"));
        }
    }
    for key in ["scratchFolders", "noteFolders"] {
        if rows(data, key).iter().any(|f| text(f, "title").trim().is_empty()) {
            return Err(invalid("Folder name is required"));
        }
    }
    for row in rows(data, "deployments") {
        let time = text(row, "deploymentTime");
        if text(row, "moduleName").trim().is_empty()
            || text(row, "branchName").trim().is_empty()
            || !["Development", "Staging", "Production"].contains(&text(row, "environment"))
            || !is_date(text(row, "deploymentDate"))
            || (!time.is_empty() && !is_time(time))
            || !["DEPLOYED", "IN_PROGRESS", "FAILED", "ROLLED_BACK"].contains(&text(row, "status"))
        {
            return Err(invalid("Invalid deployment"));
        }
    }
    Ok(())
}

fn validate_meeting(entry: &Value) -> Result<()> {
    let frequency = text(entry, "meetingFrequency");
    if !["DAILY", "ONCE"].contains(&frequency)
        || !is_time(text(entry, "meetingTime"))
        || (frequency == "ONCE" && !is_date(text(entry, "meetingDate")))
        || !["PROCESSING", "COMPLETED", "CANCELLED"].contains(&text(entry, "meetingStatus"))
    {
        return Err(invalid("Enter a valid meeting date and time"));
    }
    Ok(())
}

fn by_id(list: &[Value]) -> BTreeMap<String, Value> {
    list.iter().map(|row| (text(row, "id").to_string(), row.clone())).collect()
}

/// Adds one security event to the audit (SM.7) and drops the oldest rows past the limit, so the
/// log can never block saving. Rows hold an action, a time and at most an item id: no names, no
/// values.
pub fn push_audit(data: &mut Value, row: Value) -> Result<()> {
    let audit = data.get_mut("audit").and_then(Value::as_array_mut).ok_or_else(|| invalid("Invalid collection"))?;
    audit.push(row);
    let excess = audit.len().saturating_sub(MAX_AUDIT);
    audit.drain(..excess);
    Ok(())
}

pub fn security_row(id: String, action: &str, entity: &str, now: &str, metadata: Value) -> Value {
    let mut row = json!({"id": id, "entityType": "security", "entityId": entity, "action": action, "timestamp": now, "userId": "local"});
    if !metadata.is_null() {
        row["metadata"] = metadata;
    }
    row
}

/// Checks the UI's changes before they are kept. The audit is a security log now (SM.7): editing
/// a note or an account writes nothing to it. The caller's audit and history are ignored and always
/// carried over from `before`, so the UI cannot rewrite them.
pub fn track(before: &Value, after: &mut Value) -> Result<()> {
    let old_entries = by_id(rows(before, "entries"));
    for next in rows(after, "entries") {
        check_meeting_change(old_entries.get(text(next, "id")), Some(next))?;
    }
    after["audit"] = Value::Array(rows(before, "audit").to_vec());
    after["queryVersions"] = Value::Array(rows(before, "queryVersions").to_vec());
    Ok(())
}

fn check_meeting_change(old: Option<&Value>, next: Option<&Value>) -> Result<()> {
    let Some(entry) = next.filter(|e| text(e, "kind") == "meeting") else { return Ok(()) };
    let imported_without_schedule = entry.get("imported").and_then(Value::as_bool).unwrap_or(false)
        && text(entry, "meetingTime").is_empty()
        && text(entry, "meetingDate").is_empty();
    let schedule = ["meetingFrequency", "meetingTime", "meetingDate", "meetingStatus"];
    let changed = old.is_none_or(|o| schedule.iter().any(|k| o.get(*k) != entry.get(*k)));
    if changed && !imported_without_schedule {
        validate_meeting(entry)?;
    }
    Ok(())
}

/// Applies the UI's changes (`incoming` against the `base` it started from) on top of `current`,
/// refusing when the same record changed in between.
pub fn merge(base: &Value, incoming: &Value, current: &Value) -> Result<Value> {
    let mut result = current.clone();
    for key in TRACKED {
        let (old, next) = (by_id(rows(base, key)), by_id(rows(incoming, key)));
        let mut order: Vec<String> = rows(current, key).iter().map(|r| text(r, "id").to_string()).collect();
        let mut latest = by_id(rows(current, key));
        let ids: BTreeSet<&String> = old.keys().chain(next.keys()).collect();
        for id in ids {
            if old.get(id) == next.get(id) {
                continue;
            }
            if old.get(id) != latest.get(id) {
                return Err(Error::Conflict);
            }
            match next.get(id) {
                Some(row) => {
                    if !latest.contains_key(id) {
                        order.push(id.clone());
                    }
                    latest.insert(id.clone(), row.clone());
                }
                None => {
                    latest.remove(id);
                }
            }
        }
        result[key] = Value::Array(order.iter().filter_map(|id| latest.get(id).cloned()).collect());
    }
    if let Some(fields) = incoming.as_object() {
        for (key, value) in fields {
            let protected = TRACKED.contains(&key.as_str()) || ["audit", "queryVersions", "_revision", "security", "vaultInfo"].contains(&key.as_str());
            if !protected && base.get(key) != Some(value) {
                result[key.as_str()] = value.clone();
            }
        }
    }
    Ok(result)
}

pub fn is_production_secret(entry: &Value) -> bool {
    ["credential", "social"].contains(&text(entry, "kind"))
        && ["prod", "production"].contains(&text(entry, "environment").to_lowercase().as_str())
}

/// What the UI may see: Production credentials are reduced to a locked card.
pub fn public_view(data: &Value, revision: u64) -> Value {
    let mut view = data.clone();
    let protected: BTreeSet<String> =
        rows(data, "entries").iter().filter(|e| is_production_secret(e)).map(|e| text(e, "id").to_string()).collect();
    if let Some(entries) = view["entries"].as_array_mut() {
        for entry in entries.iter_mut().filter(|e| protected.contains(text(e, "id"))) {
            *entry = json!({
                "id": entry["id"], "kind": entry["kind"], "title": entry["title"], "environment": entry["environment"],
                "updated": text(entry, "updated"), "createdAt": text(entry, "createdAt"),
                "favorite": entry["favorite"].as_bool().unwrap_or(false),
                "body": "", "secret": "", "username": "", "url": "", "lockedProduction": true,
            });
        }
    }
    if let Some(versions) = view["queryVersions"].as_array_mut() {
        versions.retain(|v| !protected.contains(text(v, "entityId")));
    }
    if let Some(security) = view.as_object_mut() {
        security.remove("security");
    }
    view["_revision"] = json!(revision);
    view
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: &str = "2026-11-05T10:00:00Z";

    fn note(id: &str, title: &str) -> Value {
        json!({"id": id, "kind": "note", "noteType": "other", "title": title, "body": "text", "updated": NOW})
    }

    fn with_entries(entries: Vec<Value>) -> Value {
        let mut data = empty_notebook();
        data["entries"] = Value::Array(entries);
        data
    }

    fn valid_transaction() -> Value {
        json!({"id": "t", "title": "Food", "amount": 12.5, "currency": "EGP", "expenseDate": "2026-11-05", "category": "x"})
    }

    #[test]
    fn migrate_fills_defaults_and_is_repeatable() {
        let mut data = json!({"entries": [{"id": "m", "kind": "meeting", "title": "t", "body": "", "date": "2026-11-05T09:30"}], "expenses": []});
        migrate(&mut data);
        let once = data.clone();
        migrate(&mut data);
        assert_eq!(data, once);
        assert_eq!(data["schemaVersion"], 2);
        assert_eq!(data["entries"][0]["meetingTime"], "09:30");
        assert_eq!(data["entries"][0]["meetingDate"], "2026-11-05");
        assert_eq!(data["entries"][0]["meetingStatus"], "PROCESSING");
    }

    #[test]
    fn migrate_upgrades_legacy_kinds_without_losing_fields() {
        let mut data = json!({"entries": [
            {"id": "a", "kind": "query", "title": "t", "body": "select 1", "custom": 7},
            {"id": "b", "kind": "social", "title": "t", "body": "", "username": "u"},
            {"id": "c", "kind": "note", "title": "t", "body": ""},
        ], "expenses": []});
        migrate(&mut data);
        assert_eq!(data["entries"][0]["kind"], "note");
        assert_eq!(data["entries"][0]["noteType"], "query");
        assert_eq!(data["entries"][0]["custom"], 7);
        assert_eq!(data["entries"][1]["kind"], "credential");
        assert_eq!(data["entries"][1]["username"], "u");
        assert_eq!(data["entries"][2]["noteType"], "other");
    }

    #[test]
    fn dates_and_times_are_strict() {
        assert!(is_date("2024-02-29"));
        assert!(!is_date("2026-02-29"));
        assert!(!is_date("2026-13-01"));
        assert!(!is_date("26-1-1"));
        assert!(is_time("23:59"));
        assert!(!is_time("24:00"));
        assert!(!is_time("9:30"));
    }

    #[test]
    fn validate_rejects_bad_records() {
        for (key, bad) in [
            ("entries", json!({"id": "x", "kind": "nope", "title": "t", "body": ""})),
            ("expenses", json!({"id": "x", "title": "t", "amount": -1, "due": "2026-01-01", "repeat": "once", "paid": {}})),
            ("transactions", json!({"id": "x", "title": "t", "amount": 1.234, "currency": "EGP", "expenseDate": "2026-01-01"})),
            ("transactions", json!({"id": "x", "title": "t", "amount": 1, "currency": "GBP", "expenseDate": "2026-01-01"})),
            ("deployments", json!({"id": "x", "moduleName": "m", "branchName": "b", "environment": "QA", "deploymentDate": "2026-01-01", "status": "DEPLOYED"})),
            ("scratchpads", json!({"id": "x", "body": "", "folderId": "missing"})),
            ("noteFolders", json!({"id": "x", "title": "  "})),
        ] {
            let mut data = empty_notebook();
            data[key] = json!([bad]);
            assert!(validate(&mut data).is_err(), "{key} accepted a bad record");
        }
    }

    #[test]
    fn auto_lock_setting_must_be_a_known_choice() {
        let mut data = empty_notebook();
        data["settings"]["autoLockMinutes"] = json!(15);
        validate(&mut data).unwrap();
        data["settings"]["autoLockMinutes"] = json!(100000);
        assert!(validate(&mut data).is_err());
    }

    #[test]
    fn validate_rejects_duplicate_ids() {
        let mut data = with_entries(vec![note("a", "1"), note("a", "2")]);
        assert!(validate(&mut data).is_err());
    }

    #[test]
    fn validate_accepts_a_good_transaction() {
        let mut data = empty_notebook();
        data["transactions"] = json!([valid_transaction()]);
        validate(&mut data).unwrap();
    }

    #[test]
    fn editing_writes_nothing_to_the_security_audit() {
        let before = with_entries(vec![]);
        let mut after = with_entries(vec![json!({
            "id": "c", "kind": "credential", "title": "Bank title", "body": "body-value", "secret": "pass-value", "username": "user-value", "environment": "Personal"
        })]);
        track(&before, &mut after).unwrap();
        assert_eq!(after["audit"], json!([]));
    }

    #[test]
    fn security_rows_never_hold_names_or_values() {
        let mut data = empty_notebook();
        push_audit(&mut data, security_row("1".into(), "REVEAL", "c", NOW, Value::Null)).unwrap();
        assert_eq!(data["audit"][0]["action"], "REVEAL");
        assert_eq!(data["audit"][0]["entityType"], "security");
        assert!(data["audit"][0].get("metadata").is_none());
    }

    #[test]
    fn ui_cannot_rewrite_audit_or_history() {
        let mut before = with_entries(vec![note("a", "1")]);
        before["audit"] = json!([{"id": "real", "entityId": "a", "action": "CREATE"}]);
        let mut after = before.clone();
        after["audit"] = json!([]);
        after["queryVersions"] = json!([{"id": "forged"}]);
        track(&before, &mut after).unwrap();
        assert_eq!(after["audit"][0]["id"], "real");
        assert_eq!(after["queryVersions"], json!([]));
    }

    #[test]
    fn secure_note_types_survive_migration() {
        let mut data = with_entries(vec![json!({"id": "r", "kind": "note", "noteType": "recovery", "title": "codes", "body": ""})]);
        migrate(&mut data);
        assert_eq!(data["entries"][0]["noteType"], "recovery");
    }

    #[test]
    fn invalid_meeting_change_is_rejected() {
        let before = with_entries(vec![]);
        let mut after = with_entries(vec![json!({"id": "m", "kind": "meeting", "title": "t", "body": "", "meetingFrequency": "ONCE", "meetingTime": "25:00", "meetingDate": "2026-01-01", "meetingStatus": "PROCESSING"})]);
        assert!(track(&before, &mut after).is_err());
    }

    #[test]
    fn saving_never_stops_however_long_the_audit_grows() {
        let mut data = with_entries(vec![note("a", "0")]);
        let filler: Vec<Value> = (0..MAX_AUDIT).map(|n| json!({"id": format!("old-{n}")})).collect();
        data["audit"] = Value::Array(filler);
        for n in 0..50 {
            push_audit(&mut data, security_row(format!("new-{n}"), "UNLOCK", "local", NOW, Value::Null)).unwrap();
            validate(&mut data).unwrap();
        }
        assert_eq!(data["audit"].as_array().unwrap().len(), MAX_AUDIT);
        assert_eq!(data["audit"].as_array().unwrap().last().unwrap()["id"], "new-49");
    }

    #[test]
    fn merge_keeps_changes_from_both_windows() {
        let base = with_entries(vec![note("a", "1"), note("b", "1")]);
        let mut current = base.clone();
        current["entries"][1]["title"] = json!("changed elsewhere");
        let mut incoming = base.clone();
        incoming["entries"][0]["title"] = json!("changed here");
        let merged = merge(&base, &incoming, &current).unwrap();
        assert_eq!(merged["entries"][0]["title"], "changed here");
        assert_eq!(merged["entries"][1]["title"], "changed elsewhere");
    }

    #[test]
    fn merge_refuses_a_conflicting_edit() {
        let base = with_entries(vec![note("a", "1")]);
        let mut current = base.clone();
        current["entries"][0]["title"] = json!("other window");
        let mut incoming = base.clone();
        incoming["entries"][0]["title"] = json!("this window");
        assert!(matches!(merge(&base, &incoming, &current), Err(Error::Conflict)));
    }

    #[test]
    fn merge_applies_additions_and_deletions() {
        let base = with_entries(vec![note("a", "1"), note("b", "1")]);
        let incoming = with_entries(vec![note("b", "1"), note("c", "1")]);
        let merged = merge(&base, &incoming, &base).unwrap();
        let titles: Vec<&str> = merged["entries"].as_array().unwrap().iter().map(|e| text(e, "id")).collect();
        assert_eq!(titles, ["b", "c"]);
    }

    #[test]
    fn public_view_masks_production_credentials_and_history() {
        let secret = json!({"id": "p", "kind": "credential", "title": "DB", "body": "b", "secret": "hunter2", "username": "root", "url": "https://x", "environment": "Production"});
        let mut data = with_entries(vec![secret, note("n", "visible")]);
        data["queryVersions"] = json!([{"id": "v", "entityId": "p"}]);
        let view = public_view(&data, 9);
        assert_eq!(view["entries"][0]["lockedProduction"], true);
        assert_eq!(view["entries"][0]["title"], "DB");
        assert!(!view.to_string().contains("hunter2"));
        assert!(!view.to_string().contains("root"));
        assert_eq!(view["entries"][1]["title"], "visible");
        assert_eq!(view["queryVersions"], json!([]));
        assert_eq!(view["_revision"], 9);
    }
}
