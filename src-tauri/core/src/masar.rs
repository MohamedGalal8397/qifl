//! Everything about Masar (D3): the one plain export of the work parts that leave this vault, the
//! clean-up after they arrive there, and the secret check that keeps any password from going out.
//!
//! Masar is not encrypted and sends its text to AI models, so nothing that looks like a secret ever
//! leaves through here. The rules match Masar's own guard (`Secrets.java`, `web/lib/secrets.ts`).

use serde::Serialize;
use serde_json::{json, Map, Value};

/// What looks like a secret: "password", "card", "iban" or "key". None when the text looks fine.
pub fn secret_reason(text: &str) -> Option<&'static str> {
    if text.trim().is_empty() {
        return None;
    }
    if has_password_label(text) {
        return Some("password");
    }
    if has_card_number(text) {
        return Some("card");
    }
    if has_iban(text) {
        return Some("iban");
    }
    if has_api_key(text) {
        return Some("key");
    }
    None
}

/// "password:", "كلمة السر =", "pin code:" … a label followed by a colon or an equals sign.
fn has_password_label(text: &str) -> bool {
    let squeezed: String = text.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase();
    const LABELS: [&str; 8] = ["password", "passwd", "كلمةالسر", "كلمةالمرور", "باسورد", "باسوورد", "pincode", "cvv"];
    LABELS.iter().any(|label| {
        squeezed.match_indices(label).any(|(at, _)| {
            squeezed[at + label.len()..].chars().next().is_some_and(|c| matches!(c, ':' | '=' | '：'))
        })
    })
}

fn luhn(digits: &[u32]) -> bool {
    let sum: u32 = digits
        .iter()
        .rev()
        .enumerate()
        .map(|(i, &d)| {
            if i % 2 == 1 {
                let twice = d * 2;
                if twice > 9 {
                    twice - 9
                } else {
                    twice
                }
            } else {
                d
            }
        })
        .sum();
    sum % 10 == 0
}

/// 13 to 19 digits, maybe split by single spaces or dashes, that pass the Luhn check.
fn has_card_number(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if !chars[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        let mut run = Vec::new();
        while i < chars.len() {
            if let Some(d) = chars[i].to_digit(10).filter(|_| chars[i].is_ascii_digit()) {
                run.push(d);
                i += 1;
            } else if matches!(chars[i], ' ' | '-') && chars.get(i + 1).is_some_and(char::is_ascii_digit) {
                i += 1;
            } else {
                break;
            }
        }
        if run.chunks(19).any(|chunk| chunk.len() >= 13 && luhn(chunk)) {
            return true;
        }
    }
    false
}

/// Two capital letters, two digits, then at least three groups of four letters or digits.
fn has_iban(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    let alnum = |c: char| c.is_ascii_uppercase() || c.is_ascii_digit();
    for start in 0..chars.len() {
        if start > 0 && chars[start - 1].is_alphanumeric() {
            continue;
        }
        let head = &chars[start..];
        if head.len() < 4
            || !head[0].is_ascii_uppercase()
            || !head[1].is_ascii_uppercase()
            || !head[2].is_ascii_digit()
            || !head[3].is_ascii_digit()
        {
            continue;
        }
        let mut at = 4;
        let mut groups = 0;
        loop {
            let skip = usize::from(head.get(at) == Some(&' '));
            let group = head.get(at + skip..at + skip + 4);
            if group.is_some_and(|g| g.iter().all(|&c| alnum(c))) {
                at += skip + 4;
                groups += 1;
            } else {
                break;
            }
        }
        if groups >= 3 && !head.get(at).is_some_and(|c| c.is_alphanumeric()) {
            return true;
        }
        // A last short group (1–3 characters) is allowed by the IBAN rule.
        if groups >= 3 {
            let skip = usize::from(head.get(at) == Some(&' '));
            let tail = head[at + skip..].iter().take_while(|&&c| alnum(c)).count();
            if (1..=3).contains(&tail) && !head.get(at + skip + tail).is_some_and(|c| c.is_alphanumeric()) {
                return true;
            }
        }
    }
    false
}

/// Well-known API key shapes: Anthropic/OpenAI, Groq, Google, GitHub.
fn has_api_key(text: &str) -> bool {
    let key_char = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    let shapes: [(&str, usize, bool); 5] =
        [("sk-ant-", 16, true), ("sk-", 16, true), ("gsk_", 20, false), ("AIza", 30, true), ("ghp_", 30, false)];
    for (prefix, min, dash_ok) in shapes {
        for (at, _) in text.match_indices(prefix) {
            if text[..at].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_') {
                continue;
            }
            let rest = text[at + prefix.len()..]
                .chars()
                .take_while(|&c| if dash_ok { key_char(c) } else { c.is_ascii_alphanumeric() })
                .count();
            if rest >= min {
                return true;
            }
        }
    }
    false
}

/// What a Masar export held and what it left out, for the screen that confirms it.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportReport {
    pub links: usize,
    pub meetings: usize,
    pub notes: usize,
    pub tasks: usize,
    pub queries: usize,
    pub deployments: usize,
    pub scratchpads: usize,
    /// Items left out because they look like they hold a password, card, account number or key.
    pub left_out_secrets: usize,
    /// Accounts and secure notes never leave; counted so the screen can say so.
    pub kept_here: usize,
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or("")
}

fn rows<'a>(data: &'a Value, key: &str) -> &'a [Value] {
    data.get(key).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// Copies only the named fields that hold something.
fn pick(row: &Value, keys: &[&str]) -> Map<String, Value> {
    keys.iter()
        .filter_map(|&k| row.get(k).filter(|v| !v.is_null() && v.as_str() != Some("")).map(|v| (k.to_string(), v.clone())))
        .collect()
}

/// Secure note types: they stay in this vault and never go to Masar (SM.4).
pub const SECURE_NOTE_TYPES: [&str; 4] = ["recovery", "apikey", "license", "text"];

/// What kind an entry is in Masar's import (the kinds `WorkImportService` accepts), or None to keep it here.
fn masar_kind(entry: &Value) -> Option<&'static str> {
    match (text(entry, "kind"), text(entry, "noteType")) {
        ("link", _) => Some("link"),
        ("meeting", _) => Some("meeting"),
        ("note", "query") => Some("query"),
        ("note", "task") => Some("task"),
        ("note", "other") => Some("note"),
        _ => None,
    }
}

/// The plain JSON Masar's one-time import reads (SM.1). Accounts, money, the audit and any field
/// that ever held a password stay out; an item that looks like it holds a secret stays out too.
pub fn export(data: &Value, now: &str) -> (Value, ExportReport) {
    let mut report = ExportReport::default();
    let mut entries = Vec::new();
    for entry in rows(data, "entries") {
        let Some(kind) = masar_kind(entry) else {
            report.kept_here += 1;
            continue;
        };
        let words = [text(entry, "title"), text(entry, "body"), text(entry, "url")].join("\n");
        let has_hidden_secret = !text(entry, "secret").is_empty();
        if has_hidden_secret || secret_reason(&words).is_some() {
            report.left_out_secrets += 1;
            continue;
        }
        let mut out = pick(
            entry,
            &["id", "title", "body", "url", "date", "meetingFrequency", "meetingTime", "meetingDate", "meetingStatus", "environment", "updated"],
        );
        out.insert("kind".into(), json!(kind));
        if kind == "task" {
            out.insert("done".into(), json!(entry.get("done").and_then(Value::as_bool).unwrap_or(false)));
        }
        match kind {
            "link" => report.links += 1,
            "meeting" => report.meetings += 1,
            "query" => report.queries += 1,
            "task" => report.tasks += 1,
            _ => report.notes += 1,
        }
        entries.push(Value::Object(out));
    }
    let mut deployments = Vec::new();
    for row in rows(data, "deployments") {
        let mut out = pick(
            row,
            &["id", "moduleName", "branchName", "environment", "deploymentDate", "deploymentTime", "status", "version", "commitHash", "deployer", "createdAt"],
        );
        if secret_reason(text(row, "notes")).is_none() {
            out.extend(pick(row, &["notes"]));
        }
        report.deployments += 1;
        deployments.push(Value::Object(out));
    }
    let mut scratchpads = Vec::new();
    for row in rows(data, "scratchpads") {
        if text(row, "body").trim().is_empty() {
            continue;
        }
        if secret_reason(text(row, "body")).is_some() {
            report.left_out_secrets += 1;
            continue;
        }
        report.scratchpads += 1;
        scratchpads.push(Value::Object(pick(row, &["id", "body", "updated", "createdAt"])));
    }
    let file = json!({
        "app": "qifl", "format": "masar-import", "version": 1, "exportedAt": now,
        "entries": entries, "deployments": deployments, "scratchpads": scratchpads,
    });
    (file, report)
}

/// What the clean-up removed (SM.3), for the confirmation message.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Removed {
    pub entries: usize,
    pub deployments: usize,
    pub scratchpads: usize,
    pub audit_rows: usize,
}

fn moves_to_masar(entry: &Value) -> bool {
    matches!(text(entry, "kind"), "link" | "meeting")
        || (text(entry, "kind") == "note" && matches!(text(entry, "noteType"), "query" | "task"))
}

/// True while the vault still holds work parts that belong in Masar.
pub fn has_moved_parts(data: &Value) -> bool {
    rows(data, "entries").iter().any(moves_to_masar)
        || !rows(data, "deployments").is_empty()
        || !rows(data, "scratchpads").is_empty()
}

/// Removes the work parts that now live in Masar: links, meetings, tasks, queries and their
/// history, deployments and the scratchpad. Plain notes stay, as secure notes of type "text", so
/// nothing the user may still need is lost; the old activity log keeps only its security rows.
pub fn remove_moved(data: &mut Value) -> Removed {
    let mut removed = Removed::default();
    if let Some(entries) = data.get_mut("entries").and_then(Value::as_array_mut) {
        let before = entries.len();
        entries.retain(|e| !moves_to_masar(e));
        removed.entries = before - entries.len();
        for entry in entries.iter_mut().filter(|e| text(e, "kind") == "note" && text(e, "noteType") == "other") {
            entry["noteType"] = json!("text");
        }
    }
    for (key, count) in [("deployments", &mut removed.deployments), ("scratchpads", &mut removed.scratchpads)] {
        *count = rows(data, key).len();
        data[key] = json!([]);
    }
    data["scratchFolders"] = json!([]);
    data["queryVersions"] = json!([]);
    if let Some(audit) = data.get_mut("audit").and_then(Value::as_array_mut) {
        let before = audit.len();
        audit.retain(|row| text(row, "entityType") == "security");
        removed.audit_rows = before - audit.len();
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_are_recognised_like_masar_does() {
        assert_eq!(secret_reason("db password: hunter2"), Some("password"));
        assert_eq!(secret_reason("كلمة السر : 1234"), Some("password"));
        assert_eq!(secret_reason("الباسورد=abc"), Some("password"));
        assert_eq!(secret_reason("PIN code: 9911"), Some("password"));
        assert_eq!(secret_reason("card 4111 1111 1111 1111 expires"), Some("card"));
        assert_eq!(secret_reason("card 4111-1111-1111-1111"), Some("card"));
        assert_eq!(secret_reason("IBAN EG38 0019 0005 0000 0000 2631 8000 2"), Some("iban"));
        assert_eq!(secret_reason("key sk-ant-abcdefghijklmnop1234"), Some("key"));
        assert_eq!(secret_reason("ghp_abcdefghijklmnopqrstuvwxyz0123456789"), Some("key"));
        assert_eq!(secret_reason("AIzaSyA1234567890abcdefghijklmnopqrs"), Some("key"));
    }

    #[test]
    fn ordinary_text_is_not_a_secret() {
        for fine in [
            "",
            "order 1234567890 is in Qifl: settlement dev",
            "the password is in Qifl",
            "select * from users where id = 1234567890123",
            "https://dev.example.com/login",
            "change the password of the bank",
            "task-123 ask-sk",
        ] {
            assert_eq!(secret_reason(fine), None, "{fine}");
        }
    }

    fn sample() -> Value {
        json!({
            "entries": [
                {"id": "l", "kind": "link", "title": "Jira", "body": "", "url": "https://jira.example.com", "secret": ""},
                {"id": "m", "kind": "meeting", "title": "Standup", "body": "", "url": "https://meet.example.com", "meetingFrequency": "DAILY", "meetingTime": "09:30", "meetingStatus": "PROCESSING"},
                {"id": "q", "kind": "note", "noteType": "query", "title": "Users", "body": "select 1"},
                {"id": "t", "kind": "note", "noteType": "task", "title": "Renew", "body": "", "done": true},
                {"id": "n", "kind": "note", "noteType": "other", "title": "Idea", "body": "write more"},
                {"id": "s", "kind": "note", "noteType": "other", "title": "creds.txt", "body": "admin password: hunter2"},
                {"id": "h", "kind": "link", "title": "Old", "body": "", "url": "https://x.example.com", "secret": "left-in-hidden-field"},
                {"id": "c", "kind": "credential", "title": "Bank", "body": "", "username": "me", "secret": "pass-value"},
                {"id": "r", "kind": "note", "noteType": "recovery", "title": "GitHub codes", "body": "aaaa-bbbb"}
            ],
            "expenses": [{"id": "e", "title": "Rent", "amount": 9000}],
            "transactions": [{"id": "x", "title": "Food", "amount": 50}],
            "deployments": [{"id": "d", "moduleName": "api", "branchName": "main", "environment": "Staging", "deploymentDate": "2026-12-01", "status": "DEPLOYED", "notes": "db password: hunter2"}],
            "scratchpads": [{"id": "p", "body": "remember this"}, {"id": "e2", "body": "   "}],
            "audit": [{"id": "a1", "entityType": "entries", "action": "CREATE"}, {"id": "a2", "entityType": "security", "action": "PASSWORD_CHANGED"}],
            "queryVersions": [{"id": "v", "entityId": "q"}]
        })
    }

    #[test]
    fn the_export_holds_the_work_parts_and_never_a_secret() {
        let (file, report) = export(&sample(), "2026-12-18T10:00:00Z");
        let text = file.to_string();
        for leaked in ["hunter2", "pass-value", "left-in-hidden-field", "Bank", "aaaa-bbbb", "Rent", "9000", "Food", "PASSWORD_CHANGED"] {
            assert!(!text.contains(leaked), "export leaked {leaked}");
        }
        let kinds: Vec<&str> = file["entries"].as_array().unwrap().iter().map(|e| e["kind"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["link", "meeting", "query", "task", "note"]);
        assert_eq!(file["entries"][3]["done"], true);
        assert_eq!(file["deployments"][0]["moduleName"], "api");
        assert!(file["deployments"][0].get("notes").is_none(), "notes with a password are dropped");
        assert_eq!(file["scratchpads"].as_array().unwrap().len(), 1);
        assert_eq!(report.left_out_secrets, 2);
        assert_eq!(report.kept_here, 2);
        assert_eq!((report.links, report.meetings, report.queries, report.tasks, report.notes), (1, 1, 1, 1, 1));
    }

    #[test]
    fn removing_moved_parts_keeps_accounts_money_and_notes() {
        let mut data = sample();
        assert!(has_moved_parts(&data));
        let removed = remove_moved(&mut data);
        assert!(!has_moved_parts(&data));
        let ids: Vec<&str> = data["entries"].as_array().unwrap().iter().map(|e| e["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["n", "s", "c", "r"]);
        assert_eq!(data["entries"][0]["noteType"], "text");
        assert_eq!(data["entries"][3]["noteType"], "recovery");
        assert_eq!(data["expenses"][0]["title"], "Rent");
        assert_eq!(data["transactions"][0]["title"], "Food");
        assert_eq!(data["audit"].as_array().unwrap().len(), 1);
        assert_eq!(removed, Removed { entries: 5, deployments: 1, scratchpads: 2, audit_rows: 1 });
    }
}
