use reqwest::Client;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use tokio::sync::RwLock;
use tracing::info;

use crate::ai::error::AIError;
use crate::ai::{
    AIProvider, GenerateRequest, ProviderTaskHandle, ProviderTaskPollResult, ProviderTaskSubmission,
};

const BASE_URL: &str = "https://api.apib.ai";

const IMAGE_MODELS: &[&str] = &["gpt-image-2", "jimeng-5.0"];
const VIDEO_MODELS: &[&str] = &[
    "grok-video-3-pro-10s",
    "doubao-seedance-2-0-fast-260128",
    "Seedance 2.0-fast-10s",
    "Seedance 2.0-fast-15s",
    "sora-2",
];
const TEXT_MODELS: &[&str] = &[
    "gemini-3.8-flash",
    "gpt-5.4-high",
    "claude-opus-4-7",
    "glm-5.1",
    "gpt-6-luna",
    "gpt-6-sol",
    "gpt-5.6-terra",
    "gpt-5.6-luna",
    "gpt-5.6-sol",
];
const AUDIO_MODELS: &[&str] = &["tts-1", "flowmusic", "suno"];
const MUSIC_MODELS: &[&str] = &["flowmusic", "suno"];

fn normalize_apimart_text_model(model: &str) -> &str {
    if model.eq_ignore_ascii_case("gemini-3-1-pro") {
        "gemini-3.1-pro-preview"
    } else {
        model
    }
}

fn normalize_apimart_image_model(model: &str) -> &str {
    if model.eq_ignore_ascii_case("jimeng-5.0") {
        "doubao-seedream-5.0-lite"
    } else {
        model
    }
}

#[derive(Debug, Deserialize)]
struct HuiquResponse {
    choices: Vec<HuiquChoice>,
}

#[derive(Debug, Deserialize)]
struct HuiquChoice {
    message: HuquMessage,
}

#[derive(Debug, Deserialize)]
struct HuquMessage {
    content: String,
}

#[derive(Debug, Deserialize)]
struct HuiquImageResponse {
    data: Vec<HuiquImageItem>,
}

#[derive(Debug, Deserialize)]
struct HuiquImageItem {
    url: Option<String>,
    b64_json: Option<String>,
}

pub struct HuiquProvider {
    client: Client,
    api_key: Arc<RwLock<Option<String>>>,
}

impl HuiquProvider {
    pub fn new() -> Self {
        Self {
            client: crate::ai::build_http_client(),
            api_key: Arc::new(RwLock::new(None)),
        }
    }

    pub async fn set_api_key(&self, api_key: String) {
        let mut key = self.api_key.write().await;
        *key = Some(api_key);
    }

    pub async fn get_api_key(&self) -> Option<String> {
        let key = self.api_key.read().await;
        key.clone()
    }
}

impl Default for HuiquProvider {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait::async_trait]
impl AIProvider for HuiquProvider {
    fn name(&self) -> &str {
        "mart"
    }

    fn supports_model(&self, model: &str) -> bool {
        let m = model
            .strip_prefix("mart/")
            .or_else(|| model.strip_prefix("huiqu/"))
            .unwrap_or(model);
        TEXT_MODELS.contains(&m)
            || IMAGE_MODELS.contains(&m)
            || VIDEO_MODELS.contains(&m)
            || AUDIO_MODELS.contains(&m)
    }

    fn list_models(&self) -> Vec<String> {
        vec![
            "mart/gemini-3.8-flash".to_string(),
            "mart/gpt-5.4-high".to_string(),
            "mart/claude-opus-4-7".to_string(),
            "mart/glm-5.1".to_string(),
            "mart/gpt-6-luna".to_string(),
            "mart/gpt-6-sol".to_string(),
            "mart/gpt-5.6-terra".to_string(),
            "mart/gpt-5.6-luna".to_string(),
            "mart/gpt-5.6-sol".to_string(),
            "mart/gpt-image-2".to_string(),
            "mart/jimeng-5.0".to_string(),
            "mart/doubao-seedance-2-0-fast-260128".to_string(),
            "mart/grok-video-3-pro-10s".to_string(),
            "mart/sora-2".to_string(),
            "mart/tts-1".to_string(),
            "mart/flowmusic".to_string(),
            "mart/suno".to_string(),
        ]
    }

    async fn set_api_key(&self, api_key: String) -> Result<(), AIError> {
        HuiquProvider::set_api_key(self, api_key).await;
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
            .strip_prefix("mart/")
            .or_else(|| request.model.strip_prefix("huiqu/"))
            .unwrap_or(&request.model);
        if VIDEO_MODELS.contains(&model) {
            let task_id = self.submit_video_task(&request, model).await?;
            return Ok(ProviderTaskSubmission::Queued(ProviderTaskHandle {
                task_id,
                metadata: Some(json!({ "model": model, "media_type": "video" })),
            }));
        }
        if MUSIC_MODELS.contains(&model) {
            let task_id = self.submit_music_task(&request, model).await?;
            return Ok(ProviderTaskSubmission::Queued(ProviderTaskHandle {
                task_id,
                metadata: Some(json!({ "model": model, "media_type": "audio" })),
            }));
        }

        let result = self.generate(request).await?;
        Ok(ProviderTaskSubmission::Succeeded(result))
    }

    async fn poll_task(
        &self,
        handle: ProviderTaskHandle,
    ) -> Result<ProviderTaskPollResult, AIError> {
        let key = self.api_key.read().await;
        let api_key = key
            .as_ref()
            .ok_or_else(|| AIError::InvalidRequest("API key not set".to_string()))?;

        let is_audio_task = handle
            .metadata
            .as_ref()
            .and_then(|metadata| metadata.get("media_type"))
            .and_then(Value::as_str)
            == Some("audio");
        let endpoint = if is_audio_task {
            format!("{}/v1/music/tasks/{}", BASE_URL, handle.task_id)
        } else {
            format!("{}/v1/video/generations/{}", BASE_URL, handle.task_id)
        };
        let response = self
            .client
            .get(&endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .send()
            .await?;

        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(AIError::Provider(format!(
                "Huiqu video poll API error {}: {}",
                status, error_text
            )));
        }

        let result: Value = response.json().await?;
        if is_audio_task {
            normalize_music_poll_result(&result)
        } else {
            normalize_video_poll_result(&result)
        }
    }

    async fn generate(&self, request: GenerateRequest) -> Result<String, AIError> {
        let key = self.api_key.read().await;
        let api_key = key
            .as_ref()
            .ok_or_else(|| AIError::InvalidRequest("API key not set".to_string()))?;

        let model = request
            .model
            .strip_prefix("mart/")
            .or_else(|| request.model.strip_prefix("huiqu/"))
            .unwrap_or(&request.model);
        let prompt = &request.prompt;

        info!("[Huiqu Request] model: {}, prompt: {}", model, prompt);

        if IMAGE_MODELS.contains(&model) {
            return self.generate_image(&request, model, api_key).await;
        }

        if MUSIC_MODELS.contains(&model) {
            let task_id = self.submit_music_task(&request, model).await?;
            loop {
                match self
                    .poll_task(ProviderTaskHandle {
                        task_id: task_id.clone(),
                        metadata: Some(json!({ "model": model, "media_type": "audio" })),
                    })
                    .await?
                {
                    ProviderTaskPollResult::Running => {
                        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    }
                    ProviderTaskPollResult::Succeeded(result) => return Ok(result),
                    ProviderTaskPollResult::Failed(message) => {
                        return Err(AIError::TaskFailed(message));
                    }
                }
            }
        }

        if AUDIO_MODELS.contains(&model) {
            return self.generate_audio(&request, model, api_key).await;
        }

        if VIDEO_MODELS.contains(&model) {
            let task_id = self.submit_video_task(&request, model).await?;
            loop {
                let poll_result = self
                    .poll_task(ProviderTaskHandle {
                        task_id: task_id.clone(),
                        metadata: Some(json!({ "model": model })),
                    })
                    .await?;
                match poll_result {
                    ProviderTaskPollResult::Running => {
                        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    }
                    ProviderTaskPollResult::Succeeded(url) => return Ok(url),
                    ProviderTaskPollResult::Failed(message) => {
                        return Err(AIError::TaskFailed(message));
                    }
                }
            }
        }

        let messages = vec![json!({"role": "user", "content": prompt})];
        let body = json!({"model": normalize_apimart_text_model(model), "messages": messages});
        let endpoint = format!("{}/v1/chat/completions", BASE_URL);

        // Text and image models use regular JSON response
        let response = self
            .client
            .post(&endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await?;

        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(AIError::Provider(format!(
                "Huiqu API error {}: {}",
                status, error_text
            )));
        }

        let result: HuiquResponse = response.json().await?;

        result
            .choices
            .first()
            .map(|choice| {
                let content = choice.message.content.trim();
                // Extract URL from markdown image syntax: ![image](url)
                if content.starts_with("![image](") && content.ends_with(")") {
                    let start = content.find("](").map(|i| i + 2).unwrap_or(0);
                    let end = content.len() - 1;
                    content[start..end].to_string()
                } else {
                    content.to_string()
                }
            })
            .filter(|content| !content.is_empty())
            .ok_or_else(|| AIError::Provider("No content in Huiqu response".to_string()))
    }
}

impl HuiquProvider {
    async fn generate_image(
        &self,
        request: &GenerateRequest,
        model: &str,
        api_key: &str,
    ) -> Result<String, AIError> {
        let endpoint = format!("{}/v1/images/generations", BASE_URL);
        let prompt = build_visual_prompt(&request.prompt, &request.size, &request.aspect_ratio);
        let body = json!({
            "model": normalize_apimart_image_model(model),
            "prompt": prompt,
            "n": 1,
            "size": request.size,
            "resolution": request.size,
            "aspect_ratio": request.aspect_ratio,
            "ratio": request.aspect_ratio,
            "output_format": "png",
            "response_format": "url"
        });

        let response = self
            .client
            .post(&endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await?;

        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(AIError::Provider(format!(
                "Huiqu image API error {}: {}",
                status, error_text
            )));
        }

        let result: HuiquImageResponse = response.json().await?;
        let first = result
            .data
            .first()
            .ok_or_else(|| AIError::Provider("No image data in Huiqu response".to_string()))?;

        if let Some(url) = first
            .url
            .as_deref()
            .map(str::trim)
            .filter(|url| !url.is_empty())
        {
            return Ok(url.to_string());
        }

        if let Some(payload) = first
            .b64_json
            .as_deref()
            .map(str::trim)
            .filter(|payload| !payload.is_empty())
        {
            return Ok(format!("data:image/png;base64,{}", payload));
        }

        Err(AIError::Provider(
            "No image URL found in Huiqu response".to_string(),
        ))
    }

    async fn submit_video_task(
        &self,
        request: &GenerateRequest,
        model: &str,
    ) -> Result<String, AIError> {
        let key = self.api_key.read().await;
        let api_key = key
            .as_ref()
            .ok_or_else(|| AIError::InvalidRequest("API key not set".to_string()))?;

        let endpoint = format!("{}/v1/video/generations", BASE_URL);
        let mut body = json!({
            "model": model,
            "prompt": build_video_prompt(&request.prompt, &request.aspect_ratio)
        });

        if let Some(duration) = resolve_video_duration(model) {
            body["duration"] = json!(duration);
        }

        if let Some(image) = request
            .reference_images
            .as_ref()
            .and_then(|items| items.first())
            .map(String::as_str)
            .map(str::trim)
            .filter(|item| !item.is_empty())
        {
            body["image"] = json!(image);
        }
        if let Some(images) = request.reference_images.as_ref() {
            let values: Vec<String> = images
                .iter()
                .map(|value| value.trim())
                .filter(|value| !value.is_empty())
                .map(ToString::to_string)
                .collect();
            if !values.is_empty() {
                body["images"] = json!(values);
                body["reference_images"] = json!(values);
            }
        }
        if let Some(video) = request
            .reference_videos
            .as_ref()
            .and_then(|items| items.first())
            .map(String::as_str)
            .map(str::trim)
            .filter(|item| !item.is_empty())
        {
            body["video"] = json!(video);
            body["video_url"] = json!(video);
        }
        if let Some(videos) = request.reference_videos.as_ref() {
            let values: Vec<String> = videos
                .iter()
                .map(|value| value.trim())
                .filter(|value| !value.is_empty())
                .map(ToString::to_string)
                .collect();
            if !values.is_empty() {
                body["videos"] = json!(values);
                body["reference_videos"] = json!(values);
            }
        }
        if let Some(audio) = request
            .reference_audios
            .as_ref()
            .and_then(|items| items.first())
            .map(String::as_str)
            .map(str::trim)
            .filter(|item| !item.is_empty())
        {
            body["audio"] = json!(audio);
            body["audio_url"] = json!(audio);
        }
        if let Some(audios) = request.reference_audios.as_ref() {
            let values: Vec<String> = audios
                .iter()
                .map(|value| value.trim())
                .filter(|value| !value.is_empty())
                .map(ToString::to_string)
                .collect();
            if !values.is_empty() {
                body["audios"] = json!(values);
                body["reference_audios"] = json!(values);
            }
        }

        if let Some(extra_params) = request.extra_params.as_ref() {
            let mut metadata = serde_json::Map::new();
            for (key, value) in extra_params {
                if key == "seed" {
                    body["seed"] = value.clone();
                } else {
                    metadata.insert(key.clone(), value.clone());
                }
            }
            if !metadata.is_empty() {
                body["metadata"] = Value::Object(metadata);
            }
        }

        let response = self
            .client
            .post(&endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await?;

        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(AIError::Provider(format!(
                "Huiqu video API error {}: {}",
                status, error_text
            )));
        }

        let result: Value = response.json().await?;
        let task_id = extract_video_task_id(&result).ok_or_else(|| {
            AIError::Provider(format!("No video task id in Huiqu response: {}", result))
        })?;
        if task_id.trim().is_empty() {
            return Err(AIError::Provider(
                "No video task id in Huiqu response".to_string(),
            ));
        }
        Ok(task_id)
    }

    async fn submit_music_task(
        &self,
        request: &GenerateRequest,
        model: &str,
    ) -> Result<String, AIError> {
        let api_key = self
            .api_key
            .read()
            .await
            .clone()
            .ok_or_else(|| AIError::InvalidRequest("API key not set".to_string()))?;
        let endpoint = format!("{}/v1/music/generations", BASE_URL);
        let mut body = json!({ "model": model });

        if model == "flowmusic" {
            let sound_prompt = request.prompt.trim();
            let lyrics = request_extra_string(request, "lyrics");
            if sound_prompt.is_empty() && lyrics.is_empty() {
                return Err(AIError::InvalidRequest(
                    "Flow Music 至少需要填写音乐描述或歌词".to_string(),
                ));
            }
            if !sound_prompt.is_empty() {
                body["sound_prompt"] = json!(sound_prompt);
            }
            if !lyrics.is_empty() {
                body["lyrics"] = json!(lyrics);
            }
            let title = request_extra_string(request, "title");
            if !title.is_empty() {
                body["title"] = json!(title);
            }
            let bpm = request_extra_string_or_number(request, "bpm");
            if !bpm.is_empty() {
                body["bpm"] = json!(bpm);
            }
            if let Some(length) = request_extra_number(request, "length") {
                if !(1..=240).contains(&length) {
                    return Err(AIError::InvalidRequest(
                        "Flow Music 时长必须在 1 到 240 秒之间".to_string(),
                    ));
                }
                body["length"] = json!(length);
            }
            let seed = request_extra_string_or_number(request, "seed");
            if !seed.is_empty() {
                body["seed"] = json!(seed);
            }
        } else {
            if request.prompt.trim().is_empty() {
                return Err(AIError::InvalidRequest("Suno 需要填写音乐描述".to_string()));
            }
            let custom = request_extra_bool(request, "custom").unwrap_or(false);
            body["custom"] = json!(custom);
            body["version"] = json!("v6");
            let lyrics = request_extra_string(request, "lyrics");
            let prompt = if custom && !lyrics.is_empty() {
                lyrics
            } else {
                request.prompt.trim().to_string()
            };
            if prompt.is_empty() {
                return Err(AIError::InvalidRequest(
                    "Suno 需要填写音乐描述或自定义歌词".to_string(),
                ));
            }
            body["prompt"] = json!(prompt);
            if custom {
                for key in ["title", "style", "negative_tags", "vocal_gender"] {
                    let value = request_extra_string(request, key);
                    if !value.is_empty() {
                        body[key] = json!(value);
                    }
                }
                for key in ["auto_lyrics", "instrumental"] {
                    if let Some(value) = request_extra_bool(request, key) {
                        body[key] = json!(value);
                    }
                }
                for key in ["style_weight", "weirdness_constraint", "audio_weight"] {
                    if let Some(value) = request
                        .extra_params
                        .as_ref()
                        .and_then(|params| params.get(key))
                        .filter(|value| value.is_number())
                    {
                        body[key] = value.clone();
                    }
                }
            }
        }

        let response = self
            .client
            .post(&endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await?;
        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(AIError::Provider(format!(
                "APIMart {} 音乐提交失败 {}: {}",
                model, status, error_text
            )));
        }

        let result: Value = response.json().await?;
        extract_music_task_id(&result)
            .ok_or_else(|| AIError::Provider(format!("APIMart 未返回音乐任务 ID: {}", result)))
    }

    async fn generate_audio(
        &self,
        request: &GenerateRequest,
        model: &str,
        api_key: &str,
    ) -> Result<String, AIError> {
        use base64::Engine;

        let endpoint = format!("{}/v1/audio/speech", BASE_URL);
        let mut body = json!({
            "model": model,
            "input": request.prompt.trim(),
            "voice": "alloy"
        });
        if let Some(extra_params) = request.extra_params.as_ref() {
            for key in ["voice", "response_format", "speed"] {
                if let Some(value) = extra_params.get(key) {
                    if value.as_str().is_some_and(|text| text.trim().is_empty()) || value.is_null()
                    {
                        continue;
                    }
                    body[key] = value.clone();
                }
            }
        }
        if body
            .get("voice")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or_default()
            .is_empty()
        {
            body["voice"] = json!("alloy");
        }

        let response = self
            .client
            .post(&endpoint)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await?;

        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(AIError::Provider(format!(
                "Huiqu audio API error {}: {}",
                status, error_text
            )));
        }

        let content_type = response
            .headers()
            .get("content-type")
            .and_then(|value| value.to_str().ok())
            .unwrap_or("audio/mpeg")
            .to_string();
        let bytes = response.bytes().await?;
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(format!("data:{};base64,{}", content_type, encoded))
    }
}

fn request_extra_string(request: &GenerateRequest, key: &str) -> String {
    request
        .extra_params
        .as_ref()
        .and_then(|params| params.get(key))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default()
        .to_string()
}

fn request_extra_string_or_number(request: &GenerateRequest, key: &str) -> String {
    request
        .extra_params
        .as_ref()
        .and_then(|params| params.get(key))
        .map(|value| {
            value
                .as_str()
                .map(str::trim)
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| {
                    if value.is_number() {
                        value.to_string()
                    } else {
                        String::new()
                    }
                })
        })
        .unwrap_or_default()
}

fn request_extra_number(request: &GenerateRequest, key: &str) -> Option<i64> {
    request
        .extra_params
        .as_ref()
        .and_then(|params| params.get(key))
        .and_then(|value| {
            value
                .as_i64()
                .or_else(|| value.as_f64().map(|number| number.round() as i64))
        })
}

fn request_extra_bool(request: &GenerateRequest, key: &str) -> Option<bool> {
    request
        .extra_params
        .as_ref()
        .and_then(|params| params.get(key))
        .and_then(Value::as_bool)
}

fn build_visual_prompt(prompt: &str, size: &str, aspect_ratio: &str) -> String {
    let mut parts = vec![prompt.trim().to_string()];
    let normalized_size = size.trim();
    let normalized_ratio = aspect_ratio.trim();
    if !normalized_size.is_empty() || (!normalized_ratio.is_empty() && normalized_ratio != "auto") {
        parts.push(format!(
            "画幅要求：目标清晰度为{}，目标比例为{}，请严格按照这个比例构图，不要在画面中出现尺寸或比例文字。",
            if normalized_size.is_empty() { "auto" } else { normalized_size },
            if normalized_ratio.is_empty() { "auto" } else { normalized_ratio }
        ));
    }
    parts.join("\n\n")
}

fn build_video_prompt(prompt: &str, aspect_ratio: &str) -> String {
    let normalized_ratio = aspect_ratio.trim();
    if normalized_ratio.is_empty() || normalized_ratio == "auto" {
        return prompt.trim().to_string();
    }

    format!(
        "{}\n\n画幅要求：目标比例为{}，请严格按照这个宽高比例构图，不要在画面中出现比例文字。",
        prompt.trim(),
        normalized_ratio
    )
}

fn resolve_video_duration(model: &str) -> Option<u8> {
    if model == "grok-video-3-pro-10s" {
        return None;
    }

    if model.contains("5s") {
        Some(5)
    } else if model.contains("15s") {
        Some(15)
    } else {
        Some(10)
    }
}

fn extract_video_task_id(value: &Value) -> Option<String> {
    value
        .get("task_id")
        .or_else(|| value.get("id"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| {
            value
                .get("data")
                .and_then(|data| {
                    data.get("task_id")
                        .or_else(|| data.get("id"))
                        .and_then(Value::as_str)
                })
                .map(str::trim)
                .filter(|item| !item.is_empty())
                .map(ToOwned::to_owned)
        })
}

fn extract_music_task_id(value: &Value) -> Option<String> {
    let candidates = value
        .get("data")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .or_else(|| value.get("data").filter(|data| data.is_object()))
        .unwrap_or(value);
    candidates
        .get("task_id")
        .or_else(|| candidates.get("id"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|task_id| !task_id.is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| {
            value
                .get("task_id")
                .or_else(|| value.get("id"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|task_id| !task_id.is_empty())
                .map(ToOwned::to_owned)
        })
}

fn normalize_video_poll_result(value: &Value) -> Result<ProviderTaskPollResult, AIError> {
    let result = value
        .get("data")
        .filter(|data| data.is_object())
        .unwrap_or(value);
    let nested_result = result
        .get("data")
        .filter(|data| data.is_object())
        .unwrap_or(result);

    let status = result
        .get("status")
        .or_else(|| nested_result.get("status"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();

    if matches!(
        status.as_str(),
        "queued" | "running" | "in_progress" | "processing" | "pending"
    ) {
        return Ok(ProviderTaskPollResult::Running);
    }

    if matches!(
        status.as_str(),
        "completed" | "succeeded" | "success" | "done"
    ) {
        if let Some(url) = extract_video_url(result).or_else(|| extract_video_url(nested_result)) {
            return Ok(ProviderTaskPollResult::Succeeded(url.to_string()));
        }
        return Ok(ProviderTaskPollResult::Failed(
            "Video completed but no URL was returned".to_string(),
        ));
    }

    let message = result
        .get("fail_reason")
        .or_else(|| result.get("error"))
        .or_else(|| result.get("message"))
        .and_then(|value| {
            if value.is_string() {
                value.as_str().map(ToOwned::to_owned)
            } else if value.is_null() {
                None
            } else {
                Some(value.to_string())
            }
        })
        .filter(|message| !message.trim().is_empty())
        .unwrap_or_else(|| format!("Video generation failed with status {}", status));
    Ok(ProviderTaskPollResult::Failed(message))
}

fn normalize_music_poll_result(value: &Value) -> Result<ProviderTaskPollResult, AIError> {
    let task = value
        .get("data")
        .filter(|data| data.is_object())
        .unwrap_or(value);
    let status = task
        .get("status")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_ascii_lowercase();

    if matches!(
        status.as_str(),
        "" | "queued" | "running" | "in_progress" | "processing" | "pending" | "submitted"
    ) {
        return Ok(ProviderTaskPollResult::Running);
    }
    if matches!(
        status.as_str(),
        "failed" | "failure" | "error" | "cancelled" | "canceled" | "rejected"
    ) {
        let message = task
            .get("fail_reason")
            .or_else(|| task.get("error"))
            .or_else(|| task.get("message"))
            .map(|value| {
                value
                    .as_str()
                    .map(ToOwned::to_owned)
                    .unwrap_or_else(|| value.to_string())
            })
            .filter(|message| !message.trim().is_empty())
            .unwrap_or_else(|| "APIMart 音乐生成失败".to_string());
        return Ok(ProviderTaskPollResult::Failed(message));
    }
    if !matches!(
        status.as_str(),
        "completed" | "succeeded" | "success" | "done"
    ) {
        return Ok(ProviderTaskPollResult::Failed(format!(
            "APIMart 音乐任务返回未知状态：{}",
            status
        )));
    }

    let music = find_music_result(task).or_else(|| find_music_result(value));
    let Some(music) = music else {
        return Ok(ProviderTaskPollResult::Failed(
            "APIMart 音乐任务完成，但没有返回音乐结果".to_string(),
        ));
    };
    let audio_url = music
        .get("audio_url")
        .or_else(|| music.get("wav_url"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|url| url.starts_with("http://") || url.starts_with("https://"));
    let Some(audio_url) = audio_url else {
        return Ok(ProviderTaskPollResult::Failed(
            "APIMart 音乐任务完成，但没有返回可播放音频地址".to_string(),
        ));
    };
    let mut normalized = json!({ "audio_url": audio_url });
    for key in [
        "wav_url",
        "title",
        "lyrics",
        "duration_seconds",
        "image_url",
    ] {
        if let Some(value) = music.get(key).filter(|value| !value.is_null()) {
            normalized[key] = value.clone();
        }
    }
    Ok(ProviderTaskPollResult::Succeeded(normalized.to_string()))
}

fn find_music_result(value: &Value) -> Option<&Value> {
    if value
        .get("audio_url")
        .or_else(|| value.get("wav_url"))
        .and_then(Value::as_str)
        .is_some_and(|url| !url.trim().is_empty())
    {
        return Some(value);
    }
    match value {
        Value::Array(items) => items.iter().find_map(find_music_result),
        Value::Object(object) => ["music", "result", "data", "output"]
            .iter()
            .filter_map(|key| object.get(*key))
            .find_map(find_music_result),
        _ => None,
    }
}

fn extract_video_url(value: &Value) -> Option<&str> {
    for key in ["url", "video_url", "output_url", "result_url"] {
        if let Some(url) = value
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|url| url.starts_with("http://") || url.starts_with("https://"))
        {
            return Some(url);
        }
    }

    if let Some(metadata_url) = value
        .get("metadata")
        .and_then(|metadata| metadata.get("url"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|url| url.starts_with("http://") || url.starts_with("https://"))
    {
        return Some(metadata_url);
    }

    if let Some(array) = value.get("data").and_then(Value::as_array) {
        for item in array {
            if let Some(url) = extract_video_url(item) {
                return Some(url);
            }
        }
    }

    if let Some(array) = value.get("output").and_then(Value::as_array) {
        for item in array {
            if let Some(url) = extract_video_url(item) {
                return Some(url);
            }
        }
    }

    None
}

#[cfg(test)]
mod music_task_tests {
    use super::{extract_music_task_id, normalize_music_poll_result};
    use crate::ai::ProviderTaskPollResult;
    use serde_json::{json, Value};

    #[test]
    fn extracts_music_task_id_from_nested_response() {
        let response = json!({
            "data": {
                "task_id": " task-123 "
            }
        });

        assert_eq!(
            extract_music_task_id(&response).as_deref(),
            Some("task-123")
        );
    }

    #[test]
    fn maps_processing_music_task_to_running() {
        let response = json!({
            "data": {
                "status": "processing"
            }
        });

        assert!(matches!(
            normalize_music_poll_result(&response),
            Ok(ProviderTaskPollResult::Running)
        ));
    }

    #[test]
    fn normalizes_completed_music_result() {
        let response = json!({
            "data": {
                "status": "completed",
                "result": {
                    "music": {
                        "audio_url": "https://cdn.example.test/song.mp3",
                        "title": "Test song",
                        "lyrics": "Test lyrics",
                        "duration_seconds": 42,
                        "image_url": "https://cdn.example.test/cover.png"
                    }
                }
            }
        });

        let Ok(ProviderTaskPollResult::Succeeded(result)) = normalize_music_poll_result(&response)
        else {
            panic!("expected a successful music result");
        };
        let result: Value = serde_json::from_str(&result).expect("result should be valid JSON");
        assert_eq!(result["audio_url"], "https://cdn.example.test/song.mp3");
        assert_eq!(result["title"], "Test song");
        assert_eq!(result["lyrics"], "Test lyrics");
        assert_eq!(result["duration_seconds"], 42);
        assert_eq!(result["image_url"], "https://cdn.example.test/cover.png");
    }

    #[test]
    fn preserves_provider_failure_message() {
        let response = json!({
            "data": {
                "status": "failed",
                "fail_reason": "provider rejected the request"
            }
        });

        assert!(matches!(
            normalize_music_poll_result(&response),
            Ok(ProviderTaskPollResult::Failed(message))
                if message == "provider rejected the request"
        ));
    }
}
