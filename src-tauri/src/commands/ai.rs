use std::collections::{HashMap, HashSet};
use std::io::Cursor;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use image::{DynamicImage, GenericImageView};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};
use tokio::sync::RwLock;
use tracing::info;
use uuid::Uuid;

use crate::ai::error::AIError;
use crate::ai::providers::build_default_providers;
use crate::ai::providers::runninghub::RunningHubConnectionTestResult;
use crate::ai::providers::RunningHubProvider;
use crate::ai::{
    GenerateRequest, ProviderRegistry, ProviderTaskHandle, ProviderTaskPollResult,
    ProviderTaskSubmission,
};

static REGISTRY: std::sync::OnceLock<ProviderRegistry> = std::sync::OnceLock::new();
static ACTIVE_NON_RESUMABLE_JOB_IDS: std::sync::OnceLock<Arc<RwLock<HashSet<String>>>> =
    std::sync::OnceLock::new();

fn get_registry() -> &'static ProviderRegistry {
    REGISTRY.get_or_init(|| {
        let mut registry = ProviderRegistry::new();
        for provider in build_default_providers() {
            registry.register_provider(provider);
        }
        registry
    })
}

fn active_non_resumable_job_ids() -> &'static Arc<RwLock<HashSet<String>>> {
    ACTIVE_NON_RESUMABLE_JOB_IDS.get_or_init(|| Arc::new(RwLock::new(HashSet::new())))
}

#[derive(Debug, Serialize, Deserialize)]
pub struct GenerateRequestDto {
    pub prompt: String,
    pub model: String,
    pub size: String,
    pub aspect_ratio: String,
    pub reference_images: Option<Vec<String>>,
    pub reference_videos: Option<Vec<String>>,
    pub reference_audios: Option<Vec<String>>,
    pub extra_params: Option<HashMap<String, Value>>,
    /// 本次请求的超时时间（毫秒）。前端按模型预期耗时下发；
    /// 不传时图片走默认上限，文本由 `generate_text` 显式下发。
    pub timeout_ms: Option<u64>,
}

/// 图片请求默认最长等待时间：超过这个时间供应商基本已经卡死，
/// 与其让界面一直转圈，不如直接报错让用户重试或换模型。
const DEFAULT_IMAGE_TIMEOUT_MS: u64 = 180_000;
const MAX_GENERATION_TIMEOUT_MS: u64 = 900_000;

#[derive(Debug, Serialize)]
pub struct GenerationJobStatusDto {
    pub job_id: String,
    pub status: String,
    pub result: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug)]
struct GenerationJobRecord {
    job_id: String,
    provider_id: String,
    status: String,
    resumable: bool,
    external_task_id: Option<String>,
    external_task_meta_json: Option<String>,
    result: Option<String>,
    error: Option<String>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn resolve_db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))?;

    std::fs::create_dir_all(&app_data_dir)
        .map_err(|e| format!("Failed to create app data dir: {}", e))?;

    Ok(app_data_dir.join("projects.db"))
}

fn ensure_generation_jobs_table(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS ai_generation_jobs (
          job_id TEXT PRIMARY KEY,
          provider_id TEXT NOT NULL,
          status TEXT NOT NULL,
          resumable INTEGER NOT NULL DEFAULT 0,
          external_task_id TEXT,
          external_task_meta_json TEXT,
          result TEXT,
          error TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_generation_jobs_status ON ai_generation_jobs(status);
        CREATE INDEX IF NOT EXISTS idx_ai_generation_jobs_updated_at ON ai_generation_jobs(updated_at DESC);
        "#,
    )
    .map_err(|e| format!("Failed to initialize ai_generation_jobs table: {}", e))?;

    Ok(())
}

fn open_db(app: &AppHandle) -> Result<Connection, String> {
    let db_path = resolve_db_path(app)?;
    let conn = Connection::open(db_path).map_err(|e| format!("Failed to open SQLite DB: {}", e))?;

    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|e| format!("Failed to set journal_mode=WAL: {}", e))?;
    conn.pragma_update(None, "synchronous", "NORMAL")
        .map_err(|e| format!("Failed to set synchronous=NORMAL: {}", e))?;
    conn.pragma_update(None, "temp_store", "MEMORY")
        .map_err(|e| format!("Failed to set temp_store=MEMORY: {}", e))?;
    conn.busy_timeout(Duration::from_millis(3000))
        .map_err(|e| format!("Failed to set busy timeout: {}", e))?;

    ensure_generation_jobs_table(&conn)?;
    Ok(conn)
}

fn insert_generation_job(
    app: &AppHandle,
    job_id: &str,
    provider_id: &str,
    status: &str,
    resumable: bool,
    external_task_id: Option<&str>,
    external_task_meta_json: Option<&str>,
    result: Option<&str>,
    error: Option<&str>,
) -> Result<(), String> {
    let conn = open_db(app)?;
    let now = now_ms();
    conn.execute(
        r#"
        INSERT INTO ai_generation_jobs (
          job_id,
          provider_id,
          status,
          resumable,
          external_task_id,
          external_task_meta_json,
          result,
          error,
          created_at,
          updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
        "#,
        params![
            job_id,
            provider_id,
            status,
            if resumable { 1_i64 } else { 0_i64 },
            external_task_id,
            external_task_meta_json,
            result,
            error,
            now,
            now
        ],
    )
    .map_err(|e| format!("Failed to insert generation job: {}", e))?;
    Ok(())
}

fn update_generation_job(
    app: &AppHandle,
    job_id: &str,
    status: &str,
    result: Option<&str>,
    error: Option<&str>,
) -> Result<(), String> {
    let conn = open_db(app)?;
    conn.execute(
        r#"
        UPDATE ai_generation_jobs
        SET
          status = ?1,
          result = ?2,
          error = ?3,
          updated_at = ?4
        WHERE job_id = ?5
        "#,
        params![status, result, error, now_ms(), job_id],
    )
    .map_err(|e| format!("Failed to update generation job: {}", e))?;
    Ok(())
}

fn touch_generation_job(app: &AppHandle, job_id: &str) -> Result<(), String> {
    let conn = open_db(app)?;
    conn.execute(
        "UPDATE ai_generation_jobs SET updated_at = ?1 WHERE job_id = ?2",
        params![now_ms(), job_id],
    )
    .map_err(|e| format!("Failed to touch generation job: {}", e))?;
    Ok(())
}

fn get_generation_job(
    app: &AppHandle,
    job_id: &str,
) -> Result<Option<GenerationJobRecord>, String> {
    let conn = open_db(app)?;
    let mut stmt = conn
        .prepare(
            r#"
            SELECT
              job_id,
              provider_id,
              status,
              resumable,
              external_task_id,
              external_task_meta_json,
              result,
              error
            FROM ai_generation_jobs
            WHERE job_id = ?1
            LIMIT 1
            "#,
        )
        .map_err(|e| format!("Failed to prepare generation job query: {}", e))?;

    let result = stmt.query_row(params![job_id], |row| {
        Ok(GenerationJobRecord {
            job_id: row.get(0)?,
            provider_id: row.get(1)?,
            status: row.get(2)?,
            resumable: row.get::<_, i64>(3)? != 0,
            external_task_id: row.get(4)?,
            external_task_meta_json: row.get(5)?,
            result: row.get(6)?,
            error: row.get(7)?,
        })
    });

    match result {
        Ok(record) => Ok(Some(record)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(error) => Err(format!("Failed to load generation job: {}", error)),
    }
}

fn dto_from_record(record: &GenerationJobRecord) -> GenerationJobStatusDto {
    GenerationJobStatusDto {
        job_id: record.job_id.clone(),
        status: record.status.clone(),
        result: record.result.clone(),
        error: record.error.clone(),
    }
}

#[tauri::command]
pub async fn set_api_key(provider: String, api_key: String) -> Result<(), String> {
    info!("Setting API key for provider: {}", provider);

    if provider.starts_with("custom-")
        || matches!(
            provider.as_str(),
            "tokenmix" | "grsai" | "jik" | "runapi" | "deepseek" | "apilio" | "wawazz"
        )
    {
        return Ok(());
    }

    let registry = get_registry();
    let provider_name = match provider.as_str() {
        "huiqu" => "mart",
        "runninghub-model" => "runninghub",
        other => other,
    };
    let resolved_provider = registry
        .get_provider(provider_name)
        .ok_or_else(|| format!("Unknown provider: {}", provider))?;

    if provider.as_str() == "runninghub-model" {
        return resolved_provider
            .set_model_api_key(api_key)
            .await
            .map_err(|error| error.to_string());
    }

    resolved_provider
        .set_api_key(api_key)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn test_runninghub_connection(
    workflow_api_key: String,
    model_api_key: String,
) -> Result<RunningHubConnectionTestResult, String> {
    RunningHubProvider::test_connection(workflow_api_key, model_api_key)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn test_builtin_provider_connection(
    provider_id: String,
    base_url: String,
    api_key: String,
) -> Result<String, String> {
    let trimmed_key = api_key.trim();
    if trimmed_key.is_empty() {
        return Err("请先填写 API Key".to_string());
    }

    if provider_id.trim().eq_ignore_ascii_case("mart")
        || provider_id.trim().eq_ignore_ascii_case("huiqu")
    {
        return test_apimart_connection(&base_url, trimmed_key).await;
    }

    if provider_id.trim().eq_ignore_ascii_case("grsai") {
        return test_grsai_connection(&base_url, trimmed_key).await;
    }
    if provider_id == "jik" {
        return jik_media::test_connection(trimmed_key).await;
    }
    if provider_id.trim().eq_ignore_ascii_case("agnes") {
        return test_agnes_connection(&base_url, trimmed_key).await;
    }
    let endpoints = build_model_discovery_endpoints(&base_url);
    if endpoints.is_empty() {
        return Err("请先填写请求地址".to_string());
    }

    let client = if is_wawazz_provider_base_url(&base_url) {
        // WAWA ZZ's gateway negotiates HTTP/2; the shared APIMart client is
        // intentionally HTTP/1.1-only for multipart compatibility.
        reqwest::Client::builder()
            .build()
            .unwrap_or_else(|_| crate::ai::build_http_client())
    } else {
        crate::ai::build_http_client()
    };
    let mut errors = Vec::new();
    for endpoint in endpoints {
        let request = client
            .get(&endpoint)
            .header("Accept", "application/json")
            .header("Authorization", format!("Bearer {}", trimmed_key));

        match request.send().await {
            Ok(response) => {
                let status = response.status();
                let text = response.text().await.unwrap_or_default();
                if !status.is_success() {
                    errors.push(format_model_discovery_error(&endpoint, status, &text));
                    continue;
                }

                if serde_json::from_str::<Value>(&text).is_ok() {
                    return Ok(format!("连接测试通过：{} Key 可用", provider_id));
                }

                errors.push(format!("{} -> 返回不是 JSON", endpoint));
            }
            Err(error) => errors.push(format!("{} -> {}", endpoint, error)),
        }
    }

    Err(if errors.is_empty() {
        "连接测试失败".to_string()
    } else {
        errors.join("\n")
    })
}

fn build_model_discovery_endpoints(base_url: &str) -> Vec<String> {
    let normalized = base_url.trim().trim_end_matches('/').to_string();
    if normalized.is_empty() {
        return Vec::new();
    }

    let mut endpoints = Vec::new();
    if normalized.ends_with("/v1") {
        endpoints.push(format!("{}/models", normalized));
    } else {
        endpoints.push(format!("{}/v1/models", normalized));
        endpoints.push(format!("{}/models", normalized));
    }

    endpoints
}

fn format_model_discovery_error(
    endpoint: &str,
    status: impl std::fmt::Display,
    body: &str,
) -> String {
    let trimmed = body.trim();
    if trimmed.to_lowercase().starts_with("<!doctype html")
        || trimmed.to_lowercase().starts_with("<html")
    {
        return format!("{} -> {} 返回的是网页，不是模型接口 JSON", endpoint, status);
    }
    if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
        if let Some(message) = value
            .get("message")
            .and_then(Value::as_str)
            .or_else(|| value.get("error").and_then(Value::as_str))
            .or_else(|| {
                value
                    .get("error")
                    .and_then(|error| error.get("message"))
                    .and_then(Value::as_str)
            })
        {
            if !message.trim().is_empty() {
                return format!("{} -> {} {}", endpoint, status, message.trim());
            }
        }
    }
    let compact = trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
    if compact.is_empty() {
        format!("{} -> {}", endpoint, status)
    } else {
        let preview: String = compact.chars().take(240).collect();
        format!("{} -> {} {}", endpoint, status, preview)
    }
}

async fn test_apimart_connection(base_url: &str, api_key: &str) -> Result<String, String> {
    let normalized = base_url.trim().trim_end_matches('/');
    if normalized.is_empty() {
        return Err("请先填写请求地址".to_string());
    }
    let base_without_v1 = normalized.strip_suffix("/v1").unwrap_or(normalized);
    let endpoints = vec![
        if normalized.ends_with("/v1") {
            format!("{}/balance", normalized)
        } else {
            format!("{}/v1/balance", normalized)
        },
        format!("{}/balance", base_without_v1),
        if normalized.ends_with("/v1") {
            format!("{}/models", normalized)
        } else {
            format!("{}/v1/models", normalized)
        },
    ];

    let client = crate::ai::build_http_client();
    let mut errors = Vec::new();
    for endpoint in endpoints {
        let response = match client
            .get(&endpoint)
            .header("Accept", "application/json")
            .header("Authorization", format!("Bearer {}", api_key))
            .send()
            .await
        {
            Ok(response) => response,
            Err(error) => {
                errors.push(format!("{} -> {}", endpoint, error));
                continue;
            }
        };
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        if !status.is_success() {
            errors.push(format_model_discovery_error(&endpoint, status, &text));
            continue;
        }
        let value: Value = match serde_json::from_str(&text) {
            Ok(value) => value,
            Err(_) => {
                errors.push(format!("{} -> 返回不是 JSON", endpoint));
                continue;
            }
        };
        if value.get("success").and_then(Value::as_bool) == Some(false) {
            let message = value
                .get("message")
                .or_else(|| value.get("msg"))
                .or_else(|| value.get("error"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|message| !message.is_empty())
                .unwrap_or("APIMart 返回失败");
            errors.push(format!("{} -> {}", endpoint, message));
            continue;
        }
        return Ok("连接测试通过：APIMart Key 可用".to_string());
    }

    Err(if errors.is_empty() {
        "APIMart 连接测试失败".to_string()
    } else {
        errors.join("；")
    })
}

async fn test_agnes_connection(base_url: &str, api_key: &str) -> Result<String, String> {
    let normalized = base_url.trim().trim_end_matches('/');
    if normalized.is_empty() {
        return Err("请先填写请求地址".to_string());
    }

    let endpoint = if normalized.ends_with("/v1") {
        format!("{}/chat/completions", normalized)
    } else {
        format!("{}/v1/chat/completions", normalized)
    };
    let body = serde_json::json!({
        "model": "agnes-2.0-flash",
        "messages": [{
            "role": "user",
            "content": "ping"
        }],
        "max_tokens": 1
    });

    let response = crate::ai::build_http_client()
        .post(&endpoint)
        .header("Accept", "application/json")
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|error| format!("{} -> {}", endpoint, error))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if status.is_success() && serde_json::from_str::<Value>(&text).is_ok() {
        return Ok("连接测试通过：Agnes AI Key 可用".to_string());
    }
    Err(format_model_discovery_error(&endpoint, status, &text))
}

#[tauri::command]
pub async fn discover_custom_models(
    base_url: String,
    api_key: String,
) -> Result<Vec<String>, String> {
    Ok(discover_custom_models_with_types(base_url, api_key)
        .await?
        .into_iter()
        .map(|model| model.id)
        .collect())
}

/// `/v1/models` 里每个模型都带 `supported_endpoint_types`（New API 系网关）。
/// 这是判断「文本 / 图片 / 视频 / 音频」最可靠的依据：
///   openai-video                        → 视频
///   openai-image / image-generation / image-edit / image-upscale → 图片
///   audio / tts / speech                → 音频
///   只有 openai / anthropic / gemini / openai-response → 文本
/// 以前前端只拿到 id，靠模型名正则猜类型，`happywan-720p`、`Midjourney v8.2`、
/// `seedance2.0-*-480p` 这些名字不含 video/image 关键字，全被塞进了文本模型列表。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredModelInfo {
    pub id: String,
    /// 由 `supported_endpoint_types` 推断出的媒体类型；网关没给该字段时为 None，
    /// 交给前端按模型名兜底推断。
    pub media_type: Option<String>,
}

/// 从 `supported_endpoint_types` 推断媒体类型。按 视频 > 图片 > 音频 的优先级，
/// 因为同一个模型可能同时声明 openai + openai-video（id 与端点并列）。
///
/// 只声明了 `openai` 这类通用协议端点时返回 None，而不是 "text"：
/// New API 系网关（子子动画、首领 AI 等）会给每个模型都带上
/// `supported_endpoint_types: ["openai"]`，它只表示「可走 OpenAI 兼容协议」，
/// 并不区分文/图/视频。若这里落成 "text"，前端 `mediaType ?? 按名推断`
/// 的兜底就永远走不到，视频模型会被整片归进「文本」。
/// 返回 None 即把判断权交给前端的模型名规则。
fn media_type_from_supported_endpoints(value: &Value) -> Option<&'static str> {
    let types = value.get("supported_endpoint_types")?.as_array()?;
    let normalized: Vec<String> = types
        .iter()
        .filter_map(Value::as_str)
        .map(|item| item.trim().to_ascii_lowercase())
        .collect();
    if normalized.iter().all(String::is_empty) { return None; }
    let has = |needle: &str| normalized.iter().any(|item| item == needle);
    let has_containing = |needle: &str| normalized.iter().any(|item| item.contains(needle));

    if has("openai-video") || has("openai-videos") || has_containing("video") {
        return Some("video");
    }
    if has("openai-image")
        || has("image-generation")
        || has("image-edit")
        || has("image-upscale")
        || has_containing("image")
    {
        return Some("image");
    }
    if has("audio") || has("tts") || has("speech") || has_containing("audio") {
        return Some("audio");
    }
    // 只声明通用文本/对话协议端点：不足以判定，交给按名推断。
    let only_generic_protocol = normalized.iter().all(|item| {
        matches!(item.as_str(), "openai" | "anthropic" | "gemini" | "openai-response" | "openai-responses" | "rerank" | "embedding" | "embeddings" | "jina-rerank" | "jina-embeddings" | "custom")
    });
    if only_generic_protocol {
        return None;
    }
    Some("text")
}

fn collect_model_infos_from_value(value: &Value, output: &mut Vec<DiscoveredModelInfo>) {
    match value {
        Value::String(id) if !id.trim().is_empty() => output.push(DiscoveredModelInfo {
            id: id.trim().to_owned(), media_type: None,
        }),
        Value::Array(items) => {
            for item in items {
                collect_model_infos_from_value(item, output);
            }
        }
        Value::Object(map) => {
            if let Some(id) = map.get("id").and_then(Value::as_str).map(str::trim) {
                if !id.is_empty() {
                    output.push(DiscoveredModelInfo {
                        id: id.to_string(),
                        media_type: media_type_from_supported_endpoints(value)
                            .map(ToString::to_string),
                    });
                    return;
                }
            }
            if let Some(name) = map.get("name").and_then(Value::as_str).map(str::trim) {
                if !name.is_empty() {
                    output.push(DiscoveredModelInfo {
                        id: name.to_string(),
                        media_type: media_type_from_supported_endpoints(value)
                            .map(ToString::to_string),
                    });
                    return;
                }
            }
            for key in ["data", "models", "result", "items"] {
                if let Some(next) = map.get(key) {
                    collect_model_infos_from_value(next, output);
                }
            }
        }
        _ => {}
    }
}

#[tauri::command]
pub async fn discover_custom_models_with_types(
    base_url: String,
    api_key: String,
) -> Result<Vec<DiscoveredModelInfo>, String> {
    let endpoints = build_model_discovery_endpoints(&base_url);
    if endpoints.is_empty() {
        return Err("请先填写请求地址".to_string());
    }

    let client = crate::ai::build_http_client();
    let mut errors = Vec::new();
    for endpoint in endpoints {
        let mut request = client.get(&endpoint).header("Accept", "application/json");
        let trimmed_key = api_key.trim();
        if !trimmed_key.is_empty() {
            request = request.header("Authorization", format!("Bearer {}", trimmed_key));
        }

        match request.send().await {
            Ok(response) => {
                let status = response.status();
                let text = response.text().await.unwrap_or_default();
                if !status.is_success() {
                    errors.push(format_model_discovery_error(&endpoint, status, &text));
                    continue;
                }

                let value: Value = match serde_json::from_str(&text) {
                    Ok(value) => value,
                    Err(_) => {
                        errors.push(format_model_discovery_error(&endpoint, "返回异常", &text));
                        continue;
                    }
                };
                let mut infos = Vec::new();
                collect_model_infos_from_value(&value, &mut infos);
                if infos.is_empty() {
                    errors.push(format!("{} -> 未找到模型 id", endpoint));
                    continue;
                }
                let mut seen = HashSet::new();
                let mut unique = Vec::new();
                for info in infos {
                    if seen.insert(info.id.clone()) {
                        unique.push(info);
                    }
                }
                unique.sort_by(|left, right| left.id.to_lowercase().cmp(&right.id.to_lowercase()));
                return Ok(unique);
            }
            Err(error) => {
                errors.push(format!("{} -> {}", endpoint, error));
            }
        }
    }

    Err(format!("拉取模型失败：{}", errors.join("；")))
}

#[tauri::command]
pub async fn submit_generate_image_job(
    app: AppHandle,
    request: GenerateRequestDto,
) -> Result<String, String> {
    info!("Submitting generation job with model: {}", request.model);

    if request.model.starts_with("custom-") || should_use_custom_openai_route(&request) {
        // 图片任务同样要有上限：后台任务卡死时 UI 会一直轮询「生成中」，
        // 这里按图片默认超时收口；视频/音频/文本仍按各自的长耗时逻辑处理。
        let job_media_type = request
            .extra_params
            .as_ref()
            .and_then(|params| params.get("custom_provider_media_type"))
            .and_then(Value::as_str)
            .unwrap_or("image");
        let job_timeout_ms = if job_media_type == "image" {
            Some(
                request
                    .timeout_ms
                    .unwrap_or(DEFAULT_IMAGE_TIMEOUT_MS)
                    .clamp(10_000, MAX_GENERATION_TIMEOUT_MS),
            )
        } else {
            None
        };
        let job_id = Uuid::new_v4().to_string();
        insert_generation_job(
            &app,
            job_id.as_str(),
            request.model.split('/').next().unwrap_or("custom"),
            "running",
            false,
            None,
            None,
            None,
            None,
        )?;

        {
            let mut active_set = active_non_resumable_job_ids().write().await;
            active_set.insert(job_id.clone());
        }

        let app_handle = app.clone();
        let spawned_job_id = job_id.clone();
        tauri::async_runtime::spawn(async move {
            let result = match job_timeout_ms {
                Some(timeout_ms) => match tokio::time::timeout(
                    Duration::from_millis(timeout_ms),
                    generate_custom_openai_image(request, None),
                )
                .await
                {
                    Ok(result) => result,
                    Err(_) => Err(format!(
                        "图片生成超时（{} 秒没有返回结果）：供应商接口可能已卡住，或本机与供应商之间的网络中断。请重试；反复超时请更换模型或供应商。",
                        timeout_ms / 1000
                    )),
                },
                None => generate_custom_openai_image(request, Some((&app_handle, &spawned_job_id))).await,
            };
            let update_result = match result {
                Ok(image_source) => update_generation_job(
                    &app_handle,
                    spawned_job_id.as_str(),
                    "succeeded",
                    Some(image_source.as_str()),
                    None,
                ),
                Err(error) => update_generation_job(
                    &app_handle,
                    spawned_job_id.as_str(),
                    "failed",
                    None,
                    Some(error.as_str()),
                ),
            };
            if let Err(error) = update_result {
                info!("Failed to update custom generation job: {}", error);
            }
            let mut active_set = active_non_resumable_job_ids().write().await;
            active_set.remove(spawned_job_id.as_str());
        });

        return Ok(job_id);
    }

    let registry = get_registry();
    let provider = registry
        .resolve_provider_for_model(&request.model)
        .or_else(|| registry.get_default_provider())
        .cloned()
        .ok_or_else(|| "Provider not found".to_string())?;

    let req = GenerateRequest {
        prompt: request.prompt,
        model: request.model,
        size: request.size,
        aspect_ratio: request.aspect_ratio,
        reference_images: request.reference_images,
        reference_videos: request.reference_videos,
        reference_audios: request.reference_audios,
        extra_params: request.extra_params,
    };

    let job_id = Uuid::new_v4().to_string();
    let provider_id = provider.name().to_string();

    if provider.supports_task_resume() {
        match provider.submit_task(req).await.map_err(|e| e.to_string())? {
            ProviderTaskSubmission::Succeeded(image_source) => {
                insert_generation_job(
                    &app,
                    job_id.as_str(),
                    provider_id.as_str(),
                    "succeeded",
                    true,
                    None,
                    None,
                    Some(image_source.as_str()),
                    None,
                )?;
            }
            ProviderTaskSubmission::Queued(handle) => {
                let meta_json = handle
                    .metadata
                    .as_ref()
                    .and_then(|value| serde_json::to_string(value).ok());
                insert_generation_job(
                    &app,
                    job_id.as_str(),
                    provider_id.as_str(),
                    "running",
                    true,
                    Some(handle.task_id.as_str()),
                    meta_json.as_deref(),
                    None,
                    None,
                )?;
            }
        }
        return Ok(job_id);
    }

    insert_generation_job(
        &app,
        job_id.as_str(),
        provider_id.as_str(),
        "running",
        false,
        None,
        None,
        None,
        None,
    )?;
    {
        let mut active_set = active_non_resumable_job_ids().write().await;
        active_set.insert(job_id.clone());
    }

    let app_handle = app.clone();
    let spawned_job_id = job_id.clone();
    let spawned_provider = provider.clone();
    tauri::async_runtime::spawn(async move {
        let result = spawned_provider.generate(req).await;
        let update_result = match result {
            Ok(image_source) => update_generation_job(
                &app_handle,
                spawned_job_id.as_str(),
                "succeeded",
                Some(image_source.as_str()),
                None,
            ),
            Err(error) => {
                let message = error.to_string();
                update_generation_job(
                    &app_handle,
                    spawned_job_id.as_str(),
                    "failed",
                    None,
                    Some(message.as_str()),
                )
            }
        };
        if let Err(error) = update_result {
            info!("Failed to update non-resumable generation job: {}", error);
        }
        let mut active_set = active_non_resumable_job_ids().write().await;
        active_set.remove(spawned_job_id.as_str());
    });

    Ok(job_id)
}

#[tauri::command]
pub async fn get_generate_image_job(
    app: AppHandle,
    job_id: String,
    huayi_api_key: Option<String>,
    resume_video: Option<bool>,
) -> Result<GenerationJobStatusDto, String> {
    let maybe_record = get_generation_job(&app, job_id.as_str())?;
    let Some(mut record) = maybe_record else {
        return Ok(GenerationJobStatusDto {
            job_id,
            status: "not_found".to_string(),
            result: None,
            error: Some("job not found".to_string()),
        });
    };

    let may_resume = |row: &GenerationJobRecord| resume_video == Some(true)
        && row.provider_id == "custom-huayi" && row.resumable && row.status == "failed"
        && row.error.as_deref().is_some_and(|message| message.starts_with("视频查询待核实"));
    if record.status == "succeeded" || (record.status == "failed" && !may_resume(&record)) {
        return Ok(dto_from_record(&record));
    }

    if record.provider_id == "custom-huayi" {
        // The submit worker may have finished or saved a receipt since the first read.
        let mut active = active_non_resumable_job_ids().write().await;
        if active.contains(&job_id) {
            return Ok(dto_from_record(&record));
        }
        record = get_generation_job(&app, &job_id)?.ok_or("job not found")?;
        if may_resume(&record) {
            update_generation_job(&app, &job_id, "running", None, None)?;
            record.status = "running".into();
            record.error = None;
        }
        if record.status != "running" {
            return Ok(dto_from_record(&record));
        }
        if record.resumable {
            let task = record.external_task_id.as_deref()
                .filter(|id| huayi_video::valid_id(id)).ok_or("missing external task id")?;
            let Some(key) = huayi_api_key.filter(|key| !key.trim().is_empty()) else {
                record.error = Some("请登录原账号，画布会继续查询原视频任务。".into());
                return Ok(dto_from_record(&record));
            };
            active.insert(job_id.clone());
            huayi_video::resume(app, job_id, task.to_owned(), key);
            return Ok(dto_from_record(&record));
        }
    }

    if !record.resumable {
        let is_active = {
            let active_set = active_non_resumable_job_ids().read().await;
            active_set.contains(record.job_id.as_str())
        };
        if is_active {
            let _ = touch_generation_job(&app, record.job_id.as_str());
            return Ok(dto_from_record(&record));
        }

        let interrupted_message = "job interrupted by app restart".to_string();
        update_generation_job(
            &app,
            record.job_id.as_str(),
            "failed",
            None,
            Some(interrupted_message.as_str()),
        )?;
        record.status = "failed".to_string();
        record.error = Some(interrupted_message);
        return Ok(dto_from_record(&record));
    }

    let provider = get_registry()
        .get_provider(record.provider_id.as_str())
        .cloned()
        .ok_or_else(|| format!("Provider not found for job: {}", record.provider_id))?;

    let Some(task_id) = record.external_task_id.clone() else {
        let message = "missing external task id".to_string();
        update_generation_job(
            &app,
            record.job_id.as_str(),
            "failed",
            None,
            Some(message.as_str()),
        )?;
        record.status = "failed".to_string();
        record.error = Some(message);
        return Ok(dto_from_record(&record));
    };

    let task_meta = record
        .external_task_meta_json
        .as_deref()
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok());

    match provider
        .poll_task(ProviderTaskHandle {
            task_id,
            metadata: task_meta,
        })
        .await
    {
        Ok(ProviderTaskPollResult::Running) => {
            let _ = touch_generation_job(&app, record.job_id.as_str());
            Ok(dto_from_record(&record))
        }
        Ok(ProviderTaskPollResult::Succeeded(image_source)) => {
            update_generation_job(
                &app,
                record.job_id.as_str(),
                "succeeded",
                Some(image_source.as_str()),
                None,
            )?;
            Ok(GenerationJobStatusDto {
                job_id: record.job_id,
                status: "succeeded".to_string(),
                result: Some(image_source),
                error: None,
            })
        }
        Ok(ProviderTaskPollResult::Failed(message)) => {
            update_generation_job(
                &app,
                record.job_id.as_str(),
                "failed",
                None,
                Some(message.as_str()),
            )?;
            Ok(GenerationJobStatusDto {
                job_id: record.job_id,
                status: "failed".to_string(),
                result: None,
                error: Some(message),
            })
        }
        Err(AIError::TaskFailed(message)) => {
            update_generation_job(
                &app,
                record.job_id.as_str(),
                "failed",
                None,
                Some(message.as_str()),
            )?;
            Ok(GenerationJobStatusDto {
                job_id: record.job_id,
                status: "failed".to_string(),
                result: None,
                error: Some(message),
            })
        }
        Err(error) => Ok(GenerationJobStatusDto {
            job_id: record.job_id,
            status: "running".to_string(),
            result: None,
            error: Some(error.to_string()),
        }),
    }
}

/// 供应商有时会把整段请求/HTML 错误页塞进错误体，直接冒到界面上会撑爆布局，这里统一截断。
fn truncate_for_ui(message: String) -> String {
    const LIMIT: usize = 800;
    let trimmed = message.trim();
    let total = trimmed.chars().count();
    if total <= LIMIT {
        return message;
    }
    let head: String = trimmed.chars().take(LIMIT).collect();
    format!("{}…（已截断，原始 {} 字）", head, total)
}

#[tauri::command]
pub async fn generate_image(app: AppHandle, request: GenerateRequestDto) -> Result<String, String> {
    let timeout_ms = request
        .timeout_ms
        .unwrap_or(DEFAULT_IMAGE_TIMEOUT_MS)
        .clamp(10_000, MAX_GENERATION_TIMEOUT_MS);
    generate_with_timeout(app, request, timeout_ms, "图片").await
}

/// 统一给生成请求加整体超时。
///
/// 以前 `generate_image` 直接 await 供应商请求，reqwest 默认没有超时：
/// 上游接受了连接却不回包时，前端会永远停在「生成中」转圈。
/// 超时后 future 被 drop，底层 HTTP 请求随之取消，连接不会被长期占用。
async fn generate_with_timeout(
    app: AppHandle,
    request: GenerateRequestDto,
    timeout_ms: u64,
    label: &str,
) -> Result<String, String> {
    match tokio::time::timeout(
        Duration::from_millis(timeout_ms),
        generate_image_inner(app, request),
    )
    .await
    {
        Ok(result) => result,
        Err(_) => Err(format!(
            "{label}生成超时（{} 秒没有返回结果）：供应商接口可能已卡住，或本机与供应商之间的网络中断。请重试；反复超时请更换模型或供应商。",
            timeout_ms / 1000
        )),
    }
}

async fn generate_image_inner(app: AppHandle, request: GenerateRequestDto) -> Result<String, String> {
    info!("Generating image with model: {}", request.model);

    if let Some(engine) = request
        .extra_params
        .as_ref()
        .and_then(|params| params.get("custom_provider_base_url"))
        .and_then(Value::as_str)
        .and_then(|value| value.strip_prefix("cli://"))
    {
        let model = request
            .extra_params
            .as_ref()
            .and_then(|params| params.get("custom_provider_request_model"))
            .and_then(Value::as_str)
            .unwrap_or(request.model.as_str())
            .to_string();
        return super::cli_agent::cli_agent_chat(
            app,
            engine.to_string(),
            model,
            request.prompt,
        )
        .await
        .map_err(truncate_for_ui);
    }

    if request.model.starts_with("custom-") || should_use_custom_openai_route(&request) {
        return generate_custom_openai_image(request, None).await.map_err(truncate_for_ui);
    }

    let registry = get_registry();
    let provider = registry
        .resolve_provider_for_model(&request.model)
        .or_else(|| registry.get_default_provider())
        .ok_or_else(|| "Provider not found".to_string())?;

    let req = GenerateRequest {
        prompt: request.prompt,
        model: request.model,
        size: request.size,
        aspect_ratio: request.aspect_ratio,
        reference_images: request.reference_images,
        reference_videos: request.reference_videos,
        reference_audios: request.reference_audios,
        extra_params: request.extra_params,
    };

    provider.generate(req).await.map_err(|e| truncate_for_ui(e.to_string()))
}

#[tauri::command]
pub async fn generate_text(app: AppHandle, request: GenerateRequestDto) -> Result<String, String> {
    // 文本长分析（推理模型常见 3-5 分钟）也能等到结果，超时放宽到 10 分钟
    generate_with_timeout(app, request, 600_000, "文本")
        .await
        .map_err(truncate_for_ui)
}

fn should_use_custom_openai_route(request: &GenerateRequestDto) -> bool {
    if request.model.starts_with("runninghub/")
        || request.model.starts_with("runninghub-model/")
        || request.model.starts_with("agnes/")
    {
        return false;
    }
    if matches!(
        request
            .model
            .strip_prefix("mart/")
            .or_else(|| request.model.strip_prefix("huiqu/"))
            .unwrap_or(request.model.as_str()),
        "flowmusic" | "suno"
    ) {
        return false;
    }

    let has_base_url = request
        .extra_params
        .as_ref()
        .and_then(|params| params.get("custom_provider_base_url"))
        .and_then(Value::as_str)
        .map(str::trim)
        .is_some_and(|value| !value.is_empty());
    // Grsai's Nano Banana endpoint is also a custom-provider route.  There is
    // no native Rust Grsai provider in the registry, so letting this request
    // fall through to the native provider resolver results in "Provider not
    // found" on the desktop build.
    has_base_url
}

fn build_custom_video_media_items(
    reference_images: &[String],
    reference_videos: &[String],
    reference_audios: &[String],
) -> Vec<Value> {
    let mut items = Vec::new();
    for image in reference_images {
        let trimmed = image.trim();
        if !trimmed.is_empty() {
            items.push(serde_json::json!({
                "type": "image",
                "url": trimmed
            }));
        }
    }
    for video in reference_videos {
        let trimmed = video.trim();
        if !trimmed.is_empty() {
            items.push(serde_json::json!({
                "type": "video",
                "url": trimmed
            }));
        }
    }
    for audio in reference_audios {
        let trimmed = audio.trim();
        if !trimmed.is_empty() {
            items.push(serde_json::json!({
                "type": "audio",
                "url": trimmed,
                "audio": trimmed,
                "audio_url": trimmed
            }));
        }
    }
    items
}

fn build_tokenmix_video_body(
    request_model: &str,
    request: &GenerateRequestDto,
    reference_images: &[String],
    reference_videos: &[String],
    reference_audios: &[String],
) -> Value {
    let first_image = reference_images
        .iter()
        .map(|value| value.trim())
        .find(|value| !value.is_empty())
        .map(ToString::to_string);
    let generation_mode =
        string_extra_param(request.extra_params.as_ref(), "video_generation_mode");
    let last_image = if generation_mode == "first_last_frame" {
        reference_images
            .iter()
            .skip(1)
            .map(|value| value.trim())
            .find(|value| !value.is_empty())
            .map(ToString::to_string)
    } else {
        None
    };
    let duration = number_extra_param(request.extra_params.as_ref(), "duration_seconds")
        .or_else(|| number_extra_param(request.extra_params.as_ref(), "duration"));
    let aspect_ratio = request.aspect_ratio.trim();

    let mut body = serde_json::json!({
        "model": request_model,
        "prompt": request.prompt,
        "resolution": request.size,
        "image_url": first_image,
        "images": reference_images,
        "videos": reference_videos,
        "audios": reference_audios
    });
    if reference_images.is_empty() {
        body.as_object_mut().map(|object| object.remove("images"));
    }
    if reference_videos.is_empty() {
        body.as_object_mut().map(|object| object.remove("videos"));
    }
    if reference_audios.is_empty() {
        body.as_object_mut().map(|object| object.remove("audios"));
    }
    if !aspect_ratio.is_empty() && aspect_ratio != "auto" {
        body["aspect_ratio"] = Value::String(aspect_ratio.to_string());
    }
    if let Some(duration) = duration {
        body["duration"] = Value::Number(duration.into());
    }
    if let Some(last_image) = last_image {
        body["last_image_url"] = Value::String(last_image);
    }
    if let Some(seed) = number_extra_param(request.extra_params.as_ref(), "seed") {
        body["seed"] = Value::Number(seed.into());
    }
    let negative_prompt = string_extra_param(request.extra_params.as_ref(), "negative_prompt");
    if !negative_prompt.is_empty() {
        body["negative_prompt"] = Value::String(negative_prompt);
    }
    strip_null_fields(&mut body);
    body
}

fn is_agnes_video_request(base_url: &str, request_model: &str, media_type: &str) -> bool {
    media_type == "video"
        && (base_url.to_ascii_lowercase().contains("agnes-ai")
            || request_model.to_ascii_lowercase().contains("agnes-video"))
}

fn is_apilio_provider(base_url: &str) -> bool {
    base_url.to_ascii_lowercase().contains("api.apilio.ai")
}

fn resolve_apilio_request_model(
    request_model: &str,
    extra_params: Option<&HashMap<String, Value>>,
) -> String {
    let model = request_model.trim();
    let image_variant = string_extra_param(extra_params, "apilio_image_variant");
    let video_variant = string_extra_param(extra_params, "apilio_video_variant");
    let text_variant = string_extra_param(extra_params, "apilio_text_variant");

    match model {
        "gpt-image-2" if image_variant == "all" => "gpt-image-2-all".to_string(),
        "nano-banana-pro"
            if matches!(
                image_variant.as_str(),
                "nano-banana-pro" | "nano-banana-pro-2k" | "gemini-3-pro-image-preview-2k"
            ) =>
        {
            image_variant
        }
        "viduq3" if matches!(video_variant.as_str(), "viduq3" | "viduq3-pro") => video_variant,
        "MiniMax-Hailuo-2.3"
            if matches!(
                video_variant.as_str(),
                "MiniMax-Hailuo-2.3" | "MiniMax-Hailuo-2.3-Fast"
            ) =>
        {
            video_variant
        }
        "doubao-seedance-2-0-260128"
            if matches!(
                video_variant.as_str(),
                "doubao-seedance-2-0-260128"
                    | "doubao-seedance-2-0-fast-260128"
                    | "doubao-seedance-2.0-mini"
            ) =>
        {
            video_variant
        }
        "deepseek-v4"
            if matches!(
                text_variant.as_str(),
                "deepseek-v4-pro" | "deepseek-v4-flash"
            ) =>
        {
            text_variant
        }
        "gpt-5.6"
            if matches!(
                text_variant.as_str(),
                "gpt-5.6-sol" | "gpt-5.6-terra" | "gpt-5.6-luna"
            ) =>
        {
            text_variant
        }
        _ => model.to_string(),
    }
}

fn is_jik_provider_base_url(base_url: &str) -> bool {
    let normalized = base_url.trim().to_ascii_lowercase();
    normalized.contains("gzydjh.top")
}

fn is_apimart_provider_base_url(base_url: &str) -> bool {
    let normalized = base_url.to_ascii_lowercase();
    normalized.contains("api.apib.ai")
        || normalized.contains("api.aishuch.com")
        || normalized.contains("api.apimart.ai")
        || normalized.contains("apib.ai")
        || normalized.contains("aishuch.com")
        || normalized.contains("apimart.ai")
}

fn is_apimart_keyword_resolution_image_model(request_model: &str) -> bool {
    let normalized = request_model
        .trim()
        .trim_start_matches("mart/")
        .to_ascii_lowercase();
    let normalized = normalized.strip_suffix("-official").unwrap_or(&normalized);
    matches!(
        normalized,
        "gemini-3-pro-image-preview"
            | "gemini-3.1-flash-image-preview"
            | "gpt-image-2"
            | "gpt-image-2.5"
            | "gpt-image-2.5-flare"
            | "gpt-image-2.5-sunburst"
            | "gpt-image-2.6-flare"
            | "gpt-image-2.6-sunburst"
            | "gemini-2.5-flash-image"
            | "jimeng-5.0"
            | "seedream-5.0"
            | "doubao-seedream-5.0-lite"
            | "seedream-5.0-pro"
            | "seedream-5-0-pro"
            | "seedream-5-0-flash"
            | "seedream-5.0-flash"
            | "seedream-5-5"
            | "qwen-image-3.0"
            | "qwen-image-3.0-pro"
    )
}

fn normalize_apimart_runtime_image_model(request_model: &str) -> Option<&'static str> {
    let normalized = request_model
        .trim()
        .trim_start_matches("mart/")
        .to_ascii_lowercase();
    if normalized == "jimeng-5.0" {
        return Some("doubao-seedream-5.0-lite");
    }
    None
}

fn resolve_apimart_image_model(
    request_model: &str,
    extra_params: Option<&HashMap<String, Value>>,
) -> String {
    let normalized = request_model
        .trim()
        .trim_start_matches("mart/")
        .to_ascii_lowercase();
    let variant = string_extra_param(extra_params, "mart_model_variant").to_ascii_lowercase();

    match (normalized.as_str(), variant.as_str()) {
        ("jimeng-5.0", _) => "doubao-seedream-5.0-lite".to_string(),
        ("gpt-image-2.5", "sunburst") => "gpt-image-2.5-sunburst".to_string(),
        ("gpt-image-2.5", _) => "gpt-image-2.5-flare".to_string(),
        ("gpt-image-2", "official") => "gpt-image-2-official".to_string(),
        ("gemini-3-pro-image-preview", "official") => {
            "gemini-3-pro-image-preview-official".to_string()
        }
        ("gemini-3.1-flash-image-preview", "official") => {
            "gemini-3.1-flash-image-preview-official".to_string()
        }
        ("gemini-2.5-flash-image", "official") => {
            "gemini-2.5-flash-image-preview-official".to_string()
        }
        ("qwen-image-3.0", "pro") => "qwen-image-3.0-pro".to_string(),
        _ => request_model.trim().trim_start_matches("mart/").to_string(),
    }
}

fn normalize_apimart_runtime_text_model(request_model: &str) -> Option<&'static str> {
    let normalized = request_model
        .trim()
        .trim_start_matches("mart/")
        .to_ascii_lowercase();
    if normalized == "gemini-3-1-pro" {
        return Some("gemini-3.1-pro-preview");
    }
    None
}

fn normalize_apimart_image_resolution(size: &str) -> String {
    let trimmed = size.trim();
    if trimmed.is_empty() {
        return "2K".to_string();
    }
    trimmed.to_ascii_uppercase()
}

fn apply_apimart_image_body_compat(
    body: &mut Value,
    base_url: &str,
    request_model: &str,
    size: &str,
    aspect_ratio: &str,
) {
    if !is_apimart_provider_base_url(base_url)
        || !is_apimart_keyword_resolution_image_model(request_model)
    {
        return;
    }
    let Some(object) = body.as_object_mut() else {
        return;
    };

    let normalized_model = request_model
        .trim()
        .trim_start_matches("mart/")
        .to_ascii_lowercase();
    let normalized_model_base = normalized_model
        .strip_suffix("-official")
        .unwrap_or(&normalized_model);
    // Only the official Nano Banana 2 preset exposes these switches.
    if normalized_model != "gemini-3.1-flash-image-preview-official"
        || object.get("google_search").and_then(Value::as_bool) != Some(true)
    {
        object.remove("google_search");
        object.remove("google_image_search");
    } else if object.get("google_image_search").and_then(Value::as_bool) != Some(true) {
        object.remove("google_image_search");
    }
    if matches!(
        normalized_model_base,
        "gemini-3-pro-image-preview"
            | "gemini-3.1-flash-image-preview"
            | "gemini-2.5-flash-image"
            | "gemini-2.5-flash-image-preview"
            | "gpt-image-2"
            | "gpt-image-2-ext"
            | "gpt-image-2.5"
            | "gpt-image-2.5-ext"
            | "gpt-image-2.5-flare"
            | "gpt-image-2.5-sunburst"
            | "gpt-image-2.6-flare"
            | "gpt-image-2.6-sunburst"
            | "jimeng-5.0"
            | "doubao-seedream-5.0-lite"
            | "seedream-5.0"
            | "seedream-5-0-lite"
            | "seedream-5.0-lite"
            | "seedream-5-0-flash"
            | "seedream-5.0-flash"
            | "seedream-5.0-pro"
            | "seedream-5-0-pro"
            | "seedream-5-5"
            | "qwen-image-3.0"
            | "qwen-image-3.0-pro"
    ) {
        object.retain(|key, _| {
            matches!(
                key.as_str(),
                "model"
                    | "prompt"
                    | "n"
                    | "image_urls"
                    | "quality"
                    | "version"
                    | "nsfw_check"
                    | "official_fallback"
                    | "negative_prompt"
                    | "prompt_extend"
                    | "prompt_extend_mode"
                    | "output_format"
                    | "background"
                    | "layer_decomposition"
                    | "watermark"
                    | "complexity"
                    | "moderation"
                    | "google_search"
                    | "google_image_search"
            )
        });
        object.insert(
            "size".to_string(),
            Value::String(if aspect_ratio.trim().is_empty() {
                "auto".to_string()
            } else {
                aspect_ratio.trim().to_string()
            }),
        );
        object.insert(
            "resolution".to_string(),
            Value::String(
                if matches!(
                    normalized_model_base,
                    "gpt-image-2"
                        | "gpt-image-2-ext"
                        | "gpt-image-2.5"
                        | "gpt-image-2.5-ext"
                        | "gpt-image-2.5-flare"
                        | "gpt-image-2.5-sunburst"
                        | "gpt-image-2.6-flare"
                        | "gpt-image-2.6-sunburst"
                ) {
                    normalize_apimart_image_resolution(size).to_ascii_lowercase()
                } else {
                    normalize_apimart_image_resolution(size)
                },
            ),
        );
        if object
            .get("image_urls")
            .and_then(Value::as_array)
            .is_some_and(Vec::is_empty)
        {
            object.remove("image_urls");
        }
        strip_null_fields(body);
        return;
    }
    let resolution = normalize_apimart_image_resolution(size);
    object.insert(
        "size".to_string(),
        Value::String(if aspect_ratio.trim().is_empty() {
            "auto".to_string()
        } else {
            aspect_ratio.trim().to_string()
        }),
    );
    object.insert("resolution".to_string(), Value::String(resolution));
    if object
        .get("image_urls")
        .and_then(Value::as_array)
        .is_some_and(Vec::is_empty)
    {
        object.remove("image_urls");
    }
    strip_null_fields(body);
}

fn build_apimart_minimal_image_body(body: &Value) -> Value {
    let Some(source) = body.as_object() else {
        return body.clone();
    };
    let mut minimal = serde_json::Map::new();
    for key in ["model", "prompt", "n", "size", "resolution", "image_urls"] {
        if let Some(value) = source.get(key).filter(|value| !value.is_null()) {
            minimal.insert(key.to_string(), value.clone());
        }
    }
    Value::Object(minimal)
}

async fn send_apimart_image_json_request(
    client: &reqwest::Client,
    endpoint: &str,
    api_key: &str,
    body: &Value,
) -> Result<(u16, String), String> {
    send_custom_image_json_request(client, endpoint, api_key, body, "APIMart").await
}

async fn send_custom_image_json_request(
    client: &reqwest::Client,
    endpoint: &str,
    api_key: &str,
    body: &Value,
    provider_label: &str,
) -> Result<(u16, String), String> {
    let serialized = serde_json::to_vec(body)
        .map_err(|error| format!("{} 图片请求 JSON 序列化失败：{}", provider_label, error))?;
    if serialized.is_empty() {
        return Err(format!("{} 图片请求 JSON 为空", provider_label));
    }
    let content_length = serialized.len().to_string();
    let mut last_status = 0u16;
    let mut last_text = String::new();
    let mut last_send_error: Option<reqwest::Error> = None;
    for attempt in 0..3u32 {
        let response = match client
            .post(endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .header("Content-Length", content_length.clone())
            .body(serialized.clone())
            .send()
            .await
        {
            Ok(response) => {
                last_send_error = None;
                response
            }
            Err(error) => {
                // 连接超时/被重置大多是瞬时网络问题，同一个请求重试两次通常能过
                let retryable = error.is_timeout() || error.is_connect();
                last_send_error = Some(error);
                if retryable && attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(900)).await;
                    continue;
                }
                break;
            }
        };
        last_status = response.status().as_u16();
        last_text = response.text().await.unwrap_or_default();
        if is_transient_image_model_name_error(last_status, &last_text) && attempt < 2 {
            tokio::time::sleep(Duration::from_millis(1200)).await;
            continue;
        }
        break;
    }
    // 系统代理（VPN / 加速器）切节点时，代理端口仍在监听但上游连不通，
    // 表现就是连续 connect 失败。绕过系统代理直连再试一次。
    if last_send_error.is_some() {
        let direct_client = crate::ai::build_http_client_direct();
        match direct_client
            .post(endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .header("Content-Length", content_length.clone())
            .body(serialized.clone())
            .send()
            .await
        {
            Ok(response) => {
                last_send_error = None;
                last_status = response.status().as_u16();
                last_text = response.text().await.unwrap_or_default();
            }
            Err(error) => {
                last_send_error = Some(error);
            }
        }
    }
    if let Some(error) = last_send_error {
        return Err(describe_custom_image_send_error(&error, provider_label, endpoint));
    }
    Ok((last_status, last_text))
}

/// 把 reqwest 的英文网络错误翻译成用户能看懂的提示，并带上供应商域名。
fn describe_custom_image_send_error(error: &reqwest::Error, provider_label: &str, endpoint: &str) -> String {
    let host = reqwest::Url::parse(endpoint)
        .ok()
        .and_then(|url| url.host_str().map(ToString::to_string))
        .unwrap_or_else(|| endpoint.to_string());
    if error.is_timeout() {
        return format!(
            "连接{}超时：{host} 在 20 秒内没有响应。请检查网络或代理（VPN），或稍后重试。",
            provider_label
        );
    }
    if error.is_connect() {
        return format!(
            "无法连接{}（{host}）：请检查网络、代理（VPN）或供应商地址是否可用。",
            provider_label
        );
    }
    format!("请求{}失败（{host}）：{}", provider_label, error)
}

fn is_apimart_json_truncation_error(status: u16, body: &str) -> bool {
    if status != 400 {
        return false;
    }
    let normalized = body.to_ascii_lowercase();
    normalized.contains("unexpected end of json")
        || normalized.contains("unexpected eof")
        || normalized.contains("invalid request")
        || normalized.contains("invalid_request_error")
}

fn normalize_apimart_runtime_base_url(base_url: String) -> String {
    if base_url.to_ascii_lowercase().contains("api.apimart.ai") {
        return base_url.replacen("api.apimart.ai", "api.apib.ai", 1);
    }
    base_url
}

fn string_extra_param(extra_params: Option<&HashMap<String, Value>>, key: &str) -> String {
    extra_params
        .and_then(|params| params.get(key))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default()
        .to_string()
}

fn number_extra_param(extra_params: Option<&HashMap<String, Value>>, key: &str) -> Option<i64> {
    extra_params
        .and_then(|params| params.get(key))
        .and_then(|value| {
            value
                .as_i64()
                .or_else(|| value.as_f64().map(|number| number.round() as i64))
        })
}

fn build_apilio_openai_image_body(
    request_model: &str,
    prompt: &str,
    size: &str,
    aspect_ratio: &str,
) -> Value {
    serde_json::json!({
        "model": request_model,
        "prompt": prompt,
        "size": if size.trim().is_empty() { "2K" } else { size.trim() },
        "aspect_ratio": if aspect_ratio.trim().is_empty() { "1:1" } else { aspect_ratio.trim() },
        "ratio": if aspect_ratio.trim().is_empty() { "1:1" } else { aspect_ratio.trim() },
        "response_format": "url"
    })
}

async fn build_apilio_gemini_image_body(
    prompt: &str,
    size: &str,
    aspect_ratio: &str,
    reference_images: &[String],
) -> Result<Value, String> {
    use base64::Engine;

    let mut parts = Vec::new();
    for source in reference_images.iter().take(9) {
        let trimmed = source.trim();
        if trimmed.is_empty() {
            continue;
        }
        let (bytes, mime_type) = read_reference_image_bytes(trimmed).await?;
        parts.push(serde_json::json!({
            "inlineData": {
                "data": base64::engine::general_purpose::STANDARD.encode(bytes),
                "mimeType": mime_type
            }
        }));
    }
    parts.push(serde_json::json!({ "text": prompt }));
    Ok(serde_json::json!({
        "contents": [{
            "role": "user",
            "parts": parts
        }],
        "generationConfig": {
            "imageConfig": {
                "aspectRatio": if aspect_ratio.trim().is_empty() { "1:1" } else { aspect_ratio.trim() },
                "imageSize": if size.trim().is_empty() { "2K" } else { size.trim() }
            },
            "responseModalities": ["IMAGE"]
        }
    }))
}

fn is_apilio_seedance_video_model(request_model: &str) -> bool {
    let normalized = request_model.trim().to_ascii_lowercase();
    normalized.starts_with("doubao-seedance-2-0") || normalized.starts_with("doubao-seedance-2.")
}

fn apilio_video_reference_limits(request_model: &str) -> (usize, usize, usize) {
    let normalized = request_model.trim().to_ascii_lowercase();
    if is_apilio_seedance_video_model(request_model) {
        return (9, 3, 3);
    }
    if normalized.starts_with("viduq3") {
        return (7, 0, 0);
    }
    if normalized.starts_with("kling-video-v3") {
        return (2, 0, 0);
    }
    if normalized.starts_with("minimax-hailuo-2.3") {
        return (1, 0, 0);
    }
    if normalized.starts_with("grok-video-3") {
        return (1, 0, 0);
    }
    (1, 0, 0)
}

fn normalize_apilio_video_ratio(request_model: &str, aspect_ratio: &str) -> String {
    let ratio = aspect_ratio.trim();
    if is_apilio_seedance_video_model(request_model) {
        if [
            "21:9", "16:9", "4:3", "1:1", "3:4", "9:16", "9:21", "adaptive",
        ]
        .contains(&ratio)
        {
            return ratio.to_string();
        }
        return "adaptive".to_string();
    }
    if ["2:3", "3:2", "1:1", "16:9", "9:16"].contains(&ratio) {
        ratio.to_string()
    } else {
        "16:9".to_string()
    }
}

fn normalize_apilio_video_resolution(request_model: &str, size: &str) -> String {
    let resolution = size.trim();
    if is_apilio_seedance_video_model(request_model) {
        let normalized = resolution.to_ascii_lowercase();
        if ["480p", "720p", "1080p"].contains(&normalized.as_str()) {
            return normalized;
        }
        return "720p".to_string();
    }
    let normalized = resolution.to_ascii_uppercase();
    if ["720P", "1080P"].contains(&normalized.as_str()) {
        normalized
    } else {
        "720P".to_string()
    }
}

fn build_apilio_video_body(
    request_model: &str,
    prompt: &str,
    size: &str,
    aspect_ratio: &str,
    reference_images: &[String],
    reference_videos: &[String],
    reference_audios: &[String],
    extra_params: Option<&HashMap<String, Value>>,
) -> Value {
    let requested_duration = number_extra_param(extra_params, "duration_seconds")
        .or_else(|| number_extra_param(extra_params, "duration"))
        .unwrap_or(6);
    let is_seedance = is_apilio_seedance_video_model(request_model);
    let duration = if is_seedance {
        requested_duration.clamp(5, 15)
    } else if requested_duration == 10 {
        10
    } else {
        6
    };
    let (max_images, max_videos, max_audios) = apilio_video_reference_limits(request_model);
    let images = reference_images
        .iter()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .take(max_images)
        .collect::<Vec<_>>();
    let videos = reference_videos
        .iter()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .take(max_videos)
        .collect::<Vec<_>>();
    let audios = reference_audios
        .iter()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .take(max_audios)
        .collect::<Vec<_>>();
    let mut body = serde_json::json!({
        "model": request_model,
        "prompt": prompt,
        "ratio": normalize_apilio_video_ratio(request_model, aspect_ratio),
        "resolution": normalize_apilio_video_resolution(request_model, size),
        "duration": duration
    });
    if !images.is_empty() {
        body["images"] = serde_json::json!(images);
    }
    if is_seedance {
        if !videos.is_empty() {
            body["videos"] = serde_json::json!(videos);
        }
        if !audios.is_empty() {
            body["audios"] = serde_json::json!(audios);
        }
        let generate_audio =
            value_as_bool(extra_params.and_then(|params| params.get("generate_audio")))
                .or_else(|| value_as_bool(extra_params.and_then(|params| params.get("audio"))))
                .unwrap_or(true);
        body["generate_audio"] = Value::Bool(generate_audio);
        body["watermark"] = Value::Bool(
            value_as_bool(extra_params.and_then(|params| params.get("watermark"))).unwrap_or(false),
        );
        if let Some(seed) = number_extra_param(extra_params, "seed") {
            if seed >= 0 {
                body["seed"] = Value::Number(seed.into());
            }
        }
        if value_as_bool(extra_params.and_then(|params| params.get("enable_web_search")))
            .unwrap_or(false)
        {
            body["tools"] = serde_json::json!(["web_search"]);
        }
    }
    body
}

fn build_apilio_seedream_image_body(
    request_model: &str,
    prompt: &str,
    size: &str,
    aspect_ratio: &str,
    reference_images: &[String],
    extra_params: Option<&HashMap<String, Value>>,
) -> Value {
    let images = reference_images
        .iter()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .take(9)
        .collect::<Vec<_>>();
    let output_format = string_extra_param(extra_params, "output_format");
    let output_format = if output_format.is_empty() {
        "png"
    } else {
        output_format.as_str()
    };
    let mut body = serde_json::json!({
        "model": request_model,
        "prompt": prompt,
        "size": if size.trim().is_empty() { "2K" } else { size.trim() },
        "aspect_ratio": if aspect_ratio.trim().is_empty() { "1:1" } else { aspect_ratio.trim() },
        "ratio": if aspect_ratio.trim().is_empty() { "1:1" } else { aspect_ratio.trim() },
        "response_format": "url",
        "output_format": output_format
    });
    if !images.is_empty() {
        body["image"] = serde_json::json!(images);
    }
    body
}

fn normalize_agnes_video_resolution_short_side(size: &str) -> u32 {
    let normalized = size.trim().to_ascii_lowercase();
    if normalized.contains("1080") {
        1080
    } else if normalized.contains("480") {
        480
    } else {
        720
    }
}

fn round_to_even_dimension(value: f64) -> u32 {
    let rounded = value.round().max(2.0) as u32;
    rounded + (rounded % 2)
}

fn normalize_agnes_video_dimensions(size: &str, aspect_ratio: &str) -> (u32, u32) {
    let short_side = normalize_agnes_video_resolution_short_side(size);
    let (ratio_width, ratio_height) =
        parse_custom_aspect_ratio_parts(aspect_ratio).unwrap_or((16, 9));
    if ratio_width >= ratio_height {
        (
            round_to_even_dimension(short_side as f64 * ratio_width as f64 / ratio_height as f64),
            short_side,
        )
    } else {
        (
            short_side,
            round_to_even_dimension(short_side as f64 * ratio_height as f64 / ratio_width as f64),
        )
    }
}

fn value_as_u32(value: Option<&Value>) -> Option<u32> {
    value.and_then(|item| {
        item.as_u64()
            .map(|number| number as u32)
            .or_else(|| item.as_f64().map(|number| number.round().max(0.0) as u32))
            .or_else(|| {
                item.as_str()
                    .and_then(|text| text.trim().parse::<f64>().ok())
                    .map(|number| number.round().max(0.0) as u32)
            })
    })
}

fn value_as_f64(value: Option<&Value>) -> Option<f64> {
    value.and_then(|item| {
        item.as_f64().or_else(|| {
            item.as_str()
                .and_then(|text| text.trim().parse::<f64>().ok())
        })
    })
}

fn value_as_bool(value: Option<&Value>) -> Option<bool> {
    value.and_then(|item| {
        item.as_bool().or_else(|| {
            item.as_str()
                .and_then(|text| match text.trim().to_ascii_lowercase().as_str() {
                    "true" | "1" | "yes" | "on" => Some(true),
                    "false" | "0" | "no" | "off" => Some(false),
                    _ => None,
                })
        })
    })
}

fn normalize_agnes_video_frame_count(duration_seconds: f64, frame_rate: u32) -> u32 {
    let raw_frames = (duration_seconds.max(0.0) * frame_rate.max(1) as f64).round() as i64 + 1;
    let clamped = raw_frames.clamp(49, 441);
    let rounded = (((clamped - 1) as f64 / 8.0).round() as i64 * 8 + 1).clamp(49, 441);
    rounded as u32
}

fn apply_agnes_video_body_compat(body: &mut Value, size: &str, aspect_ratio: &str) {
    if !body.is_object() {
        return;
    }
    let (width, height) = normalize_agnes_video_dimensions(size, aspect_ratio);
    body["width"] = serde_json::json!(width);
    body["height"] = serde_json::json!(height);

    let frame_rate = value_as_u32(body.get("frame_rate"))
        .unwrap_or(24)
        .clamp(1, 60);
    body["frame_rate"] = serde_json::json!(frame_rate);

    if body.get("num_frames").is_none() {
        let duration_seconds = value_as_f64(
            body.get("duration_seconds")
                .or_else(|| body.get("duration")),
        )
        .unwrap_or(5.0);
        body["num_frames"] = serde_json::json!(normalize_agnes_video_frame_count(
            duration_seconds,
            frame_rate
        ));
    }

    if let Some(object) = body.as_object_mut() {
        object.remove("size");
        object.remove("aspect_ratio");
        object.remove("aspectRatio");
        object.remove("duration");
        object.remove("duration_seconds");
    }
}

fn strip_null_fields(value: &mut Value) {
    match value {
        Value::Object(object) => {
            object.retain(|_, item| !item.is_null());
            for item in object.values_mut() {
                strip_null_fields(item);
            }
        }
        Value::Array(items) => {
            for item in items {
                strip_null_fields(item);
            }
        }
        _ => {}
    }
}

fn first_non_empty_string(items: &[String]) -> Option<String> {
    items
        .iter()
        .map(|value| value.trim())
        .find(|value| !value.is_empty())
        .map(ToString::to_string)
}

fn apply_apimart_video_body_compat(
    body: &mut Value,
    request_model: &str,
    aspect_ratio: &str,
    reference_images: &[String],
    reference_videos: &[String],
    reference_audios: &[String],
    extra_params: Option<&HashMap<String, Value>>,
) {
    let Some(object) = body.as_object_mut() else {
        return;
    };
    if !object.contains_key("resolution") {
        if let Some(size) = object.get("size").cloned() {
            object.insert("resolution".to_string(), size);
        }
    }
    if !object.contains_key("size") {
        object.insert("size".to_string(), Value::String(aspect_ratio.to_string()));
    }

    let normalized_model = request_model.to_ascii_lowercase();
    // MAGI-2 走严格白名单分支，其他模型的逻辑完全不参与（见函数尾部）。
    let is_magi_2 = normalized_model.starts_with("magi-2") || normalized_model.starts_with("magi2");
    let is_apimart_seedance = normalized_model.starts_with("doubao-seedance-2.0")
        || normalized_model.starts_with("doubao-seedance-2-0")
        || normalized_model.starts_with("seedance-2.0")
        || normalized_model.starts_with("seedance-2-0");
    let first_image = first_non_empty_string(reference_images);
    let second_image = reference_images
        .iter()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .nth(1)
        .map(ToString::to_string);
    let first_audio = first_non_empty_string(reference_audios);
    let video_generation_mode =
        string_extra_param(extra_params, "video_generation_mode").to_ascii_lowercase();
    let images: Vec<Value> = reference_images
        .iter()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(|value| Value::String(value.to_string()))
        .collect();
    let videos: Vec<Value> = reference_videos
        .iter()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(|value| Value::String(value.to_string()))
        .collect();
    let audios: Vec<Value> = reference_audios
        .iter()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(|value| Value::String(value.to_string()))
        .collect();
    let resolution = object
        .get("resolution")
        .or_else(|| object.get("size"))
        .cloned()
        .unwrap_or_else(|| Value::String("720p".to_string()));
    let duration = object
        .get("duration")
        .cloned()
        .unwrap_or_else(|| Value::from(5));

    if normalized_model.starts_with("seedance-2.5") {
        let generate_audio =
            value_as_bool(extra_params.and_then(|params| params.get("generate_audio")))
                .unwrap_or(true);
        let watermark =
            value_as_bool(extra_params.and_then(|params| params.get("watermark"))).unwrap_or(false);
        let output_format = string_extra_param(extra_params, "output_format");
        let return_last_frame =
            value_as_bool(extra_params.and_then(|params| params.get("return_last_frame")))
                .unwrap_or(false);
        object.retain(|key, _| matches!(key.as_str(), "model" | "prompt" | "seed" | "tools"));
        object.insert("resolution".to_string(), resolution);
        object.insert(
            "size".to_string(),
            Value::String(
                if video_generation_mode == "first_last_frame"
                    || video_generation_mode == "video_edit"
                    || video_generation_mode == "video_extend"
                {
                    "adaptive".to_string()
                } else if aspect_ratio.trim().is_empty() {
                    "adaptive".to_string()
                } else {
                    aspect_ratio.trim().to_string()
                },
            ),
        );
        object.insert(
            "duration".to_string(),
            if video_generation_mode == "video_edit" {
                Value::from(-1)
            } else {
                duration
            },
        );
        object.insert("generate_audio".to_string(), Value::Bool(generate_audio));
        object.insert("watermark".to_string(), Value::Bool(watermark));
        object.insert(
            "output_format".to_string(),
            Value::String(if output_format.is_empty() {
                "mp4".to_string()
            } else {
                output_format
            }),
        );
        object.insert(
            "return_last_frame".to_string(),
            Value::Bool(return_last_frame),
        );
        let task_type = match video_generation_mode.as_str() {
            "video_edit" => "edit",
            "video_extend" => "extend",
            "first_last_frame" => "reference",
            "universal_reference"
                if images.is_empty() && videos.is_empty() && audios.is_empty() =>
            {
                "auto"
            }
            "universal_reference" => "reference",
            _ => "auto",
        };
        object.insert(
            "omni_reference_task_type".to_string(),
            Value::String(task_type.to_string()),
        );
        if video_generation_mode == "first_last_frame" {
            let mut roles = Vec::new();
            if let Some(image) = first_image {
                roles.push(serde_json::json!({ "url": image, "role": "first_frame" }));
            }
            if let Some(image) = second_image {
                roles.push(serde_json::json!({ "url": image, "role": "last_frame" }));
            }
            if !roles.is_empty() {
                object.insert("image_with_roles".to_string(), Value::Array(roles));
            }
        } else {
            if !images.is_empty() {
                object.insert("image_urls".to_string(), Value::Array(images));
            }
            if !videos.is_empty() {
                object.insert("video_urls".to_string(), Value::Array(videos));
            }
            if !audios.is_empty() {
                object.insert("audio_urls".to_string(), Value::Array(audios));
            }
        }
        strip_null_fields(body);
        return;
    }

    if normalized_model == "minimax-h3" {
        let watermark =
            value_as_bool(extra_params.and_then(|params| params.get("watermark"))).unwrap_or(false);
        let nsfw_check = value_as_bool(extra_params.and_then(|params| params.get("nsfw_check")))
            .unwrap_or(false);
        object.retain(|key, _| matches!(key.as_str(), "model" | "prompt"));
        object.insert("resolution".to_string(), resolution);
        object.insert("duration".to_string(), duration);
        object.insert("watermark".to_string(), Value::Bool(watermark));
        object.insert("nsfw_check".to_string(), Value::Bool(nsfw_check));
        if video_generation_mode == "first_last_frame" {
            if let Some(image) = first_image {
                object.insert("first_frame_image".to_string(), Value::String(image));
            }
            if let Some(image) = second_image {
                object.insert("last_frame_image".to_string(), Value::String(image));
            }
        } else if video_generation_mode == "universal_reference" {
            if !images.is_empty() {
                object.insert("image_urls".to_string(), Value::Array(images));
            }
            if !videos.is_empty() {
                object.insert("video_urls".to_string(), Value::Array(videos));
            }
            if !audios.is_empty() {
                object.insert("audio_urls".to_string(), Value::Array(audios));
            }
        } else if !aspect_ratio.trim().is_empty() {
            object.insert(
                "aspect_ratio".to_string(),
                Value::String(aspect_ratio.trim().to_string()),
            );
        }
        strip_null_fields(body);
        return;
    }

    if normalized_model == "flux-3-video" {
        let audio =
            value_as_bool(extra_params.and_then(|params| params.get("audio"))).unwrap_or(true);
        let draft =
            value_as_bool(extra_params.and_then(|params| params.get("draft"))).unwrap_or(false);
        let draft_from_task_id = string_extra_param(extra_params, "draft_from_task_id");
        let safety_tolerance = number_extra_param(extra_params, "safety_tolerance").unwrap_or(2);
        object.retain(|key, _| matches!(key.as_str(), "model" | "prompt"));
        // A draft can only be generated at HD.  Finalizing an existing draft
        // is a separate API mode: its task id and target resolution are the
        // only mutable request fields.
        let flux_resolution = if draft {
            Value::String("hd".to_string())
        } else {
            resolution
        };
        object.insert("resolution".to_string(), flux_resolution);
        if !draft_from_task_id.is_empty() {
            object.retain(|key, _| matches!(key.as_str(), "model" | "resolution"));
            object.insert(
                "draft_from_task_id".to_string(),
                Value::String(draft_from_task_id),
            );
            strip_null_fields(body);
            return;
        }
        object.insert("duration".to_string(), duration);
        object.insert(
            "aspect_ratio".to_string(),
            Value::String(if aspect_ratio.trim().is_empty() {
                "auto".to_string()
            } else {
                aspect_ratio.trim().to_string()
            }),
        );
        object.insert(
            "mode".to_string(),
            Value::String(
                match video_generation_mode.as_str() {
                    "image_to_video" => "i2v",
                    "video_to_video" => "v2v",
                    _ => "t2v",
                }
                .to_string(),
            ),
        );
        object.insert("audio".to_string(), Value::Bool(audio));
        object.insert("draft".to_string(), Value::Bool(draft));
        object.insert(
            "safety_tolerance".to_string(),
            Value::from(safety_tolerance),
        );
        if video_generation_mode == "image_to_video" && !images.is_empty() {
            object.insert("image_urls".to_string(), Value::Array(images));
        }
        if video_generation_mode == "video_to_video" {
            if let Some(video) = videos.first().cloned() {
                object.insert("video_url".to_string(), video);
            }
        }
        strip_null_fields(body);
        return;
    }

    if normalized_model == "wan3.0-video" {
        let audio =
            value_as_bool(extra_params.and_then(|params| params.get("audio"))).unwrap_or(true);
        let watermark =
            value_as_bool(extra_params.and_then(|params| params.get("watermark"))).unwrap_or(false);
        object.retain(|key, _| matches!(key.as_str(), "model" | "prompt" | "seed"));
        object.insert("resolution".to_string(), resolution);
        object.insert(
            "size".to_string(),
            Value::String(if aspect_ratio.trim().is_empty() {
                "adaptive".to_string()
            } else {
                aspect_ratio.trim().to_string()
            }),
        );
        object.insert("duration".to_string(), duration);
        object.insert("audio".to_string(), Value::Bool(audio));
        object.insert("watermark".to_string(), Value::Bool(watermark));
        if video_generation_mode == "first_last_frame" {
            object.insert(
                "generation_type".to_string(),
                Value::String("frame".to_string()),
            );
            if !images.is_empty() {
                object.insert(
                    "image_urls".to_string(),
                    Value::Array(images.into_iter().take(2).collect()),
                );
            }
        } else if video_generation_mode == "universal_reference" {
            object.insert(
                "generation_type".to_string(),
                Value::String("reference".to_string()),
            );
            if !images.is_empty() {
                object.insert("image_urls".to_string(), Value::Array(images));
            }
            if !videos.is_empty() {
                object.insert("video_urls".to_string(), Value::Array(videos));
            }
            if !audios.is_empty() {
                object.insert("audio_urls".to_string(), Value::Array(audios));
            }
        } else {
            object.insert(
                "generation_type".to_string(),
                Value::String("frame".to_string()),
            );
        }
        strip_null_fields(body);
        return;
    }

    if normalized_model.starts_with("minimax-hailuo") {
        if let Some(image) = first_image.as_ref() {
            object.insert(
                "first_frame_image".to_string(),
                Value::String(image.clone()),
            );
        }
        if let Some(image) = second_image.as_ref() {
            object.insert("last_frame_image".to_string(), Value::String(image.clone()));
        }
    }

    if normalized_model.starts_with("happyhorse-1.0") {
        let mode = object
            .get("happyhorse_mode")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        if mode == "image" {
            if let Some(image) = first_image.as_ref() {
                object.insert(
                    "first_frame_image".to_string(),
                    Value::String(image.clone()),
                );
            }
        }
    }

    if normalized_model.starts_with("wan2.7")
        || is_apimart_seedance
        || normalized_model.starts_with("viduq3")
    {
        if reference_images
            .iter()
            .any(|value| !value.trim().is_empty())
        {
            object.insert(
                "image_urls".to_string(),
                Value::Array(
                    reference_images
                        .iter()
                        .map(|value| Value::String(value.trim().to_string()))
                        .filter(|value| value.as_str().is_some_and(|text| !text.is_empty()))
                        .collect(),
                ),
            );
        }
        if reference_videos
            .iter()
            .any(|value| !value.trim().is_empty())
        {
            object.insert(
                "video_urls".to_string(),
                Value::Array(
                    reference_videos
                        .iter()
                        .map(|value| Value::String(value.trim().to_string()))
                        .filter(|value| value.as_str().is_some_and(|text| !text.is_empty()))
                        .collect(),
                ),
            );
        }
    }

    if normalized_model.starts_with("wan2.7") {
        if let Some(audio) = first_audio.as_ref() {
            object.insert("audio_url".to_string(), Value::String(audio.clone()));
        }
    }

    if normalized_model == "grok-imagine-1.5-video-apimart" {
        object.remove("resolution");
        object.remove("aspect_ratio");
    }

    if normalized_model.starts_with("kling-") && !normalized_model.starts_with("kling-v4") {
        if let Some(resolution) = object.get("resolution").cloned() {
            object.insert("mode".to_string(), resolution);
        }
        object.remove("resolution");
    }

    if normalized_model.starts_with("kling-v4") {
        // Kling V4 用 resolution 选择清晰度，不再支持 v3 的 mode 字段；
        // 首尾帧必须通过 image_with_roles 的 first_frame / last_frame 显式指定。
        for key in [
            "mode",
            "generation_mode",
            "size",
            "image",
            "image_url",
            "images",
            "reference_images",
            "image_with_roles",
            "video",
            "video_url",
            "videos",
            "reference_videos",
            "audio",
            "audio_url",
            "reference_audio",
            "reference_voice",
            "voice_url",
            "audios",
            "reference_audios",
            "omni_reference_task_type",
        ] {
            object.remove(key);
        }

        let is_edit_or_extend = video_generation_mode == "video_edit"
            || video_generation_mode == "video_extend";
        if is_edit_or_extend {
            if let Some(video) = reference_videos
                .iter()
                .map(|value| value.trim())
                .find(|value| !value.is_empty())
            {
                object.insert("video_url".to_string(), Value::String(video.to_string()));
            }
            object.insert(
                "omni_reference_task_type".to_string(),
                Value::String(
                    if video_generation_mode == "video_edit" {
                        "edit"
                    } else {
                        "extend"
                    }
                    .to_string(),
                ),
            );
        } else if !videos.is_empty() {
            object.insert("video_urls".to_string(), Value::Array(videos.clone()));
        }

        match video_generation_mode.as_str() {
            "first_last_frame" => {
                // 图生视频跟随首帧比例，传 aspect_ratio 反而可能与首帧冲突。
                object.remove("aspect_ratio");
                let mut roles = Vec::new();
                if let Some(image) = first_image.as_ref() {
                    roles.push(serde_json::json!({ "url": image, "role": "first_frame" }));
                }
                if let Some(image) = second_image.as_ref() {
                    roles.push(serde_json::json!({ "url": image, "role": "last_frame" }));
                }
                if !roles.is_empty() {
                    object.insert("image_with_roles".to_string(), Value::Array(roles));
                }
            }
            "image_to_video" => {
                if first_image.is_some() {
                    object.remove("aspect_ratio");
                }
                if !images.is_empty() {
                    object.insert(
                        "image_urls".to_string(),
                        Value::Array(images.iter().take(2).cloned().collect()),
                    );
                }
            }
            "text_to_video" => {}
            _ => {
                if !images.is_empty() {
                    object.insert("image_urls".to_string(), Value::Array(images.clone()));
                }
                if !videos.is_empty() {
                    object.insert(
                        "omni_reference_task_type".to_string(),
                        Value::String("reference".to_string()),
                    );
                }
                if !audios.is_empty() {
                    object.insert(
                        "audio_urls".to_string(),
                        Value::Array(audios.iter().take(3).cloned().collect()),
                    );
                }
            }
        }

        // audio_setting 只用于编辑或带视频的参考生；续写不允许传。
        if !(is_edit_or_extend || !videos.is_empty()) || video_generation_mode == "video_extend" {
            object.remove("audio_setting");
        }
        strip_null_fields(body);
        return;
    }

    if normalized_model.starts_with("kling-v3") || normalized_model.starts_with("viduq3") {
        let default_audio = normalized_model.starts_with("viduq3");
        let audio_enabled = value_as_bool(extra_params.and_then(|params| params.get("audio")))
            .or_else(|| value_as_bool(object.get("audio")))
            .unwrap_or(default_audio);
        object.insert("audio".to_string(), Value::Bool(audio_enabled));
        for key in [
            "audio_url",
            "reference_audio",
            "reference_voice",
            "voice_url",
            "audios",
            "reference_audios",
        ] {
            object.remove(key);
        }
        if let Some(input) = object.get_mut("input").and_then(Value::as_object_mut) {
            input.insert("audio".to_string(), Value::Bool(audio_enabled));
            for key in [
                "audio_url",
                "reference_audio",
                "reference_voice",
                "voice_url",
                "audios",
                "reference_audios",
            ] {
                input.remove(key);
            }
        }
    }

    if is_apimart_seedance {
        for key in [
            "image",
            "image_url",
            "imageUrl",
            "images",
            "imageUrls",
            "reference_images",
            "referenceImages",
            "media",
            "input",
            "content",
            "video",
            "video_url",
            "videoUrl",
            "videos",
            "videoUrls",
            "reference_videos",
            "referenceVideos",
            "audio_url",
            "audioUrl",
            "reference_audio",
            "referenceAudio",
            "reference_voice",
            "referenceVoice",
            "voice_url",
            "voiceUrl",
            "audio",
            "audios",
            "audioUrls",
            "reference_audios",
            "referenceAudios",
        ] {
            object.remove(key);
        }
        if reference_images
            .iter()
            .any(|value| !value.trim().is_empty())
        {
            object.insert(
                "image_urls".to_string(),
                Value::Array(
                    reference_images
                        .iter()
                        .take(9)
                        .map(|value| Value::String(value.trim().to_string()))
                        .filter(|value| value.as_str().is_some_and(|text| !text.is_empty()))
                        .collect(),
                ),
            );
        } else {
            object.remove("image_urls");
        }
        if reference_videos
            .iter()
            .any(|value| !value.trim().is_empty())
        {
            object.insert(
                "video_urls".to_string(),
                Value::Array(
                    reference_videos
                        .iter()
                        .take(3)
                        .map(|value| Value::String(value.trim().to_string()))
                        .filter(|value| value.as_str().is_some_and(|text| !text.is_empty()))
                        .collect(),
                ),
            );
        } else {
            object.remove("video_urls");
        }
        if reference_audios
            .iter()
            .any(|value| !value.trim().is_empty())
        {
            object.insert(
                "audio_urls".to_string(),
                Value::Array(
                    reference_audios
                        .iter()
                        .take(3)
                        .map(|value| Value::String(value.trim().to_string()))
                        .filter(|value| value.as_str().is_some_and(|text| !text.is_empty()))
                        .collect(),
                ),
            );
        } else {
            object.remove("audio_urls");
        }
        if let Some(size_value) = object.get("size").cloned() {
            if size_value.as_str() == Some("auto") {
                object.insert("size".to_string(), Value::String("adaptive".to_string()));
            }
        }
        let generate_audio =
            value_as_bool(extra_params.and_then(|params| params.get("generate_audio")))
                .or_else(|| value_as_bool(extra_params.and_then(|params| params.get("audio"))))
                .unwrap_or(true);
        object.insert("generate_audio".to_string(), Value::Bool(generate_audio));
    }

    // 兜底：APIMart 视频模型的 audio 一律是布尔开关（是否生成音轨）。
    // 任何来源留下的字符串型 audio 都必须降级成 audio_url，否则服务端直接 400：
    // Invalid request format: `audio` must be a boolean (true / false) (got: string)
    if let Some(Value::String(url)) = object.get("audio").cloned() {
        let trimmed = url.trim().to_string();
        if trimmed.is_empty() {
            object.remove("audio");
        } else {
            if object.get("audio_url").is_none() {
                object.insert("audio_url".to_string(), Value::String(trimmed.clone()));
            }
            if object.get("audios").is_none() {
                object.insert(
                    "audios".to_string(),
                    Value::Array(vec![Value::String(trimmed)]),
                );
            }
            object.remove("audio");
        }
    }
    if let Some(input) = object.get_mut("input").and_then(Value::as_object_mut) {
        if let Some(Value::String(url)) = input.get("audio").cloned() {
            let trimmed = url.trim().to_string();
            if trimmed.is_empty() {
                input.remove("audio");
            } else {
                if input.get("audio_url").is_none() {
                    input.insert("audio_url".to_string(), Value::String(trimmed.clone()));
                }
                if input.get("audios").is_none() {
                    input.insert(
                        "audios".to_string(),
                        Value::Array(vec![Value::String(trimmed)]),
                    );
                }
                input.remove("audio");
            }
        }
    }

    object.remove("duration_seconds");
    object.remove("happyhorse_mode");
    object.remove("wan27_mode");
    object.remove("vidu_q3_generation_mode");

    // MAGI-2 严格白名单重建（必须放在最后，覆盖前面所有模型的兼容分支）。
    // 官方文档 Unsupported features：mode、negative_prompt、watermark:true、camera_control、
    // multi_shot/multi_prompt、element_list、video_list、voice_list、audio_setting、
    // 单数 video_url、非 1080p 的 resolution 一律 HTTP 400。
    // 官方音频参考字段是 audio_urls（复数）；audio 只是 generate_audio 的别名，两者必须一致，
    // 所以这里只发 generate_audio，不发 audio。
    if is_magi_2 {
        let prompt = object
            .get("prompt")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let duration = object
            .get("duration")
            .and_then(Value::as_i64)
            .or_else(|| {
                extra_params
                    .and_then(|params| params.get("duration_seconds").or_else(|| params.get("duration")))
                    .and_then(Value::as_i64)
            })
            .unwrap_or(5)
            .clamp(4, 30);
        let generate_audio =
            value_as_bool(extra_params.and_then(|params| params.get("generate_audio")))
                .or_else(|| value_as_bool(extra_params.and_then(|params| params.get("audio"))))
                .unwrap_or(true);
        let enhance_prompt =
            value_as_bool(extra_params.and_then(|params| params.get("enhance_prompt")));
        let seed = extra_params.and_then(|params| params.get("seed")).cloned();
        let nsfw_check =
            value_as_bool(extra_params.and_then(|params| params.get("nsfw_check")));

        let first_frame = first_non_empty_string(reference_images);
        let second_frame = reference_images
            .iter()
            .map(|value| value.trim())
            .filter(|value| !value.is_empty())
            .nth(1)
            .map(ToString::to_string);
        let reference_only_mode = video_generation_mode == "universal_reference"
            || video_generation_mode == "reference"
            || video_generation_mode == "image_reference";

        let images: Vec<Value> = reference_images
            .iter()
            .map(|value| value.trim())
            .filter(|value| !value.is_empty())
            .map(|value| Value::String(value.to_string()))
            .collect();
        let videos: Vec<Value> = reference_videos
            .iter()
            .map(|value| value.trim())
            .filter(|value| !value.is_empty())
            .map(|value| Value::String(value.to_string()))
            .collect();
        let audios: Vec<Value> = reference_audios
            .iter()
            .map(|value| value.trim())
            .filter(|value| !value.is_empty())
            .map(|value| Value::String(value.to_string()))
            .collect();

        let mut rebuilt = serde_json::Map::new();
        rebuilt.insert("model".to_string(), Value::String("magi-2".to_string()));
        rebuilt.insert("prompt".to_string(), Value::String(prompt));
        rebuilt.insert("duration".to_string(), Value::from(duration));
        rebuilt.insert(
            "aspect_ratio".to_string(),
            Value::String(if aspect_ratio.trim().is_empty() {
                "16:9".to_string()
            } else {
                aspect_ratio.trim().to_string()
            }),
        );
        // 只支持 1080p；显式写 1080p 也合法，方便用户核对
        rebuilt.insert("resolution".to_string(), Value::String("1080p".to_string()));
        rebuilt.insert("generate_audio".to_string(), Value::Bool(generate_audio));

        if reference_only_mode {
            // 参考模式：所有图片都作为参考图，显式声明 reference
            if !images.is_empty() {
                rebuilt.insert("image_urls".to_string(), Value::Array(images));
            }
            rebuilt.insert(
                "omni_reference_task_type".to_string(),
                Value::String("reference".to_string()),
            );
        } else if video_generation_mode == "first_last_frame" && second_frame.is_some() {
            let mut roles = Vec::new();
            if let Some(image) = first_frame.as_ref() {
                roles.push(serde_json::json!({ "url": image, "role": "first_frame" }));
            }
            if let Some(image) = second_frame.as_ref() {
                roles.push(serde_json::json!({ "url": image, "role": "last_frame" }));
            }
            rebuilt.insert("image_with_roles".to_string(), Value::Array(roles));
        } else if !images.is_empty() {
            rebuilt.insert("image_urls".to_string(), Value::Array(images));
        }

        // 视频参考：只支持复数 video_urls，单数 video_url 会 400
        if !videos.is_empty() {
            rebuilt.insert("video_urls".to_string(), Value::Array(videos));
        }
        // 音频参考：官方字段是 audio_urls（复数）
        if !audios.is_empty() {
            rebuilt.insert("audio_urls".to_string(), Value::Array(audios));
        }
        if let Some(enhance_prompt) = enhance_prompt {
            rebuilt.insert("enhance_prompt".to_string(), Value::Bool(enhance_prompt));
        }
        if let Some(seed) = seed {
            if let Some(number) = seed.as_i64() {
                if number >= 0 {
                    rebuilt.insert("seed".to_string(), Value::from(number));
                }
            }
        }
        if let Some(nsfw_check) = nsfw_check {
            rebuilt.insert("nsfw_check".to_string(), Value::Bool(nsfw_check));
        }

        *body = Value::Object(rebuilt);
        strip_null_fields(body);
        return;
    }

    strip_null_fields(body);
}

fn is_apimart_video_reference_model(request_model: &str) -> bool {
    let normalized_model = request_model.to_ascii_lowercase();
    normalized_model.starts_with("doubao-seedance-2.0")
        || normalized_model.starts_with("doubao-seedance-2-0")
        || normalized_model.starts_with("seedance-2.0")
        || normalized_model.starts_with("seedance-2-0")
        || normalized_model.starts_with("seedance-2.5")
        || normalized_model.starts_with("wan2.7")
        || normalized_model.starts_with("kling-v3")
        || normalized_model.starts_with("viduq3")
        || normalized_model == "minimax-h3"
        || normalized_model == "flux-3-video"
        || normalized_model == "wan3.0-video"
        || is_magi_2_model(request_model)
}

/// Magi 2（Sand AI）视频模型。请求体走严格白名单，参考素材必须是公网 HTTP(S) URL。
fn is_magi_2_model(request_model: &str) -> bool {
    let normalized_model = request_model.to_ascii_lowercase();
    normalized_model.starts_with("magi-2") || normalized_model.starts_with("magi2")
}

/// Magi 2 只接受公网 HTTP(S) URL：asset:// 私有素材和本地路径都会被 400 拒绝
/// （Invalid format for image_urls[0]. Only http/https URL or data:image base64 are supported.）
fn is_magi_2_public_media_url(value: &str) -> bool {
    let trimmed = value.trim();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    !lower.contains("localhost")
        && !lower.contains("127.0.0.1")
        && !lower.contains("0.0.0.0")
        && !lower.contains("[::1]")
}

fn apimart_seedance_reference_limits(request_model: &str) -> Option<(usize, usize, usize)> {
    let normalized_model = request_model.to_ascii_lowercase();
    if normalized_model.starts_with("doubao-seedance-2.0")
        || normalized_model.starts_with("doubao-seedance-2-0")
        || normalized_model.starts_with("seedance-2.0")
        || normalized_model.starts_with("seedance-2-0")
    {
        return Some((9, 3, 3));
    }
    if normalized_model.starts_with("seedance-2.5") {
        return Some((30, 10, 10));
    }
    if normalized_model == "minimax-h3" {
        return Some((9, 3, 3));
    }
    if normalized_model == "flux-3-video" {
        return Some((10, 1, 0));
    }
    if normalized_model == "wan3.0-video" {
        return Some((10, 5, 5));
    }
    None
}

fn unique_trimmed_media_references(references: Vec<String>, max_count: usize) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut output = Vec::new();
    for source in references {
        let trimmed = source.trim();
        if trimmed.is_empty() {
            continue;
        }
        if seen.insert(trimmed.to_string()) {
            output.push(trimmed.to_string());
        }
        if output.len() >= max_count {
            break;
        }
    }
    output
}

fn is_apimart_supported_media_url(value: &str) -> bool {
    let trimmed = value.trim();
    if trimmed.starts_with("asset://") {
        return true;
    }
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    !lower.contains("localhost")
        && !lower.contains("127.0.0.1")
        && !lower.contains("0.0.0.0")
        && !lower.contains("[::1]")
}

fn normalize_apimart_base_url(base_url: &str) -> String {
    let normalized = base_url.trim().trim_end_matches('/').to_string();
    normalized
        .strip_suffix("/v1")
        .unwrap_or(normalized.as_str())
        .to_string()
}

fn build_apimart_presign_url(base_url: &str) -> String {
    let normalized = normalize_apimart_base_url(base_url);
    if let Ok(parsed) = reqwest::Url::parse(&normalized) {
        if let Some(host) = parsed.host_str() {
            let host = host
                .to_ascii_lowercase()
                .trim_start_matches("api.")
                .to_string();
            let port = parsed
                .port()
                .map(|value| format!(":{}", value))
                .unwrap_or_default();
            return format!(
                "{}://{}{}{}",
                parsed.scheme(),
                host,
                port,
                "/api/upload/presign"
            );
        }
    }
    "https://apib.ai/api/upload/presign".to_string()
}

fn normalize_apimart_api_key(api_key: &str) -> String {
    let mut token = api_key.trim();
    loop {
        let lower = token.to_ascii_lowercase();
        if lower.starts_with("bearer ") {
            token = token[6..].trim_start();
            continue;
        }
        break;
    }
    token.trim_end_matches(',').trim().to_string()
}

fn media_extension_for_mime(mime: &str) -> &'static str {
    match mime
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/avif" => "avif",
        "image/bmp" => "bmp",
        "video/mp4" => "mp4",
        "video/quicktime" => "mov",
        "video/webm" => "webm",
        "audio/mpeg" | "audio/mp3" => "mp3",
        "audio/wav" | "audio/x-wav" => "wav",
        "audio/mp4" => "m4a",
        "audio/aac" => "aac",
        "audio/ogg" => "ogg",
        "audio/flac" => "flac",
        "audio/webm" => "webm",
        _ => "bin",
    }
}

fn find_apimart_upload_url(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => {
            let trimmed = text.trim();
            if is_apimart_supported_media_url(trimmed) {
                Some(trimmed.to_string())
            } else {
                None
            }
        }
        Value::Array(items) => items.iter().find_map(find_apimart_upload_url),
        Value::Object(object) => {
            for key in [
                "cdnUrl",
                "url",
                "asset_url",
                "assetUrl",
                "file_url",
                "fileUrl",
                "download_url",
                "downloadUrl",
            ] {
                if let Some(found) = object.get(key).and_then(find_apimart_upload_url) {
                    return Some(found);
                }
            }
            for key in ["data", "payload", "result", "response", "file", "files"] {
                if let Some(found) = object.get(key).and_then(find_apimart_upload_url) {
                    return Some(found);
                }
            }
            object.values().find_map(find_apimart_upload_url)
        }
        _ => None,
    }
}

async fn upload_apimart_official_image(
    client: &reqwest::Client,
    base_url: &str,
    api_key: &str,
    bytes: &[u8],
    mime: &str,
) -> Result<String, String> {
    upload_apimart_official_media(client, base_url, api_key, bytes, mime, "images").await
}

/// 统一上传入口：`/v1/uploads/{kind}`，kind 为 images / audios / videos。
/// 官方文档里图片、音频、视频各有一个同构端点，multipart 字段名都是 `file`。
async fn upload_apimart_official_media(
    client: &reqwest::Client,
    base_url: &str,
    api_key: &str,
    bytes: &[u8],
    mime: &str,
    kind: &str,
) -> Result<String, String> {
    let endpoint = format!(
        "{}/v1/uploads/{}",
        normalize_apimart_base_url(base_url),
        kind
    );
    let file_name = format!("reference.{}", media_extension_for_mime(mime));
    let api_key = normalize_apimart_api_key(api_key);
    if api_key.is_empty() {
        return Err("APIMart API Key 未配置，无法上传素材".to_string());
    }
    if bytes.is_empty() {
        return Err(format!("素材内容为空，无法上传到 APIMart（{}）", kind));
    }

    let normalized_mime = normalize_apimart_image_mime(bytes, mime);
    let mut attempts = vec![false];
    if normalized_mime.is_some() {
        attempts.push(true);
    }
    let mut errors = Vec::new();

    for include_part_mime in attempts {
        let (multipart_body, content_type) = build_apimart_multipart_file_body(
            bytes,
            &file_name,
            if include_part_mime {
                normalized_mime
            } else {
                None
            },
        );
        let content_length = multipart_body.len().to_string();
        let response = client
            .post(&endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Accept", "application/json")
            .header("Content-Type", content_type)
            .header("Content-Length", content_length)
            .body(multipart_body)
            .send()
            .await
            .map_err(|error| format!("official upload request failed: {}", error))?;
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        if status.is_success() {
            let value: Value = serde_json::from_str(&text)
                .map_err(|error| format!("official upload returned invalid JSON: {}", error))?;
            return find_apimart_upload_url(&value).ok_or_else(|| {
                format!(
                    "official upload returned no URL: {}",
                    compact_response_preview(&text, 500)
                )
            });
        }

        // A 402 response means the wallet is below APIMart's minimum upload
        // charge. Retrying the multipart variant cannot change the wallet state
        // and only makes the user wait longer.
        if status == reqwest::StatusCode::PAYMENT_REQUIRED || is_insufficient_credits_text(&text) {
            return Err(format!(
                "APIMart 余额不足，素材上传要求账户至少有 0.05 USD。请充值后重试。{}",
                if text.trim().is_empty() {
                    String::new()
                } else {
                    format!(" 服务端返回：{}", compact_response_preview(&text, 500))
                }
            ));
        }

        errors.push(format!(
            "official upload error {}: {}",
            status,
            compact_response_preview(&text, 500)
        ));
        if !is_apimart_multipart_compatibility_error(&text) {
            break;
        }
    }

    Err(errors.join("；"))
}

fn build_apimart_multipart_file_body(
    bytes: &[u8],
    file_name: &str,
    mime: Option<&str>,
) -> (Vec<u8>, String) {
    let boundary = format!("----HuayiCanvas{}", Uuid::new_v4().simple());
    let mut body = Vec::with_capacity(bytes.len() + 256);
    body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
    body.extend_from_slice(
        format!(
            "Content-Disposition: form-data; name=\"file\"; filename=\"{}\"\r\n",
            file_name
        )
        .as_bytes(),
    );
    if let Some(mime) = mime {
        body.extend_from_slice(format!("Content-Type: {}\r\n", mime).as_bytes());
    }
    body.extend_from_slice(b"\r\n");
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());
    (body, format!("multipart/form-data; boundary={}", boundary))
}

async fn upload_apimart_image_by_official_api(
    client: &reqwest::Client,
    base_url: &str,
    api_key: &str,
    bytes: &[u8],
    mime: &str,
) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("图片内容为空，无法上传到 APIMart".to_string());
    }
    let mut errors = Vec::new();
    let mut upload_base_urls = vec![normalize_apimart_base_url(base_url)];
    if !upload_base_urls
        .iter()
        .any(|value| value.to_ascii_lowercase().contains("api.apimart.ai"))
    {
        upload_base_urls.push("https://api.apimart.ai".to_string());
    }
    upload_base_urls.dedup();

    for upload_base_url in upload_base_urls {
        match upload_apimart_official_image(client, &upload_base_url, api_key, bytes, mime).await {
            Ok(url) => return Ok(url),
            Err(error) => {
                let insufficient_credits = is_insufficient_credits_text(&error)
                    || error.contains("余额不足");
                errors.push(format!("{} -> {}", upload_base_url, error));
                if insufficient_credits {
                    break;
                }
            }
        }
    }

    Err(format!(
        "official image upload failed: {}",
        errors.join("；")
    ))
}

async fn upload_apimart_presigned_media(
    client: &reqwest::Client,
    base_url: &str,
    api_key: &str,
    bytes: &[u8],
    mime: &str,
) -> Result<String, String> {
    let presign_url = build_apimart_presign_url(base_url);
    let extension = media_extension_for_mime(mime);
    let api_key = normalize_apimart_api_key(api_key);
    if api_key.is_empty() {
        return Err("APIMart API Key 未配置，无法上传素材".to_string());
    }
    let response = client
        .post(&presign_url)
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        )
        .json(&serde_json::json!({
            "contentType": mime,
            "fileExtension": extension,
            "permanent": false
        }))
        .send()
        .await
        .map_err(|error| format!("presign request failed: {}", error))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "presign error {}: {}",
            status,
            compact_response_preview(&text, 500)
        ));
    }
    let value: Value = serde_json::from_str(&text)
        .map_err(|error| format!("presign returned invalid JSON: {}", error))?;
    let presigned_url = value
        .get("presignedUrl")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            format!(
                "presign returned no presignedUrl: {}",
                compact_response_preview(&text, 500)
            )
        })?;
    let cdn_url = value
        .get("cdnUrl")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            format!(
                "presign returned no cdnUrl: {}",
                compact_response_preview(&text, 500)
            )
        })?;
    let upload_response = client
        .put(presigned_url)
        .header("Content-Type", mime)
        .body(bytes.to_vec())
        .send()
        .await
        .map_err(|error| format!("upload PUT failed: {}", error))?;
    if !upload_response.status().is_success() {
        let status = upload_response.status();
        let body = upload_response.text().await.unwrap_or_default();
        return Err(format!(
            "upload PUT error {}: {}",
            status,
            compact_response_preview(&body, 500)
        ));
    }
    Ok(cdn_url.to_string())
}

async fn upload_media_to_apimart(
    client: &reqwest::Client,
    base_url: &str,
    api_key: &str,
    bytes: Vec<u8>,
    mime: String,
) -> Result<String, String> {
    // 官方对图片 / 音频 / 视频各有一个同构的 multipart 上传端点：
    //   /v1/uploads/images、/v1/uploads/audios、/v1/uploads/videos
    // 以前非图片一律走 /api/upload/presign（旧版私有端点），在中转站上直接 401 Unauthorized。
    let normalized_mime = mime.to_ascii_lowercase();
    match apimart_upload_kind_for_mime(&normalized_mime) {
        Some("images") => {
            return upload_apimart_image_by_official_api(client, base_url, api_key, &bytes, &mime)
                .await;
        }
        Some(kind) => {
            return upload_apimart_official_media(client, base_url, api_key, &bytes, &mime, kind)
                .await;
        }
        None => {}
    }
    upload_apimart_presigned_media(client, base_url, api_key, &bytes, &mime).await
}

/// mime → APIMart 官方上传端点后缀（images / audios / videos）。
fn apimart_upload_kind_for_mime(mime: &str) -> Option<&'static str> {
    let normalized = mime
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    if normalized.starts_with("image/") {
        Some("images")
    } else if normalized.starts_with("audio/") {
        Some("audios")
    } else if normalized.starts_with("video/") {
        Some("videos")
    } else {
        None
    }
}

fn normalize_apimart_image_mime(bytes: &[u8], mime: &str) -> Option<&'static str> {
    sniff_image_mime(bytes).or_else(|| {
        let normalized = mime
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        match normalized.as_str() {
            "image/jpeg" | "image/jpg" => Some("image/jpeg"),
            "image/png" => Some("image/png"),
            "image/webp" => Some("image/webp"),
            "image/gif" => Some("image/gif"),
            "image/avif" => Some("image/avif"),
            _ => None,
        }
    })
}

fn is_apimart_multipart_compatibility_error(text: &str) -> bool {
    let normalized = text.to_ascii_lowercase();
    normalized.contains("missing or invalid file field")
        || normalized.contains("unexpected eof")
        || normalized.contains("multipart")
        || normalized.contains("invalid_request_error")
}

async fn upload_apimart_video_reference_media_list(
    base_url: &str,
    api_key: &str,
    request_model: &str,
    references: Vec<String>,
    label: &str,
) -> Result<Vec<String>, String> {
    if !is_apimart_video_reference_model(request_model) {
        return Ok(references);
    }
    let client = reqwest::Client::builder()
        .http1_only()
        .build()
        .map_err(|error| format!("APIMart 上传客户端初始化失败：{}", error))?;
    let mut output = Vec::with_capacity(references.len());
    for (index, source) in references.into_iter().enumerate() {
        let trimmed = source.trim();
        if trimmed.is_empty() {
            continue;
        }
        if is_apimart_supported_media_url(trimmed) {
            output.push(trimmed.to_string());
            continue;
        }
        let (bytes, mime) = read_reference_media_bytes(trimmed).await.map_err(|error| {
            format!(
                "APIMart {}上传失败：第 {} 个素材读取失败：{}",
                label,
                index + 1,
                error
            )
        })?;
        let uploaded = upload_media_to_apimart(&client, base_url, api_key, bytes, mime)
            .await
            .map_err(|error| {
                format!(
                    "APIMart {}上传失败：第 {} 个素材无法上传到 APIMart。请改用公网 http/https 地址或 APIMart asset:// 素材。{}",
                    label,
                    index + 1,
                    error
                )
            })?;
        output.push(uploaded);
    }
    Ok(output)
}

/// Magi 2 专用参考素材准备：本地路径 / asset:// 一律转成可直接提交的形式。
///
/// 策略：先尝试上传成公网 HTTP(S) URL（最稳，不占请求体）；
/// 上传失败（中转站 /v1/uploads/images 报 "failed to read file content"、401、网络不通等）
/// 则降级为 data URL base64 —— magi-2 的 image_urls 明确支持 `data:image base64`，
/// 这样即使站点上传接口坏掉也能继续出片。
async fn upload_apimart_magi_2_reference_media_list(
    base_url: &str,
    api_key: &str,
    references: Vec<String>,
    label: &str,
) -> Result<Vec<String>, String> {
    let client = reqwest::Client::builder()
        .http1_only()
        .build()
        .map_err(|error| format!("APIMart 上传客户端初始化失败：{}", error))?;
    let mut output = Vec::with_capacity(references.len());
    for (index, source) in references.into_iter().enumerate() {
        let trimmed = source.trim();
        if trimmed.is_empty() {
            continue;
        }
        if is_magi_2_public_media_url(trimmed) {
            output.push(trimmed.to_string());
            continue;
        }
        let (bytes, mime) = read_reference_media_bytes(trimmed).await.map_err(|error| {
            format!(
                "Magi 2 {}读取失败：第 {} 个素材读不出来：{}",
                label,
                index + 1,
                error
            )
        })?;
        // 图片先压到 1536px JPEG，原图几 MB 时上传更容易失败
        let (bytes, mime) = if mime.to_ascii_lowercase().starts_with("image/") {
            match compress_reference_image_for_upload(&bytes, &mime) {
                Ok(result) => result,
                Err(_) => (bytes, mime),
            }
        } else {
            (bytes, mime)
        };
        let is_image = mime.to_ascii_lowercase().starts_with("image/");
        match upload_media_to_apimart(&client, base_url, api_key, bytes.clone(), mime.clone()).await
        {
            Ok(url) => output.push(url),
            Err(upload_error) => {
                // 降级为 data URL base64。
                // 图片：magi-2 报错原文明确支持 data:image base64，这是已验证的路径。
                // 音频/视频：官方文档写"必须公网 HTTP(S)"，但同一份文档也没写图片支持 base64，
                // 实测却能过 —— 说明文档落后于实现，所以音频/视频同样尝试 base64 兜底。
                // 中转站（api.apib.ai）的 /v1/uploads/* 整体 400 failed to read file content，
                // 不兜底就完全出不了片。
                use base64::Engine;
                let (fallback_bytes, fallback_mime) = if is_image {
                    // base64 会让体积再涨 33%，图片降级前压到更小的档（≤850KB）避免请求体过大
                    match compress_reference_image_for_video(bytes.clone(), &mime) {
                        Ok(result) => result,
                        Err(_) => (bytes.clone(), mime.clone()),
                    }
                } else {
                    (bytes.clone(), mime.clone())
                };
                let encoded = base64::engine::general_purpose::STANDARD.encode(&fallback_bytes);
                info!(
                    "Magi 2 {} 第 {} 个素材上传失败，降级为 data URL base64（{}，{} KB）：{}",
                    label,
                    index + 1,
                    fallback_mime,
                    fallback_bytes.len() / 1024,
                    compact_response_preview(&upload_error, 200)
                );
                output.push(format!("data:{};base64,{}", fallback_mime, encoded));
            }
        }
    }
    Ok(output)
}

async fn upload_apimart_image_reference_media_list(
    base_url: &str,
    api_key: &str,
    references: Vec<String>,
    label: &str,
) -> Result<Vec<String>, String> {
    let client = reqwest::Client::builder()
        .http1_only()
        .build()
        .map_err(|error| format!("APIMart 上传客户端初始化失败：{}", error))?;
    let mut output = Vec::with_capacity(references.len());
    for (index, source) in references.into_iter().enumerate() {
        let trimmed = source.trim();
        if trimmed.is_empty() {
            continue;
        }
        if is_apimart_public_media_url(trimmed) {
            output.push(trimmed.to_string());
            continue;
        }
        let (bytes, mime) = read_reference_image_bytes(trimmed).await.map_err(|error| {
            format!(
                "APIMart {}上传失败：第 {} 张图片读取失败：{}",
                label,
                index + 1,
                error
            )
        })?;
        // 原图动辄几 MB / 5000px，APIMart 上传会回 "failed to read file content"；先压到 1536px JPEG 再传
        let (bytes, mime) = match compress_reference_image_for_upload(&bytes, &mime) {
            Ok(result) => result,
            Err(_) => (bytes, mime),
        };
        let uploaded = upload_media_to_apimart(&client, base_url, api_key, bytes, mime)
            .await
            .map_err(|error| {
                format!(
                    "APIMart {}上传失败：第 {} 张图片无法上传。请改用公网 http/https 图片地址。{}",
                    label,
                    index + 1,
                    error
                )
            })?;
        output.push(uploaded);
    }
    Ok(output)
}

fn is_apimart_public_media_url(value: &str) -> bool {
    let trimmed = value.trim();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    !lower.contains("localhost")
        && !lower.contains("127.0.0.1")
        && !lower.contains("0.0.0.0")
        && !lower.contains("[::1]")
}

fn keep_only_apimart_supported_reference_media(
    request_model: &str,
    references: Vec<String>,
    label: &str,
) -> Vec<String> {
    if !is_apimart_video_reference_model(request_model) {
        return references;
    }
    let mut output = Vec::with_capacity(references.len());
    for (index, source) in references.into_iter().enumerate() {
        let trimmed = source.trim();
        if trimmed.is_empty() {
            continue;
        }
        if is_apimart_supported_media_url(trimmed) {
            output.push(trimmed.to_string());
        } else {
            info!(
                "APIMart {} skipped: item {} is local/private and cannot be used without a public http/https or asset:// URL",
                label,
                index + 1
            );
        }
    }
    output
}

/// Magi 2 可接受的素材地址：公网 HTTP(S)，或任意 media 的 data URL base64。
/// 图片 base64 已实测可用；音频/视频同样兜底（官方上传接口不可用时唯一出路）。
fn is_magi_2_acceptable_media_url(value: &str) -> bool {
    let trimmed = value.trim();
    let lower = trimmed.to_ascii_lowercase();
    if (lower.starts_with("data:image/")
        || lower.starts_with("data:audio/")
        || lower.starts_with("data:video/"))
        && lower.contains(";base64,")
    {
        return true;
    }
    is_magi_2_public_media_url(trimmed)
}

/// Magi 2 上传后的最终校验：既不是公网 HTTP(S)、也不是图片 data URL 的素材直接本地报错，
/// 避免把 asset:// 或本地路径发出去再被服务端 400。
fn validate_magi_2_reference_urls(
    reference_images: &[String],
    reference_videos: &[String],
    reference_audios: &[String],
) -> Result<(), String> {
    for (label, list) in [
        ("参考图", reference_images),
        ("参考视频", reference_videos),
        ("参考音频", reference_audios),
    ] {
        if let Some((index, value)) = list
            .iter()
            .enumerate()
            .find(|(_, value)| !value.trim().is_empty() && !is_magi_2_acceptable_media_url(value))
        {
            return Err(format!(
                "Magi 2 {label}地址无效：第 {} 个素材（{}）既不是公网 http/https 地址，也不是图片 base64。Magi 2 不支持本地文件或 asset:// 私有素材。",
                index + 1,
                compact_response_preview(value, 120)
            ));
        }
    }
    Ok(())
}

fn validate_apimart_video_reference_urls(
    request_model: &str,
    reference_images: &[String],
    reference_videos: &[String],
    reference_audios: &[String],
) -> Result<(), String> {
    if !is_apimart_video_reference_model(request_model) {
        return Ok(());
    }

    if let Some((index, _)) = reference_images
        .iter()
        .enumerate()
        .find(|(_, value)| !value.trim().is_empty() && !is_apimart_supported_media_url(value))
    {
        return Err(format!(
            "APIMart {} 参考图地址无效。第 {} 张参考图需要是公网 http/https 地址，或 APIMart asset:// 私有素材地址。",
            request_model,
            index + 1
        ));
    }

    if let Some((index, _)) = reference_videos
        .iter()
        .enumerate()
        .find(|(_, value)| !value.trim().is_empty() && !is_apimart_supported_media_url(value))
    {
        return Err(format!(
            "APIMart {} 参考视频地址无效。第 {} 个参考视频需要是公网 http/https 地址，或 APIMart asset:// 私有素材地址。",
            request_model,
            index + 1
        ));
    }

    if let Some((index, _)) = reference_audios
        .iter()
        .enumerate()
        .find(|(_, value)| !value.trim().is_empty() && !is_apimart_supported_media_url(value))
    {
        return Err(format!(
            "APIMart {} 参考音频地址无效。第 {} 个参考音频需要是公网 http/https 地址，或 APIMart asset:// 私有素材地址。",
            request_model,
            index + 1
        ));
    }

    Ok(())
}

fn is_toonflow_provider(base_url: &str) -> bool {
    base_url.to_lowercase().contains("toonflow.net")
}

fn is_custom_generation_internal_extra_param(key: &str) -> bool {
    key.starts_with("custom_provider_")
        || key.starts_with("runninghub_")
        || key.starts_with("apilio_")
        || key == "custom_extra_params_json"
        || key == "mart_model_variant"
        || key == "tokenmix_text_variant"
        || key == "video_generation_mode_label"
        || matches!(
            key,
            "audio"
                | "audioUrl"
                | "audioUrls"
                | "audio_url"
                | "audios"
                | "referenceAudio"
                | "reference_audio"
                | "referenceAudios"
                | "reference_audios"
                | "video"
                | "videoUrl"
                | "videoUrls"
                | "video_url"
                | "videos"
                | "referenceVideo"
                | "reference_video"
                | "referenceVideos"
                | "reference_videos"
        )
}

fn apply_custom_generation_extra_params(
    body: &mut Value,
    extra_params: Option<&HashMap<String, Value>>,
    media_type: &str,
) {
    let Some(extra_params) = extra_params else {
        return;
    };
    let request_model = body
        .get("model")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string();
    let use_keyword_size_for_apimart_image = media_type == "image"
        && request_model.starts_with("wan2.7-image")
        && extra_params
            .get("custom_provider_base_url")
            .and_then(Value::as_str)
            .is_some_and(is_apimart_provider_base_url);

    for (key, value) in extra_params {
        if is_custom_generation_internal_extra_param(key) {
            continue;
        }
        if matches!(value, Value::Null) {
            continue;
        }
        if let Some(text) = value.as_str() {
            if text.trim().is_empty() {
                continue;
            }
        }
        if key == "video_generation_mode" {
            if media_type == "video" {
                body["mode"] = value.clone();
                body["generation_mode"] = value.clone();
            }
            continue;
        }
        if key == "duration_seconds" {
            if media_type == "video" {
                body["duration"] = value.clone();
                body["duration_seconds"] = value.clone();
            }
            continue;
        }
        if key == "batchSize" && media_type == "image" {
            body["n"] = value.clone();
        }
        // audio 在视频模型里是布尔开关（是否生成音轨）。历史上调用方会把音频 URL 塞进
        // extra_params.audio，直接透传会覆盖默认的 true，服务端报「audio 必须是布尔值」。
        // 这里兜底：视频请求里的字符串型 audio 一律降级成音频参考 URL。
        if key == "audio" && media_type == "video" {
            if let Some(url) = value.as_str().map(str::trim).filter(|item| !item.is_empty()) {
                body["audio_url"] = Value::String(url.to_string());
                if body.get("audios").is_none() {
                    body["audios"] = serde_json::json!([url]);
                }
                continue;
            }
        }
        body[key] = value.clone();
    }

    if let Some(raw_json) = extra_params
        .get("custom_extra_params_json")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(raw_json) {
            if let Some(body_object) = body.as_object_mut() {
                for (key, value) in map {
                    if !is_custom_generation_internal_extra_param(&key) {
                        body_object.insert(key, value);
                    }
                }
            }
        }
    }

    if use_keyword_size_for_apimart_image {
        if let Some(resolution) = body
            .get("resolution")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            body["size"] = Value::String(resolution.to_string());
        }
    }
}

fn build_toonflow_image_body(
    request_model: &str,
    request: &GenerateRequestDto,
    reference_images: &[String],
) -> Value {
    serde_json::json!({
        "model": request_model,
        "prompt": request.prompt,
        "images": reference_images,
        "size": normalize_custom_image_size(&request.size, &request.aspect_ratio),
        "metadata": {
            "response_format": "url",
            "watermark": false
        }
    })
}

fn build_toonflow_video_references(
    reference_images: &[String],
    reference_videos: &[String],
    reference_audios: &[String],
) -> Vec<Value> {
    let mut references = Vec::new();
    for image in reference_images {
        let trimmed = image.trim();
        if !trimmed.is_empty() {
            references.push(serde_json::json!({
                "type": "image_url",
                "image_url": trimmed,
                "url": trimmed
            }));
        }
    }
    for video in reference_videos {
        let trimmed = video.trim();
        if !trimmed.is_empty() {
            references.push(serde_json::json!({
                "type": "video_url",
                "video_url": trimmed,
                "url": trimmed
            }));
        }
    }
    for audio in reference_audios {
        let trimmed = audio.trim();
        if !trimmed.is_empty() {
            references.push(serde_json::json!({
                "type": "audio_url",
                "audio_url": trimmed,
                "url": trimmed
            }));
        }
    }
    references
}

fn build_toonflow_video_body(
    request_model: &str,
    request: &GenerateRequestDto,
    reference_images: &[String],
    reference_videos: &[String],
    reference_audios: &[String],
) -> Value {
    let duration = request
        .extra_params
        .as_ref()
        .and_then(|params| {
            params
                .get("duration_seconds")
                .or_else(|| params.get("duration"))
        })
        .and_then(Value::as_i64)
        .unwrap_or(5);
    serde_json::json!({
        "model": request_model,
        "prompt": request.prompt,
        "resolution": request.size,
        "duration": duration,
        "metadata": {
            "ratio": request.aspect_ratio,
            "generate_audio": !reference_audios.is_empty(),
            "references": build_toonflow_video_references(reference_images, reference_videos, reference_audios),
            "watermark": false
        }
    })
}

fn find_first_string_url(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.starts_with("http://")
                || trimmed.starts_with("https://")
                || trimmed.starts_with("data:")
            {
                Some(trimmed.to_string())
            } else if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
                find_first_string_url(&parsed)
            } else if let Some(start) = trimmed.find("http://").or_else(|| trimmed.find("https://"))
            {
                let tail = &trimmed[start..];
                let end = tail
                    .find(|ch: char| {
                        ch.is_whitespace() || matches!(ch, '"' | '\'' | '<' | '>' | ')' | '\\')
                    })
                    .unwrap_or(tail.len());
                let found = tail[..end].trim();
                if found.is_empty() {
                    None
                } else {
                    Some(found.to_string())
                }
            } else if let Some(start) = trimmed.find("data:image/") {
                let tail = &trimmed[start..];
                let end = tail
                    .find(|ch: char| {
                        ch.is_whitespace() || matches!(ch, '"' | '\'' | '<' | '>' | ')' | '\\')
                    })
                    .unwrap_or(tail.len());
                let found = tail[..end].trim();
                if found.is_empty() {
                    None
                } else {
                    Some(found.to_string())
                }
            } else {
                None
            }
        }
        Value::Array(items) => items.iter().find_map(find_first_string_url),
        Value::Object(object) => {
            for key in [
                "url",
                "urls",
                "image",
                "images",
                "image_url",
                "imageUrl",
                "image_urls",
                "imageUrls",
                "img_url",
                "imgUrl",
                "img_urls",
                "imgUrls",
                "media_url",
                "mediaUrl",
                "download_url",
                "downloadUrl",
                "origin_url",
                "originUrl",
                "video_url",
                "videoUrl",
                "audio_url",
                "audioUrl",
                "output_url",
                "outputUrl",
                "output",
                "result",
                "results",
                "response",
                "payload",
                "file",
            ] {
                if let Some(found) = object.get(key).and_then(find_first_string_url) {
                    return Some(found);
                }
            }
            object.values().find_map(find_first_string_url)
        }
        _ => None,
    }
}

fn data_url_from_b64_json(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.starts_with("data:image/") {
        return Some(trimmed.to_string());
    }
    use base64::Engine;
    let header = trimmed.get(..16).and_then(|s| base64::engine::general_purpose::STANDARD.decode(s).ok());
    let mime = header.as_deref().and_then(sniff_image_mime).unwrap_or("image/png");
    Some(format!("data:{};base64,{}", mime, trimmed))
}

fn find_first_image_output(value: &Value) -> Option<String> {
    match value {
        Value::String(_) => find_first_string_url(value),
        Value::Array(items) => items.iter().find_map(find_first_image_output),
        Value::Object(object) => {
            for key in [
                "url",
                "urls",
                "image",
                "images",
                "image_url",
                "imageUrl",
                "image_urls",
                "imageUrls",
                "img_url",
                "imgUrl",
                "img_urls",
                "imgUrls",
                "media_url",
                "mediaUrl",
                "download_url",
                "downloadUrl",
                "origin_url",
                "originUrl",
                "output_url",
                "outputUrl",
            ] {
                if let Some(found) = object.get(key).and_then(find_first_string_url) {
                    return Some(found);
                }
            }
            if let Some(found) = object
                .get("b64_json")
                .and_then(Value::as_str)
                .and_then(data_url_from_b64_json)
            {
                return Some(found);
            }
            for key in [
                "data", "output", "outputs", "result", "results", "response", "payload", "file",
                "files",
            ] {
                if let Some(found) = object.get(key).and_then(find_first_image_output) {
                    return Some(found);
                }
            }
            object.values().find_map(find_first_image_output)
        }
        _ => None,
    }
}

fn collect_image_outputs(value: &Value, output: &mut Vec<String>) {
    match value {
        Value::String(_) => {
            if let Some(found) = find_first_string_url(value) {
                if !output.iter().any(|item| item == &found) {
                    output.push(found);
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_image_outputs(item, output);
            }
        }
        Value::Object(object) => {
            if let Some(found) = object
                .get("b64_json")
                .and_then(Value::as_str)
                .and_then(data_url_from_b64_json)
            {
                if !output.iter().any(|item| item == &found) {
                    output.push(found);
                }
            }
            for value in object.values() {
                collect_image_outputs(value, output);
            }
        }
        _ => {}
    }
}

fn serialize_image_outputs_if_multiple(value: &Value) -> Option<String> {
    let mut outputs = Vec::new();
    collect_image_outputs(value, &mut outputs);
    if outputs.len() > 1 {
        serde_json::to_string(&outputs).ok()
    } else {
        None
    }
}

fn find_first_video_url(value: &Value) -> Option<String> {
    match value {
        Value::String(_) => find_first_string_url(value),
        Value::Array(items) => items.iter().find_map(find_first_video_url),
        Value::Object(object) => {
            for key in [
                "video_url",
                "videoUrl",
                "video",
                "videos",
                "output_url",
                "outputUrl",
                "download_url",
                "downloadUrl",
                "file_url",
                "fileUrl",
                "media_url",
                "mediaUrl",
                "url",
                "urls",
            ] {
                if let Some(found) = object.get(key).and_then(find_first_string_url) {
                    return Some(found);
                }
            }
            for key in [
                "data", "output", "outputs", "result", "results", "response", "payload", "file",
                "files",
            ] {
                if let Some(found) = object.get(key).and_then(find_first_video_url) {
                    return Some(found);
                }
            }
            object.values().find_map(find_first_video_url)
        }
        _ => None,
    }
}

fn find_apilio_gemini_image_data(value: &Value) -> Option<String> {
    match value {
        Value::Array(items) => items.iter().find_map(find_apilio_gemini_image_data),
        Value::Object(object) => {
            if let Some(inline_data) = object.get("inlineData").and_then(Value::as_object) {
                let data = inline_data.get("data").and_then(Value::as_str)?.trim();
                if !data.is_empty() {
                    let mime_type = inline_data
                        .get("mimeType")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|value| !value.is_empty())
                        .unwrap_or("image/png");
                    return Some(format!("data:{};base64,{}", mime_type, data));
                }
            }
            for key in ["candidates", "content", "parts", "data", "result", "output"] {
                if let Some(found) = object.get(key).and_then(find_apilio_gemini_image_data) {
                    return Some(found);
                }
            }
            None
        }
        _ => None,
    }
}

fn is_pending_custom_task_response(value: &Value) -> bool {
    let status = extract_provider_task_status(value).unwrap_or_default();
    matches!(
        status.as_str(),
        "pending"
            | "queued"
            | "queueing"
            | "running"
            | "processing"
            | "in_progress"
            | "submitted"
            | "created"
    ) || value
        .get("object")
        .and_then(Value::as_str)
        .is_some_and(|object| object.contains("task"))
}

fn extract_retry_after_seconds(value: &Value) -> u64 {
    value
        .get("retry_after")
        .or_else(|| value.get("retryAfter"))
        .and_then(|item| {
            item.as_u64()
                .or_else(|| item.as_f64().map(|v| v.ceil().max(1.0) as u64))
        })
        .unwrap_or(3)
        .clamp(1, 10)
}

async fn normalize_reference_images_for_custom_provider(
    reference_images: Vec<String>,
) -> Vec<String> {
    let mut normalized = Vec::with_capacity(reference_images.len());
    for source in reference_images {
        let trimmed = source.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.starts_with("data:") {
            normalized.push(trimmed.to_string());
            continue;
        }
        match read_reference_image_bytes(trimmed).await {
            Ok((bytes, mime)) => {
                use base64::Engine;
                let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
                normalized.push(format!("data:{};base64,{}", mime, encoded));
            }
            Err(_) => normalized.push(trimmed.to_string()),
        }
    }
    normalized
}

async fn normalize_reference_images_for_custom_video_provider(
    reference_images: Vec<String>,
) -> Vec<String> {
    let mut normalized = Vec::with_capacity(reference_images.len());
    for source in reference_images {
        let trimmed = source.trim();
        if trimmed.is_empty() {
            continue;
        }
        if is_public_https_url(trimmed) {
            normalized.push(trimmed.to_string());
            continue;
        }
        let bytes_result = read_reference_image_bytes(trimmed).await;
        match bytes_result {
            Ok((bytes, mime)) => {
                use base64::Engine;
                let (output_bytes, output_mime) = compress_reference_image_for_video(bytes, &mime)
                    .unwrap_or_else(|_| (Vec::new(), String::new()));
                if output_bytes.is_empty() {
                    continue;
                } else {
                    let encoded = base64::engine::general_purpose::STANDARD.encode(output_bytes);
                    normalized.push(format!("data:{};base64,{}", output_mime, encoded));
                }
            }
            Err(error) => {
                // 读不出来的素材（占位符、被删掉的本地文件）不要原样发给上游：
                // 上游会整单拒绝（Invalid format for image_urls[0]），
                // 跳过它至少还能用剩下的参考图把视频生成出来。
                info!(
                    "自定义视频供应商参考图读取失败，已跳过：{}",
                    compact_response_preview(&format!("{trimmed} -> {error}"), 200)
                );
            }
        }
    }
    normalized
}

fn is_public_https_url(value: &str) -> bool {
    value.starts_with("https://")
        && !value.starts_with("https://asset.localhost")
        && !value.contains("localhost")
        && !value.contains("127.0.0.1")
}

/// 只有 "1280x720" / "1920x1080" 这类「宽x高」写法才是真正的像素尺寸。
/// 其余（720p / 4k / 16:9 / adaptive / auto）在 New API 系网关里都会被判成
/// Invalid pixel dimensions。
fn is_pixel_dimensions_size(value: &str) -> bool {
    let normalized = value.trim().to_ascii_lowercase();
    let mut parts = normalized.split('x');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(width), Some(height), None) => {
            !width.is_empty()
                && !height.is_empty()
                && width.chars().all(|ch| ch.is_ascii_digit())
                && height.chars().all(|ch| ch.is_ascii_digit())
        }
        _ => false,
    }
}

/// 网关拒绝「请求体协议形状」时的提示语（首领AI / New API 系）。
/// 出现这些报错时说明 body 里混进了网关不认识或互相冲突的字段，
/// 可以用一份只含标准字段的干净 body 重试一次。
fn is_video_protocol_shape_error(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("invalid task protocol")
        || lower.contains("invalid pixel dimensions")
        || lower.contains("mode does not match inputs")
        || lower.contains("unsupported aspect ratio")
}

/// 网关明确说这个分辨率不支持（模型名里已固定档位时最常见）。
fn is_unsupported_resolution_error(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("unsupported resolution")
        || lower.contains("resolution not supported")
        || lower.contains("invalid resolution")
}

/// 去掉分辨率字段的视频请求体：模型名已经带档位（如 `happywan-720p`）、
/// 或网关只接受自己的默认档位时，带着 `resolution`/`size` 只会被 400 掉。
///
/// New API 系的统一视频接口（首领AI 等）只要 `size` 且必须是「宽x高」像素，
/// 所以这里把档位折成像素尺寸再发，既保住画质档位，又不再出现
/// `Unsupported resolution`。
fn build_custom_video_body_without_resolution(body: &Value) -> Option<Value> {
    let mut clean = build_clean_custom_video_body(body)?;
    let resolution = body
        .get("resolution")
        .and_then(Value::as_str)
        .or_else(|| body.get("size").and_then(Value::as_str))
        .map(|value| value.trim().to_ascii_lowercase())
        .unwrap_or_default();
    let aspect_ratio = body
        .get("aspect_ratio")
        .and_then(Value::as_str)
        .unwrap_or("16:9")
        .trim()
        .to_string();
    let pixel_size = resolution_pixel_size(&resolution, &aspect_ratio);
    if let Some(object) = clean.as_object_mut() {
        object.remove("resolution");
        object.remove("quality");
        match pixel_size {
            Some(size) => {
                object.insert("size".to_string(), Value::String(size));
            }
            None => {
                object.remove("size");
            }
        }
    }
    Some(clean)
}

/// 分辨率档位 + 宽高比 → 「宽x高」像素尺寸。未知档位返回 None（表示交给网关默认）。
fn resolution_pixel_size(resolution: &str, aspect_ratio: &str) -> Option<String> {
    let height: i64 = match resolution {
        "480p" => 480,
        "720p" => 720,
        "1080p" => 1080,
        "4k" => 2160,
        _ => return None,
    };
    let (width, height) = match aspect_ratio {
        "9:16" => (height, height * 16 / 9),
        "1:1" => (height, height),
        "4:3" => (height * 4 / 3, height),
        "3:4" => (height, height * 4 / 3),
        "21:9" => (height * 21 / 9, height),
        // 16:9 / adaptive / 未指定：按横屏 16:9 处理
        _ => (height * 16 / 9, height),
    };
    let even = |value: i64| (value + 1) / 2 * 2;
    Some(format!("{}x{}", even(width), even(height)))
}

/// 构造一份只保留标准字段的视频请求体：model / prompt / duration / resolution /
/// aspect_ratio，加上公网 HTTPS 的参考素材。用于网关拒绝「多余字段」时的降级重试。
fn build_clean_custom_video_body(body: &Value) -> Option<Value> {
    let object = body.as_object()?;
    let mut clean = serde_json::Map::new();
    // model 必须存在且非空，否则网关只会回「模型名称为空」，重试没有意义。
    let model = object.get("model")?.as_str()?.trim().to_string();
    if model.is_empty() {
        return None;
    }
    clean.insert("model".to_string(), Value::String(model));
    for key in ["prompt", "duration", "resolution", "aspect_ratio"] {
        if let Some(value) = object.get(key) {
            clean.insert(key.to_string(), value.clone());
        }
    }
    let first_public = |keys: &[&str]| -> Option<String> {
        for key in keys {
            let candidate = match object.get(*key) {
                Some(Value::String(text)) => Some(text.trim().to_string()),
                Some(Value::Array(items)) => items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::trim)
                    .find(|text| !text.is_empty())
                    .map(ToString::to_string),
                _ => None,
            };
            if let Some(url) = candidate {
                let lower = url.to_ascii_lowercase();
                if lower.starts_with("http://") || lower.starts_with("https://") {
                    return Some(url);
                }
            }
        }
        None
    };
    if let Some(url) = first_public(&["image_url", "image", "images", "reference_images"]) {
        clean.insert("image_url".to_string(), Value::String(url));
    }
    if let Some(url) = first_public(&["video_url", "video", "videos", "reference_videos"]) {
        clean.insert("video_url".to_string(), Value::String(url));
    }
    if let Some(url) = first_public(&["audio_url", "audios", "reference_audios"]) {
        clean.insert("audio_url".to_string(), Value::String(url));
    }
    Some(Value::Object(clean))
}

/// "720p / 1080p / 4k" 这类是分辨率档位，不是像素尺寸（1280x720）。
/// New API 风格的网关把 `size` 当像素尺寸解析，收到 "720p" 会 400：Invalid pixel dimensions。
fn is_resolution_alias_size(value: &str) -> bool {
    let normalized = value.trim().to_ascii_lowercase();
    if normalized.is_empty() {
        return false;
    }
    if matches!(normalized.as_str(), "2k" | "4k" | "8k") {
        return true;
    }
    normalized
        .strip_suffix('p')
        .map(|digits| !digits.is_empty() && digits.chars().all(|ch| ch.is_ascii_digit()))
        .unwrap_or(false)
}

/// 网关拒绝本地素材时的提示语（首领AI / New API 系）：
/// Public HTTPS reference URL required / A publicly accessible HTTP(S) reference URL is required.
fn requires_public_reference_url(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("public https reference url required")
        || lower.contains("publicly accessible http(s) reference url is required")
        || lower.contains("publicly accessible https reference url is required")
        || (lower.contains("reference url") && lower.contains("required"))
}

/// 去掉请求体里所有参考素材字段（含 input 里的副本），用于网关拒绝本地素材时的降级重试。
/// 返回是否真的删掉了内容，避免无意义的重复请求。
fn strip_reference_media_from_body(body: &mut Value) -> bool {
    const MEDIA_KEYS: [&str; 14] = [
        "image",
        "image_url",
        "images",
        "reference_images",
        "video",
        "video_url",
        "videos",
        "reference_videos",
        "audio_url",
        "reference_audio",
        "reference_voice",
        "voice_url",
        "audios",
        "reference_audios",
    ];
    let mut changed = false;
    if let Some(object) = body.as_object_mut() {
        for key in MEDIA_KEYS {
            if object.remove(key).is_some() {
                changed = true;
            }
        }
        if let Some(input) = object.get_mut("input").and_then(Value::as_object_mut) {
            for key in MEDIA_KEYS {
                if input.remove(key).is_some() {
                    changed = true;
                }
            }
            if input.remove("media").is_some() {
                changed = true;
            }
        }
    }
    changed
}

/// APIMart 等聚合服务的上传接口对超大原图不友好（会报 failed to read file content）。
/// 上传参考图前统一压到最长边 1536、JPEG，既够生成用，也避免几 MB 的 PNG 卡在上传。
fn compress_reference_image_for_upload(
    bytes: &[u8],
    _mime: &str,
) -> Result<(Vec<u8>, String), String> {
    const MAX_EDGE: u32 = 1536;
    const TARGET_BYTES: usize = 1100 * 1024;
    let image = image::load_from_memory(bytes)
        .map_err(|error| format!("Failed to decode reference image: {}", error))?;
    let resized = resize_reference_image_to_max_edge(&image, MAX_EDGE);
    let mut last: Option<(Vec<u8>, String)> = None;
    for quality in [88u8, 82, 76, 70, 64] {
        let encoded = encode_jpeg_reference(resized.clone(), quality)?;
        if encoded.0.len() <= TARGET_BYTES {
            return Ok(encoded);
        }
        last = Some(encoded);
    }
    if let Some(result) = last {
        return Ok(result);
    }
    Err("Failed to compress reference image".to_string())
}

fn compress_reference_image_for_video(
    bytes: Vec<u8>,
    _mime: &str,
) -> Result<(Vec<u8>, String), String> {
    const TARGET_BYTES: usize = 850 * 1024;
    const MAX_EDGE_STEPS: [u32; 4] = [1024, 896, 768, 640];
    const QUALITY_STEPS: [u8; 5] = [78, 72, 66, 60, 54];
    let image = image::load_from_memory(&bytes).map_err(|error| {
        format!(
            "Failed to decode reference image for compression: {}",
            error
        )
    })?;
    for max_edge in MAX_EDGE_STEPS {
        let resized = resize_reference_image_to_max_edge(&image, max_edge);
        let mut last_result: Option<(Vec<u8>, String)> = None;
        for quality in QUALITY_STEPS {
            let encoded = encode_jpeg_reference(resized.clone(), quality)?;
            if encoded.0.len() <= TARGET_BYTES {
                return Ok(encoded);
            }
            last_result = Some(encoded);
        }
        if max_edge == *MAX_EDGE_STEPS.last().unwrap_or(&640) {
            if let Some(result) = last_result {
                return Ok(result);
            }
        }
    }
    Err("Failed to compress reference image".to_string())
}

fn resize_reference_image_to_max_edge(image: &DynamicImage, max_edge_limit: u32) -> DynamicImage {
    let (width, height) = image.dimensions();
    let max_edge = width.max(height).max(1);
    if max_edge <= max_edge_limit {
        return image.clone();
    }
    let next_width = ((width as u64 * max_edge_limit as u64) / max_edge as u64).max(1) as u32;
    let next_height = ((height as u64 * max_edge_limit as u64) / max_edge as u64).max(1) as u32;
    image.resize(
        next_width,
        next_height,
        image::imageops::FilterType::Triangle,
    )
}

fn encode_jpeg_reference(image: DynamicImage, quality: u8) -> Result<(Vec<u8>, String), String> {
    let rgb = image.to_rgb8();
    let mut output = Cursor::new(Vec::new());
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut output, quality);
    encoder
        .encode_image(&rgb)
        .map_err(|error| format!("Failed to encode compressed reference image: {}", error))?;
    Ok((output.into_inner(), "image/jpeg".to_string()))
}

fn should_poll_custom_image_task(extra_params: Option<&HashMap<String, Value>>) -> bool {
    extra_params
        .and_then(|params| params.get("custom_provider_async_poll"))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

fn extract_provider_task_status(value: &Value) -> Option<String> {
    match value {
        Value::String(_) => None,
        Value::Array(items) => items.iter().find_map(extract_provider_task_status),
        Value::Object(object) => {
            for key in ["status", "state"] {
                if let Some(text) = object.get(key).and_then(Value::as_str) {
                    let trimmed = text.trim();
                    if !trimmed.is_empty() {
                        return Some(trimmed.to_ascii_lowercase());
                    }
                }
            }
            object
                .get("data")
                .or_else(|| object.get("result"))
                .or_else(|| object.get("task"))
                .and_then(extract_provider_task_status)
                .or_else(|| object.values().find_map(extract_provider_task_status))
        }
        _ => None,
    }
}

fn extract_provider_task_error(value: &Value) -> Option<String> {
    for key in [
        "message",
        "error",
        "error_message",
        "fail_reason",
        "failure_reason",
        "reason",
    ] {
        if let Some(found) = value.get(key) {
            if let Some(text) = found
                .as_str()
                .map(str::trim)
                .filter(|item| !item.is_empty())
            {
                return Some(text.to_string());
            }
            if found.is_object() || found.is_array() {
                if let Some(nested) = extract_provider_task_error(found) {
                    return Some(nested);
                }
            }
        }
    }

    None
}

async fn poll_custom_image_task(
    base_url: &str,
    api_key: &str,
    task_id: &str,
    provider_label: &str,
) -> Result<String, String> {
    let endpoints = [
        format!("{}/tasks/{}?language=zh", base_url, task_id),
        format!("{}/tasks/{}", base_url, task_id),
        format!("{}/images/generations/{}", base_url, task_id),
    ];
    let client = crate::ai::build_http_client();
    let attempts = 120;
    for _ in 0..attempts {
        let mut last_poll_error: Option<String> = None;
        for endpoint in &endpoints {
            let response = client
                .get(endpoint)
                .header("Authorization", format!("Bearer {}", api_key))
                .send()
                .await
                .map_err(|error| error.to_string())?;

            if !response.status().is_success() {
                let status = response.status();
                let error_text = response.text().await.unwrap_or_default();
                if status.as_u16() == 404 || status.as_u16() == 405 {
                    last_poll_error = Some(format!(
                        "Custom provider task poll error {}: {}",
                        status,
                        compact_response_preview(&error_text, 800)
                    ));
                    continue;
                }
                if let Some(provider_error) =
                    find_provider_error_message_from_text(&error_text, provider_label)
                {
                    return Err(provider_error);
                }
                return Err(format!(
                    "Custom provider task poll error {}: {}",
                    status,
                    compact_response_preview(&error_text, 800)
                ));
            }

            let response_text = response.text().await.unwrap_or_default();
            let value = parse_provider_json_response(
                &response_text,
                &format!("Custom provider task poll {}", endpoint),
            )?;

            if let Some(urls) = serialize_image_outputs_if_multiple(&value) {
                return Ok(urls);
            }
            if let Some(url) = find_first_image_output(&value) {
                return Ok(url);
            }

            if let Some(provider_error) = find_provider_error_message(&value, 0, provider_label) {
                return Err(provider_error);
            }

            let status = extract_provider_task_status(&value).unwrap_or_default();
            if matches!(
                status.as_str(),
                "failed" | "failure" | "error" | "cancelled" | "canceled"
            ) {
                return Err(extract_provider_task_error(&value)
                    .unwrap_or_else(|| format!("图像任务失败：{}", value)));
            }

            if matches!(
                status.as_str(),
                "completed" | "succeeded" | "success" | "done"
            ) {
                return Err(format!("图像任务已完成，但没有返回图片链接：{}", value));
            }

            tokio::time::sleep(Duration::from_secs(extract_retry_after_seconds(&value))).await;
            last_poll_error = None;
            break;
        }
        if let Some(error) = last_poll_error {
            return Err(error);
        }
    }

    Err(format!(
        "图像任务超时，请稍后到 APIMart 后台查看任务：{}",
        task_id
    ))
}

fn is_failed_custom_task_status(status: &str) -> bool {
    matches!(
        status,
        "failed" | "failure" | "error" | "cancelled" | "canceled" | "rejected"
    )
}

fn is_succeeded_custom_task_status(status: &str) -> bool {
    matches!(
        status,
        "completed" | "succeeded" | "success" | "done" | "finished"
    )
}

fn is_pending_custom_task_status(status: &str) -> bool {
    matches!(
        status,
        "pending"
            | "queued"
            | "queueing"
            | "running"
            | "processing"
            | "in_progress"
            | "submitted"
            | "created"
    )
}

fn build_custom_video_poll_endpoints(
    base_url: &str,
    create_endpoint: &str,
    task_id: &str,
) -> Vec<String> {
    let root = base_url.trim().trim_end_matches('/');
    let create_path = create_endpoint
        .strip_prefix(root)
        .unwrap_or(create_endpoint)
        .trim();
    let normalized_create_path = if create_path.starts_with('/') {
        create_path.to_string()
    } else {
        format!("/{}", create_path)
    };
    let task = task_id.trim();
    // Prefer the endpoint paired with task creation and the canonical video
    // result endpoints. Some providers expose a generic `/tasks` endpoint
    // whose progress can lag behind the video endpoint, so it must not mask a
    // completed result returned by a later candidate.
    let create_prefix = format!(
        "{}{}{}",
        root,
        normalized_create_path,
        if normalized_create_path.ends_with('/') {
            ""
        } else {
            "/"
        }
    );
    let candidates = [
        format!("{}/video/generations/{}", root, task),
        format!("{}{}", create_prefix, task),
        format!("{}/videos/generations/{}", root, task),
        format!("{}/tasks/{}", root, task),
        format!("{}/tasks/{}?language=zh", root, task),
        format!("{}/videos/{}", root, task),
    ];

    let mut endpoints = Vec::new();
    for endpoint in candidates {
        if !endpoints.iter().any(|item| item == &endpoint) {
            endpoints.push(endpoint);
        }
    }
    endpoints
}

/// OpenAI Video API 风格的网关（首领AI / New API 系）任务完成后，
/// `GET /v1/videos/{id}` 只返回 `status: completed`，JSON 里没有任何 URL，
/// 真正的视频在 `GET /v1/videos/{id}/content`（二进制）。
/// 以前这里只会一直空转轮询直到超时，用户看到的就是「扣费了但视频没生成出来」。
/// 现在把二进制落盘到 AppData（asset 协议 scope 内），返回本地路径给前端播放。
fn custom_video_cache_dir() -> Option<std::path::PathBuf> {
    let appdata = std::env::var("APPDATA").ok()?;
    if appdata.trim().is_empty() {
        return None;
    }
    Some(
        std::path::PathBuf::from(appdata)
            .join("com.huayi.canvas")
            .join("videos"),
    )
}

async fn try_download_custom_video_content(
    client: &reqwest::Client,
    endpoint: &str,
    api_key: &str,
    task_id: &str,
) -> Option<String> {
    let content_endpoint = format!("{}/content", endpoint.trim_end_matches('/'));
    let response = client
        .get(&content_endpoint)
        .header("Authorization", format!("Bearer {}", api_key))
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    // JSON 说明这个端点只是又给了一份任务信息，交给常规轮询处理。
    if content_type.contains("json") {
        return None;
    }
    let bytes = response.bytes().await.ok()?;
    if bytes.len() < 1024 {
        return None;
    }
    let dir = custom_video_cache_dir()?;
    std::fs::create_dir_all(&dir).ok()?;
    let safe_id: String = task_id
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' { ch } else { '_' })
        .collect();
    let file = dir.join(format!("{}.mp4", safe_id));
    std::fs::write(&file, &bytes).ok()?;
    Some(file.to_string_lossy().to_string())
}

async fn poll_custom_video_task(
    base_url: &str,
    create_endpoint: &str,
    api_key: &str,
    task_id: &str,
    provider_label: &str,
) -> Result<String, String> {
    let endpoints = build_custom_video_poll_endpoints(base_url, create_endpoint, task_id);
    let client = crate::ai::build_http_client();
    // Video providers can take substantially longer than their initial ETA
    // under load. Keep polling for roughly an hour instead of turning a valid
    // background task into a failed canvas node after only several minutes.
    let attempts = 1200;
    let mut last_value: Option<Value> = None;
    let mut last_error: Option<String> = None;

    let mut failures = 0;
    'poll: for _ in 0..attempts {
        let mut should_wait = false;
        let mut completed_without_url = false;
        for endpoint in &endpoints {
            let response = client
                .get(endpoint)
                .header("Accept", "application/json")
                .header("Authorization", format!("Bearer {}", api_key))
                .send()
                .await;

            let response = match response {
                Ok(response) => response,
                Err(error) => {
                    last_error = Some(format!("{} -> {}", endpoint, error));
                    continue;
                }
            };

            let status = response.status();
            if huayi_video::transient(status.as_u16()) {
                failures += 1;
                let after = response.headers().get("retry-after")
                    .and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).unwrap_or_default();
                tokio::time::sleep(Duration::from_secs(huayi_video::delay(failures, after))).await;
                continue 'poll;
            }
            let response_text = response.text().await.unwrap_or_default();
            if !status.is_success() {
                if status.as_u16() == 404 || status.as_u16() == 405 {
                    last_error = Some(format!(
                        "{} -> {} {}",
                        endpoint,
                        status,
                        compact_response_preview(&response_text, 500)
                    ));
                    continue;
                }
                if let Some(provider_error) =
                    find_provider_error_message_from_text(&response_text, provider_label)
                {
                    return Err(provider_error);
                }
                return Err(format!(
                    "{} 视频任务查询失败 {}: {}",
                    provider_label,
                    status,
                    compact_response_preview(&response_text, 800)
                ));
            }

            let Ok(value) = parse_provider_json_response(
                &response_text,
                &format!("Custom provider video task poll {}", endpoint),
            ) else {
                failures += 1;
                tokio::time::sleep(Duration::from_secs(huayi_video::delay(failures, 0))).await;
                continue 'poll;
            };
            failures = 0;
            last_error = None;
            last_value = Some(value.clone());

            if let Some(url) = find_first_video_url(&value) {
                return Ok(url);
            }
            // 任务已完成但 JSON 里没有 URL：OpenAI Video 风格的网关把成片放在
            // `{任务地址}/content`（二进制），必须主动去取，否则永远拿不到视频。
            let task_status_for_content = extract_provider_task_status(&value).unwrap_or_default();
            if is_succeeded_custom_task_status(task_status_for_content.as_str()) {
                if let Some(local_path) =
                    try_download_custom_video_content(&client, endpoint, api_key, task_id).await
                {
                    info!(
                        "视频任务 {} 已完成但接口未返回 URL，已从 {}/content 下载到本地：{}",
                        task_id, endpoint, local_path
                    );
                    return Ok(local_path);
                }
            }
            if let Some(provider_error) = find_provider_error_message(&value, 0, provider_label) {
                return Err(provider_error);
            }

            let task_status = extract_provider_task_status(&value).unwrap_or_default();
            if is_failed_custom_task_status(task_status.as_str()) {
                return Err(extract_provider_task_error(&value)
                    .unwrap_or_else(|| format!("{} 视频任务失败：{}", provider_label, value)));
            }
            if is_succeeded_custom_task_status(task_status.as_str()) {
                // A provider can mark the generic task record completed before
                // its video/download endpoint publishes the final URL. Check
                // all endpoint variants and keep polling during that short
                // consistency window instead of reporting a false failure.
                completed_without_url = true;
                continue;
            }

            if task_status.is_empty() || is_pending_custom_task_status(task_status.as_str()) {
                should_wait = true;
                break;
            }
        }

        if completed_without_url {
            should_wait = true;
        }
        let retry_after = last_value
            .as_ref()
            .map(extract_retry_after_seconds)
            .unwrap_or(if should_wait { 3 } else { 5 });
        tokio::time::sleep(Duration::from_secs(retry_after)).await;
    }

    Err(format!(
        "{} 视频任务长时间未返回可用视频地址（任务ID：{}）。任务可能仍在供应商后台处理中，请不要重复提交。{}{}",
        provider_label,
        task_id,
        last_error
            .map(|item| format!("最后错误：{}。", item))
            .unwrap_or_default(),
        last_value
            .map(|item| format!("最后返回：{}", item))
            .unwrap_or_default()
    ))
}

async fn poll_apilio_task(
    base_url: &str,
    api_key: &str,
    task_id: &str,
    kind: &str,
    provider_label: &str,
) -> Result<String, String> {
    let endpoint = match kind {
        "video" => format!("{}/v1/videos/{}", base_url, urlencoding::encode(task_id)),
        "lyrics" => format!("{}/suno/lyrics/{}", base_url, urlencoding::encode(task_id)),
        _ => format!("{}/suno/fetch/{}", base_url, urlencoding::encode(task_id)),
    };
    let client = crate::ai::build_http_client();
    let mut last_value: Option<Value> = None;
    for _ in 0..180 {
        let response = client
            .get(&endpoint)
            .header("Accept", "application/json")
            .header("Authorization", format!("Bearer {}", api_key))
            .send()
            .await
            .map_err(|error| error.to_string())?;
        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            if let Some(provider_error) =
                find_provider_error_message_from_text(&error_text, provider_label)
            {
                return Err(provider_error);
            }
            return Err(format!(
                "{} 任务查询失败 {}: {}",
                provider_label,
                status,
                compact_response_preview(&error_text, 800)
            ));
        }
        let response_text = response.text().await.unwrap_or_default();
        let value = parse_provider_json_response(
            &response_text,
            &format!("{} task poll {}", provider_label, endpoint),
        )?;
        last_value = Some(value.clone());
        if kind == "lyrics" {
            if let Some(lyrics) = find_first_text_in_value(&value) {
                return Ok(lyrics);
            }
        } else if let Some(url) = find_first_string_url(&value) {
            return Ok(url);
        }
        if let Some(provider_error) = find_provider_error_message(&value, 0, provider_label) {
            return Err(provider_error);
        }
        let status = extract_provider_task_status(&value).unwrap_or_default();
        if is_failed_custom_task_status(&status) {
            return Err(extract_provider_task_error(&value)
                .unwrap_or_else(|| format!("{} 任务失败：{}", provider_label, value)));
        }
        if !status.is_empty() && !is_pending_custom_task_status(&status) {
            break;
        }
        tokio::time::sleep(Duration::from_secs(3)).await;
    }
    Err(format!(
        "{} 任务未返回可用结果（任务ID：{}）：{}",
        provider_label,
        task_id,
        last_value
            .map(|value| value.to_string())
            .unwrap_or_default()
    ))
}

async fn generate_apilio_suno(
    base_url: String,
    api_key: &str,
    prompt: String,
    interface_template: &str,
    extra_params: Option<&HashMap<String, Value>>,
    provider_label: String,
) -> Result<String, String> {
    let is_lyrics = interface_template == "apilio-suno-lyrics";
    let endpoint = if is_lyrics {
        format!("{}/suno/submit/lyrics", base_url)
    } else {
        format!("{}/suno/submit/music", base_url)
    };
    let body = if is_lyrics {
        serde_json::json!({ "prompt": prompt })
    } else {
        let task = string_extra_param(extra_params, "task");
        serde_json::json!({
            "prompt": prompt,
            "mv": string_extra_param(extra_params, "mv"),
            "title": string_extra_param(extra_params, "title"),
            "tags": string_extra_param(extra_params, "tags"),
            "continue_at": number_extra_param(extra_params, "continue_at").unwrap_or(0),
            "continue_clip_id": string_extra_param(extra_params, "continue_clip_id"),
            "task": if task.is_empty() { "generate".to_string() } else { task },
            "make_instrumental": extra_params
                .and_then(|params| params.get("make_instrumental"))
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
    };
    let response = crate::ai::build_http_client()
        .post(&endpoint)
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_default();
        if let Some(provider_error) =
            find_provider_error_message_from_text(&error_text, &provider_label)
        {
            return Err(provider_error);
        }
        return Err(format!(
            "{} Suno 请求失败 {}: {}",
            provider_label,
            status,
            compact_response_preview(&error_text, 800)
        ));
    }
    let response_text = response.text().await.unwrap_or_default();
    let value = parse_provider_json_response(
        &response_text,
        &format!("{} Suno {}", provider_label, endpoint),
    )?;
    if is_lyrics {
        if let Some(lyrics) = find_first_text_in_value(&value) {
            return Ok(lyrics);
        }
    } else if let Some(url) = find_first_string_url(&value) {
        return Ok(url);
    }
    if let Some(task_id) = find_task_id(&value) {
        return poll_apilio_task(
            base_url.as_str(),
            api_key,
            task_id.as_str(),
            if is_lyrics { "lyrics" } else { "music" },
            provider_label.as_str(),
        )
        .await;
    }
    Err(format!("{} Suno 未返回任务 ID：{}", provider_label, value))
}

async fn poll_ark_video_task(
    base_url: &str,
    api_key: &str,
    task_id: &str,
    provider_label: &str,
) -> Result<String, String> {
    let endpoint = format!("{}/contents/generations/tasks/{}", base_url, task_id);
    let client = crate::ai::build_http_client();
    let attempts = 160;
    for _ in 0..attempts {
        let response = client
            .get(&endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .send()
            .await
            .map_err(|error| error.to_string())?;

        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            if let Some(provider_error) =
                find_provider_error_message_from_text(&error_text, provider_label)
            {
                return Err(provider_error);
            }
            return Err(format!(
                "Ark video task poll error {}: {}",
                status,
                compact_response_preview(&error_text, 800)
            ));
        }

        let response_text = response.text().await.unwrap_or_default();
        let value = parse_provider_json_response(
            &response_text,
            &format!("Ark video task poll {}", endpoint),
        )?;

        if let Some(provider_error) = find_provider_error_message(&value, 0, provider_label) {
            return Err(provider_error);
        }

        let status = extract_provider_task_status(&value).unwrap_or_default();
        if matches!(
            status.as_str(),
            "failed" | "failure" | "error" | "cancelled" | "canceled"
        ) {
            return Err(extract_provider_task_error(&value)
                .unwrap_or_else(|| format!("Ark video task failed: {}", value)));
        }

        if matches!(
            status.as_str(),
            "completed" | "succeeded" | "success" | "done"
        ) {
            if let Some(url) = find_first_string_url(&value) {
                return Ok(url);
            }
            return Err(format!(
                "Ark video task completed but no video URL was returned: {}",
                value
            ));
        }

        tokio::time::sleep(Duration::from_secs(3)).await;
    }

    Err(format!("Ark video task timed out: {}", task_id))
}

async fn generate_ark_video_task(
    base_url: String,
    api_key: &str,
    model: &str,
    prompt: String,
    size: String,
    aspect_ratio: String,
    reference_images: Vec<String>,
    reference_videos: Vec<String>,
    reference_audios: Vec<String>,
    extra_params: Option<&HashMap<String, Value>>,
    provider_label: String,
) -> Result<String, String> {
    let endpoint = format!("{}/contents/generations/tasks", base_url);
    let client = crate::ai::build_http_client();
    let mut body = serde_json::json!({
        "model": model,
        "prompt": prompt,
        "content": [
            { "type": "text", "text": prompt }
        ],
        "resolution": size,
        "ratio": aspect_ratio,
        "duration": extra_params
            .and_then(|params| params.get("duration_seconds").or_else(|| params.get("duration")))
            .and_then(Value::as_i64)
            .unwrap_or(5)
    });

    let images: Vec<String> = reference_images
        .iter()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
        .collect();
    let videos: Vec<String> = reference_videos
        .iter()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
        .collect();
    let audios: Vec<String> = reference_audios
        .iter()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
        .collect();

    if !images.is_empty() {
        body["image"] = serde_json::json!(images.first());
        body["image_url"] = serde_json::json!(images.first());
        body["images"] = serde_json::json!(images);
        body["reference_images"] = serde_json::json!(images);
    }
    if !videos.is_empty() {
        body["video"] = serde_json::json!(videos.first());
        body["video_url"] = serde_json::json!(videos.first());
        body["videos"] = serde_json::json!(videos);
        body["reference_videos"] = serde_json::json!(videos);
    }
    if !audios.is_empty() {
        // 同 APIMart：audio 是布尔开关，不能传 URL，否则服务端 400「audio 必须是布尔值」。
        body["audio_url"] = serde_json::json!(audios.first());
        body["audios"] = serde_json::json!(audios);
        body["reference_audios"] = serde_json::json!(audios);
    }

    apply_custom_generation_extra_params(&mut body, extra_params, "video");

    let response = client
        .post(&endpoint)
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|error| error.to_string())?;

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_default();
        if let Some(provider_error) =
            find_provider_error_message_from_text(&error_text, &provider_label)
        {
            return Err(provider_error);
        }
        return Err(format!(
            "Ark video API error {}: {}",
            status,
            compact_response_preview(&error_text, 800)
        ));
    }

    let response_text = response.text().await.unwrap_or_default();
    let value =
        parse_provider_json_response(&response_text, &format!("Ark video API {}", endpoint))?;
    if let Some(url) = find_first_image_output(&value) {
        return Ok(url);
    }
    if let Some(provider_error) = find_provider_error_message(&value, 0, &provider_label) {
        return Err(provider_error);
    }
    if let Some(task_id) = find_task_id(&value) {
        return poll_ark_video_task(&base_url, api_key, &task_id, &provider_label).await;
    }

    Err(format!("No Ark video task id in response: {}", value))
}

fn provider_credit_error_message(provider_label: &str) -> String {
    format!(
        "{} 账户余额不足，无法提交生成任务。请先到该供应商的控制台充值，或切换其他供应商/模型后重试。",
        provider_label
    )
}

fn resolve_provider_error_label(request: &GenerateRequestDto, base_url: Option<&str>) -> String {
    if let Some(label) = request
        .extra_params
        .as_ref()
        .and_then(|params| {
            params
                .get("custom_provider_display_name")
                .or_else(|| params.get("custom_provider_name"))
                .or_else(|| params.get("provider_name"))
        })
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return label.to_string();
    }

    let provider_id = request
        .model
        .split('/')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match provider_id.as_str() {
        "mart" | "huiqu" => return "APIMart".to_string(),
        "grsai" => return "Grsai".to_string(),
        "tokenmix" => return "TokenMix".to_string(),
        "apilio" => return "Apilio AI".to_string(),
        "wawazz" => return "WAWA ZZ API".to_string(),
        "runapi" => return "RUN".to_string(),
        "deepseek" => return "DeepSeek".to_string(),
        "runninghub" | "runninghub-model" => return "RunningHub".to_string(),
        _ => {}
    }

    let normalized_base_url = base_url.unwrap_or_default().to_ascii_lowercase();
    if is_apimart_provider_base_url(&normalized_base_url) {
        "APIMart".to_string()
    } else if normalized_base_url.contains("grsai") {
        "Grsai".to_string()
    } else if normalized_base_url.contains("tokenmix") {
        "TokenMix".to_string()
    } else if normalized_base_url.contains("api.apilio.ai") {
        "Apilio AI".to_string()
    } else if normalized_base_url.contains("runapi") {
        "RUN".to_string()
    } else if normalized_base_url.contains("deepseek") {
        "DeepSeek".to_string()
    } else if normalized_base_url.contains("wawazz") {
        "WAWA ZZ API".to_string()
    } else {
        "供应商".to_string()
    }
}

fn is_insufficient_credits_text(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.contains("insufficient credits")
        || lower.contains("insufficient balance")
        // APIMart / Sand AI 实际返回："Insufficient account balance. Please top up and try again."
        || lower.contains("insufficient account balance")
        || lower.contains("insufficient_user_quota")
        || lower.contains("payment_required")
        || lower.contains("please top up")
        || lower.contains("not enough credits")
        || lower.contains("not enough balance")
        || text.contains("余额不足")
        || text.contains("积分不足")
        || text.contains("点数不足")
        || text.contains("额度不足")
        || text.contains("可用余额不足")
        || text.contains("账户余额不足")
}

fn provider_safety_error_message(provider_label: &str) -> String {
    format!(
        "{} 内容安全审核未通过：提示词或参考图可能包含敏感/禁用内容。请弱化暴力、黑帮、刀具、压迫、血腥、恐吓等描述，或更换参考图后重试。",
        provider_label
    )
}

fn is_safety_moderation_text(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("prohibited words")
        || lower.contains("prohibited images")
        || lower.contains("flagged as containing")
        || lower.contains("content policy")
        || lower.contains("safety")
        || lower.contains("moderation")
        || text.contains("敏感")
        || text.contains("禁用")
        || text.contains("违规")
        || text.contains("安全审核")
}

fn find_provider_error_message(
    value: &Value,
    depth: usize,
    provider_label: &str,
) -> Option<String> {
    if depth > 8 {
        return None;
    }
    match value {
        Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                return None;
            }
            if is_insufficient_credits_text(trimmed) {
                return Some(provider_credit_error_message(provider_label));
            }
            if is_safety_moderation_text(trimmed) {
                return Some(provider_safety_error_message(provider_label));
            }
            if (trimmed.starts_with('{') && trimmed.ends_with('}'))
                || (trimmed.starts_with('[') && trimmed.ends_with(']'))
            {
                if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
                    return find_provider_error_message(&parsed, depth + 1, provider_label);
                }
            }
            None
        }
        Value::Array(items) => items
            .iter()
            .find_map(|item| find_provider_error_message(item, depth + 1, provider_label)),
        Value::Object(object) => {
            let mut direct_messages: Vec<String> = Vec::new();
            for key in [
                "msg",
                "message",
                "error",
                "detail",
                "reason",
                "failure_reason",
                "error_message",
            ] {
                if let Some(item) = object.get(key) {
                    match item {
                        Value::String(text) => {
                            let trimmed = text.trim();
                            if !trimmed.is_empty() {
                                direct_messages.push(trimmed.to_string());
                                if is_insufficient_credits_text(trimmed) {
                                    return Some(provider_credit_error_message(provider_label));
                                }
                                if is_safety_moderation_text(trimmed) {
                                    return Some(provider_safety_error_message(provider_label));
                                }
                                if let Some(found) =
                                    find_provider_error_message(item, depth + 1, provider_label)
                                {
                                    return Some(found);
                                }
                            }
                        }
                        Value::Object(_) | Value::Array(_) => {
                            if let Some(found) =
                                find_provider_error_message(item, depth + 1, provider_label)
                            {
                                return Some(found);
                            }
                        }
                        _ => {}
                    }
                }
            }
            for item in object.values() {
                if let Some(found) = find_provider_error_message(item, depth + 1, provider_label) {
                    return Some(found);
                }
            }
            let code_error = object
                .get("code")
                .and_then(Value::as_i64)
                .map(|code| code != 0)
                .unwrap_or(false);
            let status_error = object
                .get("status")
                .and_then(Value::as_str)
                .map(|status| matches!(status.to_ascii_lowercase().as_str(), "failed" | "error"))
                .unwrap_or(false);
            if code_error || status_error {
                if let Some(message) = direct_messages
                    .into_iter()
                    .find(|message| !message.trim().is_empty())
                {
                    return Some(format!("供应商返回错误：{}", message));
                }
            }
            None
        }
        _ => None,
    }
}

fn find_provider_error_message_from_text(text: &str, provider_label: &str) -> Option<String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    if is_insufficient_credits_text(trimmed) {
        return Some(provider_credit_error_message(provider_label));
    }
    if is_safety_moderation_text(trimmed) {
        return Some(provider_safety_error_message(provider_label));
    }
    serde_json::from_str::<Value>(trimmed)
        .ok()
        .and_then(|value| find_provider_error_message(&value, 0, provider_label))
}

fn find_task_id(value: &Value) -> Option<String> {
    match value {
        Value::String(_) => None,
        Value::Array(items) => items.iter().find_map(find_task_id),
        Value::Object(object) => {
            for key in ["task_id", "taskId", "job_id", "jobId"] {
                if let Some(text) = object.get(key).and_then(Value::as_str) {
                    let trimmed = text.trim();
                    if !trimmed.is_empty() {
                        return Some(trimmed.to_string());
                    }
                }
            }
            if let Some(text) = object.get("id").and_then(Value::as_str) {
                let trimmed = text.trim();
                if is_probable_provider_task_id(trimmed) || object_looks_like_provider_task(object)
                {
                    return Some(trimmed.to_string());
                }
            }
            object.values().find_map(find_task_id)
        }
        _ => None,
    }
}

fn is_probable_provider_task_id(value: &str) -> bool {
    let normalized = value.trim().to_ascii_lowercase();
    normalized.starts_with("task_")
        || normalized.starts_with("task-")
        || normalized.starts_with("job_")
        || normalized.starts_with("job-")
        || normalized.contains("task")
}

fn object_looks_like_provider_task(object: &serde_json::Map<String, Value>) -> bool {
    object
        .get("object")
        .and_then(Value::as_str)
        .map(|value| value.to_ascii_lowercase().contains("task"))
        .unwrap_or(false)
        || object
            .get("status")
            .and_then(Value::as_str)
            .map(|status| {
                matches!(
                    status.to_ascii_lowercase().as_str(),
                    "pending"
                        | "queued"
                        | "queueing"
                        | "running"
                        | "processing"
                        | "in_progress"
                        | "submitted"
                        | "created"
                        | "completed"
                        | "succeeded"
                        | "success"
                        | "done"
                )
            })
            .unwrap_or(false)
}

async fn test_grsai_connection(base_url: &str, api_key: &str) -> Result<String, String> {
    let normalized = base_url.trim().trim_end_matches('/');
    if normalized.is_empty() {
        return Err("请先填写请求地址".to_string());
    }

    let endpoint = format!("{}/v1/draw/result", normalized);
    let client = crate::ai::build_http_client();
    let response = client
        .post(&endpoint)
        .header("Accept", "application/json")
        .header("Content-Type", "application/json")
        .header("Authorization", format!("Bearer {}", api_key))
        .json(&serde_json::json!({ "id": "suifeng-connection-test" }))
        .send()
        .await
        .map_err(|error| format!("{} -> {}", endpoint, error))?;

    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err(format_model_discovery_error(&endpoint, status, &text));
    }
    if !status.is_success() {
        return Err(format_model_discovery_error(&endpoint, status, &text));
    }

    let value: Value =
        serde_json::from_str(&text).map_err(|_| format!("{} -> 返回不是 JSON", endpoint))?;
    if let Some(provider_error) = find_provider_error_message(&value, 0, "Grsai") {
        let lower = provider_error.to_lowercase();
        if provider_error.contains("认证")
            || provider_error.contains("鉴权")
            || lower.contains("auth")
            || lower.contains("unauthorized")
            || lower.contains("invalid api")
            || lower.contains("api key")
        {
            return Err(provider_error);
        }
    }

    Ok("连接测试通过：Grsai Key 可用".to_string())
}

#[tauri::command]
pub async fn list_models() -> Result<Vec<String>, String> {
    Ok(get_registry().list_models())
}

async fn generate_grsai_draw_image(
    base_url: String,
    api_key: &str,
    model: &str,
    prompt: String,
    size: String,
    aspect_ratio: String,
    reference_images: Vec<String>,
    provider_label: String,
) -> Result<String, String> {
    let endpoint = format!("{}/v1/draw/nano-banana", base_url.trim_end_matches('/'));
    let image_size = if size.trim().is_empty() {
        "1K"
    } else {
        size.trim()
    };
    let ratio = if aspect_ratio.trim().is_empty() {
        "auto"
    } else {
        aspect_ratio.trim()
    };
    let urls = reference_images
        .into_iter()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>();
    let body = serde_json::json!({
        "model": model,
        "prompt": prompt,
        "aspectRatio": ratio,
        "imageSize": image_size,
        "urls": urls,
        "webHook": "-1",
        "shutProgress": true
    });

    let client = crate::ai::build_http_client();
    let response = client
        .post(&endpoint)
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let status = response.status();
    let response_text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        if let Some(provider_error) =
            find_provider_error_message_from_text(&response_text, &provider_label)
        {
            return Err(provider_error);
        }
        return Err(format!(
            "{} 请求失败 {}: {}",
            provider_label,
            status,
            compact_response_preview(&response_text, 800)
        ));
    }

    let value = parse_provider_json_response(
        &response_text,
        &format!("{} image API {}", provider_label, endpoint),
    )?;
    if let Some(urls) = serialize_image_outputs_if_multiple(&value) {
        return Ok(urls);
    }
    if let Some(url) = find_first_image_output(&value) {
        return Ok(url);
    }
    // Grsai draw 成功时返回 {"code":0,"data":{"id":"14-..."},"msg":"success"}，
    // 任务 ID 是不带 task 前缀的 UUID，通用 find_task_id 认不出来，这里显式取 data.id。
    if let Some(task_id) = grsai_draw_task_id(&value).or_else(|| find_task_id(&value)) {
        return poll_grsai_draw_result(&base_url, api_key, &task_id, &provider_label).await;
    }
    if let Some(provider_error) = find_provider_error_message(&value, 0, &provider_label) {
        return Err(provider_error);
    }
    Err(format!(
        "{} 未返回可用图片或任务 ID: {}",
        provider_label,
        compact_response_preview(&value.to_string(), 800)
    ))
}

/// 从 Grsai draw 的响应里取任务 ID：优先 data.id，其次顶层常见字段。
fn grsai_draw_task_id(value: &Value) -> Option<String> {
    for pointer in [
        "/data/id",
        "/data/taskId",
        "/data/task_id",
        "/id",
        "/task_id",
        "/taskId",
    ] {
        if let Some(text) = value.pointer(pointer).and_then(Value::as_str) {
            let trimmed = text.trim();
            if !trimmed.is_empty() && trimmed != "0" {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

async fn poll_grsai_draw_result(
    base_url: &str,
    api_key: &str,
    task_id: &str,
    provider_label: &str,
) -> Result<String, String> {
    let endpoint = format!("{}/v1/draw/result", base_url.trim_end_matches('/'));
    let client = crate::ai::build_http_client();
    for _ in 0..300 {
        let response = client
            .post(&endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&serde_json::json!({ "id": task_id }))
            .send()
            .await
            .map_err(|error| error.to_string())?;
        let status = response.status();
        let response_text = response.text().await.unwrap_or_default();
        if !status.is_success() {
            if let Some(provider_error) =
                find_provider_error_message_from_text(&response_text, provider_label)
            {
                return Err(provider_error);
            }
            return Err(format!(
                "{} 结果查询失败 {}: {}",
                provider_label,
                status,
                compact_response_preview(&response_text, 800)
            ));
        }
        let value = parse_provider_json_response(
            &response_text,
            &format!("{} image result API {}", provider_label, endpoint),
        )?;
        if let Some(urls) = serialize_image_outputs_if_multiple(&value) {
            return Ok(urls);
        }
        if let Some(url) = find_first_image_output(&value) {
            return Ok(url);
        }
        if let Some(provider_error) = find_provider_error_message(&value, 0, provider_label) {
            return Err(provider_error);
        }
        let status_text = extract_provider_task_status(&value).unwrap_or_default();
        if matches!(
            status_text.as_str(),
            "failed" | "failure" | "error" | "cancelled" | "canceled"
        ) {
            return Err(extract_provider_task_error(&value)
                .unwrap_or_else(|| format!("{} 图片任务失败: {}", provider_label, value)));
        }
        tokio::time::sleep(Duration::from_secs(extract_retry_after_seconds(&value))).await;
    }
    Err(format!(
        "{} 图片任务仍在处理中（任务 ID：{}）",
        provider_label, task_id
    ))
}

#[path = "grsai_generate.rs"]
mod grsai_generate;
#[path = "huayi_audio.rs"]
mod huayi_audio;
#[path = "huayi_video.rs"]
mod huayi_video;
#[path = "jik_media.rs"]
mod jik_media;

#[tauri::command]
pub async fn get_jik_model_prices(api_key: String) -> Result<Value, String> {
    jik_media::prices(api_key.trim()).await
}

async fn generate_custom_openai_image(
    request: GenerateRequestDto,
    job: Option<(&AppHandle, &str)>,
) -> Result<String, String> {
    let extra = request.extra_params.as_ref();
    let mut base_url = extra
        .and_then(|params| params.get("custom_provider_base_url"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "Custom provider Base URL is missing".to_string())?
        .trim_end_matches('/')
        .to_string();
    base_url = normalize_apimart_runtime_base_url(base_url);

    let api_key = extra
        .and_then(|params| params.get("custom_provider_api_key"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "Custom provider API Key is missing".to_string())?;

    let model_from_id = request
        .model
        .split_once('/')
        .map(|(_, model)| model)
        .unwrap_or(request.model.as_str());
    let request_model = extra
        .and_then(|params| params.get("custom_provider_request_model"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(model_from_id);

    let media_type = extra
        .and_then(|params| params.get("custom_provider_media_type"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("image");
    let request_model_override = if is_apimart_provider_base_url(&base_url) {
        if media_type == "image" {
            normalize_apimart_runtime_image_model(request_model).map(ToString::to_string)
        } else if media_type == "text" {
            normalize_apimart_runtime_text_model(request_model).map(ToString::to_string)
        } else {
            None
        }
    } else {
        None
    };
    let apilio_request_model_override = if is_apilio_provider(&base_url) {
        Some(resolve_apilio_request_model(
            request_model_override.as_deref().unwrap_or(request_model),
            extra,
        ))
    } else {
        None
    };
    let request_model = apilio_request_model_override
        .as_deref()
        .or(request_model_override.as_deref())
        .unwrap_or(request_model);
    let resolved_apimart_image_model =
        if media_type == "image" && is_apimart_provider_base_url(&base_url) {
            Some(resolve_apimart_image_model(request_model, extra))
        } else {
            None
        };
    let request_model = resolved_apimart_image_model
        .as_deref()
        .unwrap_or(request_model);

    let interface_template = extra
        .and_then(|params| params.get("custom_provider_interface_template"))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let protocol = extra
        .and_then(|params| params.get("custom_provider_protocol"))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let custom_endpoint_path = extra
        .and_then(|params| params.get("custom_provider_endpoint_path"))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let provider_label = resolve_provider_error_label(&request, Some(&base_url));

    // 即客网关（gzydjh.top）被配成自定义供应商时，图片/视频走即客专用协议：
    // 图片要先把参考图上传到 /upload，再以 image_url 数组提交 /images/generations；
    // 通用 OpenAI multipart/JSON 请求会被网关判成内部错误（HTTP 500）。
    if matches!(media_type, "image" | "video") && is_jik_provider_base_url(&base_url) {
        return jik_media::generate_custom(&request, api_key, request_model).await;
    }

    if protocol == "grsai-generate" {
        return grsai_generate::generate(&request, &base_url, api_key, request_model).await;
    }
    if matches!(protocol, "jik-video" | "jik-image") {
        return jik_media::generate(&request, api_key, request_model).await;
    }

    if media_type == "text" {
        return generate_custom_openai_text(
            base_url,
            api_key,
            request_model,
            request.prompt,
            interface_template,
            request.extra_params.as_ref(),
            provider_label,
        )
        .await;
    }

    if media_type == "audio" {
        if is_apilio_provider(&base_url)
            && matches!(
                interface_template,
                "apilio-suno-music" | "apilio-suno-lyrics"
            )
        {
            return generate_apilio_suno(
                base_url,
                api_key,
                request.prompt,
                interface_template,
                request.extra_params.as_ref(),
                provider_label,
            )
            .await;
        }
        if matches!(interface_template, "ark-tts" | "ark-audio-generation") {
            return generate_ark_audio(
                api_key,
                request_model,
                request.prompt,
                interface_template,
                request.extra_params.as_ref(),
                provider_label,
            )
            .await;
        }
        return generate_custom_openai_audio(
            base_url,
            api_key,
            request_model,
            request.prompt,
            request.extra_params.as_ref(),
            provider_label,
        )
        .await;
    }

    let huayi = request.model.starts_with("custom-huayi/")
        || base_url.trim_end_matches('/') == "https://huayi-canvas.top/v1";
    let mut reference_images = request.reference_images.clone().unwrap_or_default();
    let mut reference_videos = request.reference_videos.clone().unwrap_or_default();
    let mut reference_audios = request.reference_audios.clone().unwrap_or_default();
    let is_toonflow = is_toonflow_provider(&base_url);
    if media_type == "video" && interface_template == "ark-video-tasks" {
        return generate_ark_video_task(
            base_url,
            api_key,
            request_model,
            request.prompt,
            request.size,
            request.aspect_ratio,
            reference_images,
            reference_videos,
            reference_audios,
            request.extra_params.as_ref(),
            provider_label,
        )
        .await;
    }
    let is_apilio = is_apilio_provider(&base_url);
    let is_apilio_gemini_image =
        media_type == "image" && interface_template == "apilio-gemini-image";
    let is_apimart_image = media_type == "image" && is_apimart_provider_base_url(&base_url);
    let is_apimart_video = media_type == "video" && is_apimart_provider_base_url(&base_url);
    reference_images = if media_type == "image"
        && !reference_images.is_empty()
        && !is_toonflow
        && !is_apilio_gemini_image
    {
        if is_apimart_image {
            upload_apimart_image_reference_media_list(
                &base_url,
                api_key,
                reference_images,
                "参考图",
            )
            .await?
        } else {
            normalize_reference_images_for_custom_provider(reference_images).await
        }
    } else if media_type == "video"
        && !reference_images.is_empty()
        && !is_toonflow
        && !is_apimart_video
        && interface_template != "ark-video-tasks"
    {
        normalize_reference_images_for_custom_video_provider(reference_images).await
    } else {
        reference_images
    };

    if media_type == "image" && protocol == "grsai-draw" {
        return generate_grsai_draw_image(
            base_url,
            api_key,
            request_model,
            request.prompt,
            request.size,
            request.aspect_ratio,
            reference_images,
            provider_label,
        )
        .await;
    }

    if media_type == "image"
        && !reference_images.is_empty()
        && is_apilio
        && interface_template == "apilio-openai-image"
    {
        return generate_apilio_openai_image_edit(
            base_url,
            api_key,
            request_model,
            request.prompt,
            request.size,
            request.aspect_ratio,
            reference_images,
            provider_label,
        )
        .await;
    }

    if media_type == "image"
        && !reference_images.is_empty()
        && !is_toonflow
        && !is_apilio
        && !huayi
        && !is_json_reference_image_edit(&base_url, request_model)
    {
        return generate_custom_openai_image_edit(
            base_url,
            api_key,
            request_model,
            request.prompt,
            request.size,
            request.aspect_ratio,
            reference_images,
            provider_label,
            request.extra_params.as_ref(),
        )
        .await;
    }
    if media_type == "image"
        && !reference_images.is_empty()
        && !is_apilio
        && !huayi
        && is_json_reference_image_edit(&base_url, request_model)
    {
        return generate_custom_openai_image_with_json_reference(
            base_url,
            api_key,
            request_model,
            request.prompt,
            request.size,
            request.aspect_ratio,
            reference_images,
            provider_label,
            request.extra_params.as_ref(),
        )
        .await;
    }

    let is_tokenmix_video =
        media_type == "video" && base_url.to_ascii_lowercase().contains("tokenmix");
    if interface_template == "custom" && custom_endpoint_path.is_empty() {
        return Err("自定义接口模板需要填写接口路径。".to_string());
    }
    let endpoint = if !custom_endpoint_path.is_empty() {
        format!(
            "{}{}{}",
            base_url,
            if custom_endpoint_path.starts_with('/') {
                ""
            } else {
                "/"
            },
            custom_endpoint_path
        )
    } else if is_apilio && media_type == "image" && interface_template == "apilio-gemini-image" {
        format!(
            "{}/v1beta/models/{}:generateContent",
            base_url, request_model
        )
    } else if is_apilio && media_type == "image" && interface_template == "apilio-seedream-image" {
        format!("{}/v1/images/generations", base_url)
    } else if is_apilio && media_type == "image" && interface_template == "apilio-openai-image" {
        format!("{}/v1/images/generations", base_url)
    } else if is_apilio && media_type == "video" && interface_template == "apilio-video-generations"
    {
        format!("{}/v2/videos/generations", base_url)
    } else if is_toonflow && media_type == "image" {
        format!("{}/image/generateImage", base_url)
    } else if is_toonflow && media_type == "video" {
        format!("{}/video/generateVideo", base_url)
    } else if is_tokenmix_video {
        format!("{}/videos/generations", base_url)
    } else if media_type == "video" {
        match interface_template {
            "openai-video-generations" => format!("{}/video/generations", base_url),
            "runapi-video-create" => format!("{}/video/create", base_url),
            "openai-tasks" => format!("{}/tasks", base_url),
            _ => format!("{}/videos", base_url),
        }
    } else {
        format!("{}/images/generations", base_url)
    };
    if is_apimart_video && is_magi_2_model(request_model) {
        // Magi 2 的所有输入素材必须是公网 HTTP(S) URL：本地路径与 asset:// 都会被 400 拒绝，
        // 所以图片 / 视频 / 音频（音色参考是本地 mp3）全部先上传。
        reference_images = unique_trimmed_media_references(reference_images, 10);
        reference_videos = unique_trimmed_media_references(reference_videos, 5);
        reference_audios = unique_trimmed_media_references(reference_audios, 5);
        reference_images = upload_apimart_magi_2_reference_media_list(
            &base_url,
            api_key,
            reference_images,
            "参考图",
        )
        .await?;
        reference_videos = upload_apimart_magi_2_reference_media_list(
            &base_url,
            api_key,
            reference_videos,
            "参考视频",
        )
        .await?;
        reference_audios = upload_apimart_magi_2_reference_media_list(
            &base_url,
            api_key,
            reference_audios,
            "参考音频",
        )
        .await?;
        validate_magi_2_reference_urls(
            reference_images.as_slice(),
            reference_videos.as_slice(),
            reference_audios.as_slice(),
        )?;
    } else if is_apimart_video {
        if let Some((max_images, max_videos, max_audios)) =
            apimart_seedance_reference_limits(request_model)
        {
            reference_images = unique_trimmed_media_references(reference_images, max_images);
            reference_videos = unique_trimmed_media_references(reference_videos, max_videos);
            reference_audios = unique_trimmed_media_references(reference_audios, max_audios);
        }
        reference_images = upload_apimart_video_reference_media_list(
            &base_url,
            api_key,
            request_model,
            reference_images,
            "参考图",
        )
        .await?;
        reference_videos = upload_apimart_video_reference_media_list(
            &base_url,
            api_key,
            request_model,
            reference_videos,
            "参考视频",
        )
        .await?;
        reference_audios = keep_only_apimart_supported_reference_media(
            request_model,
            reference_audios,
            "参考音频",
        );
        validate_apimart_video_reference_urls(
            request_model,
            reference_images.as_slice(),
            reference_videos.as_slice(),
            reference_audios.as_slice(),
        )?;
    }
    let client = crate::ai::build_http_client();
    let mut body = if is_toonflow && media_type == "image" {
        build_toonflow_image_body(request_model, &request, reference_images.as_slice())
    } else if is_apilio && media_type == "image" && interface_template == "apilio-gemini-image" {
        build_apilio_gemini_image_body(
            &request.prompt,
            &request.size,
            &request.aspect_ratio,
            reference_images.as_slice(),
        )
        .await?
    } else if is_apilio && media_type == "image" && interface_template == "apilio-seedream-image" {
        build_apilio_seedream_image_body(
            request_model,
            &request.prompt,
            &request.size,
            &request.aspect_ratio,
            reference_images.as_slice(),
            request.extra_params.as_ref(),
        )
    } else if is_apilio && media_type == "image" && interface_template == "apilio-openai-image" {
        build_apilio_openai_image_body(
            request_model,
            &request.prompt,
            &request.size,
            &request.aspect_ratio,
        )
    } else if is_apilio && media_type == "video" && interface_template == "apilio-video-generations"
    {
        build_apilio_video_body(
            request_model,
            &request.prompt,
            &request.size,
            &request.aspect_ratio,
            reference_images.as_slice(),
            reference_videos.as_slice(),
            reference_audios.as_slice(),
            request.extra_params.as_ref(),
        )
    } else if is_toonflow && media_type == "video" {
        build_toonflow_video_body(
            request_model,
            &request,
            reference_images.as_slice(),
            reference_videos.as_slice(),
            reference_audios.as_slice(),
        )
    } else if is_tokenmix_video {
        build_tokenmix_video_body(
            request_model,
            &request,
            reference_images.as_slice(),
            reference_videos.as_slice(),
            reference_audios.as_slice(),
        )
    } else if media_type == "video" {
        let first_reference_image = reference_images
            .iter()
            .map(|value| value.trim())
            .find(|value| !value.is_empty())
            .map(ToString::to_string);
        let first_reference_video = reference_videos
            .iter()
            .map(|value| value.trim())
            .find(|value| !value.is_empty())
            .map(ToString::to_string);
        let first_reference_audio = reference_audios
            .iter()
            .map(|value| value.trim())
            .find(|value| !value.is_empty())
            .map(ToString::to_string);
        let media_items = build_custom_video_media_items(
            reference_images.as_slice(),
            reference_videos.as_slice(),
            reference_audios.as_slice(),
        );
        serde_json::json!({
            "model": request_model,
            "prompt": request.prompt,
            "size": request.size,
            "aspect_ratio": request.aspect_ratio,
            "image": first_reference_image,
            "image_url": first_reference_image,
            "images": reference_images,
            "reference_images": reference_images,
            "video": first_reference_video,
            "video_url": first_reference_video,
            "videos": reference_videos,
            "reference_videos": reference_videos,
            // 注意：这里绝不能写 "audio": first_reference_audio。
            // audio 在 Magi 2 / Kling V3 / Vidu Q3 等模型里是布尔开关（是否生成音轨），
            // 传 URL 会被服务端拒绝：Invalid request format: `audio` must be a boolean。
            // 音频参考只走 audio_url / audios / reference_audios。
            "audio_url": first_reference_audio,
            "reference_audio": first_reference_audio,
            "reference_voice": first_reference_audio,
            "voice_url": first_reference_audio,
            "audios": reference_audios,
            "reference_audios": reference_audios,
            "input": {
                "prompt": request.prompt,
                "media": media_items,
                "image": first_reference_image,
                "images": reference_images,
                "video": first_reference_video,
                "videos": reference_videos,
                "audio_url": first_reference_audio,
                "reference_audio": first_reference_audio,
                "reference_voice": first_reference_audio,
                "voice_url": first_reference_audio,
                "audios": reference_audios,
                "reference_audios": reference_audios
            }
        })
    } else {
        serde_json::json!({
            "model": request_model,
            "prompt": request.prompt,
            "n": 1,
            "size": normalize_custom_image_size_for_provider(
                &base_url,
                request_model,
                &request.size,
                &request.aspect_ratio,
            ),
            "response_format": "url"
        })
    };
    if media_type == "image" && is_apimart_image && !reference_images.is_empty() {
        body["image_urls"] = serde_json::json!(reference_images);
    }
    if media_type == "image"
        && (is_runapi_image_request(&base_url, request_model)
            || is_tokenmix_gemini_image_request(&base_url, request_model))
    {
        body["aspect_ratio"] = Value::String(request.aspect_ratio.clone());
        body["ratio"] = Value::String(request.aspect_ratio.clone());
    }
    if !is_apilio && !is_tokenmix_video {
        apply_custom_generation_extra_params(&mut body, request.extra_params.as_ref(), media_type);
    }
    // New API 风格的网关（首领AI 等）把视频请求里的 `size` 一律当像素尺寸（1280x720）解析：
    // 传 "720p" / "1080p" / "4k" / "16:9" / "adaptive" / "auto" 都会直接 400：
    // Invalid pixel dimensions。分辨率档位已经由 resolution / aspect_ratio 表达，
    // 所以视频请求里只要 size 不是「宽x高」像素写法，就整体删掉这个字段。
    if media_type == "video" && !is_pixel_dimensions_size(&request.size) {
        let has_resolution = body
            .get("resolution")
            .and_then(Value::as_str)
            .map(|value| !value.trim().is_empty())
            .unwrap_or(false);
        if let Some(object) = body.as_object_mut() {
            if has_resolution || !is_resolution_alias_size(&request.size) {
                object.remove("size");
            } else {
                // 没有 resolution 时，把档位别名挪到 resolution，避免丢掉分辨率信息。
                object.remove("size");
                object.insert(
                    "resolution".to_string(),
                    Value::String(request.size.trim().to_string()),
                );
            }
        }
    }
    if media_type == "image" {
        apply_apimart_image_body_compat(
            &mut body,
            &base_url,
            request_model,
            &request.size,
            &request.aspect_ratio,
        );
    }
    if is_agnes_video_request(&base_url, request_model, media_type) {
        apply_agnes_video_body_compat(&mut body, &request.size, &request.aspect_ratio);
    }
    if is_apimart_video {
        apply_apimart_video_body_compat(
            &mut body,
            request_model,
            &request.aspect_ratio,
            reference_images.as_slice(),
            reference_videos.as_slice(),
            reference_audios.as_slice(),
            request.extra_params.as_ref(),
        );
    }
    // 华艺网关直接接受素材数组。不要用通用模板重复发送大文件或只取第一张图。
    if huayi && media_type == "image" {
        body = serde_json::json!({
            "model": request_model, "prompt": request.prompt, "size": request.aspect_ratio,
            "n": 1, "images": reference_images
        });
        let quality = string_extra_param(request.extra_params.as_ref(), "quality");
        if !quality.is_empty() {
            body["quality"] = Value::String(quality);
        }
        let output_format = string_extra_param(request.extra_params.as_ref(), "output_format");
        if !output_format.is_empty() {
            body["output_format"] = Value::String(output_format);
        }
    } else if huayi && media_type == "video" {
        // 仅在华艺最终请求中编码一次，不能把角色音色的本机路径发给网关。
        let audios = huayi_audio::prepare(&reference_audios).await?;
        body = serde_json::json!({
            "model": request_model, "prompt": request.prompt, "ratio": request.aspect_ratio,
            "resolution": request.size,
            "seconds": body.get("duration_seconds").or_else(|| body.get("duration")).or_else(|| body.get("seconds")),
            "generation_mode": string_extra_param(request.extra_params.as_ref(), "video_generation_mode"),
            "images": reference_images, "videos": reference_videos, "audios": audios
        });
        if !audios.is_empty() {
            huayi_audio::check_request_size(&body)?;
        }
    }
    let huayi_video = huayi && media_type == "video";
    let (mut status_code, mut response_text) = if is_apimart_image {
        let first = send_apimart_image_json_request(&client, &endpoint, api_key, &body).await?;
        if is_apimart_json_truncation_error(first.0, &first.1) {
            let minimal_body = build_apimart_minimal_image_body(&body);
            send_apimart_image_json_request(&client, &endpoint, api_key, &minimal_body).await?
        } else {
            first
        }
    } else {
        // 非 APIMart 的自定义供应商：连接超时/被重置时重试两次，
        // 仍然失败就翻译成中文提示，避免把 reqwest 的英文原文直接抛给用户。
        let mut last_send_error: Option<reqwest::Error> = None;
        let mut outcome: Option<(u16, String)> = None;
        for attempt in 0..3u32 {
            let mut post = client
                .post(&endpoint)
                .header("Authorization", format!("Bearer {}", api_key))
                .header("Content-Type", "application/json")
                .json(&body);
            if huayi_video {
                let id = job.map(|(_, id)| id.to_owned()).unwrap_or_else(|| Uuid::new_v4().to_string());
                post = post.header("Idempotency-Key", id);
            }
            match post.send().await {
                Ok(response) => {
                    let status = response.status().as_u16();
                    let response_text = response.text().await.unwrap_or_default();
                    outcome = Some((status, response_text));
                    break;
                }
                Err(error) => {
                    // 只有「连接都没建立」才允许重发：请求根本没到供应商，
                    // 供应商不可能已经建任务并计费。
                    // 读超时 / 响应中断一律不重发——请求可能已经到达并被受理，
                    // 再发一次就是重复扣费。
                    let retryable = !huayi_video && error.is_connect();
                    last_send_error = Some(error);
                    if retryable && attempt < 2 {
                        tokio::time::sleep(Duration::from_millis(900)).await;
                        continue;
                    }
                    break;
                }
            }
        }
        // 三次都卡在「连接没建立」时，多半是系统代理（VPN / 加速器）在切节点或规则不匹配：
        // 代理端口还在监听，但上游连不通。此时绕过系统代理直连再试一次，
        // 免得用户必须手动关掉 VPN 才能生成。
        // 只在连接阶段失败时才直连重发，读超时一律不重发（避免重复计费）。
        if !huayi_video && outcome.is_none()
            && last_send_error
                .as_ref()
                .map(|error| error.is_connect())
                .unwrap_or(false)
        {
            let direct_client = crate::ai::build_http_client_direct();
            match direct_client
                .post(&endpoint)
                .header("Authorization", format!("Bearer {}", api_key))
                .header("Content-Type", "application/json")
                .json(&body)
                .send()
                .await
            {
                Ok(response) => {
                    outcome = Some((
                        response.status().as_u16(),
                        response.text().await.unwrap_or_default(),
                    ));
                    last_send_error = None;
                }
                Err(error) => {
                    last_send_error = Some(error);
                }
            }
        }
        match outcome {
            Some(pair) => pair,
            None if huayi_video => return Err(huayi_video::UNCONFIRMED.into()),
            None => {
                let mut message = last_send_error
                    .as_ref()
                    .map(|error| describe_custom_image_send_error(error, &provider_label, &endpoint))
                    .unwrap_or_else(|| format!("请求{}失败：没有拿到响应", provider_label));
                // 读超时说明请求可能已经到达供应商并被受理（任务已建、已计费），
                // 必须明确提醒用户不要立刻重试，否则会重复扣费。
                if last_send_error
                    .as_ref()
                    .map(|error| error.is_timeout() && !error.is_connect())
                    .unwrap_or(false)
                {
                    message.push_str(
                        "。请求可能已经送达供应商并被受理（可能已计费），请先到供应商后台核对任务，不要立刻重复提交。",
                    );
                }
                return Err(message);
            }
        }
    };

    // 网关（首领AI 等 New API 系）只接受公网 HTTPS 素材：
    // 本地图片/音色会被拒（Public HTTPS reference URL required）。
    // 此时去掉全部参考素材再试一次，至少保证这条分镜能出片，而不是整单卡死。
    if !(200..300).contains(&status_code)
        && !(huayi && media_type == "video")
        && requires_public_reference_url(&response_text)
    {
        let mut fallback_body = body.clone();
        if strip_reference_media_from_body(&mut fallback_body) {
            if let Ok(response) = client
                .post(&endpoint)
                .header("Authorization", format!("Bearer {}", api_key))
                .header("Content-Type", "application/json")
                .json(&fallback_body)
                .send()
                .await
            {
                status_code = response.status().as_u16();
                response_text = response.text().await.unwrap_or_default();
                info!(
                    "供应商不接受本地参考素材，已去掉素材重试（{}）：{}",
                    status_code,
                    compact_response_preview(&response_text, 200)
                );
            }
        }
    }

    // 网关拒绝「请求体协议形状」（多余字段 / size 当像素尺寸 / mode 与素材冲突）时，
    // 用一份只含标准字段的干净 body 再试一次，避免整条任务卡死。
    if !(200..300).contains(&status_code)
        && media_type == "video"
        && !huayi
        && is_video_protocol_shape_error(&response_text)
    {
        if let Some(clean_body) = build_clean_custom_video_body(&body) {
            if clean_body != body {
                if let Ok(response) = client
                    .post(&endpoint)
                    .header("Authorization", format!("Bearer {}", api_key))
                    .header("Content-Type", "application/json")
                    .json(&clean_body)
                    .send()
                    .await
                {
                    status_code = response.status().as_u16();
                    response_text = response.text().await.unwrap_or_default();
                    info!(
                        "网关拒绝视频请求体形状，已用精简 body 重试（{}）：{}",
                        status_code,
                        compact_response_preview(&response_text, 200)
                    );
                }
            }
        }
    }

    // 有些网关的模型名里已经固定了档位（如 `happywan-720p`），请求再带 `resolution`
    // 会被判 `Unsupported resolution`（实测 400）。这类请求把分辨率字段去掉再试一次，
    // 让网关按模型自身的档位出片，而不是整条任务直接失败。
    if !(200..300).contains(&status_code)
        && media_type == "video"
        && !huayi
        && is_unsupported_resolution_error(&response_text)
    {
        if let Some(no_resolution_body) = build_custom_video_body_without_resolution(&body) {
            let dropped = body
                .get("resolution")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_default();
            let pixel_size = no_resolution_body
                .get("size")
                .and_then(Value::as_str)
                .unwrap_or("网关默认")
                .to_string();
            if let Ok(response) = client
                .post(&endpoint)
                .header("Authorization", format!("Bearer {}", api_key))
                .header("Content-Type", "application/json")
                .json(&no_resolution_body)
                .send()
                .await
            {
                status_code = response.status().as_u16();
                response_text = response.text().await.unwrap_or_default();
                info!(
                    "网关不接受分辨率档位（{}），已改用像素 size={} 去 resolution 重试（{}）：{}",
                    dropped,
                    pixel_size,
                    status_code,
                    compact_response_preview(&response_text, 200)
                );
            }
        }
    }

    if huayi_video && base_url == huayi_video::BASE && request.model.starts_with("custom-huayi/") {
        let value = serde_json::from_str::<Value>(&response_text).ok();
        if let Some(id) = value.as_ref().and_then(|v| v.get("id")).and_then(Value::as_str)
            .filter(|id| huayi_video::valid_id(id))
        {
            if let Some((app, local_id)) = job {
                if let Err(error) = open_db(app).and_then(|db| huayi_video::save(&db, local_id, id)) {
                    // The server accepted this task. Keep fetching it even if local storage is unavailable.
                    tracing::warn!("Could not persist video receipt: {}", error);
                }
            }
            return huayi_video::poll(api_key, id, job).await;
        }
        if huayi_video::transient(status_code) || ((200..300).contains(&status_code)
            && value.as_ref().and_then(find_first_video_url).is_none()) {
            return Err(huayi_video::UNCONFIRMED.into());
        }
    }
    if !(200..300).contains(&status_code) {
        if let Some(provider_error) =
            find_provider_error_message_from_text(&response_text, &provider_label)
        {
            return Err(provider_error);
        }
        return Err(format!(
            "Custom provider API error {}: {}",
            status_code,
            compact_response_preview(&response_text, 800)
        ));
    }

    let value =
        parse_provider_json_response(&response_text, &format!("Custom provider API {}", endpoint))?;
    if is_apilio && media_type == "image" && interface_template == "apilio-gemini-image" {
        if let Some(image_data) = find_apilio_gemini_image_data(&value) {
            return Ok(image_data);
        }
    }
    if let Some(urls) = serialize_image_outputs_if_multiple(&value) {
        return Ok(urls);
    }
    if let Some(url) = find_first_image_output(&value) {
        return Ok(url);
    }
    if media_type == "image" && is_pending_custom_task_response(&value) {
        if let Some(task_id) = find_task_id(&value) {
            return poll_custom_image_task(&base_url, api_key, &task_id, &provider_label).await;
        }
    }
    if let Some(provider_error) = find_provider_error_message(&value, 0, &provider_label) {
        return Err(provider_error);
    }

    if media_type == "image"
        && (should_poll_custom_image_task(request.extra_params.as_ref())
            || is_pending_custom_task_response(&value))
    {
        if let Some(task_id) = find_task_id(&value) {
            return poll_custom_image_task(&base_url, api_key, &task_id, &provider_label).await;
        }
    }

    if media_type == "video" {
        if let Some(task_id) = find_task_id(&value) {
            if is_apilio && interface_template == "apilio-video-generations" {
                return poll_apilio_task(&base_url, api_key, &task_id, "video", &provider_label)
                    .await;
            }
            return poll_custom_video_task(
                &base_url,
                &endpoint,
                api_key,
                &task_id,
                &provider_label,
            )
            .await;
        }
    }

    value
        .get("data")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(|item| {
            item.get("url")
                .and_then(Value::as_str)
                .map(ToString::to_string)
                .or_else(|| {
                    item.get("b64_json")
                        .and_then(Value::as_str)
                        .and_then(data_url_from_b64_json)
                })
        })
        .filter(|result| !result.trim().is_empty())
        .ok_or_else(|| format!("No image URL in custom provider response: {}", value))
}

async fn generate_custom_openai_image_edit(
    base_url: String,
    api_key: &str,
    model: &str,
    prompt: String,
    size: String,
    aspect_ratio: String,
    reference_images: Vec<String>,
    provider_label: String,
    extra_params: Option<&HashMap<String, Value>>,
) -> Result<String, String> {
    let source = reference_images
        .iter()
        .map(|value| value.trim())
        .find(|value| !value.is_empty())
        .ok_or_else(|| "Image edit requires a reference image".to_string())?;

    if should_poll_custom_image_task(extra_params) {
        return generate_custom_openai_image_with_json_reference(
            base_url,
            api_key,
            model,
            prompt,
            size,
            aspect_ratio,
            reference_images,
            provider_label,
            extra_params,
        )
        .await;
    }

    let (bytes, mime) = read_reference_image_bytes(source).await?;
    let endpoint = format!("{}/images/edits", base_url);
    let client = crate::ai::build_http_client();
    let form_size = if is_apimart_provider_base_url(&base_url)
        && is_apimart_keyword_resolution_image_model(model)
    {
        normalize_apimart_image_resolution(&size)
    } else {
        normalize_custom_image_size_for_provider(&base_url, model, &size, &aspect_ratio)
    };
    // 部分网关（New API 系）在模型通道短暂不可用时，会返回
    // 「Model name not specified」这类与实际问题无关的 400。
    // 这类错误重试同样的请求通常可以恢复，因此单独重试 2 次。
    let mut success_response: Option<reqwest::Response> = None;
    let mut last_status: Option<reqwest::StatusCode> = None;
    let mut last_error_text = String::new();
    for attempt in 0..3u32 {
        let form = build_custom_image_edit_form(
            &base_url,
            bytes.clone(),
            mime.clone(),
            model,
            &prompt,
            &form_size,
            &aspect_ratio,
        )?;
        let attempt_response = client
            .post(&endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .multipart(form)
            .send()
            .await;
        let resp = match attempt_response {
            Ok(resp) => resp,
            Err(_error) => {
                // multipart send 失败（网络/体积/超时）→ 回退到 generations JSON
                return generate_custom_openai_image_with_json_reference(
                    base_url,
                    api_key,
                    model,
                    prompt,
                    size,
                    aspect_ratio,
                    reference_images,
                    provider_label,
                    extra_params,
                )
                .await;
            }
        };
        if resp.status().is_success() {
            success_response = Some(resp);
            break;
        }
        let status = resp.status();
        let error_text = resp.text().await.unwrap_or_default();
        if should_fallback_custom_image_edit_to_json(status.as_u16(), &error_text) {
            return generate_custom_openai_image_with_json_reference(
                base_url,
                api_key,
                model,
                prompt,
                size,
                aspect_ratio,
                reference_images,
                provider_label,
                extra_params,
            )
            .await;
        }
        let retryable = is_transient_image_model_name_error(status.as_u16(), &error_text);
        last_status = Some(status);
        last_error_text = error_text;
        if retryable && attempt < 2 {
            tokio::time::sleep(Duration::from_millis(1200)).await;
            continue;
        }
        break;
    }

    let response = match success_response {
        Some(resp) => resp,
        None => {
            let status = last_status.unwrap_or(reqwest::StatusCode::BAD_REQUEST);
            if is_transient_image_model_name_error(status.as_u16(), &last_error_text) {
                // New API 系网关对 multipart 的 /images/edits 经常解析不到 model，
                // 会回「模型名称为空」。先改用 JSON generations 带参考图再试一次，
                // 真失败再报「通道不可用」，避免把能出的图直接判死。
                if let Ok(result) = generate_custom_openai_image_with_json_reference(
                    base_url,
                    api_key,
                    model,
                    prompt,
                    size,
                    aspect_ratio,
                    reference_images,
                    provider_label,
                    extra_params,
                )
                .await
                {
                    return Ok(result);
                }
                return Err(
                    "供应商返回「模型名称为空」：该模型的通道可能暂时不可用（不是你的设置问题）。已自动重试仍未通过，请稍后重试，或在素材页把「图片模型」换成同供应商的其它模型。"
                        .to_string(),
                );
            }
            if let Some(provider_error) =
                find_provider_error_message_from_text(&last_error_text, &provider_label)
            {
                return Err(provider_error);
            }
            return Err(format!(
                "Custom provider image edit API error {}: {}",
                status,
                compact_response_preview(&last_error_text, 800)
            ));
        }
    };

    let response_text = response.text().await.unwrap_or_default();
    let value = parse_provider_json_response(
        &response_text,
        &format!("Custom provider image edit API {}", endpoint),
    )?;
    if let Some(url) = find_first_string_url(&value) {
        return Ok(url);
    }
    if is_pending_custom_task_response(&value) {
        if let Some(task_id) = find_task_id(&value) {
            return poll_custom_image_task(&base_url, api_key, &task_id, &provider_label).await;
        }
    }
    if let Some(provider_error) = find_provider_error_message(&value, 0, &provider_label) {
        return Err(provider_error);
    }
    value
        .get("data")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(|item| {
            item.get("url")
                .and_then(Value::as_str)
                .map(ToString::to_string)
                .or_else(|| {
                    item.get("b64_json")
                        .and_then(Value::as_str)
                        .and_then(data_url_from_b64_json)
                })
        })
        .filter(|result| !result.trim().is_empty())
        .ok_or_else(|| {
            format!(
                "No image URL in custom provider image edit response: {}",
                value
            )
        })
}

async fn generate_apilio_openai_image_edit(
    base_url: String,
    api_key: &str,
    model: &str,
    prompt: String,
    size: String,
    aspect_ratio: String,
    reference_images: Vec<String>,
    provider_label: String,
) -> Result<String, String> {
    let source = reference_images
        .iter()
        .map(|value| value.trim())
        .find(|value| !value.is_empty())
        .ok_or_else(|| "GPT Image 2 编辑需要连接上游图片或上传参考图片。".to_string())?;
    let (bytes, mime) = read_reference_image_bytes(source).await?;
    let endpoint = format!("{}/v1/images/edits", base_url);
    let file_name = format!("reference.{}", image_extension_for_mime(&mime));
    let file_part = reqwest::multipart::Part::bytes(bytes)
        .file_name(file_name)
        .mime_str(&mime)
        .map_err(|error| error.to_string())?;
    let form = reqwest::multipart::Form::new()
        .text("model", model.to_string())
        .text("prompt", prompt)
        .text(
            "size",
            if size.trim().is_empty() {
                "2K".to_string()
            } else {
                size
            },
        )
        .text(
            "aspect_ratio",
            if aspect_ratio.trim().is_empty() {
                "1:1".to_string()
            } else {
                aspect_ratio.clone()
            },
        )
        .text(
            "ratio",
            if aspect_ratio.trim().is_empty() {
                "1:1".to_string()
            } else {
                aspect_ratio
            },
        )
        .text("response_format", "url")
        .part("image", file_part);
    let response = crate::ai::build_http_client()
        .post(&endpoint)
        .header("Authorization", format!("Bearer {}", api_key))
        .multipart(form)
        .send()
        .await
        .map_err(|error| error.to_string())?;

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_default();
        if let Some(provider_error) =
            find_provider_error_message_from_text(&error_text, &provider_label)
        {
            return Err(provider_error);
        }
        return Err(format!(
            "{} GPT Image 2 编辑请求失败 {}: {}",
            provider_label,
            status,
            compact_response_preview(&error_text, 800)
        ));
    }

    let response_text = response.text().await.unwrap_or_default();
    let value = parse_provider_json_response(
        &response_text,
        &format!("{} GPT Image 2 edit API {}", provider_label, endpoint),
    )?;
    if let Some(urls) = serialize_image_outputs_if_multiple(&value) {
        return Ok(urls);
    }
    if let Some(url) = find_first_image_output(&value) {
        return Ok(url);
    }
    if let Some(provider_error) = find_provider_error_message(&value, 0, &provider_label) {
        return Err(provider_error);
    }
    Err(format!(
        "{} GPT Image 2 编辑没有返回可用图片：{}",
        provider_label, value
    ))
}

fn should_fallback_custom_image_edit_to_json(status: u16, body: &str) -> bool {
    let lower = body.to_ascii_lowercase();
    // 400: multipart 不支持 / 格式错误
    // 404: 该供应商没有 /images/edits 路由
    // 405: 方法不允许（只支持 POST /images/generations）
    // 500/502/503/504: 上游网关错误，可能因 multipart 体积过大
    status == 400
        && (lower.contains("read multipart field image")
            || lower.contains("unexpected eof")
            || lower.contains("invalid_request_error")
            || lower.contains("multipart")
            || lower.contains("no such model")
            || lower.contains("model not found")
            || lower.contains("not support"))
        || status == 404
        || status == 405
        || status == 500
        || status == 502
        || status == 503
        || status == 504
}

fn build_custom_image_edit_form(
    base_url: &str,
    bytes: Vec<u8>,
    mime: String,
    model_name: &str,
    prompt_text: &str,
    size_text: &str,
    ratio_text: &str,
) -> Result<reqwest::multipart::Form, String> {
    let file_name = format!("reference.{}", image_extension_for_mime(&mime));
    let file_part = reqwest::multipart::Part::bytes(bytes)
        .file_name(file_name)
        .mime_str(&mime)
        .map_err(|error| error.to_string())?;
    let mut form = reqwest::multipart::Form::new()
        .text("model", model_name.to_string())
        .text("prompt", prompt_text.to_string())
        .text("n", "1")
        .text("size", size_text.to_string())
        .text("response_format", "b64_json")
        .part("image", file_part);
    if is_apimart_provider_base_url(base_url)
        && is_apimart_keyword_resolution_image_model(model_name)
    {
        form = form
            .text("resolution", size_text.to_string())
            .text("output_format", "png")
            .text("aspect_ratio", ratio_text.to_string())
            .text("ratio", ratio_text.to_string());
    } else if is_runapi_image_request(base_url, model_name)
        || is_tokenmix_gemini_image_request(base_url, model_name)
    {
        form = form
            .text("aspect_ratio", ratio_text.to_string())
            .text("ratio", ratio_text.to_string());
    }
    Ok(form)
}

/// New API 系网站在模型通道不可用时，会返回
/// 「Model name not specified, model name cannot be empty」这类 400，
/// 看起来像请求没带 model，实际是上游该模型的通道暂时不可用。
/// 这种错误重试同样的请求通常能恢复，因此单独识别出来做重试。
fn is_transient_image_model_name_error(status: u16, body: &str) -> bool {
    if status != 400 {
        return false;
    }
    let lower = body.to_ascii_lowercase();
    lower.contains("model name not specified")
        || lower.contains("model name cannot be empty")
        || lower.contains("model_name_not_specified")
}

async fn generate_custom_openai_image_with_json_reference(
    base_url: String,
    api_key: &str,
    model: &str,
    prompt: String,
    size: String,
    aspect_ratio: String,
    reference_images: Vec<String>,
    provider_label: String,
    extra_params: Option<&HashMap<String, Value>>,
) -> Result<String, String> {
    let endpoint = format!("{}/images/generations", base_url);
    let client = if is_wawazz_provider_base_url(&base_url) {
        reqwest::Client::builder()
            .build()
            .unwrap_or_else(|_| crate::ai::build_http_client())
    } else {
        crate::ai::build_http_client()
    };
    let normalized_size =
        normalize_custom_image_size_for_provider(&base_url, model, &size, &aspect_ratio);
    // 参考图可能是本地文件路径（弹窗里上传/关联的图），JSON 请求必须转成 data URL；
    // 已经是 data URL 的会原样保留，重复调用不会二次编码。
    let reference_images = normalize_reference_images_for_custom_provider(reference_images).await;
    let first_image = reference_images
        .first()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(ToString::to_string);
    let mut body = serde_json::json!({
        "model": model,
        "prompt": prompt,
        "n": 1,
        "size": normalized_size,
        "response_format": "url",
        "image": first_image,
        "image_url": first_image,
        "image_urls": reference_images,
        "images": reference_images,
        "reference_images": reference_images,
    });
    if is_runapi_image_request(&base_url, model)
        || is_tokenmix_gemini_image_request(&base_url, model)
    {
        body["aspect_ratio"] = Value::String(aspect_ratio.clone());
        body["ratio"] = Value::String(aspect_ratio.clone());
    }
    apply_custom_generation_extra_params(&mut body, extra_params, "image");
    apply_apimart_image_body_compat(&mut body, &base_url, model, &size, &aspect_ratio);

    let json_request_sender = if is_wawazz_provider_base_url(&base_url) {
        "WAWA ZZ API"
    } else {
        "APIMart"
    };
    let (mut status, mut error_text) =
        send_custom_image_json_request(&client, &endpoint, api_key, &body, json_request_sender).await?;
    if is_apimart_json_truncation_error(status, &error_text) {
        let minimal_body = build_apimart_minimal_image_body(&body);
        let retry =
            send_custom_image_json_request(
                &client,
                &endpoint,
                api_key,
                &minimal_body,
                json_request_sender,
            )
            .await?;
        status = retry.0;
        error_text = retry.1;
    }

    if !(200..300).contains(&status) {
        if let Some(provider_error) =
            find_provider_error_message_from_text(&error_text, &provider_label)
        {
            return Err(provider_error);
        }
        return Err(format!(
            "Custom provider image JSON fallback API error {}: {}",
            status,
            compact_response_preview(&error_text, 800)
        ));
    }

    let response_text = error_text;
    let value = parse_provider_json_response(
        &response_text,
        &format!("Custom provider image JSON fallback API {}", endpoint),
    )?;
    if let Some(urls) = serialize_image_outputs_if_multiple(&value) {
        return Ok(urls);
    }
    if let Some(url) = find_first_image_output(&value) {
        return Ok(url);
    }
    if should_poll_custom_image_task(extra_params) || is_pending_custom_task_response(&value) {
        if let Some(task_id) = find_task_id(&value) {
            return poll_custom_image_task(&base_url, api_key, &task_id, &provider_label).await;
        }
    }
    if let Some(provider_error) = find_provider_error_message(&value, 0, &provider_label) {
        return Err(provider_error);
    }
    value
        .get("data")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(|item| {
            item.get("url")
                .and_then(Value::as_str)
                .map(ToString::to_string)
                .or_else(|| {
                    item.get("b64_json")
                        .and_then(Value::as_str)
                        .and_then(data_url_from_b64_json)
                })
        })
        .filter(|result| !result.trim().is_empty())
        .ok_or_else(|| {
            format!(
                "No image URL in custom provider image JSON fallback response: {}",
                value
            )
        })
}

async fn read_reference_image_bytes(source: &str) -> Result<(Vec<u8>, String), String> {
    if source.starts_with("data:") {
        use base64::Engine;
        let (meta, payload) = source
            .split_once(',')
            .ok_or_else(|| "Invalid data URL reference image".to_string())?;
        let mime = meta
            .strip_prefix("data:")
            .and_then(|value| value.split(';').next())
            .filter(|value| !value.is_empty())
            .unwrap_or("image/png")
            .to_string();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(payload)
            .map_err(|error| format!("Failed to decode reference image data URL: {}", error))?;
        return Ok((bytes, mime));
    }

    if let Some(asset_path) = decode_tauri_asset_url_path(source) {
        let path = PathBuf::from(asset_path);
        let bytes = tokio::fs::read(&path)
            .await
            .map_err(|error| format!("Failed to read reference image asset: {}", error))?;
        let mime = sniff_image_mime(&bytes)
            .or_else(|| image_mime_from_path(&path))
            .unwrap_or("image/png")
            .to_string();
        return Ok((bytes, mime));
    }

    if source.starts_with("http://") || source.starts_with("https://") {
        let response = reqwest::get(source)
            .await
            .map_err(|error| format!("Failed to fetch reference image: {}", error))?;
        if !response.status().is_success() {
            return Err(format!(
                "Failed to fetch reference image: {}",
                response.status()
            ));
        }
        let mime = response
            .headers()
            .get("content-type")
            .and_then(|value| value.to_str().ok())
            .unwrap_or("image/png")
            .to_string();
        let bytes = response
            .bytes()
            .await
            .map_err(|error| format!("Failed to read reference image body: {}", error))?
            .to_vec();
        return Ok((bytes, mime));
    }

    let path = source
        .strip_prefix("file://")
        .map(|value| PathBuf::from(value.replace("%20", " ")))
        .unwrap_or_else(|| PathBuf::from(source));
    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|error| format!("Failed to read reference image file: {}", error))?;
    let mime = sniff_image_mime(&bytes)
        .or_else(|| image_mime_from_path(&path))
        .unwrap_or("image/png")
        .to_string();
    Ok((bytes, mime))
}

fn decode_tauri_asset_url_path(value: &str) -> Option<String> {
    let trimmed = value.trim();
    let raw_path = if let Some(rest) = trimmed.strip_prefix("http://asset.localhost") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("https://asset.localhost") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("asset://") {
        match rest.find('/') {
            Some(index) => &rest[index..],
            None => "",
        }
    } else {
        return None;
    };

    let clean_path = raw_path.split(['?', '#']).next().unwrap_or(raw_path).trim();
    if clean_path.is_empty() {
        return None;
    }

    let decoded = urlencoding::decode(clean_path)
        .map(|value| value.into_owned())
        .unwrap_or_else(|_| clean_path.to_string());
    if cfg!(target_os = "windows")
        && decoded.starts_with('/')
        && decoded.len() > 2
        && decoded.as_bytes().get(2) == Some(&b':')
    {
        Some(decoded[1..].to_string())
    } else {
        Some(decoded)
    }
}

async fn read_reference_media_bytes(source: &str) -> Result<(Vec<u8>, String), String> {
    if source.starts_with("data:") {
        use base64::Engine;
        let (meta, payload) = source
            .split_once(',')
            .ok_or_else(|| "Invalid data URL reference media".to_string())?;
        let mime = meta
            .strip_prefix("data:")
            .and_then(|value| value.split(';').next())
            .filter(|value| !value.is_empty())
            .unwrap_or("application/octet-stream")
            .to_string();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(payload)
            .map_err(|error| format!("Failed to decode reference media data URL: {}", error))?;
        return Ok((bytes, mime));
    }

    if source.starts_with("http://") || source.starts_with("https://") {
        let response = reqwest::get(source)
            .await
            .map_err(|error| format!("Failed to fetch reference media: {}", error))?;
        if !response.status().is_success() {
            return Err(format!(
                "Failed to fetch reference media: {}",
                response.status()
            ));
        }
        let mime = response
            .headers()
            .get("content-type")
            .and_then(|value| value.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_string();
        let bytes = response
            .bytes()
            .await
            .map_err(|error| format!("Failed to read reference media body: {}", error))?
            .to_vec();
        let mime = if mime == "application/octet-stream" {
            sniff_media_mime(&bytes)
                .unwrap_or(mime.as_str())
                .to_string()
        } else {
            mime
        };
        return Ok((bytes, mime));
    }

    let path = source
        .strip_prefix("file://")
        .map(|value| PathBuf::from(value.replace("%20", " ")))
        .unwrap_or_else(|| PathBuf::from(source));
    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|error| format!("Failed to read reference media file: {}", error))?;
    let mime = sniff_media_mime(&bytes)
        .or_else(|| media_mime_from_path(&path))
        .unwrap_or("application/octet-stream")
        .to_string();
    Ok((bytes, mime))
}

fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.len() >= 12
        && bytes[4..12].starts_with(b"ftyp")
        && (bytes[8..12].starts_with(b"avif") || bytes[8..12].starts_with(b"avis"))
    {
        return Some("image/avif");
    }
    None
}

fn sniff_media_mime(bytes: &[u8]) -> Option<&'static str> {
    if let Some(mime) = sniff_image_mime(bytes) {
        return Some(mime);
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        if bytes[8..12].starts_with(b"qt") {
            return Some("video/quicktime");
        }
        return Some("video/mp4");
    }
    if bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        return Some("video/webm");
    }
    if bytes.starts_with(b"RIFF") && bytes.len() >= 12 && &bytes[8..12] == b"WAVE" {
        return Some("audio/wav");
    }
    if bytes.starts_with(b"ID3") || bytes.starts_with(&[0xff, 0xfb]) {
        return Some("audio/mpeg");
    }
    None
}

fn image_mime_from_path(path: &PathBuf) -> Option<&'static str> {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "avif" => Some("image/avif"),
        _ => None,
    }
}

fn media_mime_from_path(path: &PathBuf) -> Option<&'static str> {
    image_mime_from_path(path).or_else(|| {
        match path
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str()
        {
            "mp4" | "m4v" => Some("video/mp4"),
            "mov" => Some("video/quicktime"),
            "webm" => Some("video/webm"),
            "mp3" => Some("audio/mpeg"),
            "wav" => Some("audio/wav"),
            "m4a" => Some("audio/mp4"),
            "aac" => Some("audio/aac"),
            "ogg" => Some("audio/ogg"),
            "flac" => Some("audio/flac"),
            _ => None,
        }
    })
}

fn image_extension_for_mime(mime: &str) -> &'static str {
    match mime
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/avif" => "avif",
        _ => "png",
    }
}

enum CustomTextAttemptError {
    Retryable(String),
    Fatal(String),
}

/// 408/429/502/503/504 属于网关侧的瞬时失败；长文本分析（分镜、素材提取）
/// 在首领这类中转网关上偶发 504，原样抛给用户会直接导致「分镜 0 个镜头」。
fn is_transient_text_gateway_status(status: u16) -> bool {
    matches!(status, 408 | 429 | 502 | 503 | 504)
}

async fn generate_custom_openai_text(
    base_url: String,
    api_key: &str,
    model: &str,
    prompt: String,
    interface_template: &str,
    extra_params: Option<&HashMap<String, Value>>,
    provider_label: String,
) -> Result<String, String> {
    const MAX_ATTEMPTS: usize = 3;
    let mut last_error = String::new();
    for attempt in 0..MAX_ATTEMPTS {
        match generate_custom_openai_text_once(
            base_url.clone(),
            api_key,
            model,
            prompt.clone(),
            interface_template,
            extra_params,
            provider_label.clone(),
        )
        .await
        {
            Ok(text) => return Ok(text),
            Err(CustomTextAttemptError::Fatal(message)) => return Err(message),
            Err(CustomTextAttemptError::Retryable(message)) => {
                last_error = message;
                if attempt + 1 < MAX_ATTEMPTS {
                    eprintln!(
                        "[ai] transient custom text error (attempt {}/{}): {}",
                        attempt + 1,
                        MAX_ATTEMPTS,
                        last_error
                    );
                    tokio::time::sleep(Duration::from_millis(900 * (attempt as u64 + 1))).await;
                }
            }
        }
    }
    Err(format!(
        "{}。已自动重试 {} 次仍未通过，请稍后重试；若反复出现在分镜/素材分析这类长请求上，请缩短单次分析内容、减少同时进行的生成任务，或更换文本模型 / 供应商。",
        last_error,
        MAX_ATTEMPTS - 1
    ))
}

async fn generate_custom_openai_text_once(
    base_url: String,
    api_key: &str,
    model: &str,
    prompt: String,
    interface_template: &str,
    extra_params: Option<&HashMap<String, Value>>,
    provider_label: String,
) -> Result<String, CustomTextAttemptError> {
    let use_responses = interface_template == "openai-responses";
    let endpoint_base = if is_apilio_provider(&base_url) {
        format!("{}/v1", base_url)
    } else {
        base_url
    };
    let endpoint = if use_responses {
        format!("{}/responses", endpoint_base)
    } else {
        format!("{}/chat/completions", endpoint_base)
    };
    let client = crate::ai::build_http_client();
    let mut body = if use_responses {
        serde_json::json!({
            "model": model,
            "input": prompt
        })
    } else {
        serde_json::json!({
            "model": model,
            "messages": [{ "role": "user", "content": prompt }]
        })
    };
    apply_custom_generation_extra_params(&mut body, extra_params, "text");
    // 中转网关（如首领 AI）对非流式长请求通常 60 秒就回 504，但上游模型仍会跑完并计费。
    // 改成流式拉取：token 持续返回，网关不会因为长时间没有响应而断开。
    if !use_responses {
        body["stream"] = Value::Bool(true);
    }

    let response = client
        .post(&endpoint)
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|error| {
            let retryable = error.is_timeout() || error.is_connect();
            let message = format!("{} 请求发送失败：{}", provider_label, error);
            if retryable {
                CustomTextAttemptError::Retryable(message)
            } else {
                CustomTextAttemptError::Fatal(message)
            }
        })?;

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_default();
        if let Some(provider_error) =
            find_provider_error_message_from_text(&error_text, &provider_label)
        {
            return Err(CustomTextAttemptError::Fatal(provider_error));
        }
        let message = format!(
            "Custom provider API error {}: {}",
            status,
            compact_response_preview(&error_text, 800)
        );
        return Err(if is_transient_text_gateway_status(status.as_u16()) {
            CustomTextAttemptError::Retryable(message)
        } else {
            CustomTextAttemptError::Fatal(message)
        });
    }

    let is_stream = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.to_ascii_lowercase().contains("text/event-stream"));
    if is_stream {
        return read_custom_openai_text_stream(response, &provider_label).await;
    }

    let response_text = response.text().await.unwrap_or_default();
    let value = parse_provider_json_response(
        &response_text,
        &format!("Custom provider text API {}", endpoint),
    )
    .map_err(CustomTextAttemptError::Fatal)?;
    if let Some(provider_error) = find_provider_error_message(&value, 0, &provider_label) {
        return Err(CustomTextAttemptError::Fatal(provider_error));
    }
    let text = value
        .get("output_text")
        .and_then(Value::as_str)
        .map(ToString::to_string)
        .or_else(|| {
            value
                .get("choices")
                .and_then(Value::as_array)
                .and_then(|items| items.first())
                .and_then(|item| {
                    item.get("message")
                        .and_then(|message| message.get("content"))
                        .and_then(Value::as_str)
                        .or_else(|| item.get("text").and_then(Value::as_str))
                })
                .map(ToString::to_string)
        })
        .or_else(|| find_first_text_in_value(&value));
    text.filter(|result| !result.trim().is_empty())
        .ok_or_else(|| {
            CustomTextAttemptError::Fatal("模型未返回正式答复，请调整问题或更换文本模型。".into())
        })
}

/// 部分网关不发送 [DONE]：普通文本直接当完整结果；JSON 结构化输出只有能解析
/// 才算完整，否则视为被网关截断，交给上层重试，避免把半截 JSON 当成模型输出。
fn custom_stream_text_is_complete(text: &str) -> bool {
    let mut cleaned = text.trim();
    if cleaned.starts_with("```") {
        cleaned = cleaned
            .trim_start_matches("```json")
            .trim_start_matches("```")
            .trim_end_matches("```")
            .trim();
    }
    if cleaned.is_empty() {
        return false;
    }
    if cleaned.starts_with('{') || cleaned.starts_with('[') {
        return serde_json::from_str::<Value>(cleaned).is_ok();
    }
    true
}

fn final_chat_content(content: String) -> Result<String, CustomTextAttemptError> {
    if content.trim().is_empty() {
        return Err(CustomTextAttemptError::Fatal("模型未返回正式答复，请调整问题或更换文本模型。".into()));
    }
    Ok(content)
}

async fn read_custom_openai_text_stream(
    response: reqwest::Response,
    provider_label: &str,
) -> Result<String, CustomTextAttemptError> {
    use futures_util::StreamExt;

    let mut stream = response.bytes_stream();
    let mut pending = Vec::<u8>::new();
    let mut content = String::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| {
            CustomTextAttemptError::Retryable(format!(
                "{} 流式响应中断：{}",
                provider_label, error
            ))
        })?;
        pending.extend_from_slice(&chunk);
        loop {
            let Some(position) = pending.iter().position(|byte| *byte == b'\n') else { break };
            let line = String::from_utf8_lossy(&pending[..position]).trim().to_string();
            pending.drain(..=position);
            let Some(data) = line.strip_prefix("data:") else { continue };
            let data = data.trim();
            if data.is_empty() {
                continue;
            }
            if data == "[DONE]" {
                return final_chat_content(content);
            }
            let Ok(value) = serde_json::from_str::<Value>(data) else { continue };
            if let Some(provider_error) = find_provider_error_message(&value, 0, provider_label) {
                return Err(CustomTextAttemptError::Fatal(provider_error));
            }
            let Some(delta) = value.pointer("/choices/0/delta") else { continue };
            if let Some(text) = delta.get("content").and_then(Value::as_str) {
                content.push_str(text);
            }
        }
    }
    let text = final_chat_content(content)?;
    if custom_stream_text_is_complete(&text) {
        return Ok(text);
    }
    Err(CustomTextAttemptError::Retryable(format!(
        "{} 流式响应在完成前断开（没有收到 [DONE]）：网关可能在长请求超时后切断了连接",
        provider_label
    )))
}

fn find_first_text_in_value(value: &Value) -> Option<String> {
    if let Some(text) = value.as_str() {
        let trimmed = text.trim();
        if !trimmed.is_empty()
            && !trimmed.starts_with("http://")
            && !trimmed.starts_with("https://")
        {
            return Some(trimmed.to_string());
        }
        return None;
    }

    if let Some(items) = value.as_array() {
        for item in items {
            if let Some(text) = find_first_text_in_value(item) {
                return Some(text);
            }
        }
        return None;
    }

    let object = value.as_object()?;
    for key in ["text", "lyrics", "content", "message", "output_text"] {
        if let Some(found) = object.get(key).and_then(find_first_text_in_value) {
            return Some(found);
        }
    }
    for key in ["output", "data", "result"] {
        if let Some(found) = object.get(key).and_then(find_first_text_in_value) {
            return Some(found);
        }
    }
    None
}

/// 502/504 这类网关错误经常直接回一整页 HTML，原样抛给界面既看不懂又会撑爆提示区域。
fn looks_like_html_error_page(text: &str) -> bool {
    let head: String = text.chars().take(240).collect::<String>().to_ascii_lowercase();
    head.contains("<!doctype html") || head.contains("<html")
}

fn html_error_page_summary(text: &str) -> String {
    let lower = text.to_ascii_lowercase();
    let title = lower
        .find("<title>")
        .and_then(|start| {
            let rest = &text[start + "<title>".len()..];
            rest.find("</title>").map(|end| rest[..end].trim().to_string())
        })
        .filter(|value| !value.is_empty());
    match title {
        Some(value) => format!("供应商网关返回 HTML 错误页（{}）", value),
        None => "供应商网关返回 HTML 错误页".to_string(),
    }
}

fn compact_response_preview(text: &str, max_chars: usize) -> String {
    let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if looks_like_html_error_page(&compact) {
        return html_error_page_summary(&compact);
    }
    let preview: String = compact.chars().take(max_chars).collect();
    if compact.chars().count() > max_chars {
        format!("{}...", preview)
    } else {
        preview
    }
}

fn parse_provider_json_response(text: &str, context: &str) -> Result<Value, String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err(format!("{} returned an empty response body", context));
    }
    if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
        return Ok(value);
    }

    let mut stream_values = Vec::new();
    for line in trimmed.lines() {
        let payload = line
            .trim()
            .strip_prefix("data:")
            .map(str::trim)
            .unwrap_or("");
        if payload.is_empty() || payload == "[DONE]" {
            continue;
        }
        if let Ok(value) = serde_json::from_str::<Value>(payload) {
            stream_values.push(value);
        }
    }
    if !stream_values.is_empty() {
        return Ok(Value::Array(stream_values));
    }

    if find_first_string_url(&Value::String(trimmed.to_string())).is_some() {
        return Ok(Value::String(trimmed.to_string()));
    }

    serde_json::from_str::<Value>(trimmed).map_err(|error| {
        let preview = compact_response_preview(trimmed, 600);
        if preview.is_empty() {
            format!("{} returned non-JSON response: {}", context, error)
        } else {
            format!(
                "{} returned non-JSON response: {}；body: {}",
                context, error, preview
            )
        }
    })
}

#[allow(dead_code)]
fn _legacy_extract_chat_text(value: &Value) -> Option<String> {
    value
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(|item| {
            item.get("message")
                .and_then(|message| message.get("content"))
                .and_then(Value::as_str)
                .or_else(|| item.get("text").and_then(Value::as_str))
        })
        .map(ToString::to_string)
}

async fn generate_custom_openai_audio(
    base_url: String,
    api_key: &str,
    model: &str,
    prompt: String,
    extra_params: Option<&HashMap<String, Value>>,
    provider_label: String,
) -> Result<String, String> {
    use base64::Engine;

    let endpoint = format!("{}/audio/speech", base_url);
    let client = crate::ai::build_http_client();
    let mut body = serde_json::json!({
        "model": model,
        "input": prompt,
        "voice": "alloy"
    });
    apply_custom_generation_extra_params(&mut body, extra_params, "audio");
    if body
        .get("voice")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default()
        .is_empty()
    {
        body["voice"] = serde_json::json!("alloy");
    }

    let response = client
        .post(endpoint)
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|error| error.to_string())?;

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_default();
        if let Some(provider_error) =
            find_provider_error_message_from_text(&error_text, &provider_label)
        {
            return Err(provider_error);
        }
        return Err(format!(
            "Custom provider API error {}: {}",
            status,
            compact_response_preview(&error_text, 800)
        ));
    }

    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("audio/mpeg")
        .to_string();
    let bytes = response.bytes().await.map_err(|error| error.to_string())?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{};base64,{}", content_type, encoded))
}

fn first_audio_value(value: &Value, format: &str) -> Option<String> {
    use base64::Engine;

    match value {
        Value::String(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return None;
            }
            if trimmed.starts_with("data:audio/")
                || trimmed.starts_with("http://")
                || trimmed.starts_with("https://")
            {
                return Some(trimmed.to_string());
            }
            if trimmed.len() >= 128
                && trimmed.bytes().all(|byte| {
                    byte.is_ascii_alphanumeric()
                        || matches!(byte, b'+' | b'/' | b'=' | b'\r' | b'\n')
                })
            {
                let mime = match format {
                    "mp3" => "audio/mpeg",
                    "m4a" => "audio/mp4",
                    "ogg_opus" => "audio/ogg",
                    _ => "audio/wav",
                };
                if base64::engine::general_purpose::STANDARD
                    .decode(trimmed.as_bytes())
                    .is_ok()
                {
                    return Some(format!("data:{};base64,{}", mime, trimmed));
                }
            }
            None
        }
        Value::Array(items) => items
            .iter()
            .find_map(|item| first_audio_value(item, format)),
        Value::Object(object) => {
            for key in [
                "audio_url",
                "audioUrl",
                "download_url",
                "downloadUrl",
                "url",
                "file_url",
                "fileUrl",
                "b64_audio",
                "audio_base64",
                "base64_audio",
                "data",
                "output",
                "result",
                "response",
            ] {
                if let Some(candidate) = object
                    .get(key)
                    .and_then(|item| first_audio_value(item, format))
                {
                    return Some(candidate);
                }
            }
            object
                .values()
                .find_map(|item| first_audio_value(item, format))
        }
        _ => None,
    }
}

async fn generate_ark_audio(
    api_key: &str,
    model: &str,
    prompt: String,
    interface_template: &str,
    extra_params: Option<&HashMap<String, Value>>,
    provider_label: String,
) -> Result<String, String> {
    use base64::Engine;

    let format = extra_params
        .and_then(|params| params.get("format"))
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .unwrap_or("wav");
    let sample_rate = extra_params
        .and_then(|params| params.get("sample_rate"))
        .and_then(Value::as_i64)
        .unwrap_or(24000);
    let pitch = extra_params
        .and_then(|params| params.get("pitch"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let speech_rate = extra_params
        .and_then(|params| params.get("speech_rate"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let loudness_rate = extra_params
        .and_then(|params| params.get("loudness_rate"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let endpoint = if interface_template == "ark-tts" {
        "https://openspeech.bytedance.com/api/v3/tts/unidirectional"
    } else {
        "https://openspeech.bytedance.com/api/v3/tts/create"
    };
    let resource_id = if interface_template == "ark-tts" {
        "seed-tts-2.0"
    } else {
        "seed-audio-1.0"
    };
    let request_id = Uuid::new_v4().to_string();
    let body = if interface_template == "ark-tts" {
        let speaker = extra_params
            .and_then(|params| params.get("speaker_id"))
            .and_then(Value::as_str)
            .filter(|value| !value.trim().is_empty())
            .unwrap_or("zh_female_vv_uranus_bigtts");
        serde_json::json!({
            "user": { "uid": "huayi-canvas" },
            "req_params": {
                "text": prompt,
                "speaker": speaker,
                "audio_params": {
                    "format": format,
                    "sample_rate": sample_rate,
                    "speech_rate": speech_rate,
                    "loudness_rate": loudness_rate,
                    "pitch": pitch
                }
            }
        })
    } else {
        let audio_model = if model.trim().is_empty() || model.contains("doubao-seed-audio") {
            "seed-audio-1.0"
        } else {
            model
        };
        serde_json::json!({
            "model": audio_model,
            "text_prompt": prompt,
            "audio_config": {
                "format": format,
                "sample_rate": sample_rate,
                "pitch_rate": pitch,
                "speech_rate": speech_rate,
                "loudness_rate": loudness_rate
            },
            "watermark": {}
        })
    };

    let response = crate::ai::build_http_client()
        .post(endpoint)
        .header("X-Api-Key", api_key)
        .header("X-Api-Resource-Id", resource_id)
        .header("X-Api-Request-Id", request_id)
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("application/json")
        .to_string();
    let status = response.status();
    let bytes = response.bytes().await.map_err(|error| error.to_string())?;
    if !status.is_success() {
        let error_text = String::from_utf8_lossy(&bytes);
        if let Some(provider_error) =
            find_provider_error_message_from_text(&error_text, &provider_label)
        {
            return Err(provider_error);
        }
        return Err(format!(
            "{} 音频接口错误 {}: {}",
            provider_label,
            status,
            compact_response_preview(&error_text, 800)
        ));
    }
    if !content_type.to_ascii_lowercase().contains("json") {
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        return Ok(format!("data:{};base64,{}", content_type, encoded));
    }

    let value: Value = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).to_string()));
    if let Some(audio) = first_audio_value(&value, format) {
        return Ok(audio);
    }
    let error_text = String::from_utf8_lossy(&bytes);
    if let Some(provider_error) =
        find_provider_error_message_from_text(&error_text, &provider_label)
    {
        return Err(provider_error);
    }
    Err(format!(
        "{} 音频接口未返回可识别的音频数据: {}",
        provider_label,
        compact_response_preview(&error_text, 800)
    ))
}

fn normalize_custom_image_size(size: &str, aspect_ratio: &str) -> String {
    let trimmed_size = size.trim();
    if trimmed_size.contains('x') || trimmed_size == "auto" {
        return trimmed_size.to_string();
    }

    let long_side = resolve_custom_image_long_side(trimmed_size);
    let (ratio_width, ratio_height) =
        parse_custom_aspect_ratio_parts(aspect_ratio).unwrap_or((1, 1));
    let max_part = ratio_width.max(ratio_height).max(1);
    let scale = ((long_side / max_part).max(1) / 8).max(1) * 8;
    let width = ratio_width.saturating_mul(scale).max(8);
    let height = ratio_height.saturating_mul(scale).max(8);

    format!("{}x{}", width, height)
}

fn is_runapi_image_request(base_url: &str, model: &str) -> bool {
    let base_url = base_url.to_ascii_lowercase();
    let model = model.to_ascii_lowercase();
    base_url.contains("runapi") && !model.trim().is_empty()
}

fn is_tokenmix_gemini_image_request(base_url: &str, model: &str) -> bool {
    base_url.to_ascii_lowercase().contains("tokenmix")
        && model.to_ascii_lowercase().contains("gemini")
}

fn is_json_reference_image_edit(base_url: &str, model: &str) -> bool {
    is_runapi_image_request(base_url, model)
        || is_tokenmix_gemini_image_request(base_url, model)
        || (is_apimart_provider_base_url(base_url)
            && is_apimart_keyword_resolution_image_model(model))
}

fn normalize_custom_image_size_for_provider(
    base_url: &str,
    model: &str,
    size: &str,
    aspect_ratio: &str,
) -> String {
    if is_runapi_image_request(base_url, model) || is_tokenmix_gemini_image_request(base_url, model)
    {
        let normalized = size.trim().to_ascii_uppercase();
        if matches!(normalized.as_str(), "0.5K" | "1K" | "2K" | "4K" | "AUTO") {
            return normalized;
        }
    }
    let normalized = normalize_custom_image_size(size, aspect_ratio);
    if is_wawazz_provider_base_url(base_url) {
        return normalize_wawazz_minimum_size(&normalized);
    }
    if model.to_ascii_lowercase().contains("seedream-5")
        || model.to_ascii_lowercase().contains("seedream5")
    {
        normalize_seedream5_minimum_size(&normalized)
    } else {
        normalized
    }
}

fn is_wawazz_provider_base_url(base_url: &str) -> bool {
    base_url.to_ascii_lowercase().contains("wawazz")
}

/// WAWA ZZ rejects dimensions below 655,360 total pixels. Keep the selected
/// aspect ratio while rounding both sides to the required 16-pixel grid.
fn normalize_wawazz_minimum_size(size: &str) -> String {
    const MIN_PIXELS: u64 = 655_360;
    let Some((width, height)) = size.split_once('x').and_then(|(width, height)| {
        Some((
            width.trim().parse::<u32>().ok()?,
            height.trim().parse::<u32>().ok()?,
        ))
    }) else {
        return size.to_string();
    };
    if width == 0 || height == 0 || (width as u64) * (height as u64) >= MIN_PIXELS {
        return format!("{}x{}", width, height);
    }

    let scale = (MIN_PIXELS as f64 / (width as f64 * height as f64)).sqrt();
    let next_width = ((width as f64 * scale).ceil() as u32).div_ceil(16) * 16;
    let next_height = ((height as f64 * scale).ceil() as u32).div_ceil(16) * 16;
    format!("{}x{}", next_width.max(16), next_height.max(16))
}

fn normalize_seedream5_minimum_size(size: &str) -> String {
    let Some((width, height)) = size.split_once('x').and_then(|(width, height)| {
        Some((
            width.trim().parse::<u32>().ok()?,
            height.trim().parse::<u32>().ok()?,
        ))
    }) else {
        return size.to_string();
    };
    if width == 0 || height == 0 || (width as u64) * (height as u64) >= 3_686_400 {
        return format!("{}x{}", width, height);
    }
    let ratio = width as f64 / height as f64;
    let next_height = ((3_686_400_f64 / ratio).sqrt().ceil() as u32).div_ceil(8) * 8;
    let next_width = ((next_height as f64 * ratio).ceil() as u32).div_ceil(8) * 8;
    format!("{}x{}", next_width.max(8), next_height.max(8))
}

fn resolve_custom_image_long_side(size: &str) -> u32 {
    match size.trim().to_uppercase().as_str() {
        // 华艺 API 的 pear 图片按 1K/2K/4K/8K 分档，档位决定实际在架模型（像素由网关按档位覆盖），
        // 这里只是把档位换算成长边像素发给上游，多认几档免得 8K 被压成 1K。
        "8K" => 8192,
        "4K" => 4096,
        "3K" => 3072,
        "2K" => 2048,
        "1.5K" => 1536,
        _ => 1024,
    }
}

fn parse_custom_aspect_ratio_parts(aspect_ratio: &str) -> Option<(u32, u32)> {
    let (width, height) = aspect_ratio.trim().split_once(':')?;
    let width = width.trim().parse::<u32>().ok()?;
    let height = height.trim().parse::<u32>().ok()?;
    if width == 0 || height == 0 {
        return None;
    }

    let divisor = greatest_common_divisor(width, height);
    Some((width / divisor, height / divisor))
}

fn greatest_common_divisor(mut a: u32, mut b: u32) -> u32 {
    while b != 0 {
        let temp = b;
        b = a % b;
        a = temp;
    }

    a.max(1)
}

#[cfg(test)]
mod tests {
    #[test]
    fn empty_chat_content_never_becomes_a_reply() {
        assert!(super::final_chat_content("  ".into()).is_err());
        assert_eq!(super::final_chat_content("正文".into()).ok().as_deref(), Some("正文"));
    }

    use super::{
        apply_apimart_image_body_compat, apply_apimart_video_body_compat,
        build_apimart_minimal_image_body, build_custom_video_poll_endpoints,
        is_apimart_json_truncation_error, is_apimart_multipart_compatibility_error,
        is_apimart_video_reference_model, is_insufficient_credits_text,
        is_json_reference_image_edit, is_magi_2_model,
        apimart_upload_kind_for_mime, find_provider_error_message_from_text,
        is_magi_2_acceptable_media_url, is_magi_2_public_media_url, normalize_apimart_image_mime,
        normalize_custom_image_size_for_provider, normalize_seedream5_minimum_size,
        normalize_wawazz_minimum_size, resolve_apimart_image_model,
        validate_magi_2_reference_urls, build_clean_custom_video_body,
        is_pixel_dimensions_size, is_resolution_alias_size, is_video_protocol_shape_error,
        build_custom_video_body_without_resolution, is_unsupported_resolution_error,
        grsai_draw_task_id,
    };
    use serde_json::{json, Value};
    use std::collections::HashMap;

    /// 网关把「模型名里已固定档位，却又带了 resolution」判成 Unsupported resolution。
    /// 首领AI（New API 系）只要 `size` 且必须是像素尺寸：降级 body 必须把档位折成
    /// 「宽x高」，同时不再带 resolution，其余标准字段与素材照旧保留。
    #[test]
    fn unsupported_resolution_retry_drops_only_resolution_fields() {
        let body = json!({
            "model": "happywan-720p",
            "prompt": "雪夜",
            "size": "720p",
            "aspect_ratio": "16:9",
            "resolution": "1080p",
            "quality": "high",
            "image_url": "https://example.com/a.png",
            "duration": 24
        });
        assert!(is_unsupported_resolution_error(
            r#"{"error":{"message":"Unsupported resolution (request id: x)"}}"#
        ));
        assert!(!is_unsupported_resolution_error(
            r#"{"error":{"message":"Invalid pixel dimensions"}}"#
        ));

        let retried = build_custom_video_body_without_resolution(&body).expect("应能构造降级 body");
        assert_eq!(retried.get("model"), Some(&json!("happywan-720p")));
        assert_eq!(retried.get("prompt"), Some(&json!("雪夜")));
        assert_eq!(retried.get("duration"), Some(&json!(24)));
        assert_eq!(retried.get("aspect_ratio"), Some(&json!("16:9")));
        assert_eq!(
            retried.get("image_url"),
            Some(&json!("https://example.com/a.png"))
        );
        assert!(retried.get("resolution").is_none(), "resolution 必须去掉");
        assert!(retried.get("quality").is_none(), "quality 一并去掉");
        // 1080p + 16:9 = 1920x1080，档位信息靠像素尺寸保住
        assert_eq!(retried.get("size"), Some(&json!("1920x1080")));
    }

    #[test]
    fn resolution_alias_maps_to_pixel_size() {
        assert_eq!(
            super::resolution_pixel_size("720p", "16:9"),
            Some("1280x720".to_string())
        );
        assert_eq!(
            super::resolution_pixel_size("720p", "9:16"),
            Some("720x1280".to_string())
        );
        assert_eq!(
            super::resolution_pixel_size("1080p", "1:1"),
            Some("1080x1080".to_string())
        );
        // 未知档位不瞎猜，交给网关默认
        assert_eq!(super::resolution_pixel_size("auto", "16:9"), None);
    }

    #[test]
    fn kling_v4_first_last_frame_uses_image_with_roles() {
        let mut extra = HashMap::new();
        extra.insert("video_generation_mode".to_string(), json!("first_last_frame"));
        extra.insert("audio_setting".to_string(), json!("auto"));
        let mut body = json!({
            "model": "kling-v4",
            "prompt": "test",
            "size": "16:9",
            "aspect_ratio": "16:9",
            "resolution": "720p",
            "mode": "first_last_frame",
            "image": "https://example.com/first.png",
            "images": ["https://example.com/first.png", "https://example.com/last.png"]
        });

        apply_apimart_video_body_compat(
            &mut body,
            "kling-v4",
            "16:9",
            &[
                "https://example.com/first.png".to_string(),
                "https://example.com/last.png".to_string(),
            ],
            &[],
            &[],
            Some(&extra),
        );

        assert_eq!(body["image_with_roles"][0]["role"], json!("first_frame"));
        assert_eq!(
            body["image_with_roles"][0]["url"],
            json!("https://example.com/first.png")
        );
        assert_eq!(body["image_with_roles"][1]["role"], json!("last_frame"));
        assert_eq!(body["resolution"], json!("720p"));
        assert!(body.get("mode").is_none());
        assert!(body.get("size").is_none());
        assert!(body.get("image_urls").is_none());
        assert!(body.get("aspect_ratio").is_none());
        assert!(body.get("audio_setting").is_none());
    }

    #[test]
    fn kling_v4_universal_reference_keeps_reference_media() {
        let mut extra = HashMap::new();
        extra.insert(
            "video_generation_mode".to_string(),
            json!("universal_reference"),
        );
        let mut body = json!({
            "model": "kling-v4",
            "prompt": "test",
            "size": "16:9",
            "aspect_ratio": "16:9",
            "resolution": "1080p",
            "mode": "universal_reference",
            "images": ["https://example.com/ref.png"],
            "videos": ["https://example.com/ref.mp4"],
            "audios": ["https://example.com/ref.mp3"]
        });

        apply_apimart_video_body_compat(
            &mut body,
            "kling-v4",
            "16:9",
            &["https://example.com/ref.png".to_string()],
            &["https://example.com/ref.mp4".to_string()],
            &["https://example.com/ref.mp3".to_string()],
            Some(&extra),
        );

        assert_eq!(body["image_urls"], json!(["https://example.com/ref.png"]));
        assert_eq!(body["video_urls"], json!(["https://example.com/ref.mp4"]));
        assert_eq!(body["audio_urls"], json!(["https://example.com/ref.mp3"]));
        assert_eq!(body["omni_reference_task_type"], json!("reference"));
        assert_eq!(body["resolution"], json!("1080p"));
        assert!(body.get("mode").is_none());
    }

    #[test]
    fn keeps_keyword_resolution_for_runapi_and_tokenmix_gemini() {
        assert_eq!(
            normalize_custom_image_size_for_provider(
                "https://runapi.co/v1",
                "gpt-image-2",
                "4K",
                "21:9"
            ),
            "4K"
        );
        assert_eq!(
            normalize_custom_image_size_for_provider(
                "https://api.tokenmix.ai/v1",
                "gemini-3-pro-image-preview",
                "0.5K",
                "21:9"
            ),
            "0.5K"
        );
    }

    #[test]
    fn raises_wawazz_subminimum_dimensions_on_16_pixel_grid() {
        // 实现按最小像素数（655360）等比放大并对齐 16 像素网格，不再固定跳到 1280x720。
        assert_eq!(normalize_wawazz_minimum_size("1024x576"), "1088x608");
        assert_eq!(normalize_wawazz_minimum_size("1024x1024"), "1024x1024");
    }

    #[test]
    fn seedream_wide_sizes_meet_minimum_pixel_count() {
        let normalized = normalize_custom_image_size_for_provider(
            "https://api.tokenmix.ai/v1",
            "seedream-5.0",
            "2K",
            "21:9",
        );
        let (width, height) = normalized.split_once('x').unwrap();
        let pixels = width.parse::<u64>().unwrap() * height.parse::<u64>().unwrap();
        assert!(pixels >= 3_686_400);
        assert_eq!(normalized, "2952x1264");
        assert_eq!(normalize_seedream5_minimum_size("4032x1728"), "4032x1728");
    }

    #[test]
    fn json_reference_edit_is_used_for_builtin_keyword_providers() {
        assert!(is_json_reference_image_edit(
            "https://api.apib.ai/v1",
            "gpt-image-2"
        ));
        assert!(is_json_reference_image_edit(
            "https://runapi.co/v1",
            "seedream-5.0"
        ));
        assert!(is_json_reference_image_edit(
            "https://api.tokenmix.ai/v1",
            "gemini-3-pro-image-preview"
        ));
        assert!(!is_json_reference_image_edit(
            "https://api.example.com/v1",
            "gpt-image-2"
        ));
    }

    #[test]
    fn apimart_keeps_21_9_and_large_resolution_keywords() {
        let mut body = json!({
            "model": "gpt-image-2",
            "size": "4096x1728"
        });
        apply_apimart_image_body_compat(
            &mut body,
            "https://api.apib.ai/v1",
            "gpt-image-2",
            "4K",
            "21:9",
        );
        assert_eq!(body["size"], "21:9");
        assert_eq!(body["resolution"], "4k");
        assert!(body.get("aspect_ratio").is_none());
        assert!(body.get("ratio").is_none());
    }

    #[test]
    fn apimart_resolves_provider_model_variants() {
        use std::collections::HashMap;

        let mut official = HashMap::new();
        official.insert(
            "mart_model_variant".to_string(),
            json!("official"),
        );
        assert_eq!(
            resolve_apimart_image_model("gpt-image-2", Some(&official)),
            "gpt-image-2-official"
        );
        assert_eq!(
            resolve_apimart_image_model("gpt-image-2.5", None),
            "gpt-image-2.5-flare"
        );
        assert_eq!(
            resolve_apimart_image_model("jimeng-5.0", None),
            "doubao-seedream-5.0-lite"
        );
    }

    #[test]
    fn apimart_gpt_image_edit_uses_only_documented_json_fields() {
        let mut body = json!({
            "model": "gpt-image-2",
            "prompt": "把图片改成水彩风格",
            "n": 1,
            "size": "2K",
            "response_format": "url",
            "image": "data:image/png;base64,old",
            "image_url": "data:image/png;base64,old",
            "image_urls": ["https://upload.apib.ai/f/image/reference.png"],
            "images": ["https://upload.apib.ai/f/image/reference.png"],
            "reference_images": ["https://upload.apib.ai/f/image/reference.png"]
        });

        apply_apimart_image_body_compat(
            &mut body,
            "https://api.apib.ai/v1",
            "gpt-image-2",
            "2K",
            "16:9",
        );

        assert_eq!(body["size"], "16:9");
        assert_eq!(body["resolution"], "2k");
        assert!(body.get("image_urls").is_some());
        assert!(body.get("image").is_none());
        assert!(body.get("image_url").is_none());
        assert!(body.get("images").is_none());
        assert!(body.get("reference_images").is_none());
        assert!(body.get("response_format").is_none());
    }

    #[test]
    fn apimart_search_requires_official_flash_and_explicit_opt_in() {
        for (model, search, images, keep_search, keep_images) in [
            ("gemini-3.1-flash-image-preview-official", true, true, true, true),
            ("gemini-3.1-flash-image-preview-official", true, false, true, false),
            ("gemini-3.1-flash-image-preview-official", false, true, false, false),
            ("gemini-3.1-flash-image-preview", true, true, false, false),
            ("gpt-image-2-official", true, true, false, false),
        ] {
            let mut body = json!({"model":model, "google_search":search, "google_image_search":images});
            apply_apimart_image_body_compat(
                &mut body, "https://api.apib.ai/v1", model, "2K", "1:1",
            );
            assert_eq!(body.get("google_search").is_some(), keep_search, "{model}");
            assert_eq!(body.get("google_image_search").is_some(), keep_images, "{model}");
        }
    }

    #[test]
    fn apimart_other_image_models_use_image_urls_and_ratio_size() {
        let mut body = json!({
            "model": "gemini-3.1-flash-image-preview",
            "prompt": "生成一张海报",
            "n": 1,
            "size": "2K",
            "resolution": "2K",
            "response_format": "url",
            "image": "data:image/png;base64,old",
            "image_url": "data:image/png;base64,old",
            "image_urls": ["https://upload.apib.ai/f/image/reference.png"],
            "images": ["https://upload.apib.ai/f/image/reference.png"],
            "reference_images": ["https://upload.apib.ai/f/image/reference.png"],
            "ratio": "1:1",
            "google_search": true
        });

        apply_apimart_image_body_compat(
            &mut body,
            "https://api.apib.ai/v1",
            "gemini-3.1-flash-image-preview",
            "2K",
            "16:9",
        );

        assert_eq!(body["size"], "16:9");
        assert_eq!(body["resolution"], "2K");
        assert!(body.get("image_urls").is_some());
        assert!(body.get("image").is_none());
        assert!(body.get("image_url").is_none());
        assert!(body.get("images").is_none());
        assert!(body.get("reference_images").is_none());
        assert!(body.get("response_format").is_none());
        assert!(body.get("ratio").is_none());
        assert!(body.get("google_search").is_none());
    }

    #[test]
    fn apimart_qwen_keeps_supported_extra_fields() {
        let mut body = json!({
            "model": "qwen-image-3.0",
            "prompt": "生成一张海报",
            "image_urls": ["https://upload.apib.ai/f/image/reference.png"],
            "negative_prompt": "模糊",
            "prompt_extend": true,
            "prompt_extend_mode": "direct",
            "nsfw_check": false,
            "unknown_legacy_field": true
        });

        apply_apimart_image_body_compat(
            &mut body,
            "https://api.apib.ai/v1",
            "qwen-image-3.0",
            "1K",
            "4:3",
        );

        assert_eq!(body["size"], "4:3");
        assert_eq!(body["resolution"], "1K");
        assert!(body.get("negative_prompt").is_some());
        assert!(body.get("prompt_extend").is_some());
        assert!(body.get("prompt_extend_mode").is_some());
        assert!(body.get("unknown_legacy_field").is_none());
    }

    #[test]
    fn apimart_json_retry_body_is_minimal_and_valid() {
        let body = json!({
            "model": "gemini-3.1-flash-image-preview",
            "prompt": "生成一张海报",
            "n": 1,
            "size": "16:9",
            "resolution": "2K",
            "image_urls": ["https://upload.apib.ai/f/image/reference.png"],
            "response_format": "url",
            "unknown_field": true
        });
        let minimal = build_apimart_minimal_image_body(&body);
        assert_eq!(
            minimal,
            json!({
                "model": "gemini-3.1-flash-image-preview",
                "prompt": "生成一张海报",
                "n": 1,
                "size": "16:9",
                "resolution": "2K",
                "image_urls": ["https://upload.apib.ai/f/image/reference.png"]
            })
        );
        assert!(is_apimart_json_truncation_error(
            400,
            r#"{"message":"unexpected end of JSON input"}"#
        ));
        assert!(!is_apimart_json_truncation_error(
            401,
            r#"{"message":"unexpected end of JSON input"}"#
        ));
    }

    #[test]
    fn video_poll_prefers_video_result_endpoints_before_generic_tasks() {
        let endpoints = build_custom_video_poll_endpoints(
            "https://api.apib.ai/v1",
            "https://api.apib.ai/v1/videos/generations",
            "task_example",
        );
        assert_eq!(
            endpoints.first().map(String::as_str),
            Some("https://api.apib.ai/v1/video/generations/task_example")
        );
        let canonical_index = endpoints
            .iter()
            .position(|item| item == "https://api.apib.ai/v1/video/generations/task_example")
            .unwrap();
        let generic_index = endpoints
            .iter()
            .position(|item| item == "https://api.apib.ai/v1/tasks/task_example")
            .unwrap();
        assert!(canonical_index < generic_index);
    }

    #[test]
    fn recognizes_apimart_multipart_compatibility_errors() {
        assert!(is_apimart_multipart_compatibility_error(
            r#"{"message":"missing or invalid file field: unexpected EOF"}"#
        ));
        assert!(!is_apimart_multipart_compatibility_error(
            r#"{"message":"invalid API key"}"#
        ));
    }

    #[test]
    fn normalizes_reference_image_mime_from_content() {
        assert_eq!(
            normalize_apimart_image_mime(
                &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a],
                "application/octet-stream"
            ),
            Some("image/png")
        );
        assert_eq!(
            normalize_apimart_image_mime(b"not-an-image", "image/jpeg; charset=utf-8"),
            Some("image/jpeg")
        );
        assert_eq!(
            normalize_apimart_image_mime(b"not-an-image", "application/octet-stream"),
            None
        );
    }

    #[test]
    fn transient_text_gateway_status_only_retries_gateway_codes() {
        use super::is_transient_text_gateway_status;
        assert!(is_transient_text_gateway_status(504));
        assert!(is_transient_text_gateway_status(502));
        assert!(!is_transient_text_gateway_status(400));
        assert!(!is_transient_text_gateway_status(401));
    }

    #[test]
    fn incomplete_stream_json_is_retryable_but_plain_text_is_not() {
        use super::custom_stream_text_is_complete;
        assert!(custom_stream_text_is_complete(r#"[{"shotId":1}]"#));
        assert!(custom_stream_text_is_complete("这是一段普通文案。"));
        assert!(custom_stream_text_is_complete("```json\n{\"a\":1}\n```"));
        assert!(!custom_stream_text_is_complete(
            r#"[{"shotId":1,"prompt":"半截"#
        ));
        assert!(!custom_stream_text_is_complete(""));
    }

    /// 模拟首领这类网关偶发 504：前两次回 504 网关页，第三次正常返回 SSE。
    /// 文本链路应自动重试并在第三次成功，而不是把 504 直接抛给分镜分析。
    #[test]
    fn custom_text_retries_504_then_succeeds() {
        use super::generate_custom_openai_text;
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;

        std::env::set_var("NO_PROXY", "127.0.0.1,localhost");
        std::env::set_var("no_proxy", "127.0.0.1,localhost");
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let hits = Arc::new(AtomicUsize::new(0));
        let server_hits = Arc::clone(&hits);
        let server = std::thread::spawn(move || {
            for attempt in 0..3 {
                let (mut socket, _) = listener.accept().unwrap();
                let mut buf = [0u8; 4096];
                let _ = socket.read(&mut buf);
                server_hits.fetch_add(1, Ordering::SeqCst);
                let response = if attempt < 2 {
                    let body = "<html><title>504 Gateway Time-Out</title></html>";
                    format!(
                        "HTTP/1.1 504 Gateway Timeout\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    )
                } else {
                    let chunk = "data: {\"choices\":[{\"delta\":{\"content\":\"正常\"}}]}\n\ndata: [DONE]\n\n";
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        chunk.len(),
                        chunk
                    )
                };
                let _ = socket.write_all(response.as_bytes());
                let _ = socket.flush();
            }
        });

        let runtime = tokio::runtime::Runtime::new().unwrap();
        let result = runtime.block_on(generate_custom_openai_text(
            format!("http://127.0.0.1:{}/v1", port),
            "sk-test",
            "mock-model",
            "测试".to_string(),
            "",
            None,
            "Mock".to_string(),
        ));
        server.join().unwrap();
        assert_eq!(hits.load(Ordering::SeqCst), 3, "504 应自动重试到第三次");
        assert_eq!(result.unwrap(), "正常");
    }

    /// 回归测试：Magi 2 / Kling V3 / Vidu Q3 的 audio 是布尔开关。
    /// 历史上 extra_params 会把音频 URL 写进 audio，服务端报
    /// 「Invalid request format: `audio` must be a boolean (true / false) (got: string)」。
    #[test]
    fn apimart_video_audio_url_never_stays_in_boolean_audio_field() {
        let mut extra = HashMap::new();
        extra.insert("video_generation_mode".to_string(), json!("universal_reference"));
        extra.insert("generate_audio".to_string(), json!(true));
        // 模拟旧调用方：把音频 URL 塞进 audio
        extra.insert(
            "audio".to_string(),
            json!("https://cdn.example.com/voice.mp3"),
        );
        let mut body = json!({
            "model": "magi-2",
            "prompt": "test",
            "size": "1080p",
            "aspect_ratio": "16:9",
            "resolution": "1080p",
            "duration": 5,
            "audio": "https://cdn.example.com/voice.mp3",
            "audio_url": "https://cdn.example.com/voice.mp3",
            "audios": ["https://cdn.example.com/voice.mp3"],
            "input": {
                "prompt": "test",
                "audio": "https://cdn.example.com/voice.mp3"
            }
        });

        apply_apimart_video_body_compat(
            &mut body,
            "magi-2",
            "16:9",
            &["https://cdn.example.com/ref.png".to_string()],
            &[],
            &["https://cdn.example.com/voice.mp3".to_string()],
            Some(&extra),
        );

        // audio 必须是布尔值或不存在，绝不能是字符串
        match body.get("audio") {
            None => {}
            Some(value) => assert!(
                value.is_boolean(),
                "顶层 audio 必须是布尔值，实际是：{value}"
            ),
        }
        match body.get("input").and_then(|input| input.get("audio")) {
            None => {}
            Some(value) => assert!(
                value.is_boolean(),
                "input.audio 必须是布尔值，实际是：{value}"
            ),
        }
        // 音频 URL 必须还在，不能因为修类型就丢掉音色参考。
        // Magi 2 走白名单重建后，官方音频参考字段是复数 audio_urls。
        let audio_value = body
            .get("audio_url")
            .and_then(|value| value.as_str())
            .or_else(|| {
                body.get("audio_urls")
                    .and_then(|value| value.as_array())
                    .and_then(|items| items.first())
                    .and_then(|value| value.as_str())
            });
        assert_eq!(audio_value, Some("https://cdn.example.com/voice.mp3"));
    }

    /// 回归测试：Kling V3 显式传布尔 audio=true 时，不能被音频 URL 覆盖成字符串。
    #[test]
    fn kling_v3_keeps_boolean_audio_switch() {
        let mut extra = HashMap::new();
        extra.insert("video_generation_mode".to_string(), json!("image_to_video"));
        extra.insert("audio".to_string(), json!(true));
        let mut body = json!({
            "model": "kling-v3",
            "prompt": "test",
            "size": "720p",
            "aspect_ratio": "16:9",
            "resolution": "std",
            "duration": 5
        });

        apply_apimart_video_body_compat(
            &mut body,
            "kling-v3",
            "16:9",
            &["https://cdn.example.com/ref.png".to_string()],
            &[],
            &["https://cdn.example.com/voice.mp3".to_string()],
            Some(&extra),
        );

        assert_eq!(
            body.get("audio").and_then(|value| value.as_bool()),
            Some(true),
            "Kling V3 的 audio 必须保持布尔 true，实际 body：{body}"
        );
    }

    /// 回归测试：Magi 2 必须走严格白名单，官方文档 Unsupported features 里的字段一个都不能漏出去。
    /// 实测报错：magi-2 has no std/pro mode; remove `mode` (it always outputs 1080p)
    #[test]
    fn magi_2_rebuilds_strict_whitelist_body() {
        let mut extra = HashMap::new();
        extra.insert(
            "video_generation_mode".to_string(),
            json!("universal_reference"),
        );
        extra.insert("generate_audio".to_string(), json!(true));
        extra.insert("negative_prompt".to_string(), json!("模糊, 低清"));
        extra.insert("multi_shot".to_string(), json!(false));
        extra.insert("audio_setting".to_string(), json!("auto"));
        extra.insert("watermark".to_string(), json!(false));
        // 模拟真实到达 compat 时的形态：前面的通用分支已经把一堆字段塞了进来
        let mut body = json!({
            "model": "magi-2",
            "prompt": "测试提示词",
            "size": "16:9",
            "aspect_ratio": "16:9",
            "resolution": "1080p",
            "duration": 5,
            "duration_seconds": 5,
            "mode": "universal_reference",
            "generation_mode": "universal_reference",
            "negative_prompt": "模糊, 低清",
            "multi_shot": false,
            "audio_setting": "auto",
            "watermark": false,
            "audio_url": "https://cdn.example.com/voice.mp3",
            "audio": "https://cdn.example.com/voice.mp3",
            "audios": ["https://cdn.example.com/voice.mp3"],
            "reference_audios": ["https://cdn.example.com/voice.mp3"],
            "image": "https://cdn.example.com/ref.png",
            "image_url": "https://cdn.example.com/ref.png",
            "reference_images": ["https://cdn.example.com/ref.png"],
            "input": {
                "prompt": "测试提示词",
                "mode": "universal_reference",
                "audio": "https://cdn.example.com/voice.mp3"
            }
        });

        apply_apimart_video_body_compat(
            &mut body,
            "magi-2",
            "16:9",
            &["https://cdn.example.com/ref.png".to_string()],
            &[],
            &["https://cdn.example.com/voice.mp3".to_string()],
            Some(&extra),
        );

        // 文档里所有 Unsupported features 都不能出现
        for forbidden in [
            "mode",
            "generation_mode",
            "negative_prompt",
            "multi_shot",
            "multi_prompt",
            "audio_setting",
            "camera_control",
            "audio",
            "audio_url",
            "video_url",
            "input",
            "image",
            "image_url",
            "reference_images",
            "size",
            "duration_seconds",
        ] {
            assert!(
                body.get(forbidden).is_none(),
                "Magi 2 不允许 `{forbidden}`，实际 body：{body}"
            );
        }
        // watermark: true 才是非法的，false 合法可保留
        if let Some(watermark) = body.get("watermark").and_then(|value| value.as_bool()) {
            assert!(!watermark, "watermark 只接受 false，实际 body：{body}");
        }
        // 必填与合法字段
        assert_eq!(
            body.get("model").and_then(|value| value.as_str()),
            Some("magi-2")
        );
        assert_eq!(
            body.get("resolution").and_then(|value| value.as_str()),
            Some("1080p")
        );
        assert_eq!(body.get("duration").and_then(|value| value.as_i64()), Some(5));
        assert_eq!(
            body.get("generate_audio").and_then(|value| value.as_bool()),
            Some(true)
        );
        // 音频参考走复数 audio_urls，不能被丢掉
        assert_eq!(
            body.get("audio_urls")
                .and_then(|value| value.as_array())
                .and_then(|items| items.first())
                .and_then(|value| value.as_str()),
            Some("https://cdn.example.com/voice.mp3")
        );
        // 参考模式：图片进 image_urls 且声明 reference
        assert_eq!(
            body.get("omni_reference_task_type")
                .and_then(|value| value.as_str()),
            Some("reference")
        );
        assert_eq!(
            body.get("image_urls")
                .and_then(|value| value.as_array())
                .map(|items| items.len()),
            Some(1)
        );
    }

    /// 回归测试：Magi 2 的 duration 超出 4~30 或被 clamp 回来，不会被服务端 400。
    #[test]
    fn magi_2_clamps_duration_into_valid_range() {
        let mut extra = HashMap::new();
        extra.insert("video_generation_mode".to_string(), json!("text_to_video"));
        let mut body = json!({
            "model": "magi-2",
            "prompt": "测试",
            "duration": 99,
            "aspect_ratio": "9:16"
        });

        apply_apimart_video_body_compat(
            &mut body,
            "magi-2",
            "9:16",
            &[],
            &[],
            &[],
            Some(&extra),
        );

        let duration = body.get("duration").and_then(|value| value.as_i64());
        assert_eq!(duration, Some(30), "duration 应被夹到上限 30，实际：{body}");
        assert_eq!(
            body.get("aspect_ratio").and_then(|value| value.as_str()),
            Some("9:16")
        );
        assert!(
            body.get("image_urls").is_none(),
            "纯文生视频不应带 image_urls，实际：{body}"
        );
        assert!(
            body.get("audio_urls").is_none(),
            "无音频参考时不应带 audio_urls，实际：{body}"
        );
    }

    /// 回归测试：Magi 2 只接受公网 HTTP(S) URL。
    /// 实测报错：Invalid format for image_urls[0]. Only http/https URL or data:image base64 are supported.
    /// 本地路径（分镜参考图存在 AppData 里）和 asset:// 私有素材都必须判为非法。
    #[test]
    fn magi_2_rejects_local_and_asset_reference_urls() {
        assert!(is_magi_2_public_media_url("https://cdn.example.com/a.png"));
        assert!(is_magi_2_public_media_url("http://cdn.example.com/a.png"));
        assert!(!is_magi_2_public_media_url(
            r"C:\Users\JH\AppData\Roaming\com.huayi.canvas\images\abc.png"
        ));
        assert!(
            !is_magi_2_public_media_url("asset://localhost/abc.png"),
            "magi-2 不支持 asset:// 私有素材"
        );
        assert!(!is_magi_2_public_media_url("https://localhost/a.png"));
        assert!(!is_magi_2_public_media_url("https://127.0.0.1/a.png"));
        assert!(!is_magi_2_public_media_url("data:image/png;base64,AAAA"));
        // data URL 不是"公网地址"，但 magi-2 明确支持，所以属于可接受素材
        assert!(
            is_magi_2_acceptable_media_url("data:image/png;base64,AAAA"),
            "magi-2 的 image_urls 支持 data:image base64"
        );
        assert!(!is_magi_2_acceptable_media_url("asset://localhost/a.png"));
        // 音频/视频也走 base64 兜底（中转站上传接口整体不可用时唯一出路）
        assert!(is_magi_2_acceptable_media_url("data:audio/mpeg;base64,AAAA"));
        assert!(is_magi_2_acceptable_media_url("data:video/mp4;base64,AAAA"));
        assert!(is_magi_2_acceptable_media_url(
            "https://cdn.example.com/a.png"
        ));
    }

    /// 回归测试：上传后仍有非法地址时，必须在本地报错并指出是哪个素材，
    /// 而不是把本地路径发给服务端再被 400。
    #[test]
    fn magi_2_validate_reference_urls_reports_local_paths() {
        let local = vec![r"C:\Users\JH\AppData\Roaming\com.huayi.canvas\images\abc.png".to_string()];
        let error = validate_magi_2_reference_urls(local.as_slice(), &[], &[])
            .expect_err("本地路径必须被拒绝");
        assert!(
            error.contains("参考图") && error.contains("公网"),
            "报错应指明是参考图且需要公网地址，实际：{error}"
        );

        let asset = vec!["asset://localhost/voice.mp3".to_string()];
        let error = validate_magi_2_reference_urls(&[], &[], asset.as_slice())
            .expect_err("asset:// 音频必须被拒绝");
        assert!(
            error.contains("参考音频"),
            "报错应指明是参考音频，实际：{error}"
        );

        let public = vec!["https://cdn.example.com/a.png".to_string()];
        let public_audio = vec!["https://cdn.example.com/voice.mp3".to_string()];
        assert!(
            validate_magi_2_reference_urls(public.as_slice(), &[], public_audio.as_slice()).is_ok(),
            "公网地址应通过校验"
        );
    }

    /// 回归测试：magi-2 必须进入 APIMart 参考素材上传流程，
    /// 否则参考图会以本地路径原样发出（image_urls[0] 格式非法）。
    #[test]
    fn magi_2_is_treated_as_apimart_video_reference_model() {
        assert!(is_apimart_video_reference_model("magi-2"));
        assert!(is_apimart_video_reference_model("MAGI-2"));
        assert!(is_magi_2_model("magi-2"));
        assert!(!is_magi_2_model("kling-v3"));
    }

    /// 回归测试：上传接口坏掉时（中转站 /v1/uploads/images 回 failed to read file content），
    /// 图片降级成 data URL base64 后必须能通过校验，而不是被自己的校验拦下来。
    #[test]
    fn magi_2_accepts_base64_fallback_images_after_upload_failure() {
        let base64_image = format!("data:image/jpeg;base64,{}", "A".repeat(64));
        assert!(
            validate_magi_2_reference_urls(&[base64_image], &[], &[]).is_ok(),
            "base64 降级的参考图应通过校验"
        );
    }

    /// 回归测试：APIMart 官方对图片/音频/视频各有一个 /v1/uploads/{kind} 端点。
    /// 实测报错：音频被送去旧的 /api/upload/presign，返回 401 Unauthorized。
    /// 这里锁定 mime → 端点的分派规则，防止音频再走 presign。
    #[test]
    fn apimart_upload_endpoint_follows_media_type() {
        assert_eq!(apimart_upload_kind_for_mime("audio/mpeg"), Some("audios"));
        assert_eq!(apimart_upload_kind_for_mime("audio/wav"), Some("audios"));
        assert_eq!(apimart_upload_kind_for_mime("audio/mp4"), Some("audios"));
        assert_eq!(apimart_upload_kind_for_mime("video/mp4"), Some("videos"));
        assert_eq!(apimart_upload_kind_for_mime("image/png"), Some("images"));
        assert_eq!(apimart_upload_kind_for_mime("application/octet-stream"), None);
    }

    /// 回归测试：账户余额不足必须被识别成中文友好提示，而不是把英文 402 原文抛给用户。
    /// 实测原文：{"error":{"code":"payment_required","message":"Insufficient account balance. Please top up and try again."}}
    #[test]
    fn payment_required_is_recognized_as_credit_error() {
        let raw = r#"{"error":{"code":"payment_required","message":"Insufficient account balance. Please top up and try again.","param":"","type":"payment_required"}}"#;
        assert!(
            is_insufficient_credits_text(raw),
            "Insufficient account balance 必须被判为余额不足"
        );
        let message = find_provider_error_message_from_text(raw, "APIMart")
            .expect("余额不足应返回友好提示");
        assert!(
            message.contains("余额不足") && message.contains("充值"),
            "提示应说明余额不足并引导充值，实际：{message}"
        );
    }

    /// 回归测试：首领AI（New API 系网关）把视频 `size` 当像素尺寸解析。
    /// 实测 400：Invalid pixel dimensions（size = 720p / 16:9 / adaptive 都会触发）。
    #[test]
    fn discovered_models_expose_camel_case_media_type_to_ui() {
        let mut entries = Vec::new();
        super::collect_model_infos_from_value(&json!({"data":[
            {"id":"happywan-720p","supported_endpoint_types":["openai","openai-video"]},
            {"id":"Midjourney v8.2","supported_endpoint_types":["openai","openai-image"]},
            {"id":"eleven_v3","supported_endpoint_types":["openai","audio"]},
            {"id":"kimi-k3.1-pro","supported_endpoint_types":["openai"]}, "legacy-id"
        ]}), &mut entries);
        let rows = serde_json::to_value(entries).unwrap();
        assert_eq!(rows[0]["mediaType"], "video");
        assert_eq!(rows[1]["mediaType"], "image");
        assert_eq!(rows[2]["mediaType"], "audio");
        // 只有通用 `openai` 端点时不再武断判成 text：返回 None，把判断权交给前端
        // 的模型名规则。否则子子动画这类网关的视频模型会被整片归进「文本」。
        assert!(
            rows[3].get("mediaType").map_or(true, |v| v.is_null()),
            "只声明 openai 时必须留空交给按名推断，实际：{}",
            rows[3]["mediaType"]
        );
        assert_eq!(rows[4]["id"], "legacy-id");
    }

    /// 回归测试：New API 系网关（子子动画等）给所有模型统一回 `["openai"]`，
    /// 该值只表示「可走 OpenAI 兼容协议」，不代表是文本模型。
    /// 修复前这里会返回 Some("text")，导致前端 `??` 兜底失效、视频模型归进文本列。
    #[test]
    fn generic_openai_endpoint_is_not_treated_as_text() {
        // 通用协议端点 → 不足以判定，交回前端按名推断
        assert_eq!(
            super::media_type_from_supported_endpoints(&json!({"supported_endpoint_types":["openai"]})),
            None
        );
        assert_eq!(
            super::media_type_from_supported_endpoints(&json!({"supported_endpoint_types":["openai","anthropic"]})),
            None
        );
        // 明确声明了能力端点时仍然照旧采信，不能被这条改动带偏
        assert_eq!(
            super::media_type_from_supported_endpoints(&json!({"supported_endpoint_types":["openai","openai-video"]})),
            Some("video")
        );
        assert_eq!(
            super::media_type_from_supported_endpoints(&json!({"supported_endpoint_types":["openai","openai-image"]})),
            Some("image")
        );
        assert_eq!(
            super::media_type_from_supported_endpoints(&json!({"supported_endpoint_types":["openai","audio"]})),
            Some("audio")
        );
        // 名字里带 video 的端点按包含匹配命中能力判定，不受本次改动影响
        assert_eq!(
            super::media_type_from_supported_endpoints(&json!({"supported_endpoint_types":["openai-video-legacy"]})),
            Some("video")
        );
        // 没有该字段 → None，同样交给前端
        assert_eq!(
            super::media_type_from_supported_endpoints(&json!({"id":"x"})),
            None
        );
    }

    #[test]
    fn only_pixel_dimensions_count_as_size() {
        assert!(is_pixel_dimensions_size("1280x720"));
        assert!(is_pixel_dimensions_size("1920X1080"));
        assert!(!is_pixel_dimensions_size("720p"));
        assert!(!is_pixel_dimensions_size("1080p"));
        assert!(!is_pixel_dimensions_size("4k"));
        assert!(!is_pixel_dimensions_size("16:9"));
        assert!(!is_pixel_dimensions_size("adaptive"));
        assert!(!is_pixel_dimensions_size("auto"));
        assert!(!is_pixel_dimensions_size(""));
    }

    /// 网关的「协议形状」报错必须能识别，才能触发精简 body 重试。
    #[test]
    fn protocol_shape_errors_are_recognized() {
        assert!(is_video_protocol_shape_error(
            "Invalid task protocol request (request id: xxx)"
        ));
        assert!(is_video_protocol_shape_error("Invalid pixel dimensions"));
        assert!(is_video_protocol_shape_error("Mode does not match inputs"));
        assert!(is_video_protocol_shape_error("Unsupported aspect ratio"));
        assert!(!is_video_protocol_shape_error("Prompt required"));
    }

    /// 精简 body 只能保留标准字段，且参考素材只留公网 HTTPS。
    #[test]
    fn clean_video_body_drops_noise_and_local_media() {
        let body = json!({
            "model": "seedance-2.5-jm-720p",
            "prompt": "一只红苹果",
            "size": "720p",
            "duration": 24,
            "duration_seconds": 24,
            "resolution": "720p",
            "aspect_ratio": "16:9",
            "video_generation_mode": "text_to_video",
            "video_generation_mode_label": "文生视频",
            "image": "C:\\local\\a.png",
            "images": ["C:\\local\\a.png"],
            "input": { "prompt": "一只红苹果", "media": [] }
        });
        let clean = build_clean_custom_video_body(&body).expect("应能构造精简 body");
        let object = clean.as_object().expect("对象");
        assert_eq!(
            object.get("model").and_then(Value::as_str),
            Some("seedance-2.5-jm-720p")
        );
        assert_eq!(object.get("resolution").and_then(Value::as_str), Some("720p"));
        assert_eq!(object.get("duration").and_then(Value::as_i64), Some(24));
        assert!(!object.contains_key("size"));
        assert!(!object.contains_key("input"));
        assert!(!object.contains_key("video_generation_mode"));
        assert!(!object.contains_key("image"), "本地路径素材不应保留");
    }

    /// 公网 HTTPS 素材必须保留在精简 body 里。
    #[test]
    fn clean_video_body_keeps_public_media() {
        let body = json!({
            "model": "seedance-2.5-jm-720p",
            "prompt": "一只红苹果",
            "duration": 4,
            "resolution": "720p",
            "image": "https://example.com/a.png",
            "images": ["https://example.com/a.png"],
            "reference_audios": ["data:audio/mp3;base64,AAAA"]
        });
        let clean = build_clean_custom_video_body(&body).expect("应能构造精简 body");
        let object = clean.as_object().expect("对象");
        assert_eq!(
            object.get("image_url").and_then(Value::as_str),
            Some("https://example.com/a.png")
        );
        assert!(!object.contains_key("audio_url"), "base64 音频不应保留");
    }

    /// 分辨率档位别名仍需识别（供 body 降级时把 size 挪到 resolution）。
    #[test]
    fn resolution_alias_detection_unchanged() {
        assert!(is_resolution_alias_size("720p"));
        assert!(is_resolution_alias_size("1080p"));
        assert!(is_resolution_alias_size("4k"));
        assert!(!is_resolution_alias_size("16:9"));
        assert!(!is_resolution_alias_size("1280x720"));
    }

    #[test]
    fn grsai_draw_extracts_nested_uuid_task_id() {
        let value = json!({"code":0,"data":{"id":"14-bc0dc484-5878-4a79-853b-be2f88e73017"},"msg":"success"});
        assert_eq!(
            grsai_draw_task_id(&value).as_deref(),
            Some("14-bc0dc484-5878-4a79-853b-be2f88e73017")
        );
        assert_eq!(grsai_draw_task_id(&json!({"data":{"taskId":" abc "}})).as_deref(), Some("abc"));
        assert_eq!(grsai_draw_task_id(&json!({"data":{}})), None);
    }
}
