// Команды window.doskaAPI. Имена и аргументы совпадают с src/desktop/tauri-api.ts.
// Каждая команда проверяет, что вызвана из главного окна (метка main). Ошибки уходят в JS как
// Error с тем же текстом, что в Electron (src/ проверяет сообщения по тексту).
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Value};
use tauri::{image::Image, AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::{boards, diagnostics, math_model, AppState, MAIN_LABEL};

/// Лимит иконки (как ICON_MAX в electron/main.cjs): data URL PNG не больше 2 МБ.
const ICON_MAX: usize = 2 * 1024 * 1024;
/// Лимит ссылки для внешнего браузера.
const URL_MAX: usize = 2048;

fn err<E: std::fmt::Display>(error: E) -> String {
    error.to_string()
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == MAIN_LABEL {
        Ok(())
    } else {
        Err("Команда доступна только из главного окна".into())
    }
}

fn platform() -> &'static str {
    match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        other => other,
    }
}

/// window:control. status возвращает true, если окно развёрнуто.
#[tauri::command]
pub async fn window_control(window: WebviewWindow, action: String) -> Result<Value, String> {
    require_main(&window)?;
    match action.as_str() {
        "minimize" => window.minimize().map_err(err)?,
        "maximize" => {
            if window.is_maximized().map_err(err)? {
                window.unmaximize().map_err(err)?;
            } else {
                window.maximize().map_err(err)?;
            }
        }
        "close" => window.close().map_err(err)?,
        "status" => return Ok(json!(window.is_maximized().map_err(err)?)),
        _ => {}
    }
    Ok(Value::Null)
}

/// app:info. edition=webview2 нужен src/update-notice.ts и выбору файла обновления.
/// portable всегда false: экспериментальная сборка поставляется установщиком.
#[tauri::command]
pub async fn app_info(window: WebviewWindow) -> Result<Value, String> {
    require_main(&window)?;
    Ok(json!({ "platform": platform(), "portable": false, "edition": "webview2" }))
}

/// app:setIcon. Меняет значок окна. Значок exe и ярлык Windows не трогаются (в Electron ярлык
/// на рабочем столе обновляется отдельно, в этой сборке не реализовано, см. README).
#[tauri::command]
pub async fn app_set_icon(window: WebviewWindow, png: String) -> Result<bool, String> {
    require_main(&window)?;
    if png.len() > ICON_MAX {
        return Ok(false);
    }
    let Some(encoded) = png.strip_prefix("data:image/png;base64,") else { return Ok(false) };
    let Ok(bytes) = STANDARD.decode(encoded) else { return Ok(false) };
    let Ok(icon) = Image::from_bytes(&bytes) else { return Ok(false) };
    window.set_icon(icon).map_err(err)?;
    Ok(true)
}

#[tauri::command]
pub async fn boards_list(window: WebviewWindow, state: State<'_, AppState>) -> Result<Vec<Value>, String> {
    require_main(&window)?;
    boards::list(&state.profile).await
}

#[tauri::command]
pub async fn boards_load(window: WebviewWindow, state: State<'_, AppState>, id: String) -> Result<Value, String> {
    require_main(&window)?;
    Ok(boards::load(&state.profile, &id).await)
}

#[tauri::command]
pub async fn boards_save_json(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
    json: String,
) -> Result<(), String> {
    require_main(&window)?;
    boards::save_json(&state.profile, &state.writes, &id, &json).await
}

#[tauri::command]
pub async fn boards_delete(window: WebviewWindow, state: State<'_, AppState>, id: String) -> Result<(), String> {
    require_main(&window)?;
    boards::delete(&state.profile, &state.writes, &id).await
}

/// export:png. Сначала диалог сохранения, потом запись (как в Electron).
#[tauri::command]
pub async fn export_png(
    window: WebviewWindow,
    app: AppHandle,
    data_url: String,
    name: String,
) -> Result<bool, String> {
    require_main(&window)?;
    let picked = app
        .dialog()
        .file()
        .set_file_name(name)
        .add_filter("PNG", &["png"])
        .blocking_save_file();
    let Some(target) = picked else { return Ok(false) };
    let path = target.into_path().map_err(err)?;
    let encoded = data_url.split(',').nth(1).unwrap_or("");
    let bytes = STANDARD.decode(encoded).map_err(err)?;
    tokio::fs::write(path, bytes).await.map_err(err)?;
    Ok(true)
}

/// pdf:pick. Файл читается целиком и отдаётся data URL, как в Electron.
#[tauri::command]
pub async fn pick_pdf(window: WebviewWindow, app: AppHandle) -> Result<Option<String>, String> {
    require_main(&window)?;
    let picked = app.dialog().file().add_filter("PDF", &["pdf"]).blocking_pick_file();
    let Some(source) = picked else { return Ok(None) };
    let bytes = tokio::fs::read(source.into_path().map_err(err)?).await.map_err(err)?;
    Ok(Some(format!("data:application/pdf;base64,{}", STANDARD.encode(bytes))))
}

/// image:pick. Расширение jpg отдаём как image/jpeg (как в Electron).
#[tauri::command]
pub async fn pick_image(window: WebviewWindow, app: AppHandle) -> Result<Option<String>, String> {
    require_main(&window)?;
    let picked = app
        .dialog()
        .file()
        .add_filter("Изображения", &["png", "jpg", "jpeg", "gif", "webp", "bmp"])
        .blocking_pick_file();
    let Some(source) = picked else { return Ok(None) };
    let path = source.into_path().map_err(err)?;
    let bytes = tokio::fs::read(&path).await.map_err(err)?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mime = if ext == "jpg" { "jpeg".to_string() } else { ext };
    Ok(Some(format!("data:image/{};base64,{}", mime, STANDARD.encode(bytes))))
}

/// Внешние ссылки открываются в браузере системы. Принимаем только http(s) без пробелов и управляющих символов.
#[tauri::command]
pub async fn open_external(window: WebviewWindow, app: AppHandle, url: String) -> Result<(), String> {
    require_main(&window)?;
    if !is_external_url(&url) {
        return Err("Недопустимая ссылка".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(err)
}

pub fn is_external_url(url: &str) -> bool {
    let lower_ok = url.starts_with("https://") || url.starts_with("http://");
    lower_ok && url.len() <= URL_MAX && !url.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// diagnostics:write. Уровни только info, warn, error; длина события ограничена.
#[tauri::command]
pub async fn diagnostics_write(
    window: WebviewWindow,
    state: State<'_, AppState>,
    level: String,
    event: String,
    detail: Option<Value>,
) -> Result<(), String> {
    require_main(&window)?;
    let level = match level.as_str() {
        "info" | "warn" | "error" => level,
        _ => "error".to_string(),
    };
    let event: String = event.chars().take(200).collect();
    diagnostics::write(&state.profile, &level, &event, detail);
    Ok(())
}

#[tauri::command]
pub async fn math_model_status(window: WebviewWindow, state: State<'_, AppState>) -> Result<bool, String> {
    require_main(&window)?;
    Ok(state.math.status().await)
}

#[tauri::command]
pub async fn math_model_stored_bytes(window: WebviewWindow, state: State<'_, AppState>) -> Result<u64, String> {
    require_main(&window)?;
    Ok(state.math.stored_bytes().await)
}

#[tauri::command]
pub async fn math_model_cancel(window: WebviewWindow, state: State<'_, AppState>) -> Result<(), String> {
    require_main(&window)?;
    state.math.cancel();
    Ok(())
}

#[tauri::command]
pub async fn math_model_remove(window: WebviewWindow, state: State<'_, AppState>) -> Result<(), String> {
    require_main(&window)?;
    state.math.remove().await
}

/// Байты файла модели уходят в JS без JSON-кодирования (ArrayBuffer).
#[tauri::command]
pub async fn math_model_file(
    window: WebviewWindow,
    state: State<'_, AppState>,
    index: usize,
    download: bool,
) -> Result<tauri::ipc::Response, String> {
    require_main(&window)?;
    let bytes = state.math.file(index, download).await?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_links_only_http_and_https_without_spaces() {
        assert!(is_external_url("https://abaxboard.ru/downloads/"));
        assert!(is_external_url("http://example.com"));
        assert!(!is_external_url("file:///C:/Windows/system.ini"));
        assert!(!is_external_url("javascript:alert(1)"));
        assert!(!is_external_url("https://example.com/a b"));
        assert!(!is_external_url("https://example.com/\n"));
        assert!(!is_external_url(&format!("https://e.com/{}", "a".repeat(3000))));
    }
}
