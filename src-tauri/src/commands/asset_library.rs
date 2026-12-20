use base64::{engine::general_purpose::STANDARD, Engine};
use md5;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

// A save, category change or removal must see the previous writer's complete index.
static INDEX_WRITE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveCanvasAssetRequest {
    pub source: String,
    pub project_id: Option<String>,
    pub media_type: String,
    pub category: String,
    pub name: Option<String>,
    pub source_node_id: Option<String>,
    #[serde(default)]
    pub metadata: Option<Value>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasAssetRecord {
    pub id: String,
    #[serde(default)]
    pub project_id: Option<String>,
    pub url: String,
    pub media_type: String,
    pub category: String,
    pub name: String,
    pub size: u64,
    pub mime_type: String,
    pub path: String,
    pub source_node_id: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    #[serde(default)]
    pub metadata: Option<Value>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveCanvasAssetResult {
    pub asset: CanvasAssetRecord,
    pub reused: bool,
}

fn now_millis() -> Result<u64, String> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| format!("Failed to resolve current time: {}", e))?
        .as_millis() as u64)
}

fn asset_root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))?;
    let dir = app_data_dir.join("assets");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create asset dir: {}", e))?;
    Ok(dir)
}

fn index_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(asset_root_dir(app)?.join("asset-index.json"))
}

fn normalize_media_type(value: &str) -> String {
    match value.trim().to_ascii_lowercase().as_str() {
        "image" => "image".to_string(),
        "video" => "video".to_string(),
        "audio" => "audio".to_string(),
        "file" => "file".to_string(),
        _ => "file".to_string(),
    }
}

fn normalize_category(value: &str) -> String {
    match value.trim().to_ascii_lowercase().as_str() {
        "role" => "role".to_string(),
        "scene" => "scene".to_string(),
        "tool" | "prop" => "tool".to_string(),
        "audio" | "voice" => "audio".to_string(),
        _ => "other".to_string(),
    }
}

fn normalize_project_id(value: Option<String>) -> Option<String> {
    value
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
}

fn sanitize_file_stem(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "asset".to_string();
    }
    let mut sanitized = String::with_capacity(trimmed.len());
    for ch in trimmed.chars() {
        let blocked = matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*');
        if blocked || ch.is_control() {
            continue;
        }
        sanitized.push(ch);
    }
    let compact = sanitized.trim().trim_matches('.').to_string();
    if compact.is_empty() {
        "asset".to_string()
    } else {
        compact
    }
}

fn normalize_extension(raw: &str, fallback: &str) -> String {
    let ext = raw.trim().trim_start_matches('.').to_ascii_lowercase();
    if ext.is_empty() {
        fallback.to_string()
    } else if ext == "jpeg" {
        "jpg".to_string()
    } else {
        ext
    }
}

fn extension_from_mime(mime: &str, media_type: &str) -> String {
    let normalized = mime.trim().to_ascii_lowercase();
    match normalized.as_str() {
        "image/png" => "png".to_string(),
        "image/jpeg" | "image/jpg" => "jpg".to_string(),
        "image/webp" => "webp".to_string(),
        "image/gif" => "gif".to_string(),
        "video/mp4" => "mp4".to_string(),
        "video/webm" => "webm".to_string(),
        "audio/mpeg" | "audio/mp3" => "mp3".to_string(),
        "audio/wav" | "audio/x-wav" => "wav".to_string(),
        "audio/ogg" => "ogg".to_string(),
        _ => default_extension(media_type).to_string(),
    }
}

fn default_extension(media_type: &str) -> &'static str {
    match media_type {
        "image" => "png",
        "video" => "mp4",
        "audio" => "mp3",
        _ => "bin",
    }
}

fn mime_from_extension(extension: &str, media_type: &str) -> String {
    match extension {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        _ if media_type == "image" => "image/png",
        _ if media_type == "video" => "video/mp4",
        _ if media_type == "audio" => "audio/mpeg",
        _ => "application/octet-stream",
    }
    .to_string()
}

fn extension_from_path_like(value: &str, media_type: &str) -> String {
    let cleaned = value
        .split('#')
        .next()
        .unwrap_or(value)
        .split('?')
        .next()
        .unwrap_or(value);
    Path::new(cleaned)
        .extension()
        .and_then(|item| item.to_str())
        .map(|ext| normalize_extension(ext, default_extension(media_type)))
        .unwrap_or_else(|| default_extension(media_type).to_string())
}

fn decode_file_url_path(value: &str) -> String {
    let raw = value.trim_start_matches("file://");
    let decoded = urlencoding::decode(raw)
        .map(|result| result.into_owned())
        .unwrap_or_else(|_| raw.to_string());
    if cfg!(target_os = "windows")
        && decoded.starts_with('/')
        && decoded.len() > 2
        && decoded.as_bytes().get(2) == Some(&b':')
    {
        decoded[1..].to_string()
    } else {
        decoded
    }
}

fn resolve_existing_local_media_path(source: &str) -> Result<PathBuf, String> {
    let trimmed = source.trim();
    if trimmed.is_empty() {
        return Err("文件路径为空".to_string());
    }
    if trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("data:")
    {
        return Err("这个资源不是本地文件，不能在资源管理器中定位。".to_string());
    }
    let path_value = if trimmed.starts_with("file://") {
        decode_file_url_path(trimmed)
    } else {
        trimmed.to_string()
    };
    let path = PathBuf::from(path_value);
    if !path.exists() {
        return Err("本地文件不存在，可能已经被移动或删除。".to_string());
    }
    if !path.is_file() {
        return Err("目标不是文件。".to_string());
    }
    Ok(path)
}

#[cfg(target_os = "windows")]
fn reveal_path_in_file_manager(path: &Path) -> Result<(), String> {
    Command::new("explorer")
        .arg("/select,")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打开资源管理器失败：{}", e))
}

#[cfg(target_os = "macos")]
fn reveal_path_in_file_manager(path: &Path) -> Result<(), String> {
    Command::new("open")
        .arg("-R")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打开 Finder 失败：{}", e))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn reveal_path_in_file_manager(path: &Path) -> Result<(), String> {
    let target = path.parent().unwrap_or(path);
    Command::new("xdg-open")
        .arg(target)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打开文件管理器失败：{}", e))
}

fn parse_data_url(source: &str, media_type: &str) -> Result<(Vec<u8>, String, String), String> {
    let (meta, payload) = source
        .split_once(',')
        .ok_or_else(|| "Invalid data URL format".to_string())?;
    if !meta.starts_with("data:") || !meta.ends_with(";base64") {
        return Err("Only base64 data URL is supported".to_string());
    }
    let mime = meta
        .strip_prefix("data:")
        .and_then(|v| v.strip_suffix(";base64"))
        .unwrap_or("application/octet-stream");
    let bytes = STANDARD
        .decode(payload)
        .map_err(|e| format!("Failed to decode data URL: {}", e))?;
    Ok((
        bytes,
        extension_from_mime(mime, media_type),
        mime.to_string(),
    ))
}

async fn resolve_source_bytes(
    source: &str,
    media_type: &str,
) -> Result<(Vec<u8>, String, String), String> {
    if source.starts_with("data:") {
        return parse_data_url(source, media_type);
    }

    if source.starts_with("http://") || source.starts_with("https://") {
        let response = reqwest::get(source)
            .await
            .map_err(|e| format!("Failed to download remote asset: {}", e))?;
        if !response.status().is_success() {
            return Err(format!(
                "Remote asset request failed with status {}",
                response.status()
            ));
        }
        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .map(|value| value.to_string());
        let bytes = response
            .bytes()
            .await
            .map_err(|e| format!("Failed to read remote asset body: {}", e))?
            .to_vec();
        let extension = content_type
            .as_deref()
            .map(|mime| extension_from_mime(mime, media_type))
            .unwrap_or_else(|| extension_from_path_like(source, media_type));
        let mime = content_type.unwrap_or_else(|| mime_from_extension(&extension, media_type));
        return Ok((bytes, extension, mime));
    }

    let path_value = if source.starts_with("file://") {
        decode_file_url_path(source)
    } else {
        source.to_string()
    };
    let local_path = PathBuf::from(path_value);
    let bytes = std::fs::read(&local_path)
        .map_err(|e| format!("Failed to read local asset source: {}", e))?;
    let extension = local_path
        .extension()
        .and_then(|item| item.to_str())
        .map(|ext| normalize_extension(ext, default_extension(media_type)))
        .unwrap_or_else(|| default_extension(media_type).to_string());
    let mime = mime_from_extension(&extension, media_type);
    Ok((bytes, extension, mime))
}

fn load_index(app: &AppHandle) -> Result<Vec<CanvasAssetRecord>, String> {
    let path = index_path(app)?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let text =
        std::fs::read_to_string(&path).map_err(|e| format!("Failed to read asset index: {}", e))?;
    serde_json::from_str::<Vec<CanvasAssetRecord>>(&text)
        .map_err(|e| format!("Failed to parse asset index: {}", e))
}

fn save_index(app: &AppHandle, records: &[CanvasAssetRecord]) -> Result<(), String> {
    let path = index_path(app)?;
    let text = serde_json::to_string_pretty(records)
        .map_err(|e| format!("Failed to encode asset index: {}", e))?;
    let pending = path.with_extension("json.pending");
    std::fs::write(&pending, text).map_err(|e| format!("Failed to write asset index: {}", e))?;
    std::fs::rename(&pending, &path).map_err(|e| format!("Failed to replace asset index: {}", e))
}

#[tauri::command]
pub fn list_canvas_assets(
    app: AppHandle,
    project_id: Option<String>,
) -> Result<Vec<CanvasAssetRecord>, String> {
    let normalized_project_id = normalize_project_id(project_id);
    let records = load_index(&app)?;
    if let Some(project_id) = normalized_project_id {
        Ok(records
            .into_iter()
            .filter(|item| item.project_id.as_deref() == Some(project_id.as_str()))
            .collect())
    } else {
        Ok(records)
    }
}

#[tauri::command]
pub fn reveal_canvas_media_in_folder(source: String) -> Result<(), String> {
    let path = resolve_existing_local_media_path(&source)?;
    reveal_path_in_file_manager(&path)
}

fn remove_project_record(
    records: &mut Vec<CanvasAssetRecord>,
    project_id: &str,
    asset_id: &str,
) -> bool {
    let before = records.len();
    records.retain(|item| item.id != asset_id || item.project_id.as_deref() != Some(project_id));
    records.len() != before
}

#[tauri::command]
pub fn remove_canvas_asset_record(
    app: AppHandle,
    project_id: String,
    asset_id: String,
) -> Result<(), String> {
    let _guard = INDEX_WRITE_LOCK.lock().map_err(|e| e.to_string())?;
    let mut records = load_index(&app)?;
    if remove_project_record(&mut records, &project_id, &asset_id) {
        save_index(&app, &records)?;
    }
    Ok(())
}

#[tauri::command]
pub fn update_canvas_asset_category(
    app: AppHandle,
    source: String,
    category: String,
) -> Result<CanvasAssetRecord, String> {
    let next_category = normalize_category(&category);
    let _guard = INDEX_WRITE_LOCK.lock().map_err(|e| e.to_string())?;
    let mut records = load_index(&app)?;
    let source_text = source.trim();
    let now = now_millis()?;
    let mut updated: Option<CanvasAssetRecord> = None;

    for record in records.iter_mut() {
        if record.id == source_text || record.url == source_text || record.path == source_text {
            record.category = next_category.clone();
            record.updated_at = now;
            updated = Some(record.clone());
            break;
        }
    }

    let Some(updated_record) = updated else {
        return Err("Asset not found".to_string());
    };

    save_index(&app, &records)?;
    Ok(updated_record)
}

#[tauri::command]
pub async fn save_canvas_asset(
    app: AppHandle,
    request: SaveCanvasAssetRequest,
) -> Result<SaveCanvasAssetResult, String> {
    let source = request.source.trim();
    if source.is_empty() {
        return Err("Asset source is empty".to_string());
    }

    let media_type = normalize_media_type(&request.media_type);
    let category = normalize_category(&request.category);
    let project_id = normalize_project_id(request.project_id.clone());
    let (bytes, extension, mime_type) = resolve_source_bytes(source, &media_type).await?;
    if bytes.is_empty() {
        return Err("Asset bytes are empty".to_string());
    }

    let digest = format!("{:x}", md5::compute(&bytes));
    let record_id = match project_id.as_deref() {
        Some(project_id) => format!("{}-{}", project_id, digest),
        None => digest.clone(),
    };
    let _guard = INDEX_WRITE_LOCK.lock().map_err(|e| e.to_string())?;
    let mut records = load_index(&app)?;
    if let Some(existing_index) = records.iter().position(|item| {
        item.id == record_id || (item.id == digest && item.project_id == project_id)
    }) {
        if request.metadata.is_some() {
            let now = now_millis()?;
            let display_name = request
                .name
                .as_deref()
                .map(sanitize_file_stem)
                .filter(|value| value != "asset");
            {
                let existing = &mut records[existing_index];
                existing.category = category.clone();
                existing.project_id = project_id.clone();
                if let Some(name) = display_name {
                    existing.name = name;
                }
                existing.source_node_id = request
                    .source_node_id
                    .clone()
                    .or_else(|| existing.source_node_id.clone());
                existing.updated_at = now;
                existing.metadata = request.metadata.clone();
            }
            let updated = records[existing_index].clone();
            save_index(&app, &records)?;
            return Ok(SaveCanvasAssetResult {
                asset: updated,
                reused: true,
            });
        }
        let existing = records[existing_index].clone();
        return Ok(SaveCanvasAssetResult {
            asset: existing,
            reused: true,
        });
    }

    let root = asset_root_dir(&app)?;
    let media_dir = root.join(&media_type).join(&category);
    std::fs::create_dir_all(&media_dir)
        .map_err(|e| format!("Failed to create asset media dir: {}", e))?;

    let display_name = request
        .name
        .as_deref()
        .map(sanitize_file_stem)
        .filter(|value| value != "asset")
        .unwrap_or_else(|| format!("{}-{}", media_type, &digest[..8]));
    let file_name = format!("{}-{}.{}", display_name, &digest[..8], extension);
    let output_path = media_dir.join(file_name);
    if !output_path.exists() {
        std::fs::write(&output_path, &bytes)
            .map_err(|e| format!("Failed to write canvas asset: {}", e))?;
    }

    let now = now_millis()?;
    let record = CanvasAssetRecord {
        id: record_id,
        project_id,
        url: output_path.to_string_lossy().to_string(),
        media_type,
        category,
        name: display_name,
        size: bytes.len() as u64,
        mime_type,
        path: output_path.to_string_lossy().to_string(),
        source_node_id: request.source_node_id,
        created_at: now,
        updated_at: now,
        metadata: request.metadata,
    };
    records.push(record.clone());
    save_index(&app, &records)?;

    Ok(SaveCanvasAssetResult {
        asset: record,
        reused: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removal_is_scoped_by_project_and_id_even_for_shared_paths() {
        let record = |project: &str, id: &str| -> CanvasAssetRecord {
            serde_json::from_value(serde_json::json!({
                "id": id, "projectId": project, "url": "shared.png", "path": "shared.png",
                "mediaType": "image", "category": "other", "name": "shared", "size": 12,
                "mimeType": "image/png", "createdAt": 1, "updatedAt": 1
            }))
            .unwrap()
        };
        let mut records = vec![record("a", "1"), record("a", "2"), record("b", "1")];
        assert!(!remove_project_record(&mut records, "b", "2"));
        assert!(remove_project_record(&mut records, "a", "1"));
        assert!(!remove_project_record(&mut records, "a", "1"));
        assert_eq!(records.len(), 2);
        assert_eq!(records[0].id, "2");
        assert_eq!(records[1].project_id.as_deref(), Some("b"));
    }
}
