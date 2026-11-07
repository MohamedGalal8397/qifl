#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Desktop shell: exposes the vault engine to the UI, one narrow command at a time.
//! Keys and passwords stay in this process; the UI only ever sees decrypted public data.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use daftar_core::crypto::{self, Kdf};
use daftar_core::vault::{system_clock, Vault};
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
const SCREEN_LOCK_TICKS: u32 = 3;
/// Ticks to wait for the UI to save an open form before locking anyway.
const AUTO_LOCK_PATIENCE_TICKS: u32 = 3;
const QUICK_CAPTURE_KEYS: &str = "ctrl+alt+d";

/// What to do once the Scratchpad has saved its draft and closed.
#[derive(Clone, Copy)]
enum After {
    Lock,
    Exit,
}

struct App {
    vault: Mutex<Vault>,
    after_scratch: Mutex<Option<After>>,
    scratch_ready: AtomicBool,
    scratch_selected: Mutex<String>,
    started: Instant,
    last_activity_ms: AtomicI64,
    clipboard_value: Mutex<Option<String>>,
    clipboard_generation: AtomicU64,
}

impl App {
    fn elapsed_ms(&self) -> i64 {
        self.started.elapsed().as_millis() as i64
    }

    fn vault(&self) -> std::sync::MutexGuard<'_, Vault> {
        self.vault.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn fail(error: daftar_core::error::Error) -> String {
    error.to_string()
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("forbidden".into())
    }
}

fn scratch_alive(app: &AppHandle, state: &App) -> Option<WebviewWindow> {
    app.get_webview_window("scratch").filter(|_| state.scratch_ready.load(Ordering::SeqCst))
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

/// Locks after the Scratchpad, if open, has saved its draft.
fn begin_lock(app: &AppHandle, state: &App) {
    if let Some(scratch) = scratch_alive(app, state) {
        *state.after_scratch.lock().unwrap_or_else(|p| p.into_inner()) = Some(After::Lock);
        let _ = scratch.emit("scratch:closing", ());
    } else {
        finish_lock(app, state);
    }
}

#[tauri::command(async)]
fn lock_all(app: AppHandle, window: WebviewWindow, state: State<App>) -> Reply {
    main_only(&window)?;
    begin_lock(&app, &state);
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
    debug_override("DAFTAR_CLIPBOARD_SECONDS").unwrap_or(CLIPBOARD_SECONDS)
}

/// Debug builds let tests shorten a timer. Release builds ignore these variables.
fn debug_override(name: &str) -> Option<u64> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var(name).ok()?.parse().ok()
}

/// Copies a secret, keeps it out of Windows clipboard history and cloud sync, and clears it soon after.
#[tauri::command(async)]
fn copy_secret(app: AppHandle, state: State<App>, value: String) -> Reply {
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
    Ok(json!({"seconds": seconds}))
}

#[tauri::command(async)]
fn copy_text(value: String) -> Reply {
    let mut clipboard = arboard::Clipboard::new().map_err(|_| "storage".to_string())?;
    clipboard.set_text(value).map_err(|_| "storage".to_string())?;
    Ok(Value::Null)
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
fn save(
    app: AppHandle,
    window: WebviewWindow,
    state: State<App>,
    data: Value,
    tokens: HashMap<String, String>,
) -> Reply {
    main_only(&window)?;
    let view = state.vault().save(data, &tokens).map_err(fail)?;
    let _ = app.emit_to("scratch", "vault:changed", ());
    Ok(view)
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
fn change_password(
    window: WebviewWindow,
    state: State<App>,
    current: String,
    next: String,
    code: Option<String>,
) -> Reply {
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
fn recover(
    window: WebviewWindow,
    state: State<App>,
    code: String,
    password: String,
    phone_code: Option<String>,
) -> Reply {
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

/// Writes a backup to a place the user picks. Returns false when they cancel.
#[tauri::command(async)]
fn export_backup(
    app: AppHandle,
    window: WebviewWindow,
    state: State<App>,
    password: String,
    code: Option<String>,
    name: String,
) -> Reply {
    main_only(&window)?;
    let text = state.vault().export(&password, code.as_deref()).map_err(fail)?;
    let picked = app
        .dialog()
        .file()
        .set_file_name(name)
        .add_filter("Daftar backup", &["daftar"])
        .blocking_save_file();
    let Some(path) = picked.and_then(|file| file.into_path().ok()) else {
        return Ok(Value::Bool(false));
    };
    std::fs::write(path, text).map_err(|_| "storage".to_string())?;
    Ok(Value::Bool(true))
}

#[tauri::command(async)]
fn restore(
    window: WebviewWindow,
    state: State<App>,
    text: String,
    password: String,
    current: Option<String>,
) -> Reply {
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

#[tauri::command(async)]
fn scratch_read(state: State<App>) -> Reply {
    state.vault().scratch_read().map_err(fail)
}

#[tauri::command(async)]
fn scratch_change(app: AppHandle, window: WebviewWindow, state: State<App>, request: Value) -> Reply {
    let result = state.vault().scratch_change(&request).map_err(fail)?;
    let other = if window.label() == "main" { "scratch" } else { "main" };
    let _ = app.emit_to(other, "vault:changed", ());
    Ok(result)
}

#[tauri::command(async)]
fn scratch_open(app: AppHandle, window: WebviewWindow, state: State<App>, id: String) -> Reply {
    main_only(&window)?;
    state.vault().scratch_read().map_err(fail)?;
    if let Some(scratch) = app.get_webview_window("scratch") {
        let _ = scratch.emit("scratch:select", id);
        let _ = scratch.set_focus();
        return Ok(Value::Null);
    }
    *state.scratch_selected.lock().unwrap_or_else(|p| p.into_inner()) = id;
    let config = window_config(&app, "scratch").ok_or("storage")?;
    open_window(&app, &config).map_err(|_| "storage".to_string())?;
    Ok(Value::Null)
}

/// The Scratchpad asks which note to open, and confirms it can now save before closing.
#[tauri::command(async)]
fn scratch_ready(state: State<App>) -> Reply {
    state.scratch_ready.store(true, Ordering::SeqCst);
    let selected = state.scratch_selected.lock().unwrap_or_else(|p| p.into_inner()).clone();
    Ok(Value::String(selected))
}

/// The draft is saved: close the Scratchpad and carry out whatever was waiting on it.
#[tauri::command(async)]
fn scratch_close(app: AppHandle, state: State<App>) -> Reply {
    state.scratch_ready.store(false, Ordering::SeqCst);
    let after = state.after_scratch.lock().unwrap_or_else(|p| p.into_inner()).take();
    if let Some(scratch) = app.get_webview_window("scratch") {
        let _ = scratch.destroy();
    }
    match after {
        Some(After::Lock) => finish_lock(&app, &state),
        Some(After::Exit) => {
            clear_clipboard(&state);
            drop(state.vault());
            app.exit(0);
        }
        None => {}
    }
    Ok(Value::Null)
}

/// The draft could not be saved: stay open and cancel any pending lock or exit.
#[tauri::command(async)]
fn scratch_keep(app: AppHandle, state: State<App>) -> Reply {
    *state.after_scratch.lock().unwrap_or_else(|p| p.into_inner()) = None;
    let _ = app.emit_to("main", "scratch:kept", ());
    Ok(Value::Null)
}

#[tauri::command(async)]
fn focus_main(app: AppHandle) -> Reply {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_focus();
    }
    Ok(Value::Null)
}

/// True while Windows shows the lock screen, because the input desktop cannot be opened then.
#[cfg(windows)]
fn screen_locked() -> bool {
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
fn screen_locked() -> bool {
    false
}

/// Locks after inactivity, or when the screen stays locked for a few seconds. Short gaps, such as
/// a Windows permission prompt, briefly look like a locked screen and are ignored.
fn watch_for_auto_lock(app: AppHandle) {
    std::thread::spawn(move || {
        let state = app.state::<App>();
        let mut locked_ticks = 0;
        let mut waiting_ticks = 0;
        loop {
            std::thread::sleep(Duration::from_secs(LOCK_TICK_SECONDS));
            let limit = state.vault().auto_lock_minutes();
            let Some(minutes) = limit else {
                state.last_activity_ms.store(state.elapsed_ms(), Ordering::SeqCst);
                locked_ticks = 0;
                waiting_ticks = 0;
                continue;
            };
            let limit_ms = debug_override("DAFTAR_AUTOLOCK_SECONDS").map_or(minutes as i64 * 60_000, |s| s as i64 * 1000);
            locked_ticks = if screen_locked() { locked_ticks + 1 } else { 0 };
            let idle_ms = state.elapsed_ms() - state.last_activity_ms.load(Ordering::SeqCst);
            if idle_ms >= limit_ms || locked_ticks >= SCREEN_LOCK_TICKS {
                // The UI saves any open form and locks itself; if it cannot, lock regardless.
                if waiting_ticks == 0 {
                    let _ = app.emit_to("main", "vault:auto-lock", ());
                }
                waiting_ticks += 1;
                if waiting_ticks > AUTO_LOCK_PATIENCE_TICKS {
                    waiting_ticks = 0;
                    locked_ticks = 0;
                    begin_lock(&app, &state);
                }
            } else {
                waiting_ticks = 0;
            }
        }
    });
}

/// Closing the main window keeps Daftar running in the tray. Use the tray menu to exit.
fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else { return };
    if window.label() == "main" {
        api.prevent_close();
        let _ = window.hide();
        return;
    }
    let app = window.app_handle();
    let state = app.state::<App>();
    if let Some(scratch) = scratch_alive(app, &state) {
        // The Scratchpad saves first; `scratch_close` then finishes the job.
        api.prevent_close();
        let _ = scratch.emit("scratch:closing", ());
    }
}

fn show_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

/// Brings Daftar forward and starts a new note, or shows the lock screen if it is locked.
fn quick_capture(app: &AppHandle) {
    show_main(app);
    let _ = app.emit_to("main", "app:quick-capture", ());
}

fn quit(app: &AppHandle) {
    let state = app.state::<App>();
    if let Some(scratch) = scratch_alive(app, &state) {
        *state.after_scratch.lock().unwrap_or_else(|p| p.into_inner()) = Some(After::Exit);
        let _ = scratch.emit("scratch:closing", ());
        return;
    }
    clear_clipboard(&state);
    drop(state.vault());
    app.exit(0);
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "فتح دفتر", true, None::<&str>)?;
    let capture = MenuItem::with_id(app, "capture", "تدوين سريع (Ctrl+Alt+D)", true, None::<&str>)?;
    let lock = MenuItem::with_id(app, "lock", "قفل الدفتر", true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "exit", "خروج", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &capture, &lock, &exit])?;
    let mut tray = TrayIconBuilder::with_id("main").tooltip("Daftar").menu(&menu).show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| match event.id.as_ref() {
        "open" => show_main(app),
        "capture" => quick_capture(app),
        "lock" => begin_lock(app, &app.state::<App>()),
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

/// Windows can only ever show the app's own pages; links open in the user's browser instead.
fn open_window(app: &AppHandle, config: &tauri::utils::config::WindowConfig) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::from_config(app, config)?
        .on_navigation(|url| url.host_str() == Some("tauri.localhost") || url.scheme() == "tauri")
        .build()
}

/// Debug builds never touch real data: they use a throwaway folder unless a test names one.
fn data_location(app: &AppHandle) -> Result<(PathBuf, Option<PathBuf>), String> {
    if cfg!(debug_assertions) {
        let folder = std::env::var_os("DAFTAR_DATA_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| std::env::temp_dir().join("daftar-dev"));
        return Ok((folder, std::env::var_os("DAFTAR_LEGACY_FILE").map(PathBuf::from)));
    }
    let local = app.path().local_data_dir().map_err(|_| "no data folder")?;
    let home = app.path().home_dir().map_err(|_| "no home folder")?;
    Ok((local.join("Daftar"), Some(home.join("DaftarData").join("vault.json"))))
}

fn main() {
    let builder = tauri::Builder::default();
    // Two copies writing one vault could overwrite each other. Tests run beside an installed copy.
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| show_main(app)));
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let (folder, legacy) = data_location(app.handle())?;
            std::fs::create_dir_all(&folder)?;
            app.manage(App {
                vault: Mutex::new(Vault::new(folder, legacy, Kdf::STANDARD, system_clock())),
                after_scratch: Mutex::new(None),
                scratch_ready: AtomicBool::new(false),
                scratch_selected: Mutex::new(String::new()),
                started: Instant::now(),
                last_activity_ms: AtomicI64::new(0),
                clipboard_value: Mutex::new(None),
                clipboard_generation: AtomicU64::new(0),
            });
            let config = window_config(app.handle(), "main").ok_or("main window is not configured")?;
            open_window(app.handle(), &config)?;
            watch_for_auto_lock(app.handle().clone());
            build_tray(app.handle())?;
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
            restore,
            open_folder,
            open_url,
            scratch_read,
            scratch_change,
            scratch_open,
            scratch_ready,
            scratch_close,
            scratch_keep,
            focus_main
        ])
        .run(tauri::generate_context!())
        .expect("error while running Daftar");
}
