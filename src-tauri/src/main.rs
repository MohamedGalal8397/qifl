#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Desktop shell: exposes the vault engine to the UI, one narrow command at a time.
//! Keys and passwords stay in this process; the UI only ever sees decrypted public data.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use daftar_core::crypto::Kdf;
use daftar_core::vault::{system_clock, Vault};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

type Reply = Result<Value, String>;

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
}

impl App {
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
    let _ = app.emit_to("main", "vault:locked", ());
}

#[tauri::command(async)]
fn status(window: WebviewWindow, state: State<App>) -> Reply {
    main_only(&window)?;
    let vault = state.vault();
    Ok(json!({
        "status": vault.status(),
        "folder": vault.data_folder(),
        "hasRecovery": vault.has_recovery(),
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
#[tauri::command(async)]
fn lock_all(app: AppHandle, window: WebviewWindow, state: State<App>) -> Reply {
    main_only(&window)?;
    if let Some(scratch) = scratch_alive(&app, &state) {
        *state.after_scratch.lock().unwrap_or_else(|p| p.into_inner()) = Some(After::Lock);
        let _ = scratch.emit("scratch:closing", ());
    } else {
        finish_lock(&app, &state);
    }
    Ok(Value::Null)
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
    let config = app.config().app.windows.iter().find(|w| w.label == "scratch").cloned();
    let config = config.ok_or("storage")?;
    WebviewWindowBuilder::from_config(&app, &config)
        .and_then(|builder| builder.build())
        .map_err(|_| "storage".to_string())?;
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

fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else { return };
    let app = window.app_handle();
    let state = app.state::<App>();
    let Some(scratch) = scratch_alive(app, &state) else { return };
    // The Scratchpad saves first; `scratch_close` then finishes the job.
    api.prevent_close();
    if window.label() == "main" {
        *state.after_scratch.lock().unwrap_or_else(|p| p.into_inner()) = Some(After::Exit);
    }
    let _ = scratch.emit("scratch:closing", ());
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
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let (folder, legacy) = data_location(app.handle())?;
            std::fs::create_dir_all(&folder)?;
            app.manage(App {
                vault: Mutex::new(Vault::new(folder, legacy, Kdf::STANDARD, system_clock())),
                after_scratch: Mutex::new(None),
                scratch_ready: AtomicBool::new(false),
                scratch_selected: Mutex::new(String::new()),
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
