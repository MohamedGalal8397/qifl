#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Desktop shell: exposes the vault engine to the UI, one narrow command at a time.
//! Keys and passwords stay in this process; the UI only ever sees decrypted public data.

mod masar_link;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

use qifl_core::crypto::{self, Kdf};
use qifl_core::vault::{system_clock, Vault};
use serde_json::{json, Value};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_opener::OpenerExt;

type Reply = Result<Value, String>;

const CLIPBOARD_SECONDS: u64 = 30;
const LOCK_TICK_SECONDS: u64 = 2;
/// Fallback only, when Windows can't say whether the session is locked: the input desktop then
/// has to stay closed this many ticks, because a permission prompt closes it for a moment too.
const SCREEN_LOCK_TICKS: u32 = 3;
/// Ticks to wait for the UI to save an open form before locking anyway.
const AUTO_LOCK_PATIENCE_TICKS: u32 = 3;
/// A gap this long between two ticks means the PC slept (S4.9).
const SLEEP_GAP: Duration = Duration::from_secs(20);
const QUICK_CAPTURE_KEYS: &str = "ctrl+alt+d";
const PROTOCOL: &str = "qifl";

struct App {
    vault: Mutex<Vault>,
    started: Instant,
    last_activity_ms: AtomicI64,
    clipboard_value: Mutex<Option<String>>,
    clipboard_generation: AtomicU64,
    /// A `qifl://` link that arrived, waiting for the UI (and maybe the password) to open it.
    deep_link: Mutex<Option<String>>,
    capture_protected: AtomicBool,
}

impl App {
    fn elapsed_ms(&self) -> i64 {
        self.started.elapsed().as_millis() as i64
    }

    fn vault(&self) -> std::sync::MutexGuard<'_, Vault> {
        self.vault.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn fail(error: qifl_core::error::Error) -> String {
    error.to_string()
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("forbidden".into())
    }
}

/// Item ids are UUIDs or the old app's ids: letters, digits and dashes only.
pub(crate) fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn finish_lock(app: &AppHandle, state: &App) {
    state.vault().lock();
    clear_clipboard(state);
    let _ = app.emit_to("main", "vault:locked", ());
}

#[tauri::command(async)]
fn status(window: WebviewWindow, state: State<App>) -> Reply {
    main_only(&window)?;
    let vault = state.vault();
    Ok(json!({
        "status": vault.status(),
        "folder": vault.data_folder(),
        "hasRecovery": vault.has_recovery() || !vault.is_real(),
        "phoneLinked": vault.phone_linked(),
        "recoveredFrom": vault.recovered_from(),
        "real": vault.is_real(),
        "captureProtected": state.capture_protected.load(Ordering::SeqCst),
    }))
}

#[tauri::command(async)]
fn create(window: WebviewWindow, state: State<App>, password: String) -> Reply {
    main_only(&window)?;
    state.vault().create(&password).map_err(fail)
}

#[tauri::command(async)]
fn unlock(window: WebviewWindow, state: State<App>, password: String) -> Reply {
    main_only(&window)?;
    state.vault().unlock(&password).map_err(fail)
}

#[tauri::command(async)]
fn import_legacy(window: WebviewWindow, state: State<App>, password: String) -> Reply {
    main_only(&window)?;
    let report = state.vault().import_legacy(&password).map_err(fail)?;
    serde_json::to_value(report).map_err(|_| "corrupt".to_string())
}

#[tauri::command(async)]
fn lock_all(app: AppHandle, window: WebviewWindow, state: State<App>) -> Reply {
    main_only(&window)?;
    finish_lock(&app, &state);
    Ok(Value::Null)
}

/// The UI reports that someone is using the app, which holds off auto-lock.
#[tauri::command(async)]
fn touch(state: State<App>) -> Reply {
    state.last_activity_ms.store(state.elapsed_ms(), Ordering::SeqCst);
    Ok(Value::Null)
}

/// Removes a copied secret, but only if the user has not copied something else since.
fn clear_clipboard(state: &App) {
    let Some(value) = state.clipboard_value.lock().unwrap_or_else(|p| p.into_inner()).take() else { return };
    if let Ok(mut clipboard) = arboard::Clipboard::new() {
        if clipboard.get_text().is_ok_and(|current| current == value) {
            let _ = clipboard.clear();
        }
    }
}

fn clipboard_seconds() -> u64 {
    debug_override("QIFL_CLIPBOARD_SECONDS").unwrap_or(CLIPBOARD_SECONDS)
}

/// Debug builds let tests shorten a timer. Release builds ignore these variables.
fn debug_override(name: &str) -> Option<u64> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var(name).ok()?.parse().ok()
}

/// Copies a secret, keeps it out of Windows clipboard history and cloud sync (S4.7), and clears it
/// soon after. With the item's id the copy is written to the security audit.
#[tauri::command(async)]
fn copy_secret(app: AppHandle, window: WebviewWindow, state: State<App>, value: String, id: Option<String>) -> Reply {
    main_only(&window)?;
    let mut clipboard = arboard::Clipboard::new().map_err(|_| "storage".to_string())?;
    let writer = clipboard.set();
    #[cfg(windows)]
    let writer = {
        use arboard::SetExtWindows;
        writer.exclude_from_history().exclude_from_cloud().exclude_from_monitoring()
    };
    writer.text(value.clone()).map_err(|_| "storage".to_string())?;
    *state.clipboard_value.lock().unwrap_or_else(|p| p.into_inner()) = Some(value);
    let generation = state.clipboard_generation.fetch_add(1, Ordering::SeqCst) + 1;
    let seconds = clipboard_seconds();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(seconds));
        let state = app.state::<App>();
        if state.clipboard_generation.load(Ordering::SeqCst) == generation {
            clear_clipboard(&state);
        }
    });
    if let Some(id) = id.filter(|id| valid_id(id)) {
        let _ = state.vault().record("COPY_SECRET", &id);
    }
    Ok(json!({"seconds": seconds}))
}

#[tauri::command(async)]
fn copy_text(value: String) -> Reply {
    let mut clipboard = arboard::Clipboard::new().map_err(|_| "storage".to_string())?;
    clipboard.set_text(value).map_err(|_| "storage".to_string())?;
    Ok(Value::Null)
}

/// Reads the clipboard, only when the user presses "Paste" (SB.3): a secret Masar refused comes
/// in this way, never through a link.
#[tauri::command(async)]
fn paste_text(window: WebviewWindow) -> Reply {
    main_only(&window)?;
    let mut clipboard = arboard::Clipboard::new().map_err(|_| "storage".to_string())?;
    Ok(Value::String(clipboard.get_text().unwrap_or_default()))
}

#[tauri::command(async)]
fn generate_password(length: usize) -> Reply {
    Ok(Value::String(crypto::generate_password(length)))
}

#[tauri::command(async)]
fn read(window: WebviewWindow, state: State<App>) -> Reply {
    main_only(&window)?;
    state.vault().public().map_err(fail)
}

#[tauri::command(async)]
fn save(window: WebviewWindow, state: State<App>, data: Value, tokens: HashMap<String, String>) -> Reply {
    main_only(&window)?;
    state.vault().save(data, &tokens).map_err(fail)
}

#[tauri::command(async)]
fn reauthenticate(window: WebviewWindow, state: State<App>, id: String, password: String) -> Reply {
    main_only(&window)?;
    state.vault().reauthenticate(&id, &password).map_err(fail)
}

#[tauri::command(async)]
fn reveal(window: WebviewWindow, state: State<App>, id: String, token: String) -> Reply {
    main_only(&window)?;
    state.vault().reveal(&id, &token).map_err(fail)
}

#[tauri::command(async)]
fn change_password(window: WebviewWindow, state: State<App>, current: String, next: String, code: Option<String>) -> Reply {
    main_only(&window)?;
    state.vault().change_password(&current, &next, code.as_deref()).map_err(fail)?;
    Ok(Value::Null)
}

#[tauri::command(async)]
fn new_recovery_code(window: WebviewWindow, state: State<App>, password: String) -> Reply {
    main_only(&window)?;
    state.vault().new_recovery_code(&password).map(Value::String).map_err(fail)
}

#[tauri::command(async)]
fn recover(window: WebviewWindow, state: State<App>, code: String, password: String, phone_code: Option<String>) -> Reply {
    main_only(&window)?;
    state.vault().recover(&code, &password, phone_code.as_deref()).map(Value::String).map_err(fail)
}

#[tauri::command(async)]
fn set_duress(window: WebviewWindow, state: State<App>, password: String, duress: String) -> Reply {
    main_only(&window)?;
    state.vault().set_duress(&password, &duress).map_err(fail)?;
    Ok(Value::Null)
}

#[tauri::command(async)]
fn disable_duress(window: WebviewWindow, state: State<App>, password: String) -> Reply {
    main_only(&window)?;
    state.vault().disable_duress(&password).map_err(fail)?;
    Ok(Value::Null)
}

/// Asks where to save a file. Returns None when the user cancels.
fn pick_file(app: &AppHandle, name: String, label: &str, extension: &str) -> Option<PathBuf> {
    app.dialog()
        .file()
        .set_file_name(name)
        .add_filter(label, &[extension])
        .blocking_save_file()
        .and_then(|file| file.into_path().ok())
}

/// Writes a backup to a place the user picks. Returns false when they cancel.
#[tauri::command(async)]
fn export_backup(app: AppHandle, window: WebviewWindow, state: State<App>, password: String, code: Option<String>, name: String) -> Reply {
    main_only(&window)?;
    let text = state.vault().export(&password, code.as_deref()).map_err(fail)?;
    let Some(path) = pick_file(&app, name, "Qifl backup", "qifl") else { return Ok(Value::Bool(false)) };
    std::fs::write(path, text).map_err(|_| "storage".to_string())?;
    Ok(Value::Bool(true))
}

/// The plain export for Masar's one-time import (SM.1). Returns the counts, or null on cancel.
#[tauri::command(async)]
fn export_masar(app: AppHandle, window: WebviewWindow, state: State<App>, password: String, name: String) -> Reply {
    main_only(&window)?;
    let (text, report) = state.vault().export_masar(&password).map_err(fail)?;
    let Some(path) = pick_file(&app, name, "Masar import (JSON)", "json") else { return Ok(Value::Null) };
    std::fs::write(path, text).map_err(|_| "storage".to_string())?;
    serde_json::to_value(report).map_err(|_| "corrupt".to_string())
}

/// Removes what moved to Masar, after a copy of the vault is kept (SM.3).
#[tauri::command(async)]
fn remove_moved(window: WebviewWindow, state: State<App>, password: String) -> Reply {
    main_only(&window)?;
    let removed = state.vault().remove_moved(&password).map_err(fail)?;
    serde_json::to_value(removed).map_err(|_| "corrupt".to_string())
}

#[tauri::command(async)]
fn restore(window: WebviewWindow, state: State<App>, text: String, password: String, current: Option<String>) -> Reply {
    main_only(&window)?;
    state.vault().restore(&text, &password, current.as_deref()).map_err(fail)?;
    Ok(Value::Null)
}

#[tauri::command(async)]
fn open_folder(app: AppHandle, window: WebviewWindow, state: State<App>) -> Reply {
    main_only(&window)?;
    let vault = state.vault();
    if !vault.is_real() {
        return Err("forbidden".into());
    }
    let folder = vault.data_folder().to_string_lossy().into_owned();
    app.opener().open_path(folder, None::<&str>).map_err(|_| "storage".to_string())?;
    Ok(Value::Null)
}

#[tauri::command(async)]
fn open_url(app: AppHandle, url: String) -> Reply {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("forbidden".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|_| "storage".to_string())?;
    Ok(Value::Null)
}

// ---- Screen capture (S4.8) ------------------------------------------------------------------

/// Keeps the window out of screenshots, recordings and screen sharing: they show it black.
#[cfg(windows)]
fn apply_capture(window: &WebviewWindow, protected: bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE};
    if let Ok(hwnd) = window.hwnd() {
        // SAFETY: the handle belongs to a live window of this process; the call only sets a flag on it.
        unsafe {
            SetWindowDisplayAffinity(hwnd.0 as _, if protected { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE });
        }
    }
}

#[cfg(not(windows))]
fn apply_capture(_window: &WebviewWindow, _protected: bool) {}

/// Advanced setting: let screenshots see the window again, for someone who needs one.
#[tauri::command(async)]
fn set_capture_protection(window: WebviewWindow, state: State<App>, enabled: bool) -> Reply {
    main_only(&window)?;
    state.capture_protected.store(enabled, Ordering::SeqCst);
    apply_capture(&window, enabled);
    Ok(Value::Bool(enabled))
}

// ---- Masar (phase 8b) -----------------------------------------------------------------------

#[tauri::command(async)]
fn masar_status(port: u16) -> Reply {
    Ok(Value::Bool(masar_link::status(port)))
}

#[tauri::command(async)]
fn masar_inbox(window: WebviewWindow, port: u16, text: String) -> Reply {
    main_only(&window)?;
    masar_link::inbox(port, &text)
}

#[tauri::command(async)]
fn masar_reminder(window: WebviewWindow, port: u16, title: String, every: String, first: String, id: String) -> Reply {
    main_only(&window)?;
    masar_link::reminder(port, &title, &every, &first, &id)
}

#[tauri::command(async)]
fn masar_task(window: WebviewWindow, port: u16, title: String) -> Reply {
    main_only(&window)?;
    masar_link::task(port, &title)
}

#[tauri::command(async)]
fn masar_places(window: WebviewWindow, port: u16) -> Reply {
    main_only(&window)?;
    masar_link::places(port)
}

// ---- qifl:// links (SB.1–SB.3) ---------------------------------------------------------------

/// Only three shapes are accepted: `qifl://item/<id>`, `qifl://pay/<id>` and `qifl://new`.
/// Anything else is dropped without a word, and nothing is ever sent back to whoever called.
fn parse_link(raw: &str) -> Option<String> {
    let rest = raw.trim().trim_matches('"').strip_prefix("qifl://")?.trim_end_matches('/');
    match rest.split_once('/') {
        Some(("item" | "pay", id)) if valid_id(id) => Some(rest.to_string()),
        None if rest == "new" => Some("new".into()),
        _ => None,
    }
}

fn receive_link(app: &AppHandle, args: &[String]) {
    let Some(link) = args.iter().find_map(|a| parse_link(a)) else { return };
    let state = app.state::<App>();
    *state.deep_link.lock().unwrap_or_else(|p| p.into_inner()) = Some(link);
    show_main(app);
    let _ = app.emit_to("main", "app:deep-link", ());
}

/// The UI takes the waiting link once it is unlocked and opens the item itself.
#[tauri::command(async)]
fn take_deep_link(window: WebviewWindow, state: State<App>) -> Reply {
    main_only(&window)?;
    Ok(state.deep_link.lock().unwrap_or_else(|p| p.into_inner()).take().map(Value::String).unwrap_or(Value::Null))
}

/// Registers `qifl://` for this user (HKCU only, no admin), so Masar's buttons can open an item.
#[cfg(windows)]
fn register_protocol(enabled: bool) -> Result<(), String> {
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ,
    };
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let root = format!("Software\\Classes\\{PROTOCOL}");
    if !enabled {
        // SAFETY: plain call with a constant root key and a null-terminated path.
        unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, wide(&root).as_ptr()) };
        return Ok(());
    }
    let exe = std::env::current_exe().map_err(|_| "storage")?;
    let command = format!("\"{}\" \"%1\"", exe.display());
    let set = |path: &str, name: Option<&str>, value: &str| -> Result<(), String> {
        let mut key: HKEY = std::ptr::null_mut();
        let path = wide(path);
        let data = wide(value);
        let name = name.map(wide);
        // SAFETY: every pointer is to a live, null-terminated buffer; the key is closed right after.
        unsafe {
            if RegCreateKeyExW(HKEY_CURRENT_USER, path.as_ptr(), 0, std::ptr::null(), REG_OPTION_NON_VOLATILE, KEY_WRITE, std::ptr::null(), &mut key, std::ptr::null_mut()) != 0 {
                return Err("storage".into());
            }
            let result = RegSetValueExW(key, name.as_ref().map_or(std::ptr::null(), |n| n.as_ptr()), 0, REG_SZ, data.as_ptr().cast(), (data.len() * 2) as u32);
            RegCloseKey(key);
            if result != 0 {
                return Err("storage".into());
            }
        }
        Ok(())
    };
    set(&root, None, "URL:Qifl")?;
    set(&root, Some("URL Protocol"), "")?;
    set(&format!("{root}\\shell\\open\\command"), None, &command)
}

#[cfg(not(windows))]
fn register_protocol(_enabled: bool) -> Result<(), String> {
    Ok(())
}

/// Settings → Masar: turns the `qifl://` links on or off. Debug builds never touch the registry.
#[tauri::command(async)]
fn set_protocol(window: WebviewWindow, enabled: bool) -> Reply {
    main_only(&window)?;
    if cfg!(debug_assertions) {
        return Ok(Value::Bool(false));
    }
    register_protocol(enabled)?;
    Ok(Value::Bool(enabled))
}

// ---- Locking --------------------------------------------------------------------------------

/// How Windows says the session is: locked (Win+L), switched away from, or neither.
#[cfg(windows)]
fn session_away() -> Option<bool> {
    use windows_sys::Win32::System::RemoteDesktop::{
        WTSActive, WTSFreeMemory, WTSQuerySessionInformationW, WTSSessionInfoEx, WTSINFOEXW, WTS_CURRENT_SERVER_HANDLE, WTS_CURRENT_SESSION,
        WTS_SESSIONSTATE_LOCK,
    };
    let mut buffer: windows_sys::core::PWSTR = std::ptr::null_mut();
    let mut bytes = 0u32;
    // SAFETY: Windows fills `buffer` with a WTSINFOEXW it allocated; it is read once and freed.
    unsafe {
        if WTSQuerySessionInformationW(WTS_CURRENT_SERVER_HANDLE, WTS_CURRENT_SESSION, WTSSessionInfoEx, &mut buffer, &mut bytes) == 0
            || buffer.is_null()
            || (bytes as usize) < std::mem::size_of::<WTSINFOEXW>()
        {
            return None;
        }
        let info = &*(buffer as *const WTSINFOEXW);
        let away = if info.Level == 1 {
            let level = info.Data.WTSInfoExLevel1;
            Some(level.SessionFlags as u32 == WTS_SESSIONSTATE_LOCK || level.SessionState != WTSActive)
        } else {
            None
        };
        WTSFreeMemory(buffer.cast());
        away
    }
}

#[cfg(not(windows))]
fn session_away() -> Option<bool> {
    None
}

/// Fallback: true while the input desktop can't be opened (lock screen, or a permission prompt).
#[cfg(windows)]
fn input_desktop_closed() -> bool {
    use windows_sys::Win32::System::StationsAndDesktops::{CloseDesktop, OpenInputDesktop, DESKTOP_SWITCHDESKTOP};
    // SAFETY: both calls take plain values, and the handle is closed right after it is opened.
    unsafe {
        let desktop = OpenInputDesktop(0, 0, DESKTOP_SWITCHDESKTOP);
        if desktop.is_null() {
            return true;
        }
        CloseDesktop(desktop);
    }
    false
}

#[cfg(not(windows))]
fn input_desktop_closed() -> bool {
    false
}

/// Locks after inactivity, and at once on Win+L, a user switch or sleep (S4.9). Locking always gives
/// the UI a moment to keep an open form in the vault first.
fn watch_for_auto_lock(app: AppHandle) {
    std::thread::spawn(move || {
        let state = app.state::<App>();
        let mut closed_ticks = 0;
        let mut waiting_ticks = 0;
        let mut last_tick = SystemTime::now();
        loop {
            std::thread::sleep(Duration::from_secs(LOCK_TICK_SECONDS));
            let now = SystemTime::now();
            let slept = now.duration_since(last_tick).is_ok_and(|gap| gap >= SLEEP_GAP);
            last_tick = now;
            if state.vault().status() != qifl_core::vault::Status::Unlocked {
                closed_ticks = 0;
                waiting_ticks = 0;
                continue;
            }
            let away = match session_away() {
                Some(away) => away,
                None => {
                    closed_ticks = if input_desktop_closed() { closed_ticks + 1 } else { 0 };
                    closed_ticks >= SCREEN_LOCK_TICKS
                }
            };
            if slept || away {
                // The person has left the screen: no time to wait for the form.
                let _ = app.emit_to("main", "vault:auto-lock", ());
                std::thread::sleep(Duration::from_millis(800));
                if state.vault().status() == qifl_core::vault::Status::Unlocked {
                    finish_lock(&app, &state);
                }
                closed_ticks = 0;
                waiting_ticks = 0;
                continue;
            }
            let limit = state.vault().auto_lock_minutes();
            let Some(minutes) = limit else {
                state.last_activity_ms.store(state.elapsed_ms(), Ordering::SeqCst);
                waiting_ticks = 0;
                continue;
            };
            let limit_ms = debug_override("QIFL_AUTOLOCK_SECONDS").map_or(minutes as i64 * 60_000, |s| s as i64 * 1000);
            let idle_ms = state.elapsed_ms() - state.last_activity_ms.load(Ordering::SeqCst);
            if idle_ms >= limit_ms {
                // The UI saves any open form and locks itself; if it cannot, lock regardless.
                if waiting_ticks == 0 {
                    let _ = app.emit_to("main", "vault:auto-lock", ());
                }
                waiting_ticks += 1;
                if waiting_ticks > AUTO_LOCK_PATIENCE_TICKS {
                    waiting_ticks = 0;
                    finish_lock(&app, &state);
                }
            } else {
                waiting_ticks = 0;
            }
        }
    });
}

/// Closing the main window keeps Qifl running in the tray. Use the tray menu to exit.
fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else { return };
    if window.label() == "main" {
        api.prevent_close();
        let _ = window.hide();
    }
}

fn show_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

/// Brings Qifl forward with the quick capture box, or the lock screen if it is locked.
fn quick_capture(app: &AppHandle) {
    show_main(app);
    let _ = app.emit_to("main", "app:quick-capture", ());
}

fn quit(app: &AppHandle) {
    let state = app.state::<App>();
    clear_clipboard(&state);
    state.vault().lock();
    app.exit(0);
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "فتح قفل", true, None::<&str>)?;
    let capture = MenuItem::with_id(app, "capture", "تدوين سريع (Ctrl+Alt+D)", true, None::<&str>)?;
    let lock = MenuItem::with_id(app, "lock", "اقفل الخزنة", true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "exit", "خروج", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &capture, &lock, &exit])?;
    let mut tray = TrayIconBuilder::with_id("main").tooltip("Qifl · قفل").menu(&menu).show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| match event.id.as_ref() {
        "open" => show_main(app),
        "capture" => quick_capture(app),
        "lock" => finish_lock(app, &app.state::<App>()),
        "exit" => quit(app),
        _ => {}
    })
    .on_tray_icon_event(|tray, event| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
            show_main(tray.app_handle());
        }
    })
    .build(app)?;
    Ok(())
}

fn window_config(app: &AppHandle, label: &str) -> Option<tauri::utils::config::WindowConfig> {
    app.config().app.windows.iter().find(|w| w.label == label).cloned()
}

/// The window can only ever show the app's own pages; links open in the user's browser instead.
fn open_window(app: &AppHandle, config: &tauri::utils::config::WindowConfig) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::from_config(app, config)?
        .on_navigation(|url| url.host_str() == Some("tauri.localhost") || url.scheme() == "tauri")
        .build()
}

/// Debug builds never touch real data: they use a throwaway folder unless a test names one.
/// Release builds keep the vault in `%LOCALAPPDATA%\Qifl`; a vault from before the rename, in
/// `%LOCALAPPDATA%\Daftar`, is copied there on the first start and the old folder is left as it is.
/// The first app (v1) kept its vault in `~/DaftarData`; that path is its own and can't change.
fn data_location(app: &AppHandle) -> Result<(PathBuf, Option<PathBuf>), String> {
    if cfg!(debug_assertions) {
        let folder = std::env::var_os("QIFL_DATA_DIR").map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("qifl-dev"));
        return Ok((folder, std::env::var_os("QIFL_LEGACY_FILE").map(PathBuf::from)));
    }
    let local = app.path().local_data_dir().map_err(|_| "no data folder")?;
    let home = app.path().home_dir().map_err(|_| "no home folder")?;
    let folder = local.join("Qifl");
    qifl_core::storage::move_folder(&local.join("Daftar"), &folder).map_err(|e| format!("could not copy the Daftar vault: {e}"))?;
    Ok((folder, Some(home.join("DaftarData").join("vault.json"))))
}

fn main() {
    let builder = tauri::Builder::default();
    // Two copies writing one vault could overwrite each other. A second start (also a qifl:// link
    // opened from Masar) hands its arguments to the running copy instead.
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
        show_main(app);
        receive_link(app, &args);
    }));
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let (folder, legacy) = data_location(app.handle())?;
            std::fs::create_dir_all(&folder)?;
            app.manage(App {
                vault: Mutex::new(Vault::new(folder, legacy, Kdf::STANDARD, system_clock())),
                started: Instant::now(),
                last_activity_ms: AtomicI64::new(0),
                clipboard_value: Mutex::new(None),
                clipboard_generation: AtomicU64::new(0),
                deep_link: Mutex::new(None),
                capture_protected: AtomicBool::new(true),
            });
            let config = window_config(app.handle(), "main").ok_or("main window is not configured")?;
            let main = open_window(app.handle(), &config)?;
            // Hidden from capture from the first frame; Settings → Advanced can turn it off.
            apply_capture(&main, true);
            watch_for_auto_lock(app.handle().clone());
            build_tray(app.handle())?;
            let args: Vec<String> = std::env::args().collect();
            receive_link(app.handle(), &args);
            // Another program may already own this shortcut; the app still works without it.
            let _ = app.global_shortcut().on_shortcut(QUICK_CAPTURE_KEYS, |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    quick_capture(app);
                }
            });
            Ok(())
        })
        .on_window_event(on_window_event)
        .invoke_handler(tauri::generate_handler![
            status,
            create,
            unlock,
            import_legacy,
            lock_all,
            touch,
            copy_secret,
            copy_text,
            paste_text,
            generate_password,
            read,
            save,
            reauthenticate,
            reveal,
            change_password,
            new_recovery_code,
            recover,
            set_duress,
            disable_duress,
            export_backup,
            export_masar,
            remove_moved,
            restore,
            open_folder,
            open_url,
            set_capture_protection,
            masar_status,
            masar_inbox,
            masar_reminder,
            masar_task,
            masar_places,
            take_deep_link,
            set_protocol
        ])
        .run(tauri::generate_context!())
        .expect("error while running Qifl");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_links_are_accepted() {
        assert_eq!(parse_link("qifl://item/3f2a-11"), Some("item/3f2a-11".into()));
        assert_eq!(parse_link("\"qifl://pay/abc/\""), Some("pay/abc".into()));
        assert_eq!(parse_link("qifl://new"), Some("new".into()));
        for bad in ["qifl://item/", "qifl://item/../x", "qifl://item/a?secret=1", "qifl://copy/1", "https://x", "qifl://new/x", "C:\\app.exe"] {
            assert_eq!(parse_link(bad), None, "{bad}");
        }
    }
}
