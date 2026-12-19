// Журнал диагностики: тот же файл, что у Electron-версии (<профиль>\logs\electron.log),
// та же строка «ISO-время [уровень] событие {json}» и та же ротация на 512 КБ.
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

/// Файл-флаг в профиле: при его наличии аппаратное ускорение выключено (как в Electron).
pub const GPU_FLAG_FILE: &str = "disable-gpu.flag";
const LOG_MAX_BYTES: u64 = 512 * 1024;

/// Причина отключения GPU или None. Порядок тот же, что в electron/window-recovery.cjs:
/// переменная окружения, аргумент командной строки, файл в профиле.
pub fn gpu_disabled_reason(env_value: Option<&str>, has_cli_flag: bool, has_flag_file: bool) -> Option<&'static str> {
    if env_value == Some("1") {
        Some("env")
    } else if has_cli_flag {
        Some("cli")
    } else if has_flag_file {
        Some("flag")
    } else {
        None
    }
}

/// Пишет строку в журнал. Ошибки записи не должны ронять приложение, поэтому результат игнорируется.
pub fn write(profile: &Path, level: &str, event: &str, detail: Option<Value>) {
    let _ = write_inner(profile, level, event, detail);
}

fn write_inner(profile: &Path, level: &str, event: &str, detail: Option<Value>) -> std::io::Result<()> {
    let dir = profile.join("logs");
    fs::create_dir_all(&dir)?;
    let log = dir.join("electron.log");
    let prev = dir.join("electron.log.1");
    let too_big = fs::metadata(&log).map(|meta| meta.len() >= LOG_MAX_BYTES).unwrap_or(false);
    if too_big {
        let _ = fs::remove_file(&prev);
        let _ = fs::rename(&log, &prev);
    }
    let suffix = match detail {
        Some(Value::Object(map)) if !map.is_empty() => format!(" {}", Value::Object(map)),
        _ => String::new(),
    };
    let line = format!("{} [{}] {}{}\n", iso_now(), level, event, suffix);
    let mut file = OpenOptions::new().create(true).append(true).open(&log)?;
    file.write_all(line.as_bytes())
}

/// Текущее время в формате ISO 8601 UTC с миллисекундами, без внешних календарных библиотек.
fn iso_now() -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    format_iso(now.as_secs() as i64, now.subsec_millis())
}

pub fn format_iso(unix_secs: i64, millis: u32) -> String {
    let days = unix_secs.div_euclid(86_400);
    let secs_of_day = unix_secs.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        year,
        month,
        day,
        secs_of_day / 3600,
        (secs_of_day % 3600) / 60,
        secs_of_day % 60,
        millis
    )
}

/// Алгоритм Говарда Хиннанта: дни от 1970-01-01 в (год, месяц, день).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gpu_reason_order_matches_electron() {
        assert_eq!(gpu_disabled_reason(Some("1"), true, true), Some("env"));
        assert_eq!(gpu_disabled_reason(Some("0"), true, false), Some("cli"));
        assert_eq!(gpu_disabled_reason(None, false, true), Some("flag"));
        assert_eq!(gpu_disabled_reason(Some("0"), false, false), None);
    }

    #[test]
    fn iso_time_matches_javascript_toisostring() {
        assert_eq!(format_iso(0, 0), "1970-01-01T00:00:00.000Z");
        // 2026-12-19T12:34:56.789Z
        assert_eq!(format_iso(1_797_683_696, 789), "2026-12-19T12:34:56.789Z");
        // 2024-02-29: високосный день
        assert_eq!(format_iso(1_709_164_800, 5), "2024-02-29T00:00:00.005Z");
    }
}
