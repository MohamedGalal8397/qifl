//! The optional link to Masar (phase 8b): plain HTTP to Masar's API on this PC only.
//!
//! Only 127.0.0.1 is ever called, and only with titles, dates and references: never a password, a
//! username or an amount. Text that looks like a secret is refused here before anything is sent.
//! The vault works the same when Masar is not installed; every call just reports "masar_off".

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;

use daftar_core::masar::secret_reason;
use serde_json::{json, Value};

const CONNECT_TIMEOUT: Duration = Duration::from_millis(1500);
const IO_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_RESPONSE: usize = 2 * 1024 * 1024;

fn address(port: u16) -> Result<SocketAddr, String> {
    if port == 0 {
        return Err("forbidden".into());
    }
    Ok(SocketAddr::from((Ipv4Addr::LOCALHOST, port)))
}

/// One request; HTTP/1.0 so the server answers with a plain body and closes the connection.
fn request(port: u16, method: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
    let mut stream = TcpStream::connect_timeout(&address(port)?, CONNECT_TIMEOUT).map_err(|_| "masar_off".to_string())?;
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    let payload = body.map(Value::to_string).unwrap_or_default();
    let head = format!(
        "{method} {path} HTTP/1.0\r\nHost: localhost:{port}\r\nAccept: application/json\r\nUser-Agent: Qifl\r\n{}Content-Length: {}\r\nConnection: close\r\n\r\n",
        if body.is_some() { "Content-Type: application/json; charset=utf-8\r\n" } else { "" },
        payload.len()
    );
    stream.write_all(head.as_bytes()).and_then(|()| stream.write_all(payload.as_bytes())).map_err(|_| "masar_off".to_string())?;
    let mut raw = Vec::new();
    stream.take(MAX_RESPONSE as u64).read_to_end(&mut raw).map_err(|_| "masar_off".to_string())?;
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n").ok_or("masar_off")?;
    let head = String::from_utf8_lossy(&raw[..split]).to_string();
    let mut body = raw[split + 4..].to_vec();
    let status: u16 = head.split_whitespace().nth(1).and_then(|s| s.parse().ok()).ok_or("masar_off")?;
    if head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        body = unchunk(&body);
    }
    if !(200..300).contains(&status) {
        return Err(if status == 400 || status == 422 { "masar_refused".into() } else { "masar_off".into() });
    }
    if body.is_empty() {
        return Ok(Value::Null);
    }
    Ok(serde_json::from_slice(&body).unwrap_or(Value::Null))
}

fn unchunk(mut data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    while let Some(line_end) = data.windows(2).position(|w| w == b"\r\n") {
        let size_text = String::from_utf8_lossy(&data[..line_end]);
        let Ok(size) = usize::from_str_radix(size_text.split(';').next().unwrap_or("").trim(), 16) else { break };
        if size == 0 {
            break;
        }
        let start = line_end + 2;
        let Some(chunk) = data.get(start..start + size) else { break };
        out.extend_from_slice(chunk);
        data = data.get(start + size + 2..).unwrap_or(&[]);
    }
    out
}

fn refuse_secret(text: &str) -> Result<(), String> {
    match secret_reason(text) {
        Some(_) => Err("secret".into()),
        None => Ok(()),
    }
}

fn plain(text: &str, max: usize) -> Result<String, String> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > max {
        return Err("invalid_text".into());
    }
    refuse_secret(text)?;
    Ok(text.to_string())
}

/// Whether Masar answers on this PC.
pub fn status(port: u16) -> bool {
    request(port, "GET", "/api/worklog/catalog", None).is_ok()
}

/// Something typed in quick capture that is not a secret goes to Masar's Inbox (SB.7).
pub fn inbox(port: u16, text: &str) -> Result<Value, String> {
    let content = plain(text, 4000)?;
    request(port, "POST", "/api/inbox", Some(&json!({"content": content, "source": "WEB"})))
}

/// A bill as a Masar reminder: its title and date only, never the amount (SB.5). The note holds a
/// `qifl://pay/<id>` link back to the bill here.
pub fn reminder(port: u16, title: &str, every: &str, first: &str, id: &str) -> Result<Value, String> {
    let title = plain(title, 200)?;
    if !matches!(every, "month" | "year") || !daftar_core::model::is_date(first) || !crate::valid_id(id) {
        return Err("invalid_text".into());
    }
    let body = json!({"title": title, "notes": format!("qifl://pay/{id}"), "every": every, "first": first});
    request(port, "POST", "/api/reminders", Some(&body))
}

/// "Change the password of X": the title only, to Masar's Inbox (SB.6), where it becomes a task.
pub fn task(port: u16, title: &str) -> Result<Value, String> {
    inbox(port, title)
}

/// Masar's projects (modules) and environments, read only, to tag an account with (SB.4).
pub fn places(port: u16) -> Result<Value, String> {
    let catalog = request(port, "GET", "/api/worklog/catalog", None)?;
    let names = |key: &str| -> Vec<String> {
        catalog[key]
            .as_array()
            .map(|rows| rows.iter().filter_map(|r| r["name"].as_str().map(str::to_string)).collect())
            .unwrap_or_default()
    };
    Ok(json!({"projects": names("modules"), "environments": names("environments")}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunked_bodies_are_joined() {
        assert_eq!(unchunk(b"4\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n"), b"Wikipedia");
    }

    #[test]
    fn secrets_never_leave() {
        assert_eq!(plain("db password: x", 100), Err("secret".to_string()));
        assert_eq!(plain("  ", 100), Err("invalid_text".to_string()));
        assert_eq!(plain("pay the internet", 100), Ok("pay the internet".to_string()));
    }
}
