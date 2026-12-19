// Модель распознавания формул: та же схема, что electron/math-model.cjs.
// Файлы лежат в <профиль>\math-model\<revision>\<путь>, список и контрольные суммы берутся из
// src/math/model-pack.json (тот же файл, что собирает веб-версия). Скачивание с проверкой размера
// и SHA-256, отмена, удаление.
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::Duration;

use serde::Deserialize;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

#[derive(Deserialize)]
pub struct PackFile {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Deserialize)]
pub struct Pack {
    pub revision: String,
    pub source: String,
    pub files: Vec<PackFile>,
}

const UNKNOWN_FILE: &str = "Неизвестный файл модели";
const UNAVAILABLE: &str = "Файл модели недоступен";
const CORRUPT: &str = "Повреждён файл модели";

pub fn pack() -> &'static Pack {
    static PACK: OnceLock<Pack> = OnceLock::new();
    PACK.get_or_init(|| {
        serde_json::from_str(include_str!("../../src/math/model-pack.json")).expect("model-pack.json повреждён")
    })
}

pub struct MathModel {
    root: PathBuf,
    /// Увеличивается при отмене и удалении: активная загрузка видит это на каждом куске.
    generation: AtomicU64,
    removing: AtomicBool,
    /// Одна загрузка за раз: повторный запрос того же файла ждёт и берёт готовый.
    downloads: tokio::sync::Mutex<()>,
}

impl MathModel {
    pub fn new(profile: PathBuf) -> Self {
        Self {
            root: profile,
            generation: AtomicU64::new(0),
            removing: AtomicBool::new(false),
            downloads: tokio::sync::Mutex::new(()),
        }
    }

    fn base(&self) -> PathBuf {
        self.root.join("math-model")
    }

    pub fn target(&self, file: &PackFile) -> PathBuf {
        self.base().join(&pack().revision).join(&file.path)
    }

    /// Все файлы на месте нужного размера (проверка по размеру, как в status).
    pub async fn status(&self) -> bool {
        for file in &pack().files {
            match tokio::fs::metadata(self.target(file)).await {
                Ok(meta) if meta.len() == file.size => {}
                _ => return false,
            }
        }
        true
    }

    pub async fn stored_bytes(&self) -> u64 {
        let mut total = 0;
        for file in &pack().files {
            if let Ok(meta) = tokio::fs::metadata(self.target(file)).await {
                total += meta.len();
            }
        }
        total
    }

    pub fn cancel(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
    }

    pub async fn remove(&self) -> Result<(), String> {
        self.removing.store(true, Ordering::SeqCst);
        self.cancel();
        let result = {
            let _guard = self.downloads.lock().await;
            match tokio::fs::remove_dir_all(self.base()).await {
                Ok(()) => Ok(()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(error) => Err(error.to_string()),
            }
        };
        self.removing.store(false, Ordering::SeqCst);
        result
    }

    /// Байты файла по индексу. С download=true недостающий файл докачивается.
    pub async fn file(&self, index: usize, download: bool) -> Result<Vec<u8>, String> {
        if self.removing.load(Ordering::SeqCst) {
            return Err(UNKNOWN_FILE.into());
        }
        let file = pack().files.get(index).ok_or(UNKNOWN_FILE)?;
        let target = self.target(file);
        if let Some(bytes) = read_valid(file, &target).await {
            return Ok(bytes);
        }
        let exists = tokio::fs::metadata(&target).await.is_ok();
        if !download {
            return Err(if exists { CORRUPT } else { UNAVAILABLE }.into());
        }
        let _guard = self.downloads.lock().await;
        if let Some(bytes) = read_valid(file, &target).await {
            return Ok(bytes);
        }
        self.download(file, &target).await?;
        read_valid(file, &target).await.ok_or_else(|| CORRUPT.to_string())
    }

    async fn download(&self, file: &PackFile, target: &Path) -> Result<(), String> {
        if let Some(parent) = target.parent() {
            tokio::fs::create_dir_all(parent).await.map_err(|e| e.to_string())?;
        }
        let temp = PathBuf::from(format!("{}.download", target.display()));
        let generation = self.generation.load(Ordering::SeqCst);
        match self.fetch_to(file, &temp, generation).await {
            Ok(()) => {
                tokio::fs::rename(&temp, target).await.map_err(|e| e.to_string())?;
                Ok(())
            }
            Err(error) => {
                let _ = tokio::fs::remove_file(&temp).await;
                Err(error)
            }
        }
    }

    async fn fetch_to(&self, file: &PackFile, temp: &Path, generation: u64) -> Result<(), String> {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|e| e.to_string())?;
        let url = format!("{}{}", pack().source, file.path);
        let mut response = client.get(&url).send().await.map_err(|_| UNAVAILABLE.to_string())?;
        if !response.status().is_success() {
            return Err(UNAVAILABLE.into());
        }
        let mut out = tokio::fs::File::create(temp).await.map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut size: u64 = 0;
        while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
            if self.generation.load(Ordering::SeqCst) != generation {
                return Err("Загрузка отменена".into());
            }
            size += chunk.len() as u64;
            if size > file.size {
                return Err("Неверный размер файла модели".into());
            }
            hasher.update(&chunk);
            out.write_all(&chunk).await.map_err(|e| e.to_string())?;
        }
        out.flush().await.map_err(|e| e.to_string())?;
        drop(out);
        let digest: String = hasher.finalize().iter().map(|b| format!("{:02x}", b)).collect();
        if size != file.size || digest != file.sha256 {
            return Err(CORRUPT.into());
        }
        Ok(())
    }
}

/// Файл, если размер и SHA-256 совпали с пакетом. Иначе None.
async fn read_valid(file: &PackFile, target: &Path) -> Option<Vec<u8>> {
    let bytes = tokio::fs::read(target).await.ok()?;
    if bytes.len() as u64 != file.size {
        return None;
    }
    let digest: String = Sha256::digest(&bytes).iter().map(|b| format!("{:02x}", b)).collect();
    (digest == file.sha256).then_some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pack_lists_four_model_files_with_checksums() {
        let p = pack();
        assert_eq!(p.files.len(), 4);
        assert!(p.source.ends_with('/'));
        assert!(p.files.iter().all(|f| f.sha256.len() == 64 && f.size > 0));
    }

    #[test]
    fn target_is_under_revision_folder() {
        let model = MathModel::new(PathBuf::from("profile"));
        let file = &pack().files[0];
        let target = model.target(file);
        assert!(target.ends_with(Path::new(&pack().revision).join(&file.path)));
    }
}
