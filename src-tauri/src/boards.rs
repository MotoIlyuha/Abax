// Проекты (boards\*.json) в папке профиля. Повторяет electron/main.cjs: те же имена файлов,
// тот же порядок списка (updatedAt по убыванию), та же атомарная запись через .tmp и rename с повтором.
use std::cmp::Ordering;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{Map, Value};
use tokio::fs;

/// Очередь записей: все записи проектов идут по одной, как writeBoardFile в Electron.
#[derive(Default)]
pub struct WriteQueue(tokio::sync::Mutex<()>);

/// Имя файла проекта: только латинские буквы, цифры и дефис (safeId в Electron).
pub fn safe_id(id: &str) -> String {
    id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect()
}

pub async fn boards_dir(profile: &Path) -> Result<PathBuf, String> {
    let dir = profile.join("boards");
    fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    Ok(dir)
}

pub async fn board_path(profile: &Path, id: &str) -> Result<PathBuf, String> {
    Ok(boards_dir(profile).await?.join(format!("{}.json", safe_id(id))))
}

/// Значение «истинно» в смысле JavaScript: нужно для поля pinned.
fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(false),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// Сводка проекта для списка: как в boards:list. Битые файлы пропускаются.
pub fn summarize(board: &Value) -> Value {
    let mut out = Map::new();
    for key in ["id", "name", "createdAt", "updatedAt"] {
        if let Some(value) = board.get(key) {
            out.insert(key.to_string(), value.clone());
        }
    }
    let page_count = match board.get("pages") {
        Some(Value::Array(pages)) => pages.len() as u64,
        _ => 1,
    };
    out.insert("pageCount".into(), Value::from(page_count));
    if truthy(board.get("pinned")) {
        out.insert("pinned".into(), Value::Bool(true));
    }
    if let Some(Value::String(icon)) = board.get("icon") {
        if !icon.is_empty() {
            out.insert("icon".into(), Value::String(icon.clone()));
        }
    }
    Value::Object(out)
}

pub async fn list(profile: &Path) -> Result<Vec<Value>, String> {
    let dir = boards_dir(profile).await?;
    let mut entries = fs::read_dir(&dir).await.map_err(|e| e.to_string())?;
    let mut found: Vec<(f64, Value)> = Vec::new();
    while let Some(entry) = entries.next_entry().await.map_err(|e| e.to_string())? {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".json") {
            continue;
        }
        let Ok(text) = fs::read_to_string(entry.path()).await else { continue };
        let Ok(board) = serde_json::from_str::<Value>(&text) else { continue };
        let updated = board.get("updatedAt").and_then(Value::as_f64).unwrap_or(0.0);
        found.push((updated, summarize(&board)));
    }
    found.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(Ordering::Equal));
    Ok(found.into_iter().map(|(_, value)| value).collect())
}

pub async fn load(profile: &Path, id: &str) -> Value {
    let Ok(path) = board_path(profile, id).await else { return Value::Null };
    match fs::read_to_string(&path).await {
        Ok(text) => serde_json::from_str(&text).unwrap_or(Value::Null),
        Err(_) => Value::Null,
    }
}

pub async fn save_json(profile: &Path, queue: &WriteQueue, id: &str, json: &str) -> Result<(), String> {
    let _guard = queue.0.lock().await;
    let path = board_path(profile, id).await?;
    let tmp = PathBuf::from(format!("{}.tmp", path.display()));
    fs::write(&tmp, json).await.map_err(|e| e.to_string())?;
    rename_with_retry(&tmp, &path).await.map_err(|e| e.to_string())
}

pub async fn delete(profile: &Path, queue: &WriteQueue, id: &str) -> Result<(), String> {
    let _guard = queue.0.lock().await;
    let path = board_path(profile, id).await?;
    match fs::remove_file(&path).await {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

/// Замена файла с повтором при блокировке антивирусом или индексатором (как renameWithRetry).
pub async fn rename_with_retry(from: &Path, to: &Path) -> std::io::Result<()> {
    const DELAYS_MS: [u64; 4] = [30, 60, 120, 240];
    let mut attempt = 0;
    loop {
        match fs::rename(from, to).await {
            Ok(()) => return Ok(()),
            Err(error) if attempt < DELAYS_MS.len() && is_busy(&error) => {
                tokio::time::sleep(Duration::from_millis(DELAYS_MS[attempt])).await;
                attempt += 1;
            }
            Err(error) => return Err(error),
        }
    }
}

/// Отказ в доступе (EPERM, EACCES) и нарушение совместного доступа Windows (32, 33).
fn is_busy(error: &std::io::Error) -> bool {
    error.kind() == std::io::ErrorKind::PermissionDenied || matches!(error.raw_os_error(), Some(32) | Some(33))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn safe_id_keeps_only_latin_alnum_and_dash() {
        assert_eq!(safe_id("ab-12_Z"), "ab-12Z");
        assert_eq!(safe_id("../etc/passwd"), "etcpasswd");
        assert_eq!(safe_id("доска"), "");
    }

    #[test]
    fn summary_matches_electron_fields() {
        let board = json!({
            "id": "b1", "name": "Доска", "createdAt": 1, "updatedAt": 2,
            "pages": [{}, {}], "pinned": true, "icon": "star", "extra": "x"
        });
        assert_eq!(
            summarize(&board),
            json!({ "id": "b1", "name": "Доска", "createdAt": 1, "updatedAt": 2, "pageCount": 2, "pinned": true, "icon": "star" })
        );
    }

    #[test]
    fn summary_omits_empty_optional_fields() {
        let board = json!({ "id": "b2", "pinned": false, "icon": "" });
        assert_eq!(summarize(&board), json!({ "id": "b2", "pageCount": 1 }));
    }

    #[test]
    fn busy_errors_are_retried_only_for_locking_codes() {
        assert!(is_busy(&std::io::Error::from_raw_os_error(32)));
        assert!(is_busy(&std::io::Error::from(std::io::ErrorKind::PermissionDenied)));
        assert!(!is_busy(&std::io::Error::from(std::io::ErrorKind::NotFound)));
    }
}
