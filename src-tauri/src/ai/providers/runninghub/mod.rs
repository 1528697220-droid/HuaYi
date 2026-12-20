use base64::{engine::general_purpose, Engine as _};
use image::GenericImageView;
use reqwest::{multipart, Client};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;
use tokio::sync::RwLock;
use tracing::info;

use crate::ai::error::AIError;
use crate::ai::{
    AIProvider, GenerateRequest, ProviderTaskHandle, ProviderTaskPollResult, ProviderTaskSubmission,
};

const BASE_URL: &str = "https://www.runninghub.cn/openapi/v2";
const UPLOAD_URL: &str = "https://www.runninghub.cn/openapi/v2/media/upload/binary";
const QUERY_URL: &str = "https://www.runninghub.cn/openapi/v2/query";
const MODEL_BASE_URL: &str = "https://www.runninghub.cn";
const LLM_CHAT_COMPLETIONS_URL: &str = "https://llm.runninghub.cn/v1/chat/completions";
const MODEL_QUERY_URL: &str = "https://www.runninghub.cn/openapi/v2/query";
const ACCOUNT_STATUS_URL: &str = "https://www.runninghub.cn/uc/openapi/accountStatus";
const MODEL_UPLOAD_IMAGE_MAX_DIMENSION: u32 = 1024;
const MODEL_UPLOAD_IMAGE_MAX_BYTES: usize = 3 * 1024 * 1024;

const SUPPORTED_MODELS: &[&str] = &[
    "rhart-video/sparkvideo-2.0-fast",
    "rhart-video/sparkvideo-2.0",
    "rhart-image-v1",
    "rhart-image-v1-official",
    "rhart-image-n-pro",
    "rhart-image-n-pro-official",
    "rhart-image-n-g31-flash",
    "rhart-image-n-g31-flash-official",
    "rhart-image-g-2",
    "rhart-image-g-2-official",
    "rhart-image-g",
    "rhart-image-x-official",
    "youchuan-v81",
    "youchuan-v7",
    "alibaba/happyhorse-1.0",
    "rhart-video-v3.1-fast",
    "rhart-video-v3.1-pro",
    "rhart-video-v3.1-fast-official",
    "rhart-video-v3.1-pro-official",
    "rhart-video-v3.1-lite-official",
    "alibaba/wan-2.7",
    "kling-video-o3-std",
    "kling-video-o3-pro",
    "kling-video-o3-4k",
    "kling-v3.0-std",
    "kling-v3.0-pro",
    "kling-v3-4k",
    "minimax/hailuo-2.3",
    "minimax/hailuo-2.3-fast",
    "minimax/hailuo-2.3-fast-pro",
    "qwen/qwen3.6-plus",
    "deepseek/deepseek-v4-flash",
    "deepseek/deepseek-v4-pro",
    "bytedance/doubao-seed-2.0-pro",
    "bytedance/doubao-seed-2.0-lite",
    "rhart-audio/text-to-audio/speech-2.8-turbo",
    "rhart-audio/text-to-audio/speech-2.8-hd",
    "minimax/music-2.6",
    "rhart-audio/suno-v5.5/single",
    "rhart-audio/suno-v5.5/custom",
];

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningHubAccountStatusSummary {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub concurrent_limit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub credits: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wallet: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningHubConnectionTestResult {
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workflow: Option<RunningHubAccountStatusSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<RunningHubAccountStatusSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display: Option<RunningHubAccountStatusSummary>,
}

#[derive(Clone, Debug, Default)]
struct AccountStatusAccumulator {
    concurrent_used: Option<String>,
    concurrent_total: Option<String>,
    concurrent_limit: Option<String>,
    credits: Option<String>,
    wallet: Option<String>,
}

fn scalar_status_value(value: &Value) -> Option<String> {
    match value {
        Value::Number(number) => Some(number.to_string()),
        Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        _ => None,
    }
}

fn prefer_status_value(current: &mut Option<String>, next: String) {
    let trimmed = next.trim();
    if trimmed.is_empty() {
        return;
    }
    if current
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .is_none()
    {
        *current = Some(trimmed.to_string());
    }
}

fn status_key_contains(key: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| key.contains(needle))
}

fn is_credit_key(key: &str) -> bool {
    status_key_contains(
        key,
        &[
            "coin", "credit", "point", "points", "score", "integral", "token", "积分", "点数",
        ],
    )
}

fn is_wallet_key(key: &str) -> bool {
    status_key_contains(
        key,
        &[
            "balance",
            "wallet",
            "money",
            "amount",
            "cash",
            "rmb",
            "cny",
            "yuan",
            "余额",
            "钱包",
            "人民币",
        ],
    )
}

fn is_concurrency_key(key: &str) -> bool {
    status_key_contains(
        key,
        &[
            "concurrent",
            "concurrency",
            "parallel",
            "parallels",
            "queue_limit",
            "并发",
            "上限",
        ],
    )
}

fn is_concurrency_used_key(key: &str) -> bool {
    status_key_contains(
        key,
        &[
            "current",
            "used",
            "using",
            "running",
            "occupied",
            "inuse",
            "in_use",
            "consume",
            "consumed",
            "当前",
            "已用",
            "使用中",
        ],
    )
}

fn is_concurrency_total_key(key: &str) -> bool {
    status_key_contains(
        key,
        &[
            "max", "total", "limit", "upper", "capacity", "quota", "cap", "最大", "总", "上限",
            "额度",
        ],
    )
}

fn format_wallet_value(value: String, source_key: &str) -> String {
    let trimmed = value.trim();
    let lower_value = trimmed.to_ascii_lowercase();
    if trimmed.contains("人民币")
        || lower_value.contains("rmb")
        || lower_value.contains("cny")
        || trimmed.contains('¥')
        || trimmed.contains('元')
    {
        trimmed.to_string()
    } else if source_key.contains("balance")
        || source_key.contains("wallet")
        || source_key.contains("money")
        || source_key.contains("cash")
        || source_key.contains("amount")
        || source_key.contains("钱包")
        || source_key.contains("余额")
    {
        format!("{} 人民币", trimmed)
    } else {
        trimmed.to_string()
    }
}

fn collect_account_status_fields(
    value: &Value,
    acc: &mut AccountStatusAccumulator,
    parent_key: Option<&str>,
) {
    match value {
        Value::Object(map) => {
            let parent_normalized = parent_key.unwrap_or_default().to_ascii_lowercase();
            let parent_is_concurrency = is_concurrency_key(&parent_normalized);
            for (key, nested) in map {
                let normalized_key = key.to_lowercase();
                if let Some(text) = scalar_status_value(nested) {
                    if is_credit_key(&normalized_key) {
                        prefer_status_value(&mut acc.credits, text);
                    } else if is_wallet_key(&normalized_key) {
                        prefer_status_value(
                            &mut acc.wallet,
                            format_wallet_value(text, &normalized_key),
                        );
                    } else if is_concurrency_key(&normalized_key) {
                        if text.contains('/') {
                            prefer_status_value(&mut acc.concurrent_limit, text);
                        } else if is_concurrency_used_key(&normalized_key)
                            && !is_concurrency_total_key(&normalized_key)
                        {
                            prefer_status_value(&mut acc.concurrent_used, text);
                        } else {
                            prefer_status_value(&mut acc.concurrent_total, text);
                        }
                    } else if parent_is_concurrency && is_concurrency_used_key(&normalized_key) {
                        prefer_status_value(&mut acc.concurrent_used, text);
                    } else if parent_is_concurrency && is_concurrency_total_key(&normalized_key) {
                        prefer_status_value(&mut acc.concurrent_total, text);
                    }
                }

                collect_account_status_fields(nested, acc, Some(key));
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_account_status_fields(item, acc, parent_key);
            }
        }
        _ => {}
    }
}

fn summarize_account_status(value: &Value) -> RunningHubAccountStatusSummary {
    let mut acc = AccountStatusAccumulator::default();
    collect_account_status_fields(value, &mut acc, None);
    let concurrent_limit =
        acc.concurrent_limit
            .or_else(|| match (acc.concurrent_used, acc.concurrent_total) {
                (Some(used), Some(total)) if used.trim() != total.trim() => {
                    Some(format!("{}/{}", used.trim(), total.trim()))
                }
                (Some(used), Some(_)) => Some(used),
                (None, Some(total)) => Some(total),
                (Some(used), None) => Some(used),
                (None, None) => None,
            });

    RunningHubAccountStatusSummary {
        ok: true,
        concurrent_limit,
        credits: acc.credits,
        wallet: acc.wallet,
    }
}

fn merge_account_status_for_display(
    workflow: Option<&RunningHubAccountStatusSummary>,
    model: Option<&RunningHubAccountStatusSummary>,
) -> Option<RunningHubAccountStatusSummary> {
    let primary = model.or(workflow)?;
    let secondary = if model.is_some() { workflow } else { model };
    Some(RunningHubAccountStatusSummary {
        ok: true,
        concurrent_limit: primary
            .concurrent_limit
            .clone()
            .or_else(|| secondary.and_then(|item| item.concurrent_limit.clone())),
        credits: primary
            .credits
            .clone()
            .or_else(|| secondary.and_then(|item| item.credits.clone())),
        wallet: primary
            .wallet
            .clone()
            .or_else(|| secondary.and_then(|item| item.wallet.clone())),
    })
}

fn format_account_status_summary(summary: &RunningHubAccountStatusSummary) -> String {
    let mut parts = Vec::new();
    if let Some(value) = summary
        .concurrent_limit
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        parts.push(format!("并发上限 {}", value));
    }
    if let Some(value) = summary
        .credits
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        parts.push(format!("积分 {}", value));
    }
    if let Some(value) = summary
        .wallet
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        parts.push(format!("钱包 {}", value));
    }
    if parts.is_empty() {
        String::new()
    } else {
        format!("（{}）", parts.join("，"))
    }
}

pub struct RunningHubProvider {
    client: Client,
    api_key: Arc<RwLock<Option<String>>>,
    model_api_key: Arc<RwLock<Option<String>>>,
}

impl RunningHubProvider {
    pub fn new() -> Self {
        Self {
            client: crate::ai::build_http_client(),
            api_key: Arc::new(RwLock::new(None)),
            model_api_key: Arc::new(RwLock::new(None)),
        }
    }

    async fn api_key(&self) -> Result<String, AIError> {
        self.api_key
            .read()
            .await
            .clone()
            .map(|value| normalize_runninghub_api_key(&value))
            .filter(|value| !value.is_empty())
            .ok_or_else(|| AIError::InvalidRequest("API key not set".to_string()))
    }

    async fn model_api_key(&self) -> Result<String, AIError> {
        if let Some(key) = self
            .model_api_key
            .read()
            .await
            .clone()
            .map(|value| normalize_runninghub_api_key(&value))
            .filter(|value| !value.is_empty())
        {
            return Ok(key);
        }
        Err(AIError::InvalidRequest(
            "RunningHub 模型 API 需要填写“模型 API 密钥（企业级-共享）”，普通工作流 KEY 不能调用模型 API。".to_string(),
        ))
    }

    fn normalize_model<'a>(&self, model: &'a str) -> &'a str {
        model
            .strip_prefix("runninghub-model/")
            .or_else(|| model.strip_prefix("runninghub/"))
            .unwrap_or(model)
    }

    pub async fn set_model_api_key(&self, api_key: String) -> Result<(), AIError> {
        let mut key = self.model_api_key.write().await;
        *key = Some(normalize_runninghub_api_key(&api_key));
        Ok(())
    }

    pub async fn test_connection(
        workflow_api_key: String,
        model_api_key: String,
    ) -> Result<RunningHubConnectionTestResult, AIError> {
        let provider = Self::new();
        let mut workflow_summary = None;
        let mut model_summary = None;
        let workflow_api_key = normalize_runninghub_api_key(&workflow_api_key);
        let model_api_key = normalize_runninghub_api_key(&model_api_key);
        if !workflow_api_key.is_empty() {
            let status = provider.probe_account_status(&workflow_api_key).await?;
            workflow_summary = Some(summarize_account_status(&status));
        }
        if !model_api_key.is_empty() {
            let status = provider.probe_account_status(&model_api_key).await?;
            model_summary = Some(summarize_account_status(&status));
        }
        if workflow_summary.is_none() && model_summary.is_none() {
            return Err(AIError::InvalidRequest(
                "请至少填写一个 RunningHub API Key".to_string(),
            ));
        }
        let display =
            merge_account_status_for_display(workflow_summary.as_ref(), model_summary.as_ref());
        let mut ok_parts = Vec::new();
        if workflow_summary.is_some() {
            ok_parts.push("工作流 Key 可用".to_string());
        }
        if model_summary.is_some() {
            ok_parts.push("模型 Key 可用".to_string());
        }
        let display_summary = display
            .as_ref()
            .map(format_account_status_summary)
            .unwrap_or_default();
        Ok(RunningHubConnectionTestResult {
            message: format!("连接测试通过：{}{}", ok_parts.join("，"), display_summary),
            workflow: workflow_summary,
            model: model_summary,
            display,
        })
    }

    async fn probe_account_status(&self, api_key: &str) -> Result<Value, AIError> {
        let normalized_api_key = normalize_runninghub_api_key(api_key);
        let response = self
            .client
            .post(ACCOUNT_STATUS_URL)
            .header("Authorization", format!("Bearer {}", normalized_api_key))
            .header("Content-Type", "application/json")
            .json(&json!({
                "apiKey": normalized_api_key,
                "apikey": normalized_api_key
            }))
            .send()
            .await?;
        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(AIError::Provider(format!(
                "RunningHub connection test error {}: {}",
                status,
                truncate_error_body(&error_text, 600)
            )));
        }
        let value: Value = response.json().await?;
        let code = value.get("code").and_then(Value::as_i64).unwrap_or(0);
        if code != 0 {
            return Err(AIError::Provider(format!(
                "RunningHub connection test returned error: {}",
                value
            )));
        }
        Ok(value)
    }
    async fn post_json(&self, api_key: &str, url: &str, body: Value) -> Result<Value, AIError> {
        let normalized_api_key = normalize_runninghub_api_key(api_key);
        let response = self
            .client
            .post(url)
            .header(
                "Authorization",
                format!("Bearer {}", normalized_api_key),
            )
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await?;

        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(AIError::Provider(format!(
                "RunningHub API error {}: {}",
                status,
                truncate_error_body(&error_text, 600)
            )));
        }

        let value: Value = response.json().await?;
        if let Some(message) = extract_api_error_message(&value) {
            return Err(AIError::Provider(format!(
                "RunningHub API returned error: {}",
                truncate_error_body(&message, 600)
            )));
        }
        let code = value.get("code").and_then(Value::as_i64).unwrap_or(0);
        if code != 0 {
            return Err(AIError::Provider(format!(
                "RunningHub API returned error: {}",
                value
            )));
        }

        Ok(value)
    }

    async fn post_model_json_with_context(
        &self,
        api_key: &str,
        url: &str,
        body: Value,
        context: &str,
    ) -> Result<Value, AIError> {
        match self.post_json(api_key, url, body.clone()).await {
            Ok(value) => Ok(value),
            Err(error) => {
                let message = error.to_string();
                if message.contains("401 Unauthorized") {
                    return Err(AIError::Provider(format!(
                        "{}: RunningHub 返回 401 Unauthorized。当前请求已强制使用“模型 API 密钥（企业级-共享）”，不会回退普通工作流 KEY；请检查该企业共享 Key 是否已开通当前模型/接口权限。Key 填写正确但未开通该模型 API 时也会返回 401。；request={}",
                        context,
                        compact_json_preview_without_large_media(&body, 900)
                    )));
                }
                if message.contains("RunningHub API error")
                    || message.contains("failed to parse request body")
                    || message.contains("(1007)")
                {
                    return Err(AIError::Provider(format!(
                        "{}: {}；request={}",
                        context,
                        message,
                        compact_json_preview_without_large_media(&body, 900)
                    )));
                }
                Err(error)
            }
        }
    }

    async fn submit_runninghub_task(
        &self,
        request: &GenerateRequest,
        endpoint: &str,
    ) -> Result<ProviderTaskSubmission, AIError> {
        if request
            .extra_params
            .as_ref()
            .and_then(|params| params.get("runninghub_model_api"))
            .and_then(Value::as_bool)
            .unwrap_or(false)
            || request.model.starts_with("runninghub-model/")
        {
            return self.submit_model_api_task(request).await;
        }

        let api_key = self.api_key().await?;
        let resolved_endpoint = request
            .extra_params
            .as_ref()
            .and_then(|params| params.get("runninghub_endpoint"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or(endpoint);
        let body = self
            .build_payload(&api_key, request, resolved_endpoint)
            .await?;
        let url = format!("{}/{}", BASE_URL, resolved_endpoint);

        info!(
            "[RunningHub Request] endpoint: {}, prompt: {}",
            resolved_endpoint, request.prompt
        );

        let response = self.post_json(&api_key, &url, body).await?;
        if response.get("status").and_then(Value::as_str) == Some("SUCCESS")
            && response.get("results").is_some()
        {
            let url = extract_result_urls_json(&response)
                .or_else(|| extract_result_url(&response).map(ToString::to_string))
                .ok_or_else(|| {
                    AIError::Provider(format!(
                        "No result URL in RunningHub response: {}",
                        response
                    ))
                })?;
            return Ok(ProviderTaskSubmission::Succeeded(url));
        }

        let task_id = response
            .get("taskId")
            .or_else(|| response.get("task_id"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|item| !item.is_empty())
            .ok_or_else(|| {
                AIError::Provider(format!("No taskId in RunningHub response: {}", response))
            })?;

        Ok(ProviderTaskSubmission::Queued(ProviderTaskHandle {
            task_id: task_id.to_string(),
            metadata: Some(json!({ "endpoint": resolved_endpoint, "api": "workflow" })),
        }))
    }

    async fn submit_model_api_task(
        &self,
        request: &GenerateRequest,
    ) -> Result<ProviderTaskSubmission, AIError> {
        let media_type = request
            .extra_params
            .as_ref()
            .and_then(|params| params.get("runninghub_media_type"))
            .and_then(Value::as_str)
            .unwrap_or("image");
        let api_key = self.model_api_key().await?;
        let request_model = request
            .extra_params
            .as_ref()
            .and_then(|params| params.get("runninghub_request_model"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| self.normalize_model(&request.model));
        let has_reference_images = request
            .reference_images
            .as_deref()
            .is_some_and(|items| items.iter().any(|item| !item.trim().is_empty()));
        let has_reference_videos = request
            .reference_videos
            .as_deref()
            .is_some_and(|items| items.iter().any(|item| !item.trim().is_empty()));
        let generation_mode = request
            .extra_params
            .as_ref()
            .and_then(|params| params.get("video_generation_mode"))
            .and_then(Value::as_str);
        let endpoint = resolve_model_api_endpoint(
            media_type,
            request_model,
            has_reference_images,
            has_reference_videos,
            generation_mode,
            &request.size,
            request.extra_params.as_ref(),
        );
        let body = self
            .build_model_api_payload(&api_key, request, request_model, media_type)
            .await?;
        let url = if media_type == "text" && !request_model.contains("image-to-text") {
            LLM_CHAT_COMPLETIONS_URL.to_string()
        } else {
            format!("{}{}", MODEL_BASE_URL, endpoint)
        };

        info!(
            "[RunningHub Model API Request] model: {}, media: {}",
            request_model, media_type
        );

        let response = self
            .post_model_json_with_context(
                &api_key,
                &url,
                body,
                &format!("RunningHub Model API {} {}", media_type, endpoint),
            )
            .await?;
        if media_type == "text" {
            if let Some(result) = extract_result_url(&response) {
                return Ok(ProviderTaskSubmission::Succeeded(result.to_string()));
            }
        }
        if response.get("status").and_then(Value::as_str) == Some("SUCCESS")
            && response.get("results").is_some()
        {
            let url = extract_result_urls_json(&response)
                .or_else(|| extract_result_url(&response).map(ToString::to_string))
                .ok_or_else(|| {
                    AIError::Provider(format!(
                        "No result URL in RunningHub model response: {}",
                        response
                    ))
                })?;
            return Ok(ProviderTaskSubmission::Succeeded(url));
        }

        let task_id = extract_task_id(&response).ok_or_else(|| {
            AIError::Provider(format!(
                "No taskId in RunningHub model response: {}",
                response
            ))
        })?;

        Ok(ProviderTaskSubmission::Queued(ProviderTaskHandle {
            task_id,
            metadata: Some(
                json!({ "api": "model", "mediaType": media_type, "model": request_model }),
            ),
        }))
    }

    async fn build_model_api_payload(
        &self,
        api_key: &str,
        request: &GenerateRequest,
        request_model: &str,
        media_type: &str,
    ) -> Result<Value, AIError> {
        let mut body = if media_type == "image"
            || media_type == "video"
            || media_type == "audio"
            || request_model.contains("image-to-text")
        {
            json!({
                "prompt": request.prompt.trim(),
            })
        } else {
            json!({
                "model": request_model,
                "prompt": request.prompt.trim(),
            })
        };

        match media_type {
            "text" => {
                if request_model.contains("image-to-text") {
                    body["messages"] =
                        json!([{ "role": "user", "content": request.prompt.trim() }]);
                } else {
                    body = json!({
                        "model": request_model,
                        "messages": [
                            { "role": "user", "content": request.prompt.trim() }
                        ],
                    });
                }
                if request_model.contains("image-to-text") {
                    let images = self.resolve_image_inputs(api_key, request, false).await?;
                    if !images.is_empty() {
                        body["imageUrls"] = json!(images);
                    }
                }
                // 透传少量推理/采样参数：不带 thinking 时 deepseek 系模型会产出上万推理 token，
                // 单次请求轻易超过 180 秒。这些字段各网关均为可选，缺省不影响原有行为。
                if let Some(params) = request.extra_params.as_ref() {
                    for key in [
                        "thinking",
                        "reasoning_effort",
                        "enable_thinking",
                        "max_tokens",
                        "temperature",
                        "top_p",
                    ] {
                        if let Some(value) = params.get(key) {
                            if !value.is_null() {
                                body[key] = value.clone();
                            }
                        }
                    }
                }
            }
            "video" => {
                body["aspectRatio"] = json!(normalize_aspect_ratio(&request.aspect_ratio));
                body["ratio"] = json!(normalize_aspect_ratio(&request.aspect_ratio));
                body["resolution"] = json!(request.size.trim());
                body["quality"] = json!(request.size.trim());
                if let Some(duration) = request
                    .extra_params
                    .as_ref()
                    .and_then(|params| {
                        params
                            .get("duration_seconds")
                            .or_else(|| params.get("duration"))
                    })
                    .and_then(Value::as_i64)
                {
                    body["duration"] = json!(duration);
                    body["durationSeconds"] = json!(duration);
                }
                if let Some(mode) = request
                    .extra_params
                    .as_ref()
                    .and_then(|params| params.get("video_generation_mode"))
                    .and_then(Value::as_str)
                {
                    body["mode"] = json!(mode);
                    body["generationType"] = json!(mode);
                }
                if let Some(quality) = request
                    .extra_params
                    .as_ref()
                    .and_then(|params| params.get("rh_hailuo_23_quality"))
                    .and_then(Value::as_str)
                {
                    body["rh_hailuo_23_quality"] = json!(quality);
                }
                let images = self.resolve_image_inputs(api_key, request, true).await?;
                if !images.is_empty() {
                    body["imageUrls"] = json!(images);
                    body["images"] = body["imageUrls"].clone();
                    body["referenceImages"] = body["imageUrls"].clone();
                    body["imageUrl"] = body["imageUrls"]
                        .as_array()
                        .and_then(|items| items.first())
                        .cloned()
                        .unwrap_or(Value::Null);
                }
                let videos = self
                    .resolve_media_inputs(api_key, request.reference_videos.as_deref())
                    .await?;
                if !videos.is_empty() {
                    body["videoUrls"] = json!(videos);
                    body["videos"] = body["videoUrls"].clone();
                    body["referenceVideos"] = body["videoUrls"].clone();
                    body["videoUrl"] = body["videoUrls"]
                        .as_array()
                        .and_then(|items| items.first())
                        .cloned()
                        .unwrap_or(Value::Null);
                    body["video_url"] = body["videoUrl"].clone();
                    body["reference_video"] = body["videoUrl"].clone();
                    body["reference_videos"] = body["videoUrls"].clone();
                }
                let audios = self
                    .resolve_media_inputs(api_key, request.reference_audios.as_deref())
                    .await?;
                if !audios.is_empty() {
                    body["audioUrls"] = json!(audios);
                    body["audios"] = body["audioUrls"].clone();
                    body["referenceAudios"] = body["audioUrls"].clone();
                    body["audioUrl"] = body["audioUrls"]
                        .as_array()
                        .and_then(|items| items.first())
                        .cloned()
                        .unwrap_or(Value::Null);
                    body["audio"] = body["audioUrl"].clone();
                    body["audio_url"] = body["audioUrl"].clone();
                    body["reference_audio"] = body["audioUrl"].clone();
                    body["reference_audios"] = body["audioUrls"].clone();
                }
            }
            "audio" => {
                let audios = self
                    .resolve_media_inputs(api_key, request.reference_audios.as_deref())
                    .await?;
                if !audios.is_empty() {
                    body["audioUrls"] = json!(audios);
                    body["audios"] = body["audioUrls"].clone();
                    body["referenceAudios"] = body["audioUrls"].clone();
                    body["audioUrl"] = body["audioUrls"]
                        .as_array()
                        .and_then(|items| items.first())
                        .cloned()
                        .unwrap_or(Value::Null);
                    body["audio"] = body["audioUrl"].clone();
                    body["audio_url"] = body["audioUrl"].clone();
                    body["reference_audio"] = body["audioUrl"].clone();
                    body["reference_audios"] = body["audioUrls"].clone();
                }
                let videos = self
                    .resolve_media_inputs(api_key, request.reference_videos.as_deref())
                    .await?;
                if !videos.is_empty() {
                    body["videoUrls"] = json!(videos);
                    body["videos"] = body["videoUrls"].clone();
                    body["referenceVideos"] = body["videoUrls"].clone();
                    body["videoUrl"] = body["videoUrls"]
                        .as_array()
                        .and_then(|items| items.first())
                        .cloned()
                        .unwrap_or(Value::Null);
                    body["video_url"] = body["videoUrl"].clone();
                    body["reference_video"] = body["videoUrl"].clone();
                    body["reference_videos"] = body["videoUrls"].clone();
                }
            }
            _ => {
                body["aspectRatio"] = json!(normalize_aspect_ratio(&request.aspect_ratio));
                body["resolution"] = json!(normalize_image_resolution(&request.size));
                let images = self.resolve_image_inputs(api_key, request, true).await?;
                if !images.is_empty() {
                    body["imageUrls"] = json!(images);
                }
            }
        }

        if let Some(extra_params) = request.extra_params.as_ref() {
            for (key, value) in extra_params {
                if key.starts_with("runninghub_")
                    || key.starts_with("custom_provider_")
                    || key == "video_generation_mode"
                    || key == "video_generation_mode_label"
                {
                    continue;
                }
                if media_type == "video" && is_runninghub_video_media_extra_param(key) {
                    continue;
                }
                if media_type == "image" && !is_allowed_runninghub_image_extra_param(key) {
                    continue;
                }
                if media_type == "image" && key == "batchSize" {
                    body["batchSize"] = value.clone();
                    body["batch_size"] = value.clone();
                    body["nImages"] = value.clone();
                    continue;
                }
                body[key] = value.clone();
            }
        }

        if media_type == "image" {
            apply_runninghub_image_payload_shape(&mut body, request, request_model);
        }
        if media_type == "video" {
            apply_runninghub_video_payload_shape(&mut body, request, request_model)?;
            sanitize_runninghub_seed_field(&mut body);
        }
        if media_type == "audio" {
            apply_runninghub_audio_payload_shape(&mut body, request, request_model);
        }

        Ok(body)
    }

    async fn build_payload(
        &self,
        api_key: &str,
        request: &GenerateRequest,
        endpoint: &str,
    ) -> Result<Value, AIError> {
        let mut body = json!({
            "prompt": request.prompt.trim(),
        });

        if let Some(extra_params) = request.extra_params.as_ref() {
            for (key, value) in extra_params {
                if key.starts_with("runninghub_") || key.starts_with("custom_provider_") {
                    continue;
                }
                body[key] = value.clone();
            }
        }

        if endpoint.contains("sparkvideo-2.0") {
            body["resolution"] = json!(request.size.trim());
            if body.get("duration").is_none() {
                let duration = request
                    .extra_params
                    .as_ref()
                    .and_then(|params| {
                        params
                            .get("duration_seconds")
                            .or_else(|| params.get("duration"))
                    })
                    .and_then(|value| {
                        value
                            .as_i64()
                            .or_else(|| value.as_str().and_then(|text| text.parse::<i64>().ok()))
                    })
                    .unwrap_or(5);
                body["duration"] = json!(duration.to_string());
            }
            if body.get("ratio").is_none() {
                body["ratio"] = json!("adaptive");
            }
            let images = self.resolve_image_inputs(api_key, request, true).await?;
            if !images.is_empty() {
                body["imageUrls"] = json!(images);
            }
            let videos = self
                .resolve_media_inputs(api_key, request.reference_videos.as_deref())
                .await?;
            if !videos.is_empty() {
                body["videoUrls"] = json!(videos);
            }
            let audios = self
                .resolve_media_inputs(api_key, request.reference_audios.as_deref())
                .await?;
            body["audioUrls"] = json!(audios);
            if body.get("generateAudio").is_none() {
                body["generateAudio"] = json!(true);
            }
            body["realPersonMode"] = json!(true);
            if body.get("conversionSlots").is_none() {
                body["conversionSlots"] = json!(["all"]);
            }
            if body.get("returnLastFrame").is_none() {
                body["returnLastFrame"] = json!(false);
            }
            if body.get("seed").is_none() {
                body["seed"] = json!(-1);
            }
            sanitize_runninghub_seed_field(&mut body);
        }

        Ok(body)
    }

    async fn resolve_image_inputs(
        &self,
        api_key: &str,
        request: &GenerateRequest,
        force_upload: bool,
    ) -> Result<Vec<String>, AIError> {
        let mut resolved = Vec::new();
        for image in request.reference_images.as_deref().unwrap_or(&[]) {
            let trimmed = image.trim();
            if trimmed.is_empty() {
                continue;
            }

            if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
                resolved.push(trimmed.to_string());
                continue;
            }

            if trimmed.starts_with("data:") && !force_upload {
                resolved.push(trimmed.to_string());
                continue;
            }

            if force_upload {
                resolved.push(self.upload_media(api_key, trimmed).await?);
            } else {
                resolved.push(local_image_to_data_uri(trimmed).await?);
            }
        }

        Ok(resolved)
    }

    async fn resolve_media_inputs(
        &self,
        api_key: &str,
        items: Option<&[String]>,
    ) -> Result<Vec<String>, AIError> {
        let mut resolved = Vec::new();
        for item in items.unwrap_or(&[]) {
            let trimmed = item.trim();
            if trimmed.is_empty() {
                continue;
            }
            if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
                resolved.push(trimmed.to_string());
                continue;
            }
            resolved.push(self.upload_media(api_key, trimmed).await?);
        }
        Ok(resolved)
    }

    async fn upload_media(&self, api_key: &str, source: &str) -> Result<String, AIError> {
        let (mut bytes, mut file_name, mut mime) = if source.starts_with("data:") {
            let mime = data_uri_mime(source).unwrap_or("image/png").to_string();
            let file_name = format!("input.{}", extension_for_mime(&mime));
            (decode_data_uri(source)?, file_name, mime)
        } else {
            let path = Path::new(source);
            let file_name = path
                .file_name()
                .and_then(|name| name.to_str())
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .unwrap_or("input.png")
                .to_string();
            let mime = mime_for_path(path).to_string();
            (tokio::fs::read(source).await?, file_name, mime)
        };

        if mime.starts_with("image/") {
            if let Some((prepared_bytes, prepared_file_name, prepared_mime)) =
                prepare_image_for_runninghub_upload(&bytes, &file_name, &mime)
            {
                bytes = prepared_bytes;
                file_name = prepared_file_name;
                mime = prepared_mime;
            }
        }

        let value = match self
            .upload_media_once_raw_binary(api_key, &bytes, &file_name, &mime)
            .await
        {
            Ok(value) if is_success_runninghub_upload_response(&value) => value,
            Ok(value) if is_retryable_runninghub_upload_response(&value) => {
                info!(
                    file_name = %file_name,
                    "RunningHub binary upload returned retryable error; retrying with multipart"
                );
                self.upload_media_once(api_key, &bytes, &file_name, &mime, true)
                    .await?
            }
            Ok(value) => {
                info!(
                    file_name = %file_name,
                    response = %compact_json_preview(&value, 300),
                    "RunningHub binary upload returned non-success response; retrying with multipart"
                );
                self.upload_media_once(api_key, &bytes, &file_name, &mime, true)
                    .await?
            }
            Err(error) if is_retryable_runninghub_upload_error_text(&error.to_string()) => {
                info!(
                    file_name = %file_name,
                    "RunningHub binary upload failed; retrying with multipart"
                );
                self.upload_media_once(api_key, &bytes, &file_name, &mime, true)
                    .await?
            }
            Err(binary_error) => {
                info!(
                    file_name = %file_name,
                    error = %binary_error,
                    "RunningHub binary upload failed; retrying with multipart"
                );
                match self
                    .upload_media_once(api_key, &bytes, &file_name, &mime, true)
                    .await
                {
                    Ok(value) if is_success_runninghub_upload_response(&value) => value,
                    Ok(value) if is_retryable_runninghub_upload_response(&value) => {
                        self.upload_media_once(api_key, &bytes, &file_name, &mime, false)
                            .await?
                    }
                    Ok(value) => value,
                    Err(multipart_error)
                        if is_retryable_runninghub_upload_error_text(
                            &multipart_error.to_string(),
                        ) =>
                    {
                        self.upload_media_once(api_key, &bytes, &file_name, &mime, false)
                            .await?
                    }
                    Err(multipart_error) => {
                        return Err(AIError::Provider(format!(
                            "{}；fallback multipart: {}",
                            binary_error, multipart_error
                        )))
                    }
                }
            }
        };

        if value.get("code").and_then(Value::as_i64).unwrap_or(0) != 0 {
            let message = extract_runninghub_upload_error_message(&value)
                .unwrap_or_else(|| value.to_string());
            return Err(AIError::Provider(format!(
                "RunningHub upload returned error: {}",
                message
            )));
        }

        value
            .get("data")
            .and_then(|data| data.get("download_url").or_else(|| data.get("url")))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|url| !url.is_empty())
            .map(ToOwned::to_owned)
            .ok_or_else(|| {
                AIError::Provider(format!("No upload URL in RunningHub response: {}", value))
            })
    }

    async fn upload_media_once(
        &self,
        api_key: &str,
        bytes: &[u8],
        file_name: &str,
        mime: &str,
        include_mime: bool,
    ) -> Result<Value, AIError> {
        let safe_file_name = sanitize_multipart_file_name(file_name, mime);
        let part = multipart::Part::bytes(bytes.to_vec()).file_name(safe_file_name);
        let part = if include_mime {
            part.mime_str(mime)?
        } else {
            part
        };
        let form = multipart::Form::new().part("file", part);
        let normalized_api_key = normalize_runninghub_api_key(api_key);

        let response = self
            .client
            .post(UPLOAD_URL)
            .header("Authorization", format!("Bearer {}", normalized_api_key))
            .header("Accept", "application/json")
            .multipart(form)
            .send()
            .await?;

        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(AIError::Provider(format!(
                "RunningHub upload error {}: {}",
                status,
                preview_text(&error_text)
            )));
        }

        let response_text = response.text().await.unwrap_or_default();
        serde_json::from_str(&response_text).map_err(|error| {
            AIError::Provider(format!(
                "RunningHub upload returned invalid JSON: {}. Body: {}",
                error,
                preview_text(&response_text)
            ))
        })
    }

    async fn upload_media_once_raw_binary(
        &self,
        api_key: &str,
        bytes: &[u8],
        file_name: &str,
        mime: &str,
    ) -> Result<Value, AIError> {
        let safe_file_name = sanitize_multipart_file_name(file_name, mime);
        let media_type = runninghub_media_type_for_mime(mime);
        let normalized_api_key = normalize_runninghub_api_key(api_key);
        let response = self
            .client
            .post(UPLOAD_URL)
            .query(&[
                ("fileName", safe_file_name.as_str()),
                ("filename", safe_file_name.as_str()),
                ("mediaType", media_type),
                ("fileType", media_type),
            ])
            .header("Authorization", format!("Bearer {}", normalized_api_key))
            .header("Accept", "application/json")
            .header("Content-Type", "application/octet-stream")
            .body(bytes.to_vec())
            .send()
            .await?;

        if !response.status().is_success() {
            let status = response.status();
            let error_text = response.text().await.unwrap_or_default();
            return Err(AIError::Provider(format!(
                "RunningHub binary upload error {}: {}",
                status,
                preview_text(&error_text)
            )));
        }

        let response_text = response.text().await.unwrap_or_default();
        serde_json::from_str(&response_text).map_err(|error| {
            AIError::Provider(format!(
                "RunningHub binary upload returned invalid JSON: {}. Body: {}",
                error,
                preview_text(&response_text)
            ))
        })
    }
}

impl Default for RunningHubProvider {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait::async_trait]
impl AIProvider for RunningHubProvider {
    fn name(&self) -> &str {
        "runninghub"
    }

    fn supports_model(&self, model: &str) -> bool {
        SUPPORTED_MODELS.contains(&self.normalize_model(model))
    }

    fn list_models(&self) -> Vec<String> {
        SUPPORTED_MODELS
            .iter()
            .map(|model| format!("runninghub/{}", model))
            .collect()
    }

    async fn set_api_key(&self, api_key: String) -> Result<(), AIError> {
        let mut key = self.api_key.write().await;
        *key = Some(normalize_runninghub_api_key(&api_key));
        Ok(())
    }

    async fn set_model_api_key(&self, api_key: String) -> Result<(), AIError> {
        RunningHubProvider::set_model_api_key(self, api_key).await
    }

    fn supports_task_resume(&self) -> bool {
        true
    }

    async fn submit_task(
        &self,
        request: GenerateRequest,
    ) -> Result<ProviderTaskSubmission, AIError> {
        let endpoint = self.normalize_model(&request.model);
        self.submit_runninghub_task(&request, endpoint).await
    }

    async fn poll_task(
        &self,
        handle: ProviderTaskHandle,
    ) -> Result<ProviderTaskPollResult, AIError> {
        let use_model_api = handle
            .metadata
            .as_ref()
            .and_then(|metadata| metadata.get("api"))
            .and_then(Value::as_str)
            == Some("model");
        let api_key = if use_model_api {
            self.model_api_key().await?
        } else {
            self.api_key().await?
        };
        let query_url = if use_model_api {
            MODEL_QUERY_URL
        } else {
            QUERY_URL
        };
        let response = match self
            .post_json(&api_key, query_url, json!({ "taskId": handle.task_id }))
            .await
        {
            Ok(value) => value,
            Err(error) => {
                let message = error.to_string();
                if is_runninghub_terminal_poll_error(&message) {
                    return Ok(ProviderTaskPollResult::Failed(message));
                }
                return Err(error);
            }
        };

        normalize_poll_result(&response)
    }

    async fn generate(&self, request: GenerateRequest) -> Result<String, AIError> {
        match self.submit_task(request).await? {
            ProviderTaskSubmission::Succeeded(url) => Ok(url),
            ProviderTaskSubmission::Queued(handle) => loop {
                match self.poll_task(handle.clone()).await? {
                    ProviderTaskPollResult::Running => {
                        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    }
                    ProviderTaskPollResult::Succeeded(url) => return Ok(url),
                    ProviderTaskPollResult::Failed(message) => {
                        return Err(AIError::TaskFailed(message));
                    }
                }
            },
        }
    }
}

fn normalize_poll_result(value: &Value) -> Result<ProviderTaskPollResult, AIError> {
    let status = collect_poll_status_values(value)
        .into_iter()
        .map(|item| normalize_poll_status_text(&item))
        .find(|item| !item.is_empty())
        .unwrap_or_default();

    if is_success_poll_status(&status) {
        if let Some(urls) = extract_result_urls_json(value) {
            return Ok(ProviderTaskPollResult::Succeeded(urls));
        }
        if let Some(url) = extract_result_url(value) {
            return Ok(ProviderTaskPollResult::Succeeded(url.to_string()));
        }
        return Ok(ProviderTaskPollResult::Failed(
            "RunningHub task succeeded but returned no result URL".to_string(),
        ));
    }

    if is_failed_poll_status(&status) {
        let message = extract_poll_error_message(value)
            .unwrap_or_else(|| "RunningHub task failed".to_string());
        return Ok(ProviderTaskPollResult::Failed(message));
    }

    Ok(ProviderTaskPollResult::Running)
}

fn normalize_poll_status_text(value: &str) -> String {
    value.trim().replace(['-', ' '], "_").to_ascii_uppercase()
}

fn is_success_poll_status(status: &str) -> bool {
    matches!(
        status,
        "SUCCESS" | "SUCCEEDED" | "COMPLETED" | "COMPLETE" | "FINISHED" | "DONE"
    )
}

fn is_failed_poll_status(status: &str) -> bool {
    matches!(
        status,
        "FAILED"
            | "FAIL"
            | "ERROR"
            | "TASK_FAILED"
            | "CREATE_FAILED"
            | "FAILURE"
            | "CANCELED"
            | "CANCELLED"
    )
}

fn collect_poll_status_values(value: &Value) -> Vec<String> {
    fn visit(value: &Value, output: &mut Vec<String>) {
        match value {
            Value::Object(map) => {
                for (key, nested) in map {
                    let normalized_key = key
                        .chars()
                        .filter(|ch| *ch != '_' && *ch != '-' && !ch.is_whitespace())
                        .collect::<String>()
                        .to_ascii_lowercase();
                    if matches!(
                        normalized_key.as_str(),
                        "status" | "taskstatus" | "state" | "taskstate"
                    ) {
                        if let Some(text) = nested
                            .as_str()
                            .map(str::trim)
                            .filter(|text| !text.is_empty())
                        {
                            output.push(text.to_string());
                        }
                    }
                    visit(nested, output);
                }
            }
            Value::Array(items) => {
                for item in items {
                    visit(item, output);
                }
            }
            _ => {}
        }
    }

    let mut values = Vec::new();
    visit(value, &mut values);
    values.sort_by_key(|status| {
        let normalized = normalize_poll_status_text(status);
        if is_failed_poll_status(&normalized) {
            0
        } else if is_success_poll_status(&normalized) {
            1
        } else {
            2
        }
    });
    values
}

fn extract_poll_error_message(value: &Value) -> Option<String> {
    fn visit(value: &Value, output: &mut Vec<String>) {
        match value {
            Value::Object(map) => {
                for (key, nested) in map {
                    let normalized_key = key
                        .chars()
                        .filter(|ch| *ch != '_' && *ch != '-' && !ch.is_whitespace())
                        .collect::<String>()
                        .to_ascii_lowercase();
                    if matches!(
                        normalized_key.as_str(),
                        "errormessage"
                            | "errormsg"
                            | "message"
                            | "msg"
                            | "failreason"
                            | "reason"
                            | "error"
                            | "errmsg"
                    ) {
                        match nested {
                            Value::String(text) if !text.trim().is_empty() => {
                                output.push(text.trim().to_string());
                            }
                            Value::Number(number) => output.push(number.to_string()),
                            Value::Object(_) | Value::Array(_) => {
                                let serialized = nested.to_string();
                                if !serialized.trim().is_empty() && serialized != "null" {
                                    output.push(serialized);
                                }
                            }
                            _ => {}
                        }
                    }
                    visit(nested, output);
                }
            }
            Value::Array(items) => {
                for item in items {
                    visit(item, output);
                }
            }
            _ => {}
        }
    }

    let mut messages = Vec::new();
    visit(value, &mut messages);
    messages
        .into_iter()
        .map(|item| item.trim().to_string())
        .find(|item| !item.is_empty())
}

fn is_runninghub_terminal_poll_error(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("content processing exception")
        || message.contains("内容处理过程中发生异常")
        || message.contains("输出视频可能涉及版权限制")
        || message.contains("(1519)")
        || message.contains("(1505)")
        || lower.contains("realpersonmode")
        || lower.contains("real-person content")
        || lower.contains("current mode does not support real-person")
        || message.contains("当前模式不支持真人素材")
        || lower.contains("copyright restrictions")
        || lower.contains("task failed")
        || lower.contains("task_failed")
        || lower.contains("create_failed")
}

fn extract_result_url(value: &Value) -> Option<&str> {
    value
        .get("results")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(|item| {
            item.get("url")
                .or_else(|| item.get("outputUrl"))
                .or_else(|| item.get("download_url"))
                .or_else(|| item.get("imageUrl"))
                .or_else(|| item.get("videoUrl"))
                .or_else(|| item.get("audioUrl"))
        })
        .and_then(Value::as_str)
        .or_else(|| {
            value
                .get("data")
                .and_then(|data| {
                    data.get("url")
                        .or_else(|| data.get("imageUrl"))
                        .or_else(|| data.get("videoUrl"))
                        .or_else(|| data.get("audioUrl"))
                        .or_else(|| data.get("output"))
                })
                .and_then(Value::as_str)
        })
        .or_else(|| value.get("text").and_then(Value::as_str))
        .or_else(|| value.get("content").and_then(Value::as_str))
        .or_else(|| value.get("output_text").and_then(Value::as_str))
        .or_else(|| value.get("output").and_then(Value::as_str))
        .or_else(|| extract_text_from_output_array(value.get("output")))
        .or_else(|| {
            value.get("data").and_then(|data| {
                data.get("output_text")
                    .and_then(Value::as_str)
                    .or_else(|| data.get("content").and_then(Value::as_str))
                    .or_else(|| data.get("text").and_then(Value::as_str))
                    .or_else(|| extract_text_from_output_array(data.get("output")))
            })
        })
        .or_else(|| {
            value
                .get("choices")
                .and_then(Value::as_array)
                .and_then(|items| items.first())
                .and_then(|item| {
                    item.get("message")
                        .and_then(|message| message.get("content"))
                        .or_else(|| item.get("delta").and_then(|delta| delta.get("content")))
                        .or_else(|| item.get("text"))
                })
                .and_then(Value::as_str)
        })
        .map(str::trim)
        .filter(|result| !result.is_empty())
}

fn extract_text_from_output_array(value: Option<&Value>) -> Option<&str> {
    value
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(|item| {
            item.get("content")
                .and_then(|content| {
                    content.as_str().or_else(|| {
                        content.as_array().and_then(|items| items.first()).and_then(
                            |content_item| {
                                content_item
                                    .get("text")
                                    .or_else(|| content_item.get("content"))
                                    .and_then(Value::as_str)
                            },
                        )
                    })
                })
                .or_else(|| item.get("text").and_then(Value::as_str))
                .or_else(|| item.get("output_text").and_then(Value::as_str))
        })
}

fn push_result_url_from_value(value: &Value, output: &mut Vec<String>) {
    match value {
        Value::String(text) => {
            let trimmed = text.trim();
            if (trimmed.starts_with("http://")
                || trimmed.starts_with("https://")
                || trimmed.starts_with("data:"))
                && !output.iter().any(|item| item == trimmed)
            {
                output.push(trimmed.to_string());
            }
        }
        Value::Array(items) => {
            for item in items {
                push_result_url_from_value(item, output);
            }
        }
        Value::Object(object) => {
            for key in [
                "url",
                "imageUrl",
                "image_url",
                "outputUrl",
                "output_url",
                "download_url",
                "downloadUrl",
                "videoUrl",
                "audioUrl",
            ] {
                if let Some(next) = object.get(key) {
                    push_result_url_from_value(next, output);
                    if !output.is_empty() {
                        return;
                    }
                }
            }
            for key in [
                "results",
                "data",
                "result",
                "output",
                "outputs",
                "payload",
                "images",
                "imageUrls",
                "audios",
                "audioUrls",
                "music",
                "tracks",
            ] {
                if let Some(next) = object.get(key) {
                    push_result_url_from_value(next, output);
                }
            }
        }
        _ => {}
    }
}

fn extract_result_urls_json(value: &Value) -> Option<String> {
    let mut urls = Vec::new();
    push_result_url_from_value(value, &mut urls);
    if urls.len() > 1 {
        serde_json::to_string(&urls).ok()
    } else {
        None
    }
}

fn resolve_model_api_endpoint(
    media_type: &str,
    request_model: &str,
    has_reference_images: bool,
    has_reference_videos: bool,
    generation_mode: Option<&str>,
    _request_size: &str,
    extra_params: Option<&std::collections::HashMap<String, Value>>,
) -> String {
    let request_model_path = request_model.trim().trim_matches('/');
    if media_type == "text" {
        if request_model.contains("image-to-text") {
            return format!("/openapi/v2/{}", request_model_path);
        }
        return "/v1/chat/completions".to_string();
    }
    if media_type == "audio" {
        return format!("/openapi/v2/{}", request_model_path);
    }
    if media_type == "video" {
        let mode = generation_mode.unwrap_or_default();
        let normalized_model = request_model_path.to_ascii_lowercase();
        if is_runninghub_seedance_2_model(request_model_path) {
            let seedance_mode = normalize_runninghub_seedance_2_mode(
                string_extra_param(extra_params, "rh_seedance_2_mode").or(generation_mode),
            );
            let action = if seedance_mode == "multimodal2video" {
                "multimodal-video"
            } else if seedance_mode == "image2video" || seedance_mode == "frames2video" {
                "image-to-video"
            } else {
                "text-to-video"
            };
            return format!("/openapi/v2/{}/{}", request_model_path, action);
        }
        if is_runninghub_veo3_model(&normalized_model) {
            let action = resolve_runninghub_veo3_action(
                &normalized_model,
                string_extra_param(extra_params, "generation_type").unwrap_or(mode),
                has_reference_images,
                has_reference_videos,
            );
            return format!("/openapi/v2/{}/{}", request_model_path, action);
        }
        if normalized_model == "minimax/hailuo-2.3" {
            let quality =
                string_extra_param(extra_params, "rh_hailuo_23_quality").unwrap_or("standard");
            let action = resolve_runninghub_hailuo_23_action(quality, has_reference_images);
            return format!("/openapi/v2/{}/{}", request_model_path, action);
        }
        if normalized_model == "minimax/hailuo-2.3-fast"
            || normalized_model == "minimax/hailuo-2.3-fast-pro"
        {
            return format!("/openapi/v2/{}/image-to-video", request_model_path);
        }
        if normalized_model == "minimax/hailuo-h3" {
            let action = if mode == "universal_reference" {
                "multimodal-to-video"
            } else if mode == "first_last_frame" || has_reference_images {
                "image-to-video"
            } else {
                "text-to-video"
            };
            return format!("/openapi/v2/{}/{}", request_model_path, action);
        }
        if is_runninghub_wan_27_model(&normalized_model) {
            let action = resolve_runninghub_wan_27_action(
                string_extra_param(extra_params, "wan27_mode").unwrap_or(mode),
                has_reference_images,
                has_reference_videos,
            );
            return format!("/openapi/v2/{}/{}", request_model_path, action);
        }
        if is_runninghub_kling_o3_model(&normalized_model) {
            let action = resolve_runninghub_kling_o3_action(
                string_extra_param(extra_params, "kling_v3_omni_mode").unwrap_or(mode),
                has_reference_images,
                has_reference_videos,
                &normalized_model,
            );
            return format!("/openapi/v2/{}/{}", request_model_path, action);
        }
        if is_runninghub_kling_v3_model(&normalized_model) {
            let action = if has_reference_images
                || mode == "image_to_video"
                || mode == "first_last_frame"
                || mode == "image_reference"
            {
                "image-to-video"
            } else {
                "text-to-video"
            };
            return format!("/openapi/v2/{}/{}", request_model_path, action);
        }
        if normalized_model == "alibaba/happyhorse-1.0" {
            let action = match string_extra_param(extra_params, "happyhorse_mode").unwrap_or("auto")
            {
                "image" if has_reference_images => "image-to-video",
                "reference" if has_reference_images => "reference-to-video",
                "edit" if has_reference_videos => "video-edit",
                "auto" => {
                    if has_reference_images {
                        "image-to-video"
                    } else if has_reference_videos {
                        "video-edit"
                    } else {
                        "text-to-video"
                    }
                }
                _ => "text-to-video",
            };
            return format!("/openapi/v2/{}/{}", request_model_path, action);
        }
        let action = if mode == "text_to_video" && !has_reference_images && !has_reference_videos {
            "text-to-video"
        } else if has_reference_videos
            || mode == "reference_video"
            || mode == "video_extend"
            || mode == "video_edit"
        {
            "video-to-video"
        } else if has_reference_images
            || mode == "image_to_video"
            || mode == "first_last_frame"
            || mode == "image_reference"
        {
            "image-to-video"
        } else {
            "text-to-video"
        };
        return format!("/openapi/v2/{}/{}", request_model_path, action);
    }
    let normalized_image_model = request_model_path.to_ascii_lowercase();
    if normalized_image_model == "youchuan-v81" {
        return "/openapi/v2/youchuan/text-to-image-v81".to_string();
    }
    if normalized_image_model == "youchuan-v7" {
        return "/openapi/v2/youchuan/text-to-image-v7".to_string();
    }
    let action = resolve_runninghub_image_endpoint_action(request_model_path, has_reference_images);
    format!("/openapi/v2/{}/{}", request_model_path, action)
}
fn string_extra_param<'a>(
    extra_params: Option<&'a std::collections::HashMap<String, Value>>,
    key: &str,
) -> Option<&'a str> {
    extra_params
        .and_then(|params| params.get(key))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn is_runninghub_veo3_model(normalized_model: &str) -> bool {
    matches!(
        normalized_model,
        "rhart-video-v3.1-fast"
            | "rhart-video-v3.1-pro"
            | "rhart-video-v3.1-fast-official"
            | "rhart-video-v3.1-pro-official"
            | "rhart-video-v3.1-lite-official"
    )
}

fn resolve_runninghub_veo3_action(
    normalized_model: &str,
    mode: &str,
    has_reference_images: bool,
    has_reference_videos: bool,
) -> &'static str {
    if has_reference_videos || mode == "video_extend" || mode == "extend" {
        return if normalized_model.ends_with("-official") && !normalized_model.contains("lite") {
            "video-extend"
        } else {
            "text-to-video"
        };
    }
    if (mode == "image_reference" || mode == "reference")
        && normalized_model.ends_with("-official")
        && !normalized_model.contains("lite")
    {
        return "reference-to-video";
    }
    if has_reference_images
        || mode == "first_last_frame"
        || mode == "image_to_video"
        || mode == "image_reference"
    {
        if normalized_model == "rhart-video-v3.1-pro" {
            return "start-end-to-video";
        }
        return "image-to-video";
    }
    "text-to-video"
}

fn resolve_runninghub_hailuo_23_action(quality: &str, has_reference_images: bool) -> &'static str {
    match quality {
        "pro" if has_reference_images => "image-to-video-pro",
        "pro" => "t2v-pro",
        "fast" | "fastPro" => "image-to-video",
        _ if has_reference_images => "i2v-standard",
        _ => "t2v-standard",
    }
}

fn is_runninghub_wan_27_model(normalized_model: &str) -> bool {
    normalized_model == "alibaba/wan-2.7"
}

fn resolve_runninghub_wan_27_action(
    mode: &str,
    has_reference_images: bool,
    has_reference_videos: bool,
) -> &'static str {
    match normalize_runninghub_wan_27_mode(mode).as_str() {
        "video" => "video-extend",
        "reference" => "reference-to-video",
        "edit" => "video-edit",
        _ if has_reference_videos => "video-extend",
        _ if has_reference_images => "image-to-video",
        _ => "text-to-video",
    }
}

fn normalize_runninghub_wan_27_mode(mode: &str) -> String {
    match mode.trim().to_ascii_lowercase().as_str() {
        "video" | "video_extend" | "extend" => "video".to_string(),
        "reference" | "reference_video" | "image_reference" | "universal_reference" => {
            "reference".to_string()
        }
        "edit" | "video_edit" => "edit".to_string(),
        "text" | "text_to_video" | "text2video" => "text".to_string(),
        _ => "image".to_string(),
    }
}

fn is_runninghub_kling_o3_model(normalized_model: &str) -> bool {
    matches!(
        normalized_model,
        "kling-video-o3-std" | "kling-video-o3-pro" | "kling-video-o3-4k"
    )
}

fn resolve_runninghub_kling_o3_action(
    mode: &str,
    has_reference_images: bool,
    has_reference_videos: bool,
    normalized_model: &str,
) -> &'static str {
    match mode {
        "reference_video" | "reference" => "reference-to-video",
        "video_edit" | "edit" if normalized_model != "kling-video-o3-4k" => "video-edit",
        _ if has_reference_videos => "reference-to-video",
        _ if has_reference_images => "image-to-video",
        _ => "text-to-video",
    }
}

fn is_runninghub_kling_v3_model(normalized_model: &str) -> bool {
    matches!(
        normalized_model,
        "kling-v3.0-std" | "kling-v3.0-pro" | "kling-v3-4k"
    )
}
fn resolve_runninghub_image_endpoint_action(
    request_model: &str,
    has_reference_images: bool,
) -> &'static str {
    let normalized = request_model.trim().trim_matches('/').to_ascii_lowercase();
    if normalized == "youchuan-v81" {
        return "text-to-image-v81";
    }
    if normalized == "youchuan-v7" {
        return "text-to-image-v7";
    }
    if has_reference_images
        && matches!(
            normalized.as_str(),
            "rhart-image-v1"
                | "rhart-image-v1-official"
                | "rhart-image-n-pro"
                | "rhart-image-n-pro-official"
                | "rhart-image-x-official"
        )
    {
        return "edit";
    }
    if has_reference_images {
        "image-to-image"
    } else {
        "text-to-image"
    }
}

fn apply_runninghub_image_payload_shape(
    body: &mut Value,
    request: &GenerateRequest,
    request_model: &str,
) {
    let normalized = request_model.trim().trim_matches('/').to_ascii_lowercase();
    if is_runninghub_youchuan_image_model(&normalized) {
        apply_runninghub_youchuan_image_payload_shape(body, &normalized);
        return;
    }

    if normalized == "seedream-v5-pro" {
        let images = take_array_field(body, "imageUrls");
        let (width, height) = runninghub_seedream_v5_dimensions(&request.aspect_ratio);
        if let Some(object) = body.as_object_mut() {
            object.retain(|key, _| matches!(key.as_str(), "prompt" | "outputFormat"));
        }
        body["width"] = json!(width);
        body["height"] = json!(height);
        body["resolution"] = json!("2k");
        if body.get("outputFormat").is_none() {
            body["outputFormat"] = json!("jpeg");
        }
        if !images.is_empty() {
            body["imageUrls"] = Value::Array(images.into_iter().take(10).collect());
        }
        return;
    }

    if matches!(
        normalized.as_str(),
        "rhart-image-v1" | "rhart-image-v1-official"
    ) {
        remove_object_field(body, "resolution");
    }

    if normalized == "rhart-image-g" {
        remove_object_field(body, "resolution");
        body["model"] = json!("g-4.2");
        let mapped = runninghub_grok_low_aspect_ratio_value(
            body.get("aspectRatio")
                .and_then(Value::as_str)
                .unwrap_or(&request.aspect_ratio),
        )
        .unwrap_or("960x960");
        body["aspectRatio"] = json!(mapped);
        let images = body
            .get("imageUrls")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if let Some(first) = images.first() {
            body["imageUrl"] = first.clone();
        }
        if !images.is_empty() {
            body["images"] = Value::Array(images);
        }
        return;
    }

    if normalized == "rhart-image-x-official" {
        remove_object_field(body, "resolution");
        let images = body
            .get("imageUrls")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if let Some(first) = images.first() {
            body["image"] = first.clone();
            remove_object_field(body, "aspectRatio");
        }
        if !images.is_empty() {
            body["images"] = Value::Array(images);
        }
        return;
    }

    if normalized == "rhart-image-g-2-official" {
        if body.get("quality").is_none() {
            body["quality"] = json!("medium");
        }
        let image_urls = body.get("imageUrls").cloned().unwrap_or(Value::Null);
        if image_urls.as_array().is_some_and(|items| !items.is_empty()) {
            body["images"] = image_urls;
        }
        return;
    }

    let images = body
        .get("imageUrls")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if !images.is_empty() && body.get("images").is_none() {
        body["images"] = Value::Array(images);
    }
}

fn is_runninghub_youchuan_image_model(normalized_model: &str) -> bool {
    matches!(normalized_model, "youchuan-v81" | "youchuan-v7")
}

fn runninghub_seedream_v5_dimensions(aspect_ratio: &str) -> (u32, u32) {
    let (ratio_width, ratio_height) = aspect_ratio
        .trim()
        .split_once(':')
        .and_then(|(width, height)| Some((width.trim().parse::<u32>().ok()?, height.trim().parse::<u32>().ok()?)))
        .filter(|(width, height)| *width > 0 && *height > 0)
        .unwrap_or((1, 1));
    if ratio_width >= ratio_height {
        let height = ((2048u64 * ratio_height as u64 + ratio_width as u64 / 2)
            / ratio_width as u64) as u32;
        (2048, height.clamp(1024, 2048))
    } else {
        let width = ((2048u64 * ratio_width as u64 + ratio_height as u64 / 2)
            / ratio_height as u64) as u32;
        (width.clamp(1024, 2048), 2048)
    }
}

fn apply_runninghub_youchuan_image_payload_shape(body: &mut Value, normalized_model: &str) {
    remove_object_field(body, "resolution");
    let images = take_array_field(body, "imageUrls");
    remove_object_field(body, "imageUrls");
    let has_main_image = !images.is_empty();
    let has_style_image = images.len() > 1;

    match normalized_model {
        "youchuan-v81" => {
            set_default_body_value(body, "chaos", json!(0));
            set_default_body_value(body, "quality", json!("1"));
            set_default_body_value(body, "stylize", json!(0));
            set_default_body_value(body, "raw", json!(false));
            set_default_body_value(body, "iw", json!(1));
            set_default_body_value(body, "sw", json!(100));
            set_default_body_value(body, "hd", json!(false));
            body["sv"] = json!(6);
            if let Some(first) = images.first() {
                body["imageUrl"] = first.clone();
            }
            if let Some(second) = images.get(1) {
                body["sref"] = second.clone();
            }
        }
        "youchuan-v7" => {
            set_default_body_value(body, "chaos", json!(0));
            set_default_body_value(body, "quality", json!("1"));
            set_default_body_value(body, "stylize", json!(0));
            set_default_body_value(body, "weird", json!(0));
            set_default_body_value(body, "raw", json!(false));
            set_default_body_value(body, "iw", json!(1));
            set_default_body_value(body, "sw", json!(100));
            set_default_body_value(body, "sv", json!(4));
            set_default_body_value(body, "ow", json!(100));
            set_default_body_value(body, "tile", json!(false));
            if let Some(first) = images.first() {
                body["imageUrl"] = first.clone();
            }
            if let Some(second) = images.get(1) {
                body["sref"] = second.clone();
            }
        }
        _ => {}
    }

    if !has_main_image {
        remove_object_field(body, "imageUrl");
        remove_object_field(body, "iw");
    }
    if !has_style_image {
        remove_object_field(body, "sref");
        remove_object_field(body, "sw");
    }
}

fn set_default_body_value(body: &mut Value, key: &str, value: Value) {
    if body.get(key).is_none() || body.get(key).is_some_and(Value::is_null) {
        body[key] = value;
    }
}

fn remove_object_field(body: &mut Value, key: &str) -> Option<Value> {
    body.as_object_mut().and_then(|object| object.remove(key))
}

fn runninghub_grok_low_aspect_ratio_value(value: &str) -> Option<&'static str> {
    match value.trim() {
        "1:1" => Some("960x960"),
        "9:16" => Some("720x1280"),
        "16:9" => Some("1280x720"),
        "3:2" => Some("1168x784"),
        "2:3" => Some("784x1168"),
        _ => None,
    }
}

fn is_runninghub_seedance_2_model(request_model: &str) -> bool {
    let normalized = request_model.trim().trim_matches('/').to_ascii_lowercase();
    normalized == "rhart-video/sparkvideo-2.0-fast" || normalized == "rhart-video/sparkvideo-2.0"
}

fn normalize_runninghub_seedance_2_mode(mode: Option<&str>) -> &str {
    match mode
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "universal_reference" | "multimodal2video" | "reference" => "multimodal2video",
        "first_last_frame" | "frames2video" | "frames" => "frames2video",
        "image_to_video" | "image2video" | "image" => "image2video",
        _ => "text2video",
    }
}

fn take_array_field(body: &mut Value, key: &str) -> Vec<Value> {
    body.get_mut(key)
        .and_then(Value::as_array_mut)
        .map(std::mem::take)
        .unwrap_or_default()
}

fn sanitize_runninghub_seed_field(body: &mut Value) {
    let Some(seed) = body.get("seed").cloned() else {
        return;
    };

    let normalized = match seed {
        Value::Number(_) => seed,
        Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                json!(-1)
            } else if let Ok(value) = trimmed.parse::<i64>() {
                json!(value)
            } else if let Ok(value) = trimmed.parse::<f64>() {
                json!(value)
            } else {
                json!(-1)
            }
        }
        _ => json!(-1),
    };
    body["seed"] = normalized;
}

fn normalize_runninghub_happyhorse_mode(request: &GenerateRequest) -> String {
    request
        .extra_params
        .as_ref()
        .and_then(|params| params.get("happyhorse_mode"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("auto")
        .to_ascii_lowercase()
}

fn normalize_runninghub_happyhorse_aspect_ratio(value: Option<&str>) -> Option<String> {
    let trimmed = value.unwrap_or("").trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed == "自适应" || trimmed.eq_ignore_ascii_case("adaptive") {
        return Some("auto".to_string());
    }
    Some(trimmed.to_string())
}

fn apply_runninghub_happyhorse_payload_shape(
    body: &mut Value,
    request: &GenerateRequest,
) -> Result<(), AIError> {
    let mode = normalize_runninghub_happyhorse_mode(request);
    let image_urls = take_array_field(body, "imageUrls");
    let video_urls = take_array_field(body, "videoUrls");
    let audio_setting = body
        .get("audioSetting")
        .or_else(|| body.get("audio_setting"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("auto")
        .to_string();
    let aspect_ratio = normalize_runninghub_happyhorse_aspect_ratio(
        body.get("aspectRatio")
            .and_then(Value::as_str)
            .or(Some(request.aspect_ratio.as_str())),
    );

    for key in [
        "happyhorse_mode",
        "audio_setting",
        "audioSetting",
        "ratio",
        "quality",
        "mode",
        "generationType",
        "images",
        "referenceImages",
        "imageUrl",
        "videoUrls",
        "videos",
        "referenceVideos",
        "videoUrl",
        "video_url",
        "reference_video",
        "reference_videos",
        "audios",
        "audioUrls",
        "referenceAudios",
        "audioUrl",
        "audio",
        "audio_url",
        "reference_audio",
        "reference_audios",
    ] {
        remove_object_field(body, key);
    }

    if let Some(value) = aspect_ratio {
        body["aspectRatio"] = json!(value);
    } else {
        remove_object_field(body, "aspectRatio");
    }

    match mode.as_str() {
        "image" if !image_urls.is_empty() => {
            if let Some(first) = image_urls.first() {
                body["imageUrl"] = first.clone();
            }
            remove_object_field(body, "aspectRatio");
        }
        "reference" if !image_urls.is_empty() => {
            body["imageUrls"] = Value::Array(image_urls.into_iter().take(9).collect());
        }
        "edit" if !video_urls.is_empty() => {
            if let Some(first) = video_urls.first() {
                body["videoUrl"] = first.clone();
            }
            if !image_urls.is_empty() {
                body["imageUrls"] = Value::Array(image_urls.into_iter().take(5).collect());
            }
            body["audioSetting"] = json!(audio_setting);
            remove_object_field(body, "aspectRatio");
            remove_object_field(body, "duration");
            remove_object_field(body, "durationSeconds");
        }
        "edit" if !image_urls.is_empty() => {
            return Err(AIError::InvalidRequest(
                "RunningHub HappyHorse 1.0 视频编辑需要连接 1 个参考视频。".to_string(),
            ));
        }
        "auto" if !image_urls.is_empty() || !video_urls.is_empty() => {
            return Err(AIError::InvalidRequest(
                "RunningHub HappyHorse 1.0 有媒体输入时需要明确选择图生视频、参考图生视频或视频编辑。".to_string(),
            ));
        }
        _ => {}
    }

    let seed = body
        .get("seed")
        .and_then(|value| {
            value.as_i64().or_else(|| {
                value
                    .as_str()
                    .and_then(|text| text.trim().parse::<i64>().ok())
            })
        })
        .filter(|value| *value >= 0)
        .unwrap_or(0);
    body["seed"] = json!(seed);

    Ok(())
}

fn apply_runninghub_video_payload_shape(
    body: &mut Value,
    request: &GenerateRequest,
    request_model: &str,
) -> Result<(), AIError> {
    let normalized = request_model.trim().trim_matches('/').to_ascii_lowercase();
    if is_runninghub_seedance_2_model(&normalized) {
        apply_runninghub_seedance_2_payload_shape(body, request)?;
    } else if normalized == "alibaba/happyhorse-1.0" {
        apply_runninghub_happyhorse_payload_shape(body, request)?;
    } else if is_runninghub_kling_o3_model(&normalized) {
        apply_runninghub_kling_o3_payload_shape(body, request, &normalized)?;
    } else if is_runninghub_kling_v3_model(&normalized) {
        apply_runninghub_kling_v3_payload_shape(body, &normalized)?;
    } else if is_runninghub_wan_27_model(&normalized) {
        apply_runninghub_wan_27_payload_shape(body, request)?;
    } else if normalized == "minimax/hailuo-2.3"
        || normalized == "minimax/hailuo-2.3-fast"
        || normalized == "minimax/hailuo-2.3-fast-pro"
    {
        apply_runninghub_hailuo_23_payload_shape(body, &normalized)?;
    } else if normalized == "minimax/hailuo-h3" {
        apply_runninghub_hailuo_h3_payload_shape(body, request)?;
    } else if is_runninghub_veo3_model(&normalized) {
        apply_runninghub_veo3_payload_shape(body, &normalized)?;
    }
    Ok(())
}

fn apply_runninghub_hailuo_h3_payload_shape(
    body: &mut Value,
    request: &GenerateRequest,
) -> Result<(), AIError> {
    let mode = request
        .extra_params
        .as_ref()
        .and_then(|params| params.get("video_generation_mode"))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("text_to_video");
    let images = take_array_field(body, "imageUrls");
    let videos = take_array_field(body, "videoUrls");
    let audios = take_array_field(body, "audioUrls");
    let duration = body
        .get("duration")
        .and_then(|value| {
            value.as_i64().or_else(|| {
                value
                    .as_str()
                    .and_then(|text| text.trim().parse::<i64>().ok())
            })
        })
        .unwrap_or(5)
        .clamp(5, 15);
    let watermark = bool_body_param(body, &["aigc_watermark"], false);

    if let Some(object) = body.as_object_mut() {
        object.retain(|key, _| matches!(key.as_str(), "prompt"));
    }
    body["resolution"] = json!("2K");
    body["duration"] = json!(duration.to_string());
    body["aigc_watermark"] = json!(watermark);

    match mode {
        "first_last_frame" => {
            if images.is_empty() {
                return Err(AIError::InvalidRequest(
                    "RunningHub MiniMax-H3 首尾帧模式至少需要 1 张参考图片。".to_string(),
                ));
            }
            body["imageUrls"] = Value::Array(images.into_iter().take(2).collect());
        }
        "universal_reference" => {
            if images.is_empty() && videos.is_empty() && audios.is_empty() {
                return Err(AIError::InvalidRequest(
                    "RunningHub MiniMax-H3 多模态参考模式至少需要 1 个参考素材。".to_string(),
                ));
            }
            body["ratio"] = json!("adaptive");
            if !images.is_empty() {
                body["imageUrls"] = Value::Array(images.into_iter().take(9).collect());
            }
            if !videos.is_empty() {
                body["videoUrls"] = Value::Array(videos.into_iter().take(3).collect());
            }
            if !audios.is_empty() {
                body["audioUrls"] = Value::Array(audios.into_iter().take(3).collect());
            }
        }
        _ => {
            body["ratio"] = json!(normalize_aspect_ratio(&request.aspect_ratio));
        }
    }
    Ok(())
}

fn remove_runninghub_video_transient_fields(body: &mut Value) {
    for key in [
        "imageUrls",
        "images",
        "referenceImages",
        "imageUrl",
        "firstFrameUrl",
        "lastFrameUrl",
        "firstImageUrl",
        "lastImageUrl",
        "videoUrls",
        "videos",
        "referenceVideos",
        "videoUrl",
        "video_url",
        "reference_video",
        "reference_videos",
        "video",
        "audioUrls",
        "audios",
        "referenceAudios",
        "audioUrl",
        "audio_url",
        "reference_audio",
        "reference_audios",
        "generationType",
        "quality",
        "mode",
    ] {
        remove_object_field(body, key);
    }
}

fn extra_param_string(request: &GenerateRequest, key: &str) -> Option<String> {
    request
        .extra_params
        .as_ref()
        .and_then(|params| params.get(key))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

fn bool_body_param(body: &Value, keys: &[&str], default_value: bool) -> bool {
    keys.iter()
        .find_map(|key| body.get(*key))
        .and_then(|value| {
            value.as_bool().or_else(|| {
                value.as_str().map(|text| {
                    matches!(
                        text.trim().to_ascii_lowercase().as_str(),
                        "true" | "1" | "yes" | "on"
                    )
                })
            })
        })
        .unwrap_or(default_value)
}

fn string_body_param(body: &Value, keys: &[&str], default_value: &str) -> String {
    keys.iter()
        .find_map(|key| body.get(*key))
        .and_then(|value| {
            value
                .as_str()
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .map(ToOwned::to_owned)
                .or_else(|| {
                    if value.is_number() || value.is_boolean() {
                        Some(value.to_string())
                    } else {
                        None
                    }
                })
        })
        .unwrap_or_else(|| default_value.to_string())
}

fn number_body_param(body: &Value, keys: &[&str], default_value: f64) -> f64 {
    keys.iter()
        .find_map(|key| body.get(*key))
        .and_then(|value| {
            value.as_f64().or_else(|| {
                value
                    .as_str()
                    .and_then(|text| text.trim().parse::<f64>().ok())
            })
        })
        .unwrap_or(default_value)
}

fn infer_runninghub_audio_model_type(body: &Value, request_model: &str) -> String {
    if let Some(model_type) = body
        .get("runninghub_audio_model_type")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return model_type.to_string();
    }
    let normalized = request_model.trim().trim_matches('/').to_ascii_lowercase();
    if normalized.contains("suno") && normalized.contains("/custom") {
        "suno-custom".to_string()
    } else if normalized.contains("suno") {
        "suno-single".to_string()
    } else if normalized.contains("speech-2.8") || normalized.contains("text-to-audio") {
        "minimax-tts".to_string()
    } else if bool_body_param(body, &["is_instrumental", "instrumental"], false) {
        "minimax-music-instrumental".to_string()
    } else if normalized == "minimax/music-2.6" {
        "minimax-music".to_string()
    } else {
        String::new()
    }
}

fn clean_runninghub_audio_internal_fields(body: &mut Value) {
    for key in [
        "runninghub_model_api",
        "runninghub_media_type",
        "runninghub_request_model",
        "runninghub_audio_model_type",
        "runninghub_endpoint",
        "customMode",
        "duration",
        "style",
        "instrumental",
        "audioUrls",
        "audios",
        "referenceAudios",
        "audio",
        "audio_url",
        "reference_audio",
        "reference_audios",
        "videoUrls",
        "videos",
        "referenceVideos",
        "videoUrl",
        "video_url",
        "reference_video",
        "reference_videos",
    ] {
        remove_object_field(body, key);
    }
}

fn apply_runninghub_audio_payload_shape(
    body: &mut Value,
    request: &GenerateRequest,
    request_model: &str,
) {
    let source = body.clone();
    let prompt = request.prompt.trim();
    let model_type = request
        .extra_params
        .as_ref()
        .and_then(|params| params.get("runninghub_audio_model_type"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| infer_runninghub_audio_model_type(&source, request_model));

    let shaped = match model_type.as_str() {
        "suno-single" => {
            let title = string_body_param(&source, &["title"], "");
            let mut payload = json!({
                "description": prompt,
                "make_instrumental": if bool_body_param(&source, &["make_instrumental", "instrumental"], false) { "true" } else { "false" },
            });
            if !title.is_empty() && title != "-" {
                payload["title"] = json!(title);
            }
            payload
        }
        "suno-custom" => {
            let title = string_body_param(&source, &["title"], "Untitled");
            json!({
                "prompt": prompt,
                "tags": string_body_param(&source, &["tags", "style"], "pop"),
                "title": if title.is_empty() || title == "-" { "Untitled".to_string() } else { title },
            })
        }
        "minimax-tts" => {
            let mut payload = json!({
                "text": prompt,
                "voice_id": string_body_param(&source, &["voice_id"], "Wise_Woman"),
                "speed": number_body_param(&source, &["speed"], 1.0),
                "volume": number_body_param(&source, &["volume"], 1.0),
                "pitch": number_body_param(&source, &["pitch"], 0.0),
                "emotion": string_body_param(&source, &["emotion"], "happy"),
                "enable_base64_output": false,
                "english_normalization": false,
            });
            if let Some(pronunciation_dict) = source
                .get("pronunciation_dict")
                .filter(|value| value.as_array().is_some_and(|items| !items.is_empty()))
            {
                payload["pronunciation_dict"] = pronunciation_dict.clone();
            }
            payload
        }
        "minimax-music-instrumental" => json!({
            "prompt": prompt,
            "is_instrumental": true,
            "sampleRate": string_body_param(&source, &["sampleRate"], "44100"),
            "bitrate": string_body_param(&source, &["bitrate"], "256000"),
            "format": string_body_param(&source, &["format"], "mp3"),
        }),
        "minimax-music" => {
            let style_prompt = string_body_param(&source, &["prompt", "style"], "");
            json!({
                "lyrics": prompt,
                "prompt": if style_prompt.is_empty() || style_prompt == "-" { prompt.to_string() } else { style_prompt },
                "is_instrumental": false,
                "lyricsOptimizer": bool_body_param(&source, &["lyricsOptimizer"], false),
                "sampleRate": string_body_param(&source, &["sampleRate"], "44100"),
                "bitrate": string_body_param(&source, &["bitrate"], "256000"),
                "format": string_body_param(&source, &["format"], "mp3"),
            })
        }
        _ => return,
    };

    *body = shaped;
    clean_runninghub_audio_internal_fields(body);
}

fn normalize_runninghub_auto_aspect_ratio_field(body: &mut Value, key: &str) {
    if let Some(text) = body.get(key).and_then(Value::as_str) {
        if text == "auto" {
            body[key] = json!("自适应");
        }
    }
}

fn normalize_runninghub_sound_fields(body: &mut Value) {
    if body.get("sound").is_none() {
        let sound = bool_body_param(body, &["audio", "sound"], false);
        body["sound"] = json!(sound);
    }
    remove_object_field(body, "audio");
}

fn apply_runninghub_kling_o3_payload_shape(
    body: &mut Value,
    request: &GenerateRequest,
    normalized_model: &str,
) -> Result<(), AIError> {
    let mode = extra_param_string(request, "kling_v3_omni_mode")
        .or_else(|| extra_param_string(request, "video_generation_mode"))
        .unwrap_or_else(|| "image".to_string());
    let image_urls = take_array_field(body, "imageUrls");
    let video_urls = take_array_field(body, "videoUrls");
    let keep_original_sound =
        bool_body_param(body, &["keepOriginalSound", "keep_original_sound"], false);
    let multi_shot = bool_body_param(body, &["multiShot", "multi_shot"], false);
    let shot_type = body
        .get("shotType")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| *value == "customize" || *value == "intelligence")
        .unwrap_or("customize")
        .to_string();
    let duration = body.get("duration").cloned();
    let aspect_ratio = body.get("aspectRatio").cloned();
    remove_runninghub_video_transient_fields(body);
    remove_object_field(body, "kling_v3_omni_mode");
    remove_object_field(body, "rh_kling_o3_model");
    remove_object_field(body, "keep_original_sound");
    if let Some(value) = duration {
        body["duration"] = value;
    }
    normalize_runninghub_sound_fields(body);
    body["multiShot"] = json!(multi_shot);
    body["shotType"] = json!(shot_type);

    match mode.trim().to_ascii_lowercase().as_str() {
        "reference" | "reference_video" | "image_reference" => {
            if image_urls.is_empty() && video_urls.is_empty() {
                return Err(AIError::InvalidRequest(
                    "RunningHub Kling O3 参考生视频需要至少 1 张参考图或 1 个参考视频。"
                        .to_string(),
                ));
            }
            if image_urls.len() > 7 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Kling O3 参考生视频最多支持 7 张参考图。".to_string(),
                ));
            }
            if !video_urls.is_empty() && image_urls.len() > 4 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Kling O3 参考生视频带参考视频时最多支持 4 张参考图。".to_string(),
                ));
            }
            if video_urls.len() > 1 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Kling O3 参考生视频最多支持 1 个参考视频。".to_string(),
                ));
            }
            if let Some(value) = aspect_ratio {
                body["aspectRatio"] = value;
                normalize_runninghub_auto_aspect_ratio_field(body, "aspectRatio");
            }
            body["keepOriginalSound"] = json!(keep_original_sound);
            if !image_urls.is_empty() {
                body["imageUrls"] = Value::Array(image_urls);
            }
            if let Some(first) = video_urls.first() {
                body["videoUrl"] = first.clone();
            }
        }
        "edit" | "video_edit" => {
            if normalized_model == "kling-video-o3-4k" {
                return Err(AIError::InvalidRequest(
                    "RunningHub Kling O3 4K 不支持视频编辑，请切换 720P/1080P。".to_string(),
                ));
            }
            if video_urls.is_empty() {
                return Err(AIError::InvalidRequest(
                    "RunningHub Kling O3 视频编辑需要连接 1 个原视频。".to_string(),
                ));
            }
            if video_urls.len() > 1 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Kling O3 视频编辑最多支持 1 个原视频。".to_string(),
                ));
            }
            if image_urls.len() > 7 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Kling O3 视频编辑最多支持 7 张参考图。".to_string(),
                ));
            }
            body["keepOriginalSound"] = json!(keep_original_sound);
            body["videoUrl"] = video_urls[0].clone();
            if !image_urls.is_empty() {
                body["imageUrls"] = Value::Array(image_urls);
            }
            remove_object_field(body, "aspectRatio");
            remove_object_field(body, "duration");
            remove_object_field(body, "sound");
            remove_object_field(body, "multiShot");
            remove_object_field(body, "shotType");
        }
        _ => {
            if !video_urls.is_empty() {
                return Err(AIError::InvalidRequest(
                    "RunningHub Kling O3 图生/文生模式不接受视频输入；请切换参考生视频或视频编辑。"
                        .to_string(),
                ));
            }
            if normalized_model == "kling-video-o3-4k" && image_urls.len() > 1 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Kling O3 4K 图生视频只支持 1 张首帧图。".to_string(),
                ));
            }
            if image_urls.len() > 2 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Kling O3 图生视频最多支持首帧和尾帧 2 张图。".to_string(),
                ));
            }
            if image_urls.is_empty() {
                if let Some(value) = aspect_ratio {
                    body["aspectRatio"] = value;
                    normalize_runninghub_auto_aspect_ratio_field(body, "aspectRatio");
                }
            } else {
                body["firstImageUrl"] = image_urls[0].clone();
                if normalized_model != "kling-video-o3-4k" {
                    if let Some(last) = image_urls.get(1) {
                        body["lastImageUrl"] = last.clone();
                    }
                }
            }
        }
    }
    Ok(())
}

fn apply_runninghub_kling_v3_payload_shape(
    body: &mut Value,
    normalized_model: &str,
) -> Result<(), AIError> {
    let image_urls = take_array_field(body, "imageUrls");
    let video_urls = take_array_field(body, "videoUrls");
    let duration = body.get("duration").cloned();
    let aspect_ratio = body.get("aspectRatio").cloned();
    let cfg_scale = body.get("cfgScale").cloned();
    let negative_prompt = body
        .get("negativePrompt")
        .or_else(|| body.get("negative_prompt"))
        .cloned();
    let shot_type = body.get("shotType").cloned();
    remove_runninghub_video_transient_fields(body);
    remove_object_field(body, "rh_kling_v3_model");
    remove_object_field(body, "negative_prompt");
    if let Some(value) = duration {
        body["duration"] = value;
    }
    if let Some(value) = cfg_scale {
        body["cfgScale"] = value;
    }
    if let Some(value) = negative_prompt {
        body["negativePrompt"] = value;
    }
    if let Some(value) = shot_type {
        body["shotType"] = value;
    }
    normalize_runninghub_sound_fields(body);
    if !video_urls.is_empty() {
        return Err(AIError::InvalidRequest(
            "RunningHub Kling V3.0 不接受视频输入。".to_string(),
        ));
    }
    if normalized_model == "kling-v3-4k" && image_urls.len() > 1 {
        return Err(AIError::InvalidRequest(
            "RunningHub Kling V3.0 4K 图生视频只支持 1 张图。".to_string(),
        ));
    }
    if image_urls.len() > 2 {
        return Err(AIError::InvalidRequest(
            "RunningHub Kling V3.0 最多支持首帧和尾帧 2 张图。".to_string(),
        ));
    }
    if image_urls.is_empty() {
        if let Some(value) = aspect_ratio {
            body["aspectRatio"] = value;
            normalize_runninghub_auto_aspect_ratio_field(body, "aspectRatio");
        }
    } else if normalized_model == "kling-v3-4k" {
        body["imageUrl"] = image_urls[0].clone();
    } else {
        body["firstImageUrl"] = image_urls[0].clone();
        if let Some(last) = image_urls.get(1) {
            body["lastImageUrl"] = last.clone();
        }
    }
    Ok(())
}

fn apply_runninghub_wan_27_payload_shape(
    body: &mut Value,
    request: &GenerateRequest,
) -> Result<(), AIError> {
    let mode = normalize_runninghub_wan_27_mode(
        extra_param_string(request, "wan27_mode")
            .or_else(|| extra_param_string(request, "video_generation_mode"))
            .unwrap_or_else(|| "image".to_string())
            .as_str(),
    );
    let image_urls = take_array_field(body, "imageUrls");
    let video_urls = take_array_field(body, "videoUrls");
    let audio_urls = take_array_field(body, "audioUrls");
    let audio_url = body
        .get("audioUrl")
        .cloned()
        .or_else(|| audio_urls.first().cloned());
    let prompt_extend = body
        .get("promptExtend")
        .cloned()
        .or_else(|| body.get("prompt_extend").cloned());
    let negative_prompt = body
        .get("negativePrompt")
        .cloned()
        .or_else(|| body.get("negative_prompt").cloned());
    let duration = body.get("duration").cloned();
    let resolution = body.get("resolution").cloned();
    let aspect_ratio = body.get("aspectRatio").cloned();
    remove_runninghub_video_transient_fields(body);
    remove_object_field(body, "wan27_mode");
    remove_object_field(body, "prompt_extend");
    remove_object_field(body, "negative_prompt");
    if let Some(value) = resolution {
        body["resolution"] = value;
    }
    if let Some(value) = duration {
        body["duration"] = value;
    }
    if let Some(value) = prompt_extend {
        body["promptExtend"] = value;
    }
    if let Some(value) = negative_prompt {
        body["negativePrompt"] = value;
    }
    match mode.as_str() {
        "reference" => {
            let count = image_urls.len() + video_urls.len();
            if count == 0 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Wan 2.7 参考生视频需要图片或视频输入。".to_string(),
                ));
            }
            if count > 5 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Wan 2.7 参考生视频最多支持 5 个参考输入。".to_string(),
                ));
            }
            if audio_url.is_some() {
                return Err(AIError::InvalidRequest(
                    "RunningHub Wan 2.7 参考生视频不接受音频输入。".to_string(),
                ));
            }
            if let Some(value) = aspect_ratio {
                body["aspectRatio"] = value;
                normalize_runninghub_auto_aspect_ratio_field(body, "aspectRatio");
            }
            if !image_urls.is_empty() {
                body["imageUrls"] = Value::Array(image_urls);
            }
            if !video_urls.is_empty() {
                body["videoUrls"] = Value::Array(video_urls);
            }
        }
        "edit" => {
            if video_urls.is_empty() {
                return Err(AIError::InvalidRequest(
                    "RunningHub Wan 2.7 视频编辑需要 1 个原视频。".to_string(),
                ));
            }
            if video_urls.len() > 1 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Wan 2.7 视频编辑只接受 1 个原视频。".to_string(),
                ));
            }
            if image_urls.len() > 3 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Wan 2.7 视频编辑最多支持 3 张参考图。".to_string(),
                ));
            }
            if audio_url.is_some() {
                return Err(AIError::InvalidRequest(
                    "RunningHub Wan 2.7 视频编辑不接受音频输入。".to_string(),
                ));
            }
            if let Some(value) = aspect_ratio {
                body["aspectRatio"] = value;
                normalize_runninghub_auto_aspect_ratio_field(body, "aspectRatio");
            }
            body["videoUrl"] = video_urls[0].clone();
            if !image_urls.is_empty() {
                body["imageUrls"] = Value::Array(image_urls.into_iter().take(3).collect());
            }
        }
        "video" => {
            if !image_urls.is_empty() {
                return Err(AIError::InvalidRequest(
                    "RunningHub Wan 2.7 视频续写不接受图片输入。".to_string(),
                ));
            }
            if video_urls.len() > 1 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Wan 2.7 视频续写最多支持 1 个视频输入。".to_string(),
                ));
            }
            if let Some(value) = aspect_ratio {
                body["aspectRatio"] = value;
                normalize_runninghub_auto_aspect_ratio_field(body, "aspectRatio");
            }
            if let Some(video) = video_urls.first() {
                body["videoUrl"] = video.clone();
            }
            if let Some(audio) = audio_url {
                body["audioUrl"] = audio;
            }
        }
        "text" => {
            if !image_urls.is_empty() || !video_urls.is_empty() {
                return Err(AIError::InvalidRequest(
                    "RunningHub Wan 2.7 文生视频不接受图片或视频输入。".to_string(),
                ));
            }
            if let Some(value) = aspect_ratio {
                body["aspectRatio"] = value;
                normalize_runninghub_auto_aspect_ratio_field(body, "aspectRatio");
            }
            if let Some(audio) = audio_url {
                body["audioUrl"] = audio;
            }
        }
        _ => {
            if !video_urls.is_empty() {
                return Err(AIError::InvalidRequest(
                    "RunningHub Wan 2.7 图生视频不接受视频输入。".to_string(),
                ));
            }
            if image_urls.len() > 2 {
                return Err(AIError::InvalidRequest(
                    "RunningHub Wan 2.7 图生视频最多支持首帧和尾帧 2 张图。".to_string(),
                ));
            }
            if let Some(audio) = audio_url {
                body["audioUrl"] = audio;
            }
            if let Some(first) = image_urls.first() {
                remove_object_field(body, "aspectRatio");
                body["firstImageUrl"] = first.clone();
                if let Some(last) = image_urls.get(1) {
                    body["lastImageUrl"] = last.clone();
                }
            } else if let Some(value) = aspect_ratio {
                body["aspectRatio"] = value;
                normalize_runninghub_auto_aspect_ratio_field(body, "aspectRatio");
            }
        }
    }
    Ok(())
}

fn apply_runninghub_hailuo_23_payload_shape(
    body: &mut Value,
    normalized_model: &str,
) -> Result<(), AIError> {
    let image_urls = take_array_field(body, "imageUrls");
    let video_urls = take_array_field(body, "videoUrls");
    let duration = body.get("duration").cloned();
    let enable_prompt_expansion = body
        .get("enablePromptExpansion")
        .cloned()
        .or_else(|| body.get("enable_prompt_expansion").cloned());
    let quality = body
        .get("rh_hailuo_23_quality")
        .and_then(Value::as_str)
        .unwrap_or("standard")
        .to_string();
    remove_runninghub_video_transient_fields(body);
    remove_object_field(body, "rh_hailuo_23_quality");
    remove_object_field(body, "enable_prompt_expansion");
    if !video_urls.is_empty() {
        return Err(AIError::InvalidRequest(
            "RunningHub Hailuo 2.3 不接受视频输入。".to_string(),
        ));
    }
    if image_urls.len() > 1 {
        return Err(AIError::InvalidRequest(
            "RunningHub Hailuo 2.3 图生视频只支持 1 张图片。".to_string(),
        ));
    }
    if normalized_model == "minimax/hailuo-2.3-fast"
        || normalized_model == "minimax/hailuo-2.3-fast-pro"
        || quality == "fast"
        || quality == "fastPro"
    {
        if image_urls.is_empty() {
            return Err(AIError::InvalidRequest(
                "RunningHub Hailuo 2.3 Fast/Fast Pro 需要 1 张图片。".to_string(),
            ));
        }
    }
    if let Some(value) = enable_prompt_expansion {
        body["enablePromptExpansion"] = value;
    }
    if !(quality == "pro" && image_urls.is_empty()) {
        if let Some(value) = duration {
            body["duration"] = match value {
                Value::Number(number) => json!(number.to_string()),
                other => other,
            };
        }
    }
    if let Some(first) = image_urls.first() {
        body["imageUrl"] = first.clone();
    }
    Ok(())
}

fn apply_runninghub_veo3_payload_shape(
    body: &mut Value,
    normalized_model: &str,
) -> Result<(), AIError> {
    let image_urls = take_array_field(body, "imageUrls");
    let video_urls = take_array_field(body, "videoUrls");
    let generation_type = body
        .get("generation_type")
        .and_then(Value::as_str)
        .unwrap_or("frame")
        .to_ascii_lowercase();
    let channel = body
        .get("rh_veo3_channel")
        .and_then(Value::as_str)
        .unwrap_or(if normalized_model.ends_with("-official") {
            "official"
        } else {
            "lowCost"
        })
        .to_string();
    let mode = body
        .get("mode")
        .and_then(Value::as_str)
        .unwrap_or(if normalized_model.contains("pro") {
            "pro"
        } else if normalized_model.contains("lite") {
            "lite"
        } else {
            "fast"
        })
        .to_string();
    let duration = body.get("duration").cloned();
    let resolution = body.get("resolution").cloned();
    let aspect_ratio = body.get("aspectRatio").cloned();
    let generate_audio = body.get("generateAudio").cloned();
    remove_runninghub_video_transient_fields(body);
    remove_object_field(body, "rh_veo3_channel");
    remove_object_field(body, "generation_type");
    if let Some(value) = resolution {
        body["resolution"] = value;
    }
    if let Some(value) = aspect_ratio {
        body["aspectRatio"] = value;
        normalize_runninghub_auto_aspect_ratio_field(body, "aspectRatio");
    }

    if generation_type == "extend" || !video_urls.is_empty() {
        if channel != "official" || mode == "lite" {
            return Err(AIError::InvalidRequest(
                "RunningHub Veo3 视频续写只支持官方 Fast/Pro。".to_string(),
            ));
        }
        if video_urls.is_empty() {
            return Err(AIError::InvalidRequest(
                "RunningHub Veo3 视频续写需要 1 个视频输入。".to_string(),
            ));
        }
        if video_urls.len() > 1 {
            return Err(AIError::InvalidRequest(
                "RunningHub Veo3 视频续写最多支持 1 个视频输入。".to_string(),
            ));
        }
        if !image_urls.is_empty() {
            return Err(AIError::InvalidRequest(
                "RunningHub Veo3 视频续写不接受图片输入。".to_string(),
            ));
        }
        remove_object_field(body, "prompt");
        remove_object_field(body, "duration");
        remove_object_field(body, "aspectRatio");
        remove_object_field(body, "generateAudio");
        body["video"] = video_urls[0].clone();
        return Ok(());
    }

    if generation_type == "reference" || generation_type == "image_reference" {
        if channel != "official" || mode == "lite" {
            return Err(AIError::InvalidRequest(
                "RunningHub Veo3 参考图模式只支持官方 Fast/Pro。".to_string(),
            ));
        }
        if image_urls.is_empty() || image_urls.len() > 3 {
            return Err(AIError::InvalidRequest(
                "RunningHub Veo3 参考图模式需要 1-3 张图片。".to_string(),
            ));
        }
        if let Some(value) = generate_audio {
            body["generateAudio"] = value;
        }
        body["imageUrls"] = Value::Array(image_urls);
        remove_object_field(body, "duration");
        return Ok(());
    }

    if image_urls.len() > 2 {
        return Err(AIError::InvalidRequest(
            "RunningHub Veo3 首尾帧模式最多支持 2 张图片。".to_string(),
        ));
    }
    if let Some(value) = duration {
        if channel == "lowCost" || mode != "lite" {
            body["duration"] = match value {
                Value::Number(number) => json!(number.to_string()),
                other => other,
            };
        }
    }
    if image_urls.len() == 1 {
        if channel == "official" {
            body["firstImageUrl"] = image_urls[0].clone();
        } else if normalized_model == "rhart-video-v3.1-pro" {
            body["firstFrameUrl"] = image_urls[0].clone();
        } else {
            body["imageUrls"] = Value::Array(vec![image_urls[0].clone()]);
        }
    } else if image_urls.len() == 2 {
        if channel == "official" {
            body["firstImageUrl"] = image_urls[0].clone();
            body["lastImageUrl"] = image_urls[1].clone();
            remove_object_field(body, "duration");
        } else {
            body["firstFrameUrl"] = image_urls[0].clone();
            body["lastFrameUrl"] = image_urls[1].clone();
        }
    }
    if (channel == "lowCost" || mode == "lite") && body.get("generateAudio").is_some() {
        remove_object_field(body, "generateAudio");
    }
    Ok(())
}

fn apply_runninghub_seedance_2_payload_shape(
    body: &mut Value,
    request: &GenerateRequest,
) -> Result<(), AIError> {
    let mode = normalize_runninghub_seedance_2_mode(
        request
            .extra_params
            .as_ref()
            .and_then(|params| {
                params
                    .get("rh_seedance_2_mode")
                    .or_else(|| params.get("video_generation_mode"))
            })
            .and_then(Value::as_str),
    );
    body["mode"] = json!(mode);

    let image_urls = take_array_field(body, "imageUrls");
    let video_urls = take_array_field(body, "videoUrls");
    let audio_urls = take_array_field(body, "audioUrls");

    for key in [
        "images",
        "referenceImages",
        "imageUrl",
        "videos",
        "referenceVideos",
        "videoUrl",
        "video_url",
        "reference_video",
        "reference_videos",
        "audios",
        "referenceAudios",
        "audioUrl",
        "audio",
        "audio_url",
        "reference_audio",
        "reference_audios",
        "quality",
        "generationType",
    ] {
        if let Some(map) = body.as_object_mut() {
            map.remove(key);
        }
    }

    match mode {
        "multimodal2video" => {
            if !image_urls.is_empty() {
                body["imageUrls"] = Value::Array(image_urls.into_iter().take(9).collect());
            }
            if !video_urls.is_empty() {
                body["videoUrls"] = Value::Array(video_urls.into_iter().take(3).collect());
            }
            if !audio_urls.is_empty() {
                body["audioUrls"] = Value::Array(audio_urls.into_iter().take(3).collect());
            }
            body["realPersonMode"] = json!(true);
            if body.get("conversionSlots").is_none() {
                body["conversionSlots"] = json!(["all"]);
            }
        }
        "frames2video" => {
            if let Some(first) = image_urls.first() {
                body["firstFrameUrl"] = first.clone();
            }
            if let Some(last) = image_urls.get(1) {
                body["lastFrameUrl"] = last.clone();
            }
            body["realPersonMode"] = json!(true);
            if body.get("conversionSlots").is_none() {
                body["conversionSlots"] = json!(["all"]);
            }
        }
        "image2video" => {
            if let Some(first) = image_urls.first() {
                body["firstFrameUrl"] = first.clone();
            }
            body["realPersonMode"] = json!(true);
            if body.get("conversionSlots").is_none() {
                body["conversionSlots"] = json!(["all"]);
            }
        }
        _ => {
            if !image_urls.is_empty() || !video_urls.is_empty() || !audio_urls.is_empty() {
                return Err(AIError::InvalidRequest(
                    "RunningHub Seedance 2.0 文生视频不接受媒体输入；请切换图生、首尾帧或全能参考。".to_string(),
                ));
            }
        }
    }
    Ok(())
}

fn extract_task_id(value: &Value) -> Option<String> {
    value
        .get("taskId")
        .or_else(|| value.get("task_id"))
        .or_else(|| value.get("data").and_then(|data| data.get("taskId")))
        .or_else(|| value.get("data").and_then(|data| data.get("task_id")))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(ToOwned::to_owned)
}

fn extract_api_error_message(value: &Value) -> Option<String> {
    let error_code = value
        .get("errorCode")
        .or_else(|| value.get("error_code"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|item| !item.is_empty());
    let code = value.get("code").and_then(Value::as_i64);
    let has_error_code = error_code.is_some() || code.is_some_and(|item| item != 0);
    if !has_error_code {
        return None;
    }

    let message = value
        .get("errorMessage")
        .or_else(|| value.get("error_message"))
        .or_else(|| value.get("message"))
        .or_else(|| value.get("msg"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .unwrap_or("unknown error");
    Some(match error_code {
        Some(code) => format!("{} ({})", message, code),
        None => message.to_string(),
    })
}

fn is_success_runninghub_upload_response(value: &Value) -> bool {
    value.get("code").and_then(Value::as_i64).unwrap_or(0) == 0
}

fn extract_runninghub_upload_error_message(value: &Value) -> Option<String> {
    value
        .get("msg")
        .or_else(|| value.get("message"))
        .or_else(|| value.get("error"))
        .or_else(|| value.get("errorMessage"))
        .or_else(|| value.get("error_message"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|message| !message.is_empty())
        .map(ToOwned::to_owned)
}

fn is_retryable_runninghub_upload_response(value: &Value) -> bool {
    !is_success_runninghub_upload_response(value)
        && extract_runninghub_upload_error_message(value)
            .as_deref()
            .is_some_and(is_retryable_runninghub_upload_error_text)
}

fn is_retryable_runninghub_upload_error_text(message: &str) -> bool {
    let normalized = message.trim().to_ascii_lowercase();
    normalized.contains("unexpected eof")
        || normalized.contains("early eof")
        || normalized.contains("invalid header")
        || normalized.contains("connection reset")
        || normalized.contains("connection closed")
        || normalized.contains("broken pipe")
}

/// Accept both a plain RunningHub key and common values copied from API tools.
///
/// Users often paste the complete value of an `Authorization` header instead
/// of only the key. Keeping the normalization in one place prevents requests
/// such as `Bearer Bearer <key>` and also removes line breaks that would make
/// reqwest reject the header value.
fn normalize_runninghub_api_key(value: &str) -> String {
    let mut key = value.trim().trim_matches(['"', '\'']).trim().to_string();

    if key.starts_with('{') {
        if let Ok(object) = serde_json::from_str::<Value>(&key) {
            for field in ["apiKey", "apikey", "api_key", "authorization", "token"] {
                if let Some(candidate) = object.get(field).and_then(Value::as_str) {
                    key = candidate.trim().to_string();
                    break;
                }
            }
        }
    }

    key = key.replace(['\r', '\n', '\t'], " ");
    let lower = key.to_ascii_lowercase();
    for prefix in [
        "authorization:",
        "authorization ",
        "api-key:",
        "api-key ",
        "api key:",
        "api key ",
        "apikey:",
        "apikey ",
        "api_key:",
        "api_key ",
    ] {
        if lower.starts_with(prefix) {
            key = key[prefix.len()..].trim().to_string();
            break;
        }
    }

    let lower = key.to_ascii_lowercase();
    for prefix in ["bearer ", "token "] {
        if lower.starts_with(prefix) {
            key = key[prefix.len()..].trim().to_string();
            break;
        }
    }

    key.split_whitespace()
        .next()
        .unwrap_or_default()
        .trim_matches(['"', '\''])
        .to_string()
}

fn normalize_aspect_ratio(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        "auto".to_string()
    } else if trimmed == "自适应" || trimmed.eq_ignore_ascii_case("adaptive") {
        "auto".to_string()
    } else {
        trimmed.to_string()
    }
}

fn normalize_image_resolution(value: &str) -> String {
    match value.trim().to_ascii_lowercase().as_str() {
        "4k" => "4k".to_string(),
        "2k" => "2k".to_string(),
        _ => "1k".to_string(),
    }
}

fn is_allowed_runninghub_image_extra_param(key: &str) -> bool {
    matches!(
        key,
        "seed"
            | "steps"
            | "cfg"
            | "cfg_scale"
            | "guidance_scale"
            | "negative_prompt"
            | "negativePrompt"
            | "chaos"
            | "quality"
            | "stylize"
            | "weird"
            | "raw"
            | "iw"
            | "sw"
            | "cw"
            | "sv"
            | "ow"
            | "stop"
            | "tile"
            | "hd"
            | "batchSize"
            | "outputFormat"
    )
}

fn is_runninghub_video_media_extra_param(key: &str) -> bool {
    matches!(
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

fn prepare_image_for_runninghub_upload(
    bytes: &[u8],
    file_name: &str,
    mime: &str,
) -> Option<(Vec<u8>, String, String)> {
    let image = image::load_from_memory(bytes).ok()?;
    let (width, height) = image.dimensions();
    let longest = width.max(height);
    let should_resize = longest > MODEL_UPLOAD_IMAGE_MAX_DIMENSION;
    let should_reencode = mime != "image/jpeg" || bytes.len() > MODEL_UPLOAD_IMAGE_MAX_BYTES;
    if !should_resize && !should_reencode {
        return None;
    }

    let resized = if should_resize {
        let ratio = MODEL_UPLOAD_IMAGE_MAX_DIMENSION as f32 / longest as f32;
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
    if image::DynamicImage::ImageRgb8(resized.to_rgb8())
        .write_to(&mut cursor, image::ImageFormat::Jpeg)
        .is_err()
    {
        return None;
    }
    let output = cursor.into_inner();
    if output.is_empty() {
        return None;
    }

    let stem = Path::new(file_name)
        .file_stem()
        .and_then(|value| value.to_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("input");
    Some((output, format!("{}.jpg", stem), "image/jpeg".to_string()))
}

fn data_uri_mime(source: &str) -> Option<&str> {
    source
        .strip_prefix("data:")
        .and_then(|value| value.split_once(',').map(|(header, _)| header))
        .and_then(|header| header.split(';').next())
        .map(str::trim)
        .filter(|mime| {
            mime.starts_with("image/") || mime.starts_with("video/") || mime.starts_with("audio/")
        })
}

fn extension_for_mime(mime: &str) -> &'static str {
    match mime {
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        "audio/mpeg" => "mp3",
        "audio/wav" | "audio/x-wav" => "wav",
        "audio/ogg" => "ogg",
        _ if mime.starts_with("video/") => "mp4",
        _ if mime.starts_with("audio/") => "mp3",
        _ => "png",
    }
}

fn sanitize_multipart_file_name(file_name: &str, mime: &str) -> String {
    let fallback_extension = extension_for_mime(mime);
    let fallback = format!("input.{}", fallback_extension);
    let leaf_name = Path::new(file_name)
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or(file_name)
        .trim();
    let mut sanitized = String::with_capacity(leaf_name.len().max(fallback.len()));
    for ch in leaf_name.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') {
            sanitized.push(ch);
        } else if ch.is_whitespace() {
            sanitized.push('_');
        }
    }

    while sanitized.contains("..") {
        sanitized = sanitized.replace("..", ".");
    }
    let sanitized = sanitized.trim_matches(|ch| matches!(ch, '.' | '_' | '-' | ' '));
    let mut resolved = if sanitized.is_empty() {
        fallback
    } else {
        sanitized.to_string()
    };
    if Path::new(&resolved).extension().is_none() {
        resolved.push('.');
        resolved.push_str(fallback_extension);
    }
    resolved
}

fn runninghub_media_type_for_mime(mime: &str) -> &'static str {
    if mime.starts_with("video/") {
        "video"
    } else if mime.starts_with("audio/") {
        "audio"
    } else {
        "image"
    }
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        _ => "image/png",
    }
}

fn preview_text(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.chars().count() <= 500 {
        trimmed.to_string()
    } else {
        format!("{}...", trimmed.chars().take(500).collect::<String>())
    }
}

fn truncate_error_body(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    let total = trimmed.chars().count();
    if total <= max_chars {
        return trimmed.to_string();
    }
    let head: String = trimmed.chars().take(max_chars).collect();
    format!("{}…（已截断，原始 {} 字）", head, total)
}

fn compact_json_preview_without_large_media(value: &Value, max_chars: usize) -> String {
    fn should_mask_key(key: &str) -> bool {
        let lower = key.to_ascii_lowercase();
        lower == "authorization"
            || lower == "apikey"
            || lower == "api_key"
            || lower.contains("apikey")
            || lower.contains("api_key")
            || lower.contains("token")
            || lower.contains("secret")
    }

    fn mask_secret(value: &Value) -> Value {
        match value {
            Value::String(text) if !text.trim().is_empty() => Value::String("***".to_string()),
            Value::Null => Value::Null,
            _ => Value::String("***".to_string()),
        }
    }

    fn sanitize(value: &Value) -> Value {
        match value {
            Value::String(text) => {
                if text.starts_with("data:") && text.len() > 160 {
                    Value::String(format!(
                        "{}...({} chars)",
                        text.chars().take(120).collect::<String>(),
                        text.len()
                    ))
                } else {
                    Value::String(text.clone())
                }
            }
            Value::Array(items) => Value::Array(items.iter().map(sanitize).collect()),
            Value::Object(map) => Value::Object(
                map.iter()
                    .map(|(key, value)| {
                        if should_mask_key(key) {
                            (key.clone(), mask_secret(value))
                        } else {
                            (key.clone(), sanitize(value))
                        }
                    })
                    .collect(),
            ),
            _ => value.clone(),
        }
    }

    compact_json_preview(&sanitize(value), max_chars)
}

fn compact_json_preview(value: &Value, max_chars: usize) -> String {
    let text = serde_json::to_string(value).unwrap_or_else(|_| value.to_string());
    let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let preview: String = compact.chars().take(max_chars).collect();
    if compact.chars().count() > max_chars {
        format!("{}...", preview)
    } else {
        preview
    }
}

async fn local_image_to_data_uri(source: &str) -> Result<String, AIError> {
    if source.starts_with("data:") {
        return Ok(source.to_string());
    }

    let bytes = tokio::fs::read(source).await?;
    let mime = match Path::new(source)
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => "image/png",
    };

    Ok(format!(
        "data:{};base64,{}",
        mime,
        general_purpose::STANDARD.encode(bytes)
    ))
}

fn decode_data_uri(source: &str) -> Result<Vec<u8>, AIError> {
    let (meta, payload) = source
        .split_once(',')
        .ok_or_else(|| AIError::InvalidRequest("Invalid data URI".to_string()))?;
    if !meta.starts_with("data:") {
        return Err(AIError::InvalidRequest("Invalid data URI".to_string()));
    }

    if !meta.to_ascii_lowercase().contains(";base64") {
        return urlencoding::decode(payload)
            .map(|value| value.into_owned().into_bytes())
            .map_err(|error| {
                AIError::InvalidRequest(format!("Invalid data URI payload: {}", error))
            });
    }

    let normalized_payload = normalize_data_uri_base64_payload(payload);
    decode_base64_payload(&normalized_payload)
        .map_err(|error| AIError::InvalidRequest(format!("Invalid base64 data URI: {}", error)))
}

fn normalize_data_uri_base64_payload(payload: &str) -> String {
    let compact: String = payload.chars().filter(|ch| !ch.is_whitespace()).collect();
    if compact.contains('%') {
        urlencoding::decode(&compact)
            .map(|value| value.into_owned())
            .unwrap_or(compact)
    } else {
        compact
    }
}

fn decode_base64_payload(payload: &str) -> Result<Vec<u8>, base64::DecodeError> {
    let mut padded = payload.to_string();
    let remainder = padded.len() % 4;
    if remainder != 0 {
        padded.extend(std::iter::repeat('=').take(4 - remainder));
    }
    general_purpose::STANDARD
        .decode(padded.as_bytes())
        .or_else(|_| general_purpose::URL_SAFE.decode(padded.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::{
        normalize_image_resolution, normalize_runninghub_api_key,
        runninghub_grok_low_aspect_ratio_value,
    };

    #[test]
    fn normalizes_plain_key() {
        assert_eq!(
            normalize_runninghub_api_key("  rh_test_key  "),
            "rh_test_key"
        );
    }

    #[test]
    fn normalizes_bearer_header_values() {
        assert_eq!(
            normalize_runninghub_api_key("Bearer rh_test_key"),
            "rh_test_key"
        );
        assert_eq!(
            normalize_runninghub_api_key("Authorization: Bearer rh_test_key"),
            "rh_test_key"
        );
        assert_eq!(
            normalize_runninghub_api_key("authorization:bearer rh_test_key"),
            "rh_test_key"
        );
    }

    #[test]
    fn normalizes_json_and_line_wrapped_values() {
        assert_eq!(
            normalize_runninghub_api_key("{\"apiKey\":\"rh_test_key\"}"),
            "rh_test_key"
        );
        assert_eq!(
            normalize_runninghub_api_key("Authorization: Bearer rh_test_key\r\n"),
            "rh_test_key"
        );
    }

    #[test]
    fn normalizes_runninghub_resolution_case_insensitively() {
        assert_eq!(normalize_image_resolution("1K"), "1k");
        assert_eq!(normalize_image_resolution("2k"), "2k");
        assert_eq!(normalize_image_resolution(" 4K "), "4k");
        assert_eq!(normalize_image_resolution("unexpected"), "1k");
    }

    #[test]
    fn maps_grok_low_supported_aspect_ratios_to_pixel_sizes() {
        assert_eq!(runninghub_grok_low_aspect_ratio_value("21:9"), None);
        assert_eq!(
            runninghub_grok_low_aspect_ratio_value("16:9"),
            Some("1280x720")
        );
        assert_eq!(
            runninghub_grok_low_aspect_ratio_value("9:16"),
            Some("720x1280")
        );
    }
}
