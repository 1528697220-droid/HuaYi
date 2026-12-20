use base64::{engine::general_purpose, Engine as _};
use image::GenericImageView;
use reqwest::Client;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::RwLock;

use crate::ai::error::AIError;
use crate::ai::{
    AIProvider, GenerateRequest, ProviderTaskHandle, ProviderTaskPollResult, ProviderTaskSubmission,
};

const BASE_URL: &str = "https://apihub.agnes-ai.com";
const IMAGE_UPLOAD_MAX_DIMENSION: u32 = 1024;
const IMAGE_UPLOAD_MAX_BYTES: usize = 3 * 1024 * 1024;

const TEXT_MODELS: &[&str] = &["agnes-2.0-flash"];
const IMAGE_MODELS: &[&str] = &["agnes-image-2.0-flash", "agnes-image-2.1-flash"];
const VIDEO_MODELS: &[&str] = &["agnes-video-v2.0"];

#[derive(Debug, Deserialize)]
struct ChatResponse {
    choices: Vec<ChatChoice>,
}

#[derive(Debug, Deserialize)]
struct ChatChoice {
    message: Option<ChatMessage>,
    text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ChatMessage {
    content: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ImageResponse {
    data: Vec<ImageItem>,
}

#[derive(Debug, Deserialize)]
struct ImageItem {
    url: Option<String>,
    b64_json: Option<String>,
}

pub struct AgnesProvider {
    client: Client,
    api_key: Arc<RwLock<Option<String>>>,
}

impl AgnesProvider {
    pub fn new() -> Self {
        Self {
            client: crate::ai::build_http_client(),
            api_key: Arc::new(RwLock::new(None)),
        }
    }

    async fn get_api_key(&self) -> Result<String, AIError> {
        self.api_key
            .read()
            .await
            .clone()
            .filter(|key| !key.trim().is_empty())
            .ok_or_else(|| AIError::InvalidRequest("Agnes AI API key not set".to_string()))
    }
}

impl Default for AgnesProvider {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait::async_trait]
impl AIProvider for AgnesProvider {
    fn name(&self) -> &str {
        "agnes"
    }

    fn supports_model(&self, model: &str) -> bool {
        let model = model.strip_prefix("agnes/").unwrap_or(model);
        TEXT_MODELS.contains(&model)
            || IMAGE_MODELS.contains(&model)
            || VIDEO_MODELS.contains(&model)
    }

    fn list_models(&self) -> Vec<String> {
        [
            "agnes/agnes-2.0-flash",
            "agnes/agnes-image-2.0-flash",
            "agnes/agnes-image-2.1-flash",
            "agnes/agnes-video-v2.0",
        ]
        .iter()
        .map(|model| (*model).to_string())
        .collect()
    }

    async fn set_api_key(&self, api_key: String) -> Result<(), AIError> {
        *self.api_key.write().await = Some(api_key);
        Ok(())
    }

    fn supports_task_resume(&self) -> bool {
        true
    }

    async fn submit_task(
        &self,
        request: GenerateRequest,
    ) -> Result<ProviderTaskSubmission, AIError> {
        let model = request
            .model
            .strip_prefix("agnes/")
            .unwrap_or(&request.model);
        if VIDEO_MODELS.contains(&model) {
            let result = self.submit_video_task(&request, model).await?;
            return Ok(ProviderTaskSubmission::Queued(ProviderTaskHandle {
                task_id: result.task_id,
                metadata: Some(json!({
                    "model": model,
                    "video_id": result.video_id,
                })),
            }));
        }

        let result = self.generate(request).await?;
        Ok(ProviderTaskSubmission::Succeeded(result))
    }

    async fn poll_task(
        &self,
        handle: ProviderTaskHandle,
    ) -> Result<ProviderTaskPollResult, AIError> {
        let api_key = self.get_api_key().await?;
        let model = handle
            .metadata
            .as_ref()
            .and_then(|value| value.get("model"))
            .and_then(Value::as_str)
            .unwrap_or("agnes-video-v2.0");
        let video_id = handle
            .metadata
            .as_ref()
            .and_then(|value| value.get("video_id"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty());

        let mut endpoints = vec![format!("{}/v1/videos/{}", BASE_URL, handle.task_id)];
        if let Some(video_id) = video_id {
            endpoints.insert(
                0,
                format!(
                    "{}/agnesapi?video_id={}&model_name={}",
                    BASE_URL, video_id, model
                ),
            );
        }

        let mut last_error = String::new();
        for endpoint in endpoints {
            let response = self
                .client
                .get(&endpoint)
                .header("Authorization", format!("Bearer {}", api_key))
                .send()
                .await?;
            let status = response.status();
            let text = response.text().await.unwrap_or_default();
            if !status.is_success() {
                last_error = format!("{}: {}", status, text);
                continue;
            }
            let value = serde_json::from_str::<Value>(&text)?;
            return Ok(normalize_video_poll_result(&value));
        }

        Err(AIError::Provider(format!(
            "Agnes video poll API error: {}",
            last_error
        )))
    }

    async fn generate(&self, request: GenerateRequest) -> Result<String, AIError> {
        let api_key = self.get_api_key().await?;
        let model = request
            .model
            .strip_prefix("agnes/")
            .unwrap_or(&request.model);

        if IMAGE_MODELS.contains(&model) {
            return self.generate_image(&request, model, &api_key).await;
        }
        if VIDEO_MODELS.contains(&model) {
            let task = self.submit_video_task(&request, model).await?;
            return Ok(task.task_id);
        }

        let endpoint = format!("{}/v1/chat/completions", BASE_URL);
        let body = json!({
            "model": model,
            "messages": [{
                "role": "user",
                "content": request.prompt
            }]
        });
        let response = self
            .client
            .post(endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await?;
        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(AIError::Provider(format!(
                "Agnes chat API error {}: {}",
                status, error_text
            )));
        }
        let value: ChatResponse = response.json().await?;
        value
            .choices
            .first()
            .and_then(|choice| {
                choice
                    .message
                    .as_ref()
                    .and_then(|message| message.content.as_deref())
                    .or(choice.text.as_deref())
            })
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(ToOwned::to_owned)
            .ok_or_else(|| AIError::Provider("No content in Agnes response".to_string()))
    }
}

struct AgnesVideoTask {
    task_id: String,
    video_id: Option<String>,
}

impl AgnesProvider {
    async fn generate_image(
        &self,
        request: &GenerateRequest,
        model: &str,
        api_key: &str,
    ) -> Result<String, AIError> {
        let endpoint = format!("{}/v1/images/generations", BASE_URL);
        let mut body = json!({
            "model": model,
            "prompt": request.prompt,
            "size": normalize_agnes_image_size(&request.size, &request.aspect_ratio),
            "extra_body": {
                "response_format": "url"
            }
        });
        let reference_images = resolve_reference_images(request.reference_images.as_ref()).await?;
        if !reference_images.is_empty() {
            body["extra_body"]["image"] = json!(reference_images);
        }

        let response = self
            .client
            .post(endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await?;
        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(AIError::Provider(format!(
                "Agnes image API error {}: {}",
                status, error_text
            )));
        }
        let result: ImageResponse = response.json().await?;
        let first = result
            .data
            .first()
            .ok_or_else(|| AIError::Provider("No image data in Agnes response".to_string()))?;
        if let Some(url) = first
            .url
            .as_deref()
            .map(str::trim)
            .filter(|url| !url.is_empty())
        {
            return Ok(url.to_string());
        }
        if let Some(b64) = first
            .b64_json
            .as_deref()
            .map(str::trim)
            .filter(|b64| !b64.is_empty())
        {
            return Ok(format!("data:image/png;base64,{}", b64));
        }
        Err(AIError::Provider(
            "No image URL in Agnes response".to_string(),
        ))
    }

    async fn submit_video_task(
        &self,
        request: &GenerateRequest,
        model: &str,
    ) -> Result<AgnesVideoTask, AIError> {
        let api_key = self.get_api_key().await?;
        let endpoint = format!("{}/v1/videos", BASE_URL);
        let (width, height) = resolve_video_dimensions(&request.size, &request.aspect_ratio);
        let frame_rate = 24_u32;
        let duration = resolve_duration_seconds(request.extra_params.as_ref()).unwrap_or(5);
        let num_frames = (duration * frame_rate).saturating_add(1);
        let reference_images =
            resolve_reference_image_base64_values(request.reference_images.as_ref()).await?;
        let mode = request
            .extra_params
            .as_ref()
            .and_then(|params| params.get("video_generation_mode"))
            .and_then(Value::as_str)
            .unwrap_or("");

        let mut body = json!({
            "model": model,
            "prompt": request.prompt,
            "width": width,
            "height": height,
            "num_frames": num_frames,
            "frame_rate": frame_rate
        });
        if reference_images.len() == 1 {
            body["image"] = json!(reference_images[0]);
        } else if reference_images.len() > 1 {
            body["extra_body"] = json!({
                "image": reference_images,
                "mode": if mode == "keyframes" { "keyframes" } else { "keyframes" }
            });
        }

        let response = self
            .client
            .post(endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await?;
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(AIError::Provider(format!(
                "Agnes video API error {}: {}",
                status, text
            )));
        }
        let value = serde_json::from_str::<Value>(&text)?;
        let task_id = extract_string_by_keys(&value, &["task_id", "id"]).ok_or_else(|| {
            AIError::Provider(format!("No video task id in Agnes response: {}", value))
        })?;
        let video_id = extract_string_by_keys(&value, &["video_id"]);
        Ok(AgnesVideoTask { task_id, video_id })
    }
}

fn collect_non_empty(values: Option<&Vec<String>>) -> Vec<String> {
    values
        .into_iter()
        .flat_map(|items| items.iter())
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .collect()
}

fn normalize_agnes_image_size(size: &str, aspect_ratio: &str) -> String {
    let size = size.trim();
    if size.contains('x') {
        return size.to_string();
    }

    let (base_width, base_height) = match aspect_ratio.trim() {
        "16:9" => (1024_u32, 576_u32),
        "9:16" => (576_u32, 1024_u32),
        "1:1" => (1024_u32, 1024_u32),
        "4:3" => (1024_u32, 768_u32),
        "3:4" => (768_u32, 1024_u32),
        "3:2" => (1024_u32, 682_u32),
        "2:3" => (682_u32, 1024_u32),
        _ => (1024_u32, 1024_u32),
    };
    let scale = match size.to_ascii_uppercase().as_str() {
        "4K" => 4,
        "2K" => 2,
        _ => 1,
    };
    format!("{}x{}", base_width * scale, base_height * scale)
}

fn resolve_video_dimensions(size: &str, aspect_ratio: &str) -> (u32, u32) {
    let trimmed = size.trim();
    if let Some((width, height)) = parse_dimensions(trimmed) {
        return (width, height);
    }

    // Match AI CanvasPro Agnes manifest dimensions.
    // Agnes 720P is not 1280x720; its 16:9 base is 1152x648.
    let (base_width, base_height) = agnes_video_base_dimensions(aspect_ratio);
    match normalize_agnes_video_resolution(trimmed) {
        "480P" => (
            round_to_multiple_of_8(base_width as f64 * 2.0 / 3.0),
            round_to_multiple_of_8(base_height as f64 * 2.0 / 3.0),
        ),
        "1080P" => (
            (base_width as f64 * 1.5).round().max(2.0) as u32,
            (base_height as f64 * 1.5).round().max(2.0) as u32,
        ),
        _ => (base_width, base_height),
    }
}

fn normalize_agnes_video_resolution(size: &str) -> &'static str {
    let normalized = size.trim().to_ascii_uppercase();
    if normalized.contains("1080") {
        "1080P"
    } else if normalized.contains("480") {
        "480P"
    } else {
        "720P"
    }
}

fn agnes_video_base_dimensions(aspect_ratio: &str) -> (u32, u32) {
    match normalize_agnes_ratio_label(aspect_ratio).as_str() {
        "1:1" => (1024, 1024),
        "4:3" => (1024, 768),
        "3:4" => (768, 1024),
        "3:2" => (1152, 768),
        "2:3" => (768, 1152),
        "9:16" => (648, 1152),
        _ => (1152, 648),
    }
}

fn normalize_agnes_ratio_label(aspect_ratio: &str) -> String {
    let normalized = aspect_ratio
        .trim()
        .replace('：', ":")
        .split_whitespace()
        .collect::<String>();
    if normalized.eq_ignore_ascii_case("auto") || normalized.is_empty() {
        return "16:9".to_string();
    }
    let Some((width, height)) = normalized.split_once(':') else {
        return "16:9".to_string();
    };
    let width = width.trim().parse::<u32>().ok().filter(|value| *value > 0);
    let height = height.trim().parse::<u32>().ok().filter(|value| *value > 0);
    match (width, height) {
        (Some(width), Some(height)) => format!("{}:{}", width, height),
        _ => "16:9".to_string(),
    }
}

fn round_to_multiple_of_8(value: f64) -> u32 {
    ((value / 8.0).round().max(1.0) as u32) * 8
}

fn parse_dimensions(size: &str) -> Option<(u32, u32)> {
    let (width, height) = size.split_once('x').or_else(|| size.split_once('×'))?;
    let width = width.trim().parse::<u32>().ok()?;
    let height = height.trim().parse::<u32>().ok()?;
    if width > 0 && height > 0 {
        Some((width, height))
    } else {
        None
    }
}

fn resolve_duration_seconds(
    extra_params: Option<&std::collections::HashMap<String, Value>>,
) -> Option<u32> {
    extra_params
        .and_then(|params| {
            params
                .get("duration_seconds")
                .or_else(|| params.get("duration"))
        })
        .and_then(|value| {
            value
                .as_u64()
                .or_else(|| value.as_str().and_then(|text| text.parse::<u64>().ok()))
        })
        .map(|value| value.clamp(1, 30) as u32)
}

fn extract_string_by_keys(value: &Value, keys: &[&str]) -> Option<String> {
    match value {
        Value::Object(map) => {
            for key in keys {
                if let Some(text) = map
                    .get(*key)
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|text| !text.is_empty())
                {
                    return Some(text.to_string());
                }
            }
            map.values()
                .find_map(|item| extract_string_by_keys(item, keys))
        }
        Value::Array(items) => items
            .iter()
            .find_map(|item| extract_string_by_keys(item, keys)),
        _ => None,
    }
}

fn normalize_video_poll_result(value: &Value) -> ProviderTaskPollResult {
    if let Some(url) = extract_string_by_keys(
        value,
        &[
            "remixed_from_video_id",
            "url",
            "video_url",
            "output_url",
            "result_url",
            "download_url",
        ],
    )
    .filter(|url| url.starts_with("http://") || url.starts_with("https://"))
    {
        return ProviderTaskPollResult::Succeeded(url);
    }

    let status = extract_string_by_keys(value, &["status"])
        .unwrap_or_default()
        .to_ascii_lowercase();
    if matches!(
        status.as_str(),
        "queued" | "running" | "in_progress" | "processing" | "pending"
    ) {
        return ProviderTaskPollResult::Running;
    }
    if matches!(
        status.as_str(),
        "completed" | "succeeded" | "success" | "done"
    ) {
        if let Some(url) = extract_string_by_keys(
            value,
            &[
                "remixed_from_video_id",
                "url",
                "video_url",
                "output_url",
                "result_url",
                "download_url",
            ],
        ) {
            return ProviderTaskPollResult::Succeeded(url);
        }
        return ProviderTaskPollResult::Failed(
            "Agnes video completed but no URL was returned".to_string(),
        );
    }
    let message = extract_string_by_keys(value, &["error", "message", "fail_reason"])
        .unwrap_or_else(|| format!("Agnes video generation failed with status {}", status));
    ProviderTaskPollResult::Failed(message)
}

async fn resolve_reference_images(values: Option<&Vec<String>>) -> Result<Vec<String>, AIError> {
    let mut resolved = Vec::new();
    for image in collect_non_empty(values) {
        resolved.push(reference_image_to_data_uri(&image).await?);
    }
    Ok(resolved)
}

async fn resolve_reference_image_base64_values(
    values: Option<&Vec<String>>,
) -> Result<Vec<String>, AIError> {
    let mut resolved = Vec::new();
    for image in collect_non_empty(values) {
        resolved.push(reference_image_to_base64(&image).await?);
    }
    Ok(resolved)
}

async fn reference_image_to_data_uri(source: &str) -> Result<String, AIError> {
    let trimmed = source.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Ok(trimmed.to_string());
    }

    if trimmed.starts_with("data:") {
        let (bytes, mime) = decode_image_data_uri(trimmed)?;
        let (bytes, mime) = compress_reference_image(bytes, Some(mime.as_str()))?;
        return Ok(format!(
            "data:{};base64,{}",
            mime,
            general_purpose::STANDARD.encode(bytes)
        ));
    }

    let path = trimmed
        .strip_prefix("file://")
        .map(|value| PathBuf::from(value.replace("%20", " ")))
        .unwrap_or_else(|| PathBuf::from(trimmed));
    let bytes = tokio::fs::read(&path).await.map_err(|error| {
        AIError::InvalidRequest(format!(
            "Agnes reference image not readable: {} ({})",
            path.display(),
            error
        ))
    })?;
    let (bytes, mime) = compress_reference_image(bytes, None)?;
    Ok(format!(
        "data:{};base64,{}",
        mime,
        general_purpose::STANDARD.encode(bytes)
    ))
}

async fn reference_image_to_base64(source: &str) -> Result<String, AIError> {
    let trimmed = source.trim();
    let bytes = if trimmed.starts_with("data:") {
        decode_image_data_uri(trimmed)?.0
    } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        let response = reqwest::get(trimmed).await.map_err(|error| {
            AIError::InvalidRequest(format!(
                "Agnes reference image not downloadable: {} ({})",
                trimmed, error
            ))
        })?;
        if !response.status().is_success() {
            return Err(AIError::InvalidRequest(format!(
                "Agnes reference image download failed: {} ({})",
                trimmed,
                response.status()
            )));
        }
        response
            .bytes()
            .await
            .map_err(|error| {
                AIError::InvalidRequest(format!(
                    "Agnes reference image response not readable: {} ({})",
                    trimmed, error
                ))
            })?
            .to_vec()
    } else {
        let path = trimmed
            .strip_prefix("file://")
            .map(|value| PathBuf::from(value.replace("%20", " ")))
            .unwrap_or_else(|| PathBuf::from(trimmed));
        tokio::fs::read(&path).await.map_err(|error| {
            AIError::InvalidRequest(format!(
                "Agnes reference image not readable: {} ({})",
                path.display(),
                error
            ))
        })?
    };

    let (bytes, _) = compress_reference_image(bytes, None)?;
    Ok(general_purpose::STANDARD.encode(bytes))
}

fn decode_image_data_uri(source: &str) -> Result<(Vec<u8>, String), AIError> {
    let (meta, payload) = source.split_once(',').ok_or_else(|| {
        AIError::InvalidRequest("Invalid Agnes reference image data URI".to_string())
    })?;
    if !meta.starts_with("data:") || !meta.ends_with(";base64") {
        return Err(AIError::InvalidRequest(
            "Agnes reference image data URI must be base64 encoded".to_string(),
        ));
    }
    let mime = meta
        .strip_prefix("data:")
        .and_then(|value| value.strip_suffix(";base64"))
        .filter(|value| !value.trim().is_empty())
        .unwrap_or("image/png")
        .to_string();
    let normalized_payload: String = payload.chars().filter(|ch| !ch.is_whitespace()).collect();
    let bytes = general_purpose::STANDARD
        .decode(normalized_payload.as_bytes())
        .map_err(|error| {
            AIError::InvalidRequest(format!("Invalid Agnes reference image base64: {}", error))
        })?;
    Ok((bytes, mime))
}

fn compress_reference_image(
    bytes: Vec<u8>,
    mime_hint: Option<&str>,
) -> Result<(Vec<u8>, String), AIError> {
    let original_mime = mime_hint
        .filter(|mime| mime.starts_with("image/"))
        .unwrap_or_else(|| infer_image_mime(&bytes))
        .to_string();
    let image = match image::load_from_memory(&bytes) {
        Ok(image) => image,
        Err(_) => return Ok((bytes, original_mime)),
    };
    let (width, height) = image.dimensions();
    let longest = width.max(height);
    if bytes.len() <= IMAGE_UPLOAD_MAX_BYTES && longest <= IMAGE_UPLOAD_MAX_DIMENSION {
        return Ok((bytes, original_mime));
    }

    let resized = if longest > IMAGE_UPLOAD_MAX_DIMENSION {
        let ratio = IMAGE_UPLOAD_MAX_DIMENSION as f32 / longest as f32;
        let target_width = ((width as f32 * ratio).round() as u32).max(1);
        let target_height = ((height as f32 * ratio).round() as u32).max(1);
        image.resize(
            target_width,
            target_height,
            image::imageops::FilterType::Lanczos3,
        )
    } else {
        image
    };

    let mut cursor = std::io::Cursor::new(Vec::new());
    resized.write_to(&mut cursor, image::ImageFormat::Png)?;
    Ok((cursor.into_inner(), "image/png".to_string()))
}

fn infer_image_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        "image/jpeg"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        "image/gif"
    } else {
        "image/png"
    }
}
