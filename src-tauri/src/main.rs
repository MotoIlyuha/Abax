// Экспериментальная сборка Abax на Tauri v2: системный WebView2 вместо Chromium из Electron.
// Фронтенд тот же (отдельная сборка Vite: dist-desktop/, см. vite.desktop.config.ts). Команды
// window.doskaAPI лежат в commands.rs, проекты в boards.rs, модель распознавания в math_model.rs,
// журнал в diagnostics.rs. Отличия от Electron и остаток работ описаны в src-tauri/README.md.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod boards;
mod commands;
mod diagnostics;
mod math_model;

use std::path::PathBuf;

use serde_json::json;
use tauri::{window::Color, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

/// Метка главного окна. Команды принимают вызовы только из него (commands::require_main).
pub const MAIN_LABEL: &str = "main";

/// Общее состояние команд: папка профиля, очередь записей проектов, модель распознавания.
pub struct AppState {
    pub profile: PathBuf,
    pub writes: boards::WriteQueue,
    pub math: math_model::MathModel,
}

/// Папка профиля %APPDATA%\Doska: та же, что у Electron-версии (productName был Doska),
/// поэтому проекты boards\*.json и журнал logs\electron.log видны без переноса.
fn profile_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("Doska")
}

/// Флаги WebView2 для главного окна. Окно демонстрации (doska-present) отдельной меткой пока не
/// создаётся, см. README: там нужны отдельные флаги без троттлинга, их задают здесь же.
fn browser_args(gpu_disabled: bool) -> String {
    let mut args = String::from(
        "--disable-features=msWebOOUI,msPdfOOUI,CalculateNativeWinOcclusion \
         --disable-renderer-backgrounding --disable-background-timer-throttling \
         --disable-backgrounding-occluded-windows",
    );
    if gpu_disabled {
        args.push_str(" --disable-gpu");
    }
    args
}

/// Поднять главное окно поверх остальных. Второй экземпляр его не открывает, а поднимает этот.
pub fn focus_main<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn main() {
    let profile = profile_dir();
    let env_value = std::env::var("ABAX_DISABLE_GPU").ok();
    let has_cli_flag = std::env::args().any(|arg| arg == "--disable-gpu");
    let has_flag_file = profile.join(diagnostics::GPU_FLAG_FILE).exists();
    let gpu_reason = diagnostics::gpu_disabled_reason(env_value.as_deref(), has_cli_flag, has_flag_file);

    let state = AppState {
        profile: profile.clone(),
        writes: boards::WriteQueue::default(),
        math: math_model::MathModel::new(profile.clone()),
    };
    let setup_profile = profile.clone();
    let args = browser_args(gpu_reason.is_some());

    tauri::Builder::default()
        // первым: второй экземпляр (в том числе по ссылке abax://) должен завершиться до окон
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| focus_main(app)))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::window_control,
            commands::app_info,
            commands::app_set_icon,
            commands::boards_list,
            commands::boards_load,
            commands::boards_save_json,
            commands::boards_delete,
            commands::export_png,
            commands::pick_pdf,
            commands::pick_image,
            commands::open_external,
            commands::diagnostics_write,
            commands::math_model_status,
            commands::math_model_stored_bytes,
            commands::math_model_cancel,
            commands::math_model_remove,
            commands::math_model_file,
        ])
        .setup(move |app| {
            diagnostics::write(
                &setup_profile,
                "info",
                "app-ready",
                Some(json!({
                    "platform": std::env::consts::OS,
                    "gpuDisabled": gpu_reason.is_some(),
                    "gpuReason": gpu_reason,
                    "edition": "webview2",
                })),
            );
            // Окно создаём здесь, чтобы передать флаги WebView2. Как в Electron: сразу максимизировано.
            let window = WebviewWindowBuilder::new(app, MAIN_LABEL, WebviewUrl::App("index.html".into()))
                .title("Abax")
                .inner_size(1440.0, 900.0)
                .min_inner_size(960.0, 600.0)
                .decorations(false)
                .background_color(Color(255, 255, 255, 255))
                .additional_browser_args(&args)
                .visible(false)
                .build()?;
            window.maximize()?;
            window.show()?;
            // Состояние «развернуто» сообщаем странице при изменении размера (подпись кнопки титульной панели).
            let handle = window.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::Resized(_) = event {
                    let maximized = handle.is_maximized().unwrap_or(false);
                    let _ = handle.emit("window:maximized", maximized);
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|error| {
            diagnostics::write(&profile, "error", "startup-failed", Some(json!({ "error": error.to_string() })));
            std::process::exit(1);
        });
}
