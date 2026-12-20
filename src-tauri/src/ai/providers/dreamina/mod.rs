use std::env;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde_json::{json, Value};
use tokio::process::Command;
use tracing::info;

use crate::ai::error::AIError;
use crate::ai::{
    AIProvider, GenerateRequest, ProviderTaskHandle, ProviderTaskPollResult, ProviderTaskSubmission,
};

const SUPPORTED_MODELS: &[&str] = &[
    "dreamina/text2image",
    "dreamina/image2image",
    "dreamina/seedream-5-image",
    "dreamina/seedance-2-video",
    "dreamina/text2video",
    "dreamina/image2video",
    "dreamina/frames2video",
    "dreamina/multimodal2video",
];

#[derive(Clone, Debug)]
struct CliOutput {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

pub struct DreaminaProvider;

impl DreaminaProvider {
    pub fn new() -> Self {
        Self
    }

    fn normalize_model<'a>(&self, model: &'a str) -> &'a str {
        model.strip_prefix("dreamina/").unwrap_or(model)
    }

    fn resolve_cli_path() -> Result<PathBuf, AIError> {
        let mut candidates: Vec<PathBuf> = Vec::new();
        for key in ["DREAMINA_EXE", "DREAMINA_CLI_EXE", "AIC_DREAMINA_CLI_EXE"] {
            push_candidate(&mut candidates, env::var_os(key).map(PathBuf::from));
        }

        if let Some(home) = env::var_os("USERPROFILE").or_else(|| env::var_os("HOME")) {
            let home_path = PathBuf::from(home);
            push_candidate(
                &mut candidates,
                Some(
                    home_path
                        .join("AppData")
                        .join("Roaming")
                        .join("com.huayi.canvas")
                        .join("dreamina-cli-runtime")
                        .join("profile")
                        .join("bin")
                        .join(exe_name("dreamina")),
                ),
            );
            push_candidate(
                &mut candidates,
                Some(
                    home_path
                        .join("AppData")
                        .join("Roaming")
                        .join("com.storyboard.copilot")
                        .join("dreamina-cli-runtime")
                        .join("profile")
                        .join("bin")
                        .join(exe_name("dreamina")),
                ),
            );
            push_candidate(
                &mut candidates,
                Some(home_path.join("bin").join(exe_name("dreamina"))),
            );
        }

        for name in [exe_name("dreamina"), "dreamina".to_string()] {
            if let Some(path) = find_on_path(&name) {
                push_candidate(&mut candidates, Some(path));
            }
        }

        for candidate in candidates {
            if candidate.is_file() {
                return Ok(candidate);
            }
        }

        Err(AIError::Provider(
            "即梦 CLI 未找到；请在设置里点击“安装/修复 CLI”，或手动安装 dreamina 后重试。"
                .to_string(),
        ))
    }

    async fn run_cli(args: &[String], timeout_secs: u64) -> Result<CliOutput, AIError> {
        let cli_path = Self::resolve_cli_path()?;
        let mut command = Command::new(&cli_path);
        command
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(home_path) = cli_profile_home(&cli_path).or_else(|| {
            env::var_os("USERPROFILE")
                .or_else(|| env::var_os("HOME"))
                .map(PathBuf::from)
        }) {
            prepare_cli_home(&home_path);
            command.env("HOME", &home_path);
            command.env("USERPROFILE", &home_path);
        }
        command.env("PYTHONUTF8", "1");
        command.env("PYTHONIOENCODING", "utf-8");
        #[cfg(windows)]
        {
            command.creation_flags(0x08000000);
        }

        let output = tokio::time::timeout(
            std::time::Duration::from_secs(timeout_secs),
            command.output(),
        )
        .await
        .map_err(|_| AIError::Provider(format!("即梦 CLI 执行超时：dreamina {}", args.join(" "))))?
        .map_err(AIError::Io)?;

        Ok(CliOutput {
            code: output.status.code(),
            stdout: String::from_utf8_lossy(&output.stdout).to_string(),
            stderr: String::from_utf8_lossy(&output.stderr).to_string(),
        })
    }

    async fn submit_dreamina_task(
        &self,
        request: &GenerateRequest,
    ) -> Result<ProviderTaskSubmission, AIError> {
        let subcommand = self.resolve_subcommand(request)?;
        let temp_dir = dreamina_submit_temp_dir();
        fs::create_dir_all(&temp_dir).map_err(AIError::Io)?;
        let normalized_request = normalize_request_media_for_cli(request, &temp_dir).await?;
        let mut args = vec![subcommand.clone()];
        append_arg(&mut args, "prompt", normalized_request.prompt.trim());
        append_arg(&mut args, "poll", "0");

        match subcommand.as_str() {
            "text2image" | "image2image" => {
                self.append_image_args(&mut args, &normalized_request, subcommand.as_str())?
            }
            "text2video" | "image2video" | "frames2video" | "multimodal2video" => {
                self.append_video_args(&mut args, &normalized_request, subcommand.as_str())?
            }
            _ => {}
        }

        info!("[Dreamina CLI] submit {}", subcommand);
        let output = Self::run_cli(&args, 120).await?;
        let _ = fs::remove_dir_all(&temp_dir);
        let combined = output.combined();
        if !output.is_success() && !looks_like_submitted(&combined) {
            return Err(AIError::Provider(format_dreamina_cli_error(
                "提交即梦任务失败",
                &combined,
                output.code,
            )));
        }

        if let Some(result) = extract_result_source_from_text(&combined) {
            return Ok(ProviderTaskSubmission::Succeeded(result));
        }

        let submit_id = extract_submit_id_from_text(&combined).ok_or_else(|| {
            AIError::Provider(format!(
                "即梦 CLI 已返回，但没有解析到 submit_id；输出：{}",
                compact_text(&combined, 1200)
            ))
        })?;

        Ok(ProviderTaskSubmission::Queued(ProviderTaskHandle {
            task_id: submit_id,
            metadata: Some(json!({
                "provider": "dreamina",
                "subcommand": subcommand,
                "mediaType": if is_video_subcommand(&subcommand) { "video" } else { "image" },
            })),
        }))
    }

    fn resolve_subcommand(&self, request: &GenerateRequest) -> Result<String, AIError> {
        let normalized = self.normalize_model(&request.model).to_ascii_lowercase();
        let image_count = count_non_empty(request.reference_images.as_ref());
        let video_count = count_non_empty(request.reference_videos.as_ref());
        let audio_count = count_non_empty(request.reference_audios.as_ref());
        let mode = string_extra(request, "dreamina_mode")
            .or_else(|| string_extra(request, "video_generation_mode"))
            .unwrap_or_default()
            .to_ascii_lowercase();

        let subcommand = if matches!(normalized.as_str(), "text2image" | "seedream-5-image") {
            if image_count > 0 {
                "image2image"
            } else {
                "text2image"
            }
        } else if normalized == "image2image" {
            "image2image"
        } else if matches!(
            normalized.as_str(),
            "text2video" | "image2video" | "frames2video" | "multimodal2video"
        ) {
            normalized.as_str()
        } else if normalized == "seedance-2-video" {
            if mode == "text_to_video" || mode == "text2video" {
                "text2video"
            } else if mode == "first_last_frame"
                || mode == "frames2video"
                || (image_count >= 2 && video_count == 0 && audio_count == 0)
            {
                "frames2video"
            } else if mode == "image_to_video"
                || mode == "image2video"
                || (image_count == 1 && video_count == 0 && audio_count == 0)
            {
                "image2video"
            } else if image_count > 0
                || video_count > 0
                || audio_count > 0
                || mode == "universal_reference"
                || mode == "multimodal2video"
            {
                "multimodal2video"
            } else {
                "text2video"
            }
        } else {
            return Err(AIError::ModelNotSupported(request.model.clone()));
        };
        Ok(subcommand.to_string())
    }

    fn append_image_args(
        &self,
        args: &mut Vec<String>,
        request: &GenerateRequest,
        subcommand: &str,
    ) -> Result<(), AIError> {
        if subcommand == "image2image" {
            let images = non_empty_items(request.reference_images.as_ref());
            if images.is_empty() {
                return Err(AIError::InvalidRequest(
                    "即梦图生图需要至少 1 张参考图。".to_string(),
                ));
            }
            append_arg(
                args,
                "images",
                &images.into_iter().take(10).collect::<Vec<_>>().join(","),
            );
        }
        append_arg(
            args,
            "ratio",
            normalize_dreamina_ratio(&request.aspect_ratio),
        );
        let model_version = string_extra(request, "dreamina_image_model_version")
            .or_else(|| string_extra(request, "model_version"))
            .unwrap_or_else(|| "5.0".to_string());
        append_arg(args, "model_version", &model_version);
        // 分辨率以节点的分辨率芯片（request.size）为准；extra 里的 resolution_type 只是兼容旧调用方。
        let resolution = image_resolution_for_version(&model_version, &requested_image_resolution(request));
        append_arg(args, "resolution_type", &resolution);
        let generate_num = number_extra(request, "generate_num")
            .or_else(|| number_extra(request, "batchSize"))
            .unwrap_or(1.0)
            .round()
            .clamp(1.0, 10.0) as i64;
        append_arg(args, "generate_num", &generate_num.to_string());
        Ok(())
    }

    fn append_video_args(
        &self,
        args: &mut Vec<String>,
        request: &GenerateRequest,
        subcommand: &str,
    ) -> Result<(), AIError> {
        let images = non_empty_items(request.reference_images.as_ref());
        let videos = non_empty_items(request.reference_videos.as_ref());
        let audios = non_empty_items(request.reference_audios.as_ref());
        match subcommand {
            "image2video" => {
                let image = images.first().ok_or_else(|| {
                    AIError::InvalidRequest("即梦图生视频需要 1 张首帧图。".to_string())
                })?;
                append_arg(args, "image", image);
            }
            "frames2video" => {
                if images.len() < 2 {
                    return Err(AIError::InvalidRequest(
                        "即梦首尾帧需要 2 张参考图。".to_string(),
                    ));
                }
                append_arg(args, "first", &images[0]);
                append_arg(args, "last", &images[1]);
            }
            "multimodal2video" => {
                if images.is_empty() && videos.is_empty() {
                    return Err(AIError::InvalidRequest(
                        "即梦全能参考至少需要 1 个图片或视频素材。".to_string(),
                    ));
                }
                for image in images.into_iter().take(9) {
                    append_arg(args, "image", &image);
                }
                for video in videos.into_iter().take(3) {
                    append_arg(args, "video", &video);
                }
                for audio in audios.into_iter().take(3) {
                    append_arg(args, "audio", &audio);
                }
                append_arg(
                    args,
                    "ratio",
                    normalize_dreamina_ratio(&request.aspect_ratio),
                );
            }
            "text2video" => {
                append_arg(
                    args,
                    "ratio",
                    normalize_dreamina_ratio(&request.aspect_ratio),
                );
            }
            _ => {}
        }

        // seedance2.5 支持 480p/720p/1080p + 4–30 秒；seedance2.0_vip 支持 720p/1080p/4k；
        // 其余 seedance2.0 系列与 legacy 模型只支持 720p。时长与分辨率都按版本收口，避免 CLI 严格校验报错。
        let model_version = string_extra(request, "dreamina_video_model_version")
            .or_else(|| string_extra(request, "model_version"))
            .unwrap_or_else(|| "seedance2.0fast".to_string());
        if !model_version.is_empty() {
            append_arg(args, "model_version", &model_version);
        }

        let requested_duration = number_extra(request, "duration_seconds")
            .or_else(|| number_extra(request, "duration"))
            .unwrap_or(5.0)
            .round();
        let (min_duration, max_duration) = video_duration_bounds_for_version(&model_version);
        let duration = requested_duration.clamp(min_duration as f64, max_duration as f64) as i64;
        append_arg(args, "duration", &duration.to_string());

        let resolution = video_resolution_for_version(
            &model_version,
            &requested_video_resolution(request),
        );
        append_arg(args, "video_resolution", &resolution);
        Ok(())
    }
}

#[async_trait::async_trait]
impl AIProvider for DreaminaProvider {
    fn name(&self) -> &str {
        "dreamina"
    }

    fn supports_model(&self, model: &str) -> bool {
        model.starts_with("dreamina/")
    }

    fn list_models(&self) -> Vec<String> {
        SUPPORTED_MODELS
            .iter()
            .map(|item| item.to_string())
            .collect()
    }

    fn supports_task_resume(&self) -> bool {
        true
    }

    async fn submit_task(
        &self,
        request: GenerateRequest,
    ) -> Result<ProviderTaskSubmission, AIError> {
        self.submit_dreamina_task(&request).await
    }

    async fn poll_task(
        &self,
        handle: ProviderTaskHandle,
    ) -> Result<ProviderTaskPollResult, AIError> {
        let mut args = vec![
            "query_result".to_string(),
            format!("--submit_id={}", handle.task_id),
        ];
        let download_dir = dreamina_download_dir(&handle.task_id);
        if let Err(error) = tokio::fs::create_dir_all(&download_dir).await {
            info!("Failed to create Dreamina download dir: {}", error);
        } else {
            append_arg(&mut args, "download_dir", &download_dir.to_string_lossy());
        }

        let output = Self::run_cli(&args, 60).await?;
        let combined = output.combined();
        if !output.is_success() && is_transient_query_error(&combined) {
            return Ok(ProviderTaskPollResult::Running);
        }

        if let Some(message) = extract_fail_message_from_text(&combined) {
            return Ok(ProviderTaskPollResult::Failed(message));
        }

        if let Some(result) = extract_local_download(&download_dir)
            .or_else(|| extract_result_source_from_text(&combined))
        {
            return Ok(ProviderTaskPollResult::Succeeded(result));
        }

        if output.is_success() && text_looks_success_without_output(&combined) {
            return Ok(ProviderTaskPollResult::Failed(format!(
                "即梦任务已完成但没有解析到结果文件/URL；输出：{}",
                compact_text(&combined, 1000)
            )));
        }

        if !output.is_success() {
            return Ok(ProviderTaskPollResult::Failed(format_dreamina_cli_error(
                "查询即梦任务失败",
                &combined,
                output.code,
            )));
        }

        Ok(ProviderTaskPollResult::Running)
    }

    async fn generate(&self, request: GenerateRequest) -> Result<String, AIError> {
        match self.submit_task(request).await? {
            ProviderTaskSubmission::Succeeded(result) => Ok(result),
            ProviderTaskSubmission::Queued(handle) => loop {
                match self.poll_task(handle.clone()).await? {
                    ProviderTaskPollResult::Running => {
                        tokio::time::sleep(std::time::Duration::from_secs(5)).await
                    }
                    ProviderTaskPollResult::Succeeded(result) => return Ok(result),
                    ProviderTaskPollResult::Failed(message) => {
                        return Err(AIError::TaskFailed(message))
                    }
                }
            },
        }
    }
}

impl CliOutput {
    fn combined(&self) -> String {
        let stdout = self.stdout.trim();
        let stderr = self.stderr.trim();
        match (stdout.is_empty(), stderr.is_empty()) {
            (true, true) => String::new(),
            (false, true) => stdout.to_string(),
            (true, false) => stderr.to_string(),
            (false, false) => format!("{}\n{}", stdout, stderr),
        }
    }

    fn is_success(&self) -> bool {
        self.code == Some(0)
    }
}

fn exe_name(base: &str) -> String {
    if cfg!(windows) {
        format!("{}.exe", base)
    } else {
        base.to_string()
    }
}

fn cli_profile_home(cli_path: &Path) -> Option<PathBuf> {
    let bin_dir = cli_path.parent()?;
    let profile_dir = bin_dir.parent()?;
    let runtime_dir = profile_dir.parent()?;
    if runtime_dir.file_name().and_then(|name| name.to_str()) == Some("dreamina-cli-runtime")
        && profile_dir.file_name().and_then(|name| name.to_str()) == Some("profile")
    {
        return Some(profile_dir.to_path_buf());
    }
    None
}

fn prepare_cli_home(home: &Path) {
    let log_dir = home.join(".dreamina_cli").join("logs");
    let _ = fs::create_dir_all(&log_dir);
    if let Ok(entries) = fs::read_dir(&log_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(file_name) = path.file_name().and_then(|name| name.to_str()) else {
                continue;
            };
            if file_name == "dreamina.log" || file_name.starts_with("dreamina.log.") {
                let _ = make_file_removable(&path);
                if fs::remove_file(&path).is_err() {
                    let backup = path.with_extension(format!(
                        "bak.{}",
                        SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .map(|duration| duration.as_millis())
                            .unwrap_or_default()
                    ));
                    let _ = fs::rename(&path, backup);
                }
            }
        }
    }
}

fn make_file_removable(path: &Path) -> Result<(), std::io::Error> {
    let metadata = fs::metadata(path)?;
    let mut permissions = metadata.permissions();
    if permissions.readonly() {
        permissions.set_readonly(false);
        let _ = fs::set_permissions(path, permissions);
    }
    Ok(())
}

fn push_candidate(candidates: &mut Vec<PathBuf>, candidate: Option<PathBuf>) {
    let Some(path) = candidate else {
        return;
    };
    if path.as_os_str().is_empty() {
        return;
    }
    if !candidates.iter().any(|item| item == &path) {
        candidates.push(path);
    }
}

fn find_on_path(name: &str) -> Option<PathBuf> {
    let paths: OsString = env::var_os("PATH")?;
    for dir in env::split_paths(&paths) {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn append_arg(args: &mut Vec<String>, key: &str, value: &str) {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return;
    }
    args.push(format!("--{}={}", key, trimmed));
}

fn count_non_empty(items: Option<&Vec<String>>) -> usize {
    non_empty_items(items).len()
}

fn non_empty_items(items: Option<&Vec<String>>) -> Vec<String> {
    items
        .into_iter()
        .flat_map(|items| items.iter())
        .map(|item| item.trim())
        .filter(|item| !item.is_empty())
        .map(ToOwned::to_owned)
        .collect()
}

fn string_extra(request: &GenerateRequest, key: &str) -> Option<String> {
    request
        .extra_params
        .as_ref()
        .and_then(|params| params.get(key))
        .and_then(|value| match value {
            Value::String(text) => Some(text.trim().to_string()),
            Value::Number(number) => Some(number.to_string()),
            Value::Bool(flag) => Some(flag.to_string()),
            _ => None,
        })
        .filter(|value| {
            !value.is_empty() && value != "undefined" && value != "null" && value != "auto"
        })
}

fn number_extra(request: &GenerateRequest, key: &str) -> Option<f64> {
    request
        .extra_params
        .as_ref()
        .and_then(|params| params.get(key))
        .and_then(|value| {
            value.as_f64().or_else(|| {
                value
                    .as_str()
                    .and_then(|text| text.trim().parse::<f64>().ok())
            })
        })
}

fn normalize_dreamina_ratio(value: &str) -> &str {
    let trimmed = value.trim();
    if matches!(
        trimmed,
        "21:9" | "16:9" | "3:2" | "4:3" | "1:1" | "3:4" | "2:3" | "9:16"
    ) {
        trimmed
    } else {
        "16:9"
    }
}

fn normalize_image_resolution(value: &str) -> String {
    match value.trim().to_ascii_lowercase().as_str() {
        "4k" => "4k".to_string(),
        "1.5k" => "1.5k".to_string(),
        "1k" => "1k".to_string(),
        _ => "2k".to_string(),
    }
}

fn normalize_video_resolution(value: &str) -> String {
    match value.trim().to_ascii_lowercase().as_str() {
        "480p" => "480p".to_string(),
        "1080p" => "1080p".to_string(),
        "4k" => "4k".to_string(),
        _ => "720p".to_string(),
    }
}

/// 节点分辨率芯片的选择（request.size）优先；extra 里的分辨率键只作为兼容旧调用方的后备。
fn requested_image_resolution(request: &GenerateRequest) -> String {
    let size = request.size.trim();
    if !size.is_empty() {
        return normalize_image_resolution(size);
    }
    string_extra(request, "resolution_type")
        .or_else(|| string_extra(request, "dreamina_resolution_type"))
        .map(|value| normalize_image_resolution(&value))
        .unwrap_or_else(|| "2k".to_string())
}

fn requested_video_resolution(request: &GenerateRequest) -> String {
    let size = request.size.trim();
    if !size.is_empty() {
        return normalize_video_resolution(size);
    }
    string_extra(request, "video_resolution")
        .or_else(|| string_extra(request, "dreamina_video_resolution"))
        .map(|value| normalize_video_resolution(&value))
        .unwrap_or_else(|| "720p".to_string())
}

/// 即梦 CLI 的清晰度支持矩阵：
/// 3.0/3.1 → 1k/2k；4.0–4.7/5.0 → 2k/4k；5.0Pro → 1.5k/2k/4k。
fn image_resolution_for_version(model_version: &str, requested: &str) -> String {
    let allowed: &[&str] = match model_version.trim() {
        "3.0" | "3.1" => &["1k", "2k"],
        "5.0Pro" => &["1.5k", "2k", "4k"],
        _ => &["2k", "4k"],
    };
    let normalized = normalize_image_resolution(requested);
    if allowed.contains(&normalized.as_str()) {
        return normalized;
    }
    allowed
        .iter()
        .find(|value| **value == "2k")
        .map(|value| value.to_string())
        .unwrap_or_else(|| allowed[0].to_string())
}

/// 视频分辨率支持矩阵：
/// seedance2.5 → 480p/720p/1080p；seedance2.0_vip → 720p/1080p/4k；其余 → 720p。
fn video_resolution_for_version(model_version: &str, requested: &str) -> String {
    let allowed: &[&str] = match model_version.trim() {
        "seedance2.5" => &["480p", "720p", "1080p"],
        "seedance2.0_vip" => &["720p", "1080p", "4k"],
        _ => &["720p"],
    };
    let normalized = normalize_video_resolution(requested);
    if allowed.contains(&normalized.as_str()) {
        return normalized;
    }
    if allowed.contains(&"720p") {
        "720p".to_string()
    } else {
        allowed[0].to_string()
    }
}

/// 视频时长范围：seedance2.5 → 4–30 秒；seedance1.0fast → 5–10；seedance1.5pro → 5–12；其余 → 4–15。
fn video_duration_bounds_for_version(model_version: &str) -> (u32, u32) {
    match model_version.trim() {
        "seedance2.5" => (4, 30),
        "seedance1.0fast" => (5, 10),
        "seedance1.5pro" => (5, 12),
        _ => (4, 15),
    }
}

fn is_video_subcommand(subcommand: &str) -> bool {
    subcommand.contains("video")
}

fn looks_like_submitted(text: &str) -> bool {
    extract_submit_id_from_text(text).is_some()
}

fn dreamina_submit_temp_dir() -> PathBuf {
    env::temp_dir().join(format!(
        "huayi-dreamina-submit-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or_default()
    ))
}

async fn normalize_request_media_for_cli(
    request: &GenerateRequest,
    temp_dir: &Path,
) -> Result<GenerateRequest, AIError> {
    Ok(GenerateRequest {
        prompt: request.prompt.clone(),
        model: request.model.clone(),
        size: request.size.clone(),
        aspect_ratio: request.aspect_ratio.clone(),
        reference_images: Some(
            normalize_media_inputs_for_cli(request.reference_images.as_ref(), temp_dir, "image")
                .await?,
        ),
        reference_videos: Some(
            normalize_media_inputs_for_cli(request.reference_videos.as_ref(), temp_dir, "video")
                .await?,
        ),
        reference_audios: Some(
            normalize_media_inputs_for_cli(request.reference_audios.as_ref(), temp_dir, "audio")
                .await?,
        ),
        extra_params: request.extra_params.clone(),
    })
}

async fn normalize_media_inputs_for_cli(
    items: Option<&Vec<String>>,
    temp_dir: &Path,
    media_type: &str,
) -> Result<Vec<String>, AIError> {
    let mut out = Vec::new();
    for (index, item) in items.into_iter().flat_map(|items| items.iter()).enumerate() {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(path) = local_path_from_source(trimmed) {
            if path.is_file() {
                out.push(path.to_string_lossy().to_string());
                continue;
            }
        }
        if trimmed.starts_with("data:") {
            out.push(write_data_url_to_temp_file(trimmed, temp_dir, media_type, index).await?);
            continue;
        }
        if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            out.push(download_media_to_temp_file(trimmed, temp_dir, media_type, index).await?);
            continue;
        }
        if Path::new(trimmed).is_file() {
            out.push(trimmed.to_string());
            continue;
        }
        out.push(trimmed.to_string());
    }
    Ok(out)
}

fn local_path_from_source(source: &str) -> Option<PathBuf> {
    if let Some(path) = source.strip_prefix("file:///") {
        return Some(PathBuf::from(path.replace('/', "\\")));
    }
    if let Some(path) = source.strip_prefix("file://") {
        return Some(PathBuf::from(path));
    }
    if source.starts_with("asset://")
        || source.starts_with("http://asset.localhost")
        || source.starts_with("https://asset.localhost")
    {
        if let Some(index) = source.find("?path=") {
            let encoded = &source[index + 6..];
            return url_decode_path(encoded).map(PathBuf::from);
        }
        if let Some(index) = source.find("path=") {
            let encoded = &source[index + 5..];
            return url_decode_path(encoded).map(PathBuf::from);
        }
    }
    let path = PathBuf::from(source);
    if path.is_absolute() {
        return Some(path);
    }
    None
}

fn url_decode_path(value: &str) -> Option<String> {
    let before_hash = value.split('#').next().unwrap_or(value);
    let before_extra_query = before_hash.split('&').next().unwrap_or(before_hash);
    urlencoding::decode(before_extra_query)
        .ok()
        .map(|item| item.to_string())
}

async fn write_data_url_to_temp_file(
    data_url: &str,
    temp_dir: &Path,
    media_type: &str,
    index: usize,
) -> Result<String, AIError> {
    let (meta, payload) = data_url
        .split_once(',')
        .ok_or_else(|| AIError::InvalidRequest("即梦输入素材 data URL 格式无效。".to_string()))?;
    let mime = meta
        .strip_prefix("data:")
        .and_then(|value| value.split(';').next())
        .unwrap_or("application/octet-stream");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|error| {
            AIError::InvalidRequest(format!("即梦输入素材 base64 解码失败：{}", error))
        })?;
    let path = temp_dir.join(format!(
        "input-{}-{}.{}",
        media_type,
        index,
        media_extension(media_type, mime)
    ));
    tokio::fs::write(&path, bytes).await.map_err(AIError::Io)?;
    Ok(path.to_string_lossy().to_string())
}

async fn download_media_to_temp_file(
    url: &str,
    temp_dir: &Path,
    media_type: &str,
    index: usize,
) -> Result<String, AIError> {
    let response = reqwest::get(url)
        .await
        .map_err(|error| AIError::Provider(format!("下载即梦输入素材失败：{}", error)))?;
    if !response.status().is_success() {
        return Err(AIError::Provider(format!(
            "下载即梦输入素材失败：{}",
            response.status()
        )));
    }
    let mime = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("application/octet-stream")
        .split(';')
        .next()
        .unwrap_or("application/octet-stream")
        .to_string();
    let bytes = response
        .bytes()
        .await
        .map_err(|error| AIError::Provider(error.to_string()))?;
    let path = temp_dir.join(format!(
        "input-{}-{}.{}",
        media_type,
        index,
        media_extension(media_type, &mime)
    ));
    tokio::fs::write(&path, bytes).await.map_err(AIError::Io)?;
    Ok(path.to_string_lossy().to_string())
}

fn media_extension(media_type: &str, mime: &str) -> &'static str {
    match mime.to_ascii_lowercase().as_str() {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "video/quicktime" => "mov",
        "video/webm" => "webm",
        "video/mp4" => "mp4",
        "audio/mpeg" => "mp3",
        "audio/wav" | "audio/x-wav" => "wav",
        "audio/mp4" | "audio/x-m4a" => "m4a",
        _ if media_type == "image" => "png",
        _ if media_type == "video" => "mp4",
        _ if media_type == "audio" => "mp3",
        _ => "bin",
    }
}

fn dreamina_download_dir(task_id: &str) -> PathBuf {
    let base = env::temp_dir().join("huayi-dreamina-downloads");
    base.join(sanitize_path_segment(task_id))
}

fn sanitize_path_segment(value: &str) -> String {
    let mut out = String::new();
    for ch in value.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
            out.push(ch);
        }
    }
    if out.is_empty() {
        "task".to_string()
    } else {
        out
    }
}

fn parse_json_values_from_text(text: &str) -> Vec<Value> {
    let clean = strip_ansi(text);
    let mut values = Vec::new();
    let trimmed = clean.trim();
    if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
        values.push(value);
    }
    for line in clean.lines() {
        let line = line.trim();
        if (line.starts_with('{') && line.ends_with('}'))
            || (line.starts_with('[') && line.ends_with(']'))
        {
            if let Ok(value) = serde_json::from_str::<Value>(line) {
                values.push(value);
            }
        }
    }
    for candidate in balanced_json_candidates(&clean) {
        if let Ok(value) = serde_json::from_str::<Value>(&candidate) {
            values.push(value);
        }
    }
    values
}

fn balanced_json_candidates(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    for start in 0..chars.len() {
        let open = chars[start];
        let close = match open {
            '{' => '}',
            '[' => ']',
            _ => continue,
        };
        let mut depth = 0_i32;
        let mut in_string = false;
        let mut escaped = false;
        for end in start..chars.len() {
            let ch = chars[end];
            if in_string {
                if escaped {
                    escaped = false;
                } else if ch == '\\' {
                    escaped = true;
                } else if ch == '"' {
                    in_string = false;
                }
                continue;
            }
            if ch == '"' {
                in_string = true;
            } else if ch == open {
                depth += 1;
            } else if ch == close {
                depth -= 1;
                if depth == 0 {
                    out.push(chars[start..=end].iter().collect());
                    break;
                }
            }
        }
    }
    out
}

fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\u{1b}' && chars.peek() == Some(&'[') {
            chars.next();
            for next in chars.by_ref() {
                if ('@'..='~').contains(&next) {
                    break;
                }
            }
        } else {
            out.push(ch);
        }
    }
    out
}

fn extract_submit_id_from_text(text: &str) -> Option<String> {
    for value in parse_json_values_from_text(text).into_iter().rev() {
        if let Some(id) = find_string_by_keys(&value, &["submit_id", "submitId", "submitID", "id"])
        {
            return Some(id);
        }
    }
    for key in ["submit_id", "submitId", "submitID"] {
        if let Some(value) = extract_labeled_value(text, key) {
            return Some(value);
        }
    }
    None
}

fn extract_result_source_from_text(text: &str) -> Option<String> {
    let mut results = Vec::new();
    for value in parse_json_values_from_text(text).into_iter().rev() {
        collect_result_sources(&value, &mut results);
        if !results.is_empty() {
            break;
        }
    }
    if results.len() > 1 {
        serde_json::to_string(&results).ok()
    } else {
        results.into_iter().next()
    }
}

fn collect_result_sources(value: &Value, output: &mut Vec<String>) {
    match value {
        Value::String(text) => {
            let trimmed = text.trim();
            if (trimmed.starts_with("http://")
                || trimmed.starts_with("https://")
                || trimmed.starts_with("data:")
                || Path::new(trimmed).is_absolute())
                && !output.iter().any(|item| item == trimmed)
            {
                output.push(trimmed.to_string());
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_result_sources(item, output);
            }
        }
        Value::Object(map) => {
            for key in [
                "localPath",
                "local_path",
                "path",
                "filePath",
                "file_path",
                "downloadPath",
                "download_path",
                "url",
                "uri",
                "download_url",
                "downloadUrl",
                "file_url",
                "fileUrl",
                "media_url",
                "mediaUrl",
                "image_url",
                "imageUrl",
                "video_url",
                "videoUrl",
                "resultImageUrl",
                "result_image_url",
            ] {
                if let Some(next) = map.get(key) {
                    collect_result_sources(next, output);
                    if !output.is_empty()
                        && matches!(
                            key,
                            "localPath" | "local_path" | "path" | "filePath" | "file_path"
                        )
                    {
                        return;
                    }
                }
            }
            for key in [
                "outputs",
                "output",
                "results",
                "result",
                "data",
                "images",
                "videos",
                "files",
                "media",
                "medias",
                "downloads",
            ] {
                if let Some(next) = map.get(key) {
                    collect_result_sources(next, output);
                }
            }
        }
        _ => {}
    }
}

fn extract_local_download(dir: &Path) -> Option<String> {
    let mut files = Vec::new();
    collect_files(dir, &mut files);
    files.sort_by_key(|path| std::fs::metadata(path).and_then(|m| m.modified()).ok());
    files
        .into_iter()
        .rev()
        .find(|path| is_media_path(path))
        .map(|path| path.to_string_lossy().to_string())
}

fn collect_files(dir: &Path, output: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_files(&path, output);
        } else if path.is_file() {
            output.push(path);
        }
    }
}

fn is_media_path(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|item| item.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "webp"
            | "gif"
            | "avif"
            | "mp4"
            | "mov"
            | "m4v"
            | "webm"
            | "mp3"
            | "wav"
            | "m4a"
    )
}

fn find_string_by_keys(value: &Value, keys: &[&str]) -> Option<String> {
    match value {
        Value::Object(map) => {
            for key in keys {
                if let Some(found) = map.get(*key).and_then(value_to_non_empty_string) {
                    return Some(found);
                }
            }
            for nested_key in [
                "data", "result", "task", "payload", "output", "outputs", "items", "listTask",
                "tasks",
            ] {
                if let Some(found) = map
                    .get(nested_key)
                    .and_then(|next| find_string_by_keys(next, keys))
                {
                    return Some(found);
                }
            }
            None
        }
        Value::Array(items) => items
            .iter()
            .find_map(|item| find_string_by_keys(item, keys)),
        _ => None,
    }
}

fn value_to_non_empty_string(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => Some(text.trim().to_string()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
    .filter(|text| !text.is_empty())
}

fn extract_labeled_value(text: &str, key: &str) -> Option<String> {
    let raw = strip_ansi(text);
    for line in raw.lines() {
        let Some(index) = line.find(key) else {
            continue;
        };
        let tail = &line[index + key.len()..];
        let tail = tail.trim_start_matches(|ch: char| {
            ch.is_whitespace() || matches!(ch, ':' | '=' | '"' | '\'')
        });
        let value: String = tail
            .chars()
            .take_while(|ch| !ch.is_whitespace() && !matches!(ch, ',' | ';' | '}' | '"' | '\''))
            .collect();
        let value = value.trim().to_string();
        if !value.is_empty() {
            return Some(value);
        }
    }
    None
}

fn extract_fail_message_from_text(text: &str) -> Option<String> {
    for value in parse_json_values_from_text(text).into_iter().rev() {
        if let Some(status) = find_string_by_keys(&value, &["gen_status", "genStatus", "status"]) {
            let normalized = status.to_ascii_lowercase();
            if matches!(normalized.as_str(), "fail" | "failed" | "error") {
                return find_string_by_keys(
                    &value,
                    &[
                        "fail_reason",
                        "failReason",
                        "failure_reason",
                        "error",
                        "errorMessage",
                        "message",
                        "msg",
                    ],
                )
                .or_else(|| Some("即梦任务失败".to_string()));
            }
        }
        if let Some(message) = find_string_by_keys(
            &value,
            &[
                "fail_reason",
                "failReason",
                "failure_reason",
                "error",
                "errorMessage",
            ],
        ) {
            if is_terminal_failure_text(&message) {
                return Some(message);
            }
        }
    }
    let lower = text.to_ascii_lowercase();
    if lower.contains("未检测到有效登录态")
        || lower.contains("not logged")
        || lower.contains("login required")
    {
        return Some("即梦未登录：请先在即梦 CLI 完成登录。".to_string());
    }
    if lower.contains("没有 dreamina_cli 使用权限")
        || (lower.contains("dreamina_cli") && lower.contains("权限"))
    {
        return Some(
            "当前即梦账号没有 dreamina_cli 使用权限：需要高级或高级以上会员。".to_string(),
        );
    }
    None
}

fn is_terminal_failure_text(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    [
        "违规",
        "敏感",
        "审核",
        "风控",
        "拦截",
        "失败",
        "failed",
        "error",
        "violation",
        "content safety",
        "sensitive",
    ]
    .iter()
    .any(|hint| lower.contains(hint))
}

fn is_transient_query_error(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    [
        "timeout",
        "timed out",
        "network",
        "connect",
        "connection",
        "busy",
        "429",
        "500",
        "502",
        "503",
        "504",
        "暂时",
        "稍后",
        "网络",
        "超时",
    ]
    .iter()
    .any(|hint| lower.contains(hint))
}

fn text_looks_success_without_output(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("success")
        || lower.contains("succeeded")
        || lower.contains("completed")
        || text.contains("成功")
}

fn format_dreamina_error(prefix: &str, text: &str) -> String {
    if let Some(message) = extract_fail_message_from_text(text) {
        return message;
    }
    format!("{}：{}", prefix, compact_text(text, 1200))
}

fn format_dreamina_cli_error(prefix: &str, text: &str, code: Option<i32>) -> String {
    let compact = compact_text(text, 1200);
    if compact.is_empty() {
        return format!(
            "{}：即梦 CLI 无错误输出，退出码 {}。请到设置页点击“刷新状态”，如果仍失败，点“重新登录”；也可以点“安装/修复 CLI”后重试。",
            prefix,
            code.map(|value| value.to_string()).unwrap_or_else(|| "unknown".to_string())
        );
    }
    format_dreamina_error(prefix, &compact)
}

fn compact_text(text: &str, max_chars: usize) -> String {
    let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let preview: String = compact.chars().take(max_chars).collect();
    if compact.chars().count() > max_chars {
        format!("{}...", preview)
    } else {
        preview
    }
}

#[cfg(test)]
mod tests {
    use super::{
        image_resolution_for_version, video_duration_bounds_for_version,
        video_resolution_for_version,
    };

    // 即梦 CLI 1.4.x：3.0/3.1 → 1k/2k；4.0–4.7/5.0 → 2k/4k；5.0Pro → 1.5k/2k/4k。
    #[test]
    fn image_resolution_follows_model_version() {
        assert_eq!(image_resolution_for_version("5.0", "4k"), "4k");
        assert_eq!(image_resolution_for_version("5.0Pro", "1.5k"), "1.5k");
        assert_eq!(image_resolution_for_version("3.0", "1k"), "1k");
        // 越界档位回落到该版本支持的默认 2k，而不是把非法值直接丢给 CLI。
        assert_eq!(image_resolution_for_version("5.0", "1k"), "2k");
        assert_eq!(image_resolution_for_version("3.1", "4k"), "2k");
    }

    #[test]
    fn video_resolution_follows_model_version() {
        assert_eq!(video_resolution_for_version("seedance2.0fast", "1080p"), "720p");
        assert_eq!(video_resolution_for_version("seedance2.0fast", "480p"), "720p");
        assert_eq!(video_resolution_for_version("seedance2.0_vip", "4k"), "4k");
        assert_eq!(video_resolution_for_version("seedance2.5", "480p"), "480p");
        assert_eq!(video_resolution_for_version("seedance2.5", "4k"), "720p");
    }

    #[test]
    fn video_duration_follows_model_version() {
        assert_eq!(video_duration_bounds_for_version("seedance2.5"), (4, 30));
        assert_eq!(video_duration_bounds_for_version("seedance2.0fast"), (4, 15));
        assert_eq!(video_duration_bounds_for_version("seedance1.5pro"), (5, 12));
        assert_eq!(video_duration_bounds_for_version("seedance1.0fast"), (5, 10));
    }
}
