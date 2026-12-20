//! LibTV CLI Provider
//!
//! LibTV 官方没有 MCP，只有 CLI（`libtv.exe`，`libtv login web` 授权后凭据落在
//! `~/.libtv/credentials.json`）。因此这里按「一次提交、失败可续查」的
//! 提交/轮询模型实现，采集链路是：
//!
//!   1. `upload <name> -p <uuid> --resource <file>` 把参考素材传成画布资源节点，拿 nodeKey
//!   2. `node create <name> -t video -p <uuid> ... --left <nodeKey>` 建视频节点并连边（不带 --run）
//!   3. 后台 detached 触发 `node <nodeKey> -p <uuid> --run`
//!   4. `node <nodeKey> -p <uuid>` 轮询 `data.taskInfo.status`
//!
//! 为什么 2 和 3 要拆开：`--run` 会一直阻塞到生成结束（实测 4 秒 480p 约 54 秒，
//! 长镜头可达数分钟），放在提交阶段会把任务提交变成一次长阻塞；拆开后提交秒回，
//! 运行进度由轮询独立观察。
//!
//! 关键事实（2026-12-10 对 CLI 1.0.2 实测，别凭模型名猜）：
//! - `-s model=` 只认 modelName（如 `Seedance 2.5 Flash`），传 modelKey 会直接报错
//! - 不传 modeType 时默认 text2video；一旦有媒体入边必须显式给 modeType，否则报
//!   「已连接媒体输入，无法使用纯文生视频」
//! - status 语义：2=成功（`data.url` 里有 MP4），3=失败（`data.taskInfo.failedReason`），
//!   0/1 或没有 taskInfo 视为进行中
//! - `-p <项目uuid>` 可以脱离 `.libtv/project.json` 使用，所以无需切换进程工作目录

use std::collections::HashMap;
use std::env;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde_json::{json, Value};
use tokio::process::Command;
use tracing::info;

use crate::ai::error::AIError;
use crate::ai::{
    AIProvider, GenerateRequest, ProviderTaskHandle, ProviderTaskPollResult,
    ProviderTaskSubmission,
};

/// 前端模型 id -> LibTV 的 modelName。
/// `-s model=` 只接受 modelName，这里不能写错。
const MODEL_NAME_BY_ID: &[(&str, &str)] = &[
    ("libtv/seedance-2-5-flash", "Seedance 2.5 Flash"),
    ("libtv/seedance-2-5", "Seedance 2.5"),
];

const SUPPORTED_MODELS: &[&str] = &["libtv/seedance-2-5-flash", "libtv/seedance-2-5"];

/// 自动创建的 LibTV 画布项目名（首次运行时建一次，uuid 缓存到本机配置）。
const DEFAULT_PROJECT_NAME: &str = "华艺画布";

/// 单次 CLI 调用的默认超时（上传、建节点、查询都是短命令）。
const CLI_TIMEOUT_SECS: u64 = 90;

/// 轮询总上限：超过视为失败，避免画布永远停在「生成中」。
const POLL_TIMEOUT_MS: u128 = 20 * 60 * 1000;

/// 触发 `--run` 后等多久还没看到 `taskInfo` 就判定「没跑起来」。
/// 实测正常启动是秒级的；给 30 秒是为了容下网络/排队抖动。
const RUN_START_CONFIRM_SECS: u64 = 30;

/// 轮询阶段：超过这个时间 `taskInfo` 仍是空的，直接报「生成没有启动」，
/// 不再陪它一起等满 20 分钟。给 5 分钟是为了不被排队/网络延迟误判。
const RUN_NEVER_STARTED_MS: u128 = 5 * 60 * 1000;

/// 触发 `--run` 后的观察结论。只有「明确查到节点却没有任务状态」才允许重试触发。
#[derive(Debug, Clone, PartialEq, Eq)]
enum RunStart {
    Started,
    /// 查得到节点，但一直没有 taskInfo：命令回来了，服务端没跑。
    NotStarted,
    /// 后台 `--run` 明确失败（会员限制、参数被拒等），直接把原因抛给用户，不重试。
    Failed(String),
    /// 全程查不到可用结果：不做判断，交给轮询。
    Unknown,
}

/// 后台 `--run` 的失败原因，按节点 key 暂存：
/// 提交时就不用干等超时，可以立刻把「会员专属模型」这类真实原因报出来。
static RUN_FAILURES: std::sync::OnceLock<std::sync::Mutex<HashMap<String, String>>> =
    std::sync::OnceLock::new();

fn run_failures() -> &'static std::sync::Mutex<HashMap<String, String>> {
    RUN_FAILURES.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

fn record_run_failure(node_key: &str, message: String) {
    if let Ok(mut map) = run_failures().lock() {
        map.insert(node_key.to_string(), message);
    }
}

fn take_run_failure(node_key: &str) -> Option<String> {
    run_failures().lock().ok()?.remove(node_key)
}

/// 素材上传阶段的全局锁：多条分镜并发提交时，同一个素材名不能同时被两个请求上传，
/// 否则 LibTV 会因为节点重名直接拒绝其中一个。
static ASSET_PHASE_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());


/// LibTV 节点状态：2 成功，3 失败，其余进行中。
const STATUS_SUCCEEDED: i64 = 2;
const STATUS_FAILED: i64 = 3;

#[derive(Clone, Debug)]
pub(crate) struct CliOutput {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

impl CliOutput {
    pub(crate) fn combined(&self) -> String {
        let stdout = self.stdout.trim();
        let stderr = self.stderr.trim();
        match (stdout.is_empty(), stderr.is_empty()) {
            (true, true) => String::new(),
            (true, false) => stderr.to_string(),
            (false, true) => stdout.to_string(),
            (false, false) => format!("{}\n{}", stdout, stderr),
        }
    }

    pub(crate) fn is_success(&self) -> bool {
        matches!(self.code, Some(0))
    }
}

pub struct LibtvProvider;

impl LibtvProvider {
    pub fn new() -> Self {
        Self
    }

    fn normalize_model_id(model: &str) -> String {
        model
            .trim()
            .strip_prefix("libtv/")
            .unwrap_or(model.trim())
            .to_string()
    }

    /// 把模型 id 翻成 LibTV 的 modelName；不认识的原样透传（可能调用方直接给了 modelName）。
    ///
    /// 优先用模型定义里带下来的 `libtv_model_name`（41 个模型的 key 与名字并非规则对应，
    /// 例如 `star-video2.5-flash` 叫 `Seedance 2.5 Flash`），下面那张表只作兜底。
    fn model_name(request: &GenerateRequest) -> String {
        if let Some(name) = string_extra(request, "libtv_model_name") {
            if !name.is_empty() {
                return name;
            }
        }
        let normalized = Self::normalize_model_id(&request.model);
        for (id, name) in MODEL_NAME_BY_ID {
            if normalized == id.trim_start_matches("libtv/") || normalized == *name {
                return (*name).to_string();
            }
        }
        normalized
    }

    pub(crate) fn resolve_cli_path() -> Result<PathBuf, AIError> {
        let mut candidates: Vec<PathBuf> = Vec::new();
        for key in ["LIBTV_CLI_EXE", "LIBTV_EXE"] {
            if let Some(value) = env::var_os(key) {
                if !value.is_empty() {
                    candidates.push(PathBuf::from(value));
                }
            }
        }

        if let Some(home) = env::var_os("USERPROFILE").or_else(|| env::var_os("HOME")) {
            let home_path = PathBuf::from(home);
            candidates.push(
                home_path
                    .join(".libtv")
                    .join(if cfg!(windows) { "libtv.exe" } else { "libtv" }),
            );
        }

        for name in ["libtv.exe", "libtv"] {
            if let Some(path) = find_on_path(name) {
                candidates.push(path);
            }
        }

        for candidate in candidates {
            if candidate.is_file() {
                return Ok(candidate);
            }
        }

        Err(AIError::Provider(
            "未找到 LibTV CLI。请先在命令行执行 `libtv login web` 完成安装与登录（可执行文件默认在 \
             ~/.libtv/libtv.exe），或用环境变量 LIBTV_CLI_EXE 指定路径。"
                .to_string(),
        ))
    }

    pub(crate) async fn run_cli(args: &[String], timeout_secs: u64) -> Result<CliOutput, AIError> {
        let cli_path = Self::resolve_cli_path()?;
        let mut command = Command::new(&cli_path);
        command
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        // 凭据固定在真实用户目录下，不能改 HOME，否则 libtv 找不到 credentials.json。
        command.env("PYTHONUTF8", "1");
        command.env("PYTHONIOENCODING", "utf-8");
        #[cfg(windows)]
        {
            // CREATE_NO_WINDOW：避免每次调用弹黑框。
            command.creation_flags(0x08000000);
        }

        let output = tokio::time::timeout(
            Duration::from_secs(timeout_secs),
            command.output(),
        )
        .await
        .map_err(|_| {
            AIError::Provider(format!(
                "LibTV CLI 执行超时（{} 秒）：libtv {}",
                timeout_secs,
                args.join(" ")
            ))
        })?
        .map_err(AIError::Io)?;

        Ok(CliOutput {
            code: output.status.code(),
            stdout: String::from_utf8_lossy(&output.stdout).to_string(),
            stderr: String::from_utf8_lossy(&output.stderr).to_string(),
        })
    }

    // ---------------------------------------------------------------- 项目解析

    fn project_cache_path() -> Option<PathBuf> {
        let base = env::var_os("APPDATA")
            .map(PathBuf::from)
            .or_else(|| env::var_os("XDG_CONFIG_HOME").map(PathBuf::from));
        base.map(|dir| dir.join("com.huayi.canvas").join("libtv-project.json"))
    }

    fn read_cached_project() -> Option<String> {
        let path = Self::project_cache_path()?;
        let text = std::fs::read_to_string(path).ok()?;
        let value: Value = serde_json::from_str(&text).ok()?;
        value
            .get("projectUuid")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|item| !item.is_empty())
            .map(ToString::to_string)
    }

    fn write_cached_project(uuid: &str) {
        let Some(path) = Self::project_cache_path() else {
            return;
        };
        if let Some(parent) = path.parent() {
            if let Err(error) = std::fs::create_dir_all(parent) {
                info!("[LibTV] 创建配置目录失败: {}", error);
                return;
            }
        }
        let payload = json!({ "projectUuid": uuid });
        if let Err(error) = std::fs::write(&path, payload.to_string()) {
            info!("[LibTV] 写入项目缓存失败: {}", error);
        }
    }

    /// 校验项目 uuid 是否仍然可用（项目被删或不属于该账号时返回 false）。
    /// 用 `node list -p` 探活：CLI 没有 `project summary` 子命令（1.0.2 实测）。
    async fn project_is_usable(uuid: &str) -> bool {
        let args = vec![
            "node".to_string(),
            "list".to_string(),
            "-p".to_string(),
            uuid.to_string(),
        ];
        match Self::run_cli(&args, 30).await {
            // 不能只看退出码：CLI 在「项目不存在」时仍可能返回 0，
            // 必须确认输出里真带着这个 projectUuid。
            Ok(output) => {
                if !output.is_success() {
                    return false;
                }
                match parse_json_output(&output.combined()) {
                    Some(value) => value.get("projectUuid").and_then(Value::as_str) == Some(uuid),
                    None => false,
                }
            }
            Err(_) => false,
        }
    }

    /// 取一个可用的 LibTV 项目 uuid：环境变量 -> 本机缓存 -> 按名字找 -> 新建。
    pub(crate) async fn resolve_project_uuid() -> Result<String, AIError> {
        if let Some(value) = env::var_os("LIBTV_PROJECT") {
            let uuid = value.to_string_lossy().trim().to_string();
            if !uuid.is_empty() {
                return Ok(uuid);
            }
        }

        if let Some(cached) = Self::read_cached_project() {
            if Self::project_is_usable(&cached).await {
                return Ok(cached);
            }
            info!("[LibTV] 缓存项目不可用，重新解析: {}", cached);
        }

        let list_args = vec!["project".to_string(), "list".to_string()];
        let output = Self::run_cli(&list_args, CLI_TIMEOUT_SECS).await?;
        let combined = output.combined();
        if !output.is_success() {
            return Err(AIError::Provider(format!(
                "读取 LibTV 项目列表失败（可能未登录，请先执行 `libtv login web`）：{}",
                compact(&combined, 600)
            )));
        }

        let value = parse_json_output(&combined).ok_or_else(|| {
            AIError::Provider(format!(
                "LibTV 项目列表返回无法解析：{}",
                compact(&combined, 600)
            ))
        })?;

        let projects = value
            .get("projectMetaList")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();

        if let Some(found) = projects.iter().find(|item| {
            item.get("name").and_then(Value::as_str) == Some(DEFAULT_PROJECT_NAME)
        }) {
            if let Some(uuid) = found.get("uuid").and_then(Value::as_str) {
                let uuid = uuid.trim().to_string();
                Self::write_cached_project(&uuid);
                return Ok(uuid);
            }
        }

        let create_args = vec![
            "project".to_string(),
            "create".to_string(),
            DEFAULT_PROJECT_NAME.to_string(),
        ];
        let output = Self::run_cli(&create_args, CLI_TIMEOUT_SECS).await?;
        let combined = output.combined();
        if !output.is_success() {
            return Err(AIError::Provider(format!(
                "创建 LibTV 项目失败：{}",
                compact(&combined, 600)
            )));
        }
        let value = parse_json_output(&combined).ok_or_else(|| {
            AIError::Provider(format!(
                "创建 LibTV 项目返回无法解析：{}",
                compact(&combined, 600)
            ))
        })?;
        let uuid = value
            .get("projectMeta")
            .and_then(|meta| meta.get("uuid"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|item| !item.is_empty())
            .ok_or_else(|| {
                AIError::Provider(format!(
                    "创建 LibTV 项目返回里没有 projectMeta.uuid：{}",
                    compact(&combined, 600)
                ))
            })?
            .to_string();
        Self::write_cached_project(&uuid);
        Ok(uuid)
    }

    // ---------------------------------------------------------------- 素材准备

    async fn upload_media(
        project_uuid: &str,
        node_name: &str,
        path: &Path,
        kind: &str,
    ) -> Result<String, AIError> {
        let mut args = vec![
            "upload".to_string(),
            node_name.to_string(),
            "-p".to_string(),
            project_uuid.to_string(),
            "--resource".to_string(),
            path.to_string_lossy().to_string(),
            "-t".to_string(),
            kind.to_string(),
        ];
        if !path.is_file() {
            return Err(AIError::InvalidRequest(format!(
                "LibTV 待上传素材不存在：{}",
                path.display()
            )));
        }
        // upload 内部要走网络上传，给足时间。
        let output = Self::run_cli(&args, 300).await?;
        let combined = output.combined();
        if !output.is_success() {
            return Err(AIError::Provider(format!(
                "上传素材到 LibTV 失败：{}",
                compact(&combined, 600)
            )));
        }
        let value = parse_json_output(&combined).ok_or_else(|| {
            AIError::Provider(format!(
                "上传素材返回无法解析：{}",
                compact(&combined, 600)
            ))
        })?;
        let node_key = value
            .get("nodeKey")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|item| !item.is_empty())
            .ok_or_else(|| {
                AIError::Provider(format!(
                    "上传素材返回里没有 nodeKey：{}",
                    compact(&combined, 600)
                ))
            })?;
        args.clear();
        Ok(node_key.to_string())
    }

    /// 把画布侧的素材（http/https/data:/本地路径/asset 协议）统一落成本地文件。
    /// 单条素材落成本地文件：本地路径直接用，data URL base64 落盘，http 下载。
    /// 每项独立处理，保证与 reference_* 的下标一一对应（asset_names 依赖这个对应关系）。
    async fn materialize_one(
        source: &str,
        temp_dir: &Path,
        media_type: &str,
        index: usize,
        prefix: &str,
    ) -> Result<PathBuf, AIError> {
        let trimmed = source.trim();
        if let Some(path) = local_path_from_source(trimmed) {
            if path.is_file() {
                return Ok(path);
            }
        }
        if trimmed.starts_with("data:") {
            return write_data_url(trimmed, temp_dir, media_type, index, prefix).await;
        }
        if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            return download_media(trimmed, temp_dir, media_type, index, prefix).await;
        }
        Err(AIError::InvalidRequest(format!(
            "LibTV 无法识别的素材地址（既不是本地文件也不是 http/data URL）：{}",
            compact(trimmed, 200)
        )))
    }

    /// 项目里现有节点的「名字 -> nodeKey」。用于同名素材复用，避免重名报错。
    async fn list_project_nodes(project_uuid: &str) -> HashMap<String, String> {
        let args = vec![
            "node".to_string(),
            "list".to_string(),
            "-p".to_string(),
            project_uuid.to_string(),
        ];
        let Ok(output) = Self::run_cli(&args, 30).await else {
            return HashMap::new();
        };
        if !output.is_success() {
            return HashMap::new();
        }
        let Some(value) = parse_json_output(&output.combined()) else {
            return HashMap::new();
        };
        let mut map: HashMap<String, String> = HashMap::new();
        let empty: Vec<Value> = Vec::new();
        let nodes = value
            .get("nodes")
            .and_then(Value::as_array)
            .unwrap_or(&empty);
        for node in nodes {
            let name = node
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|item| !item.is_empty());
            let id = node
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|item| !item.is_empty());
            if let (Some(name), Some(id)) = (name, id) {
                map.insert(name.to_string(), id.to_string());
            }
        }
        map
    }

    /// 建/复用素材节点：有原名就按原名（LibTV 的 @名称 靠它解析），没有就沿用唯一时间戳名。
    async fn ensure_media_node(
        project_uuid: &str,
        existing: &mut HashMap<String, String>,
        cache: &mut Value,
        preferred_name: Option<&str>,
        fallback_name: String,
        path: &Path,
        kind: &str,
    ) -> Result<String, AIError> {
        // 没有画布原名的素材（视频/音频入边）本来就没有 @ 需求，不需要去重，直接传。
        let Some(name) = preferred_name else {
            let key = Self::upload_media(project_uuid, &fallback_name, path, kind).await?;
            existing.insert(fallback_name, key.clone());
            return Ok(key);
        };

        let fingerprint = asset_fingerprint(path).to_string();
        let cached = cache
            .get(project_uuid)
            .and_then(|entry| entry.get(name))
            .cloned()
            .unwrap_or(Value::Null);
        let cached_hash = cached.get("hash").and_then(Value::as_str).unwrap_or("");
        let cached_key = cached.get("nodeKey").and_then(Value::as_str).unwrap_or("");

        if let Some(key) = existing.get(name).cloned() {
            // 同名节点在项目里，且内容指纹一致 → 复用，省一次上传，也保证 @ 指向唯一节点。
            if cached_hash == fingerprint && cached_key == key {
                info!("[LibTV] 复用素材节点（内容一致）: {} -> {}", name, key);
                return Ok(key);
            }
            // 同名但内容变了（画布里重绘/换了图）：LibTV 不允许重名，必须先删掉旧节点，
            // 否则会一直用旧素材出片——这是「导进去的不对」最常见的原因。
            info!("[LibTV] 素材内容已变化，删除旧节点后重传: {}", name);
            Self::delete_node(project_uuid, &key).await;
            existing.remove(name);
        }

        let key = Self::upload_media(project_uuid, name, path, kind).await?;
        existing.insert(name.to_string(), key.clone());
        store_asset_fingerprint(cache, project_uuid, name, &fingerprint, &key);
        Ok(key)
    }

    /// 把一条提交里的全部素材上传成 LibTV 资源节点，返回 `--left` 用的 nodeKey 列表。
    ///
    /// 整段用全局锁串行：多个分镜同时提交时，同一个素材名被并发上传会互相撞重名。
    async fn ensure_assets(
        project_uuid: &str,
        request: &GenerateRequest,
        temp_dir: &Path,
        stamp: &str,
    ) -> Result<Vec<String>, AIError> {
        let _guard = ASSET_PHASE_LOCK.lock().await;
        // 进锁之后重新读：并发提交时，前一个任务可能刚建好同名素材节点。
        let mut existing_nodes = Self::list_project_nodes(project_uuid).await;
        let mut cache = Self::read_asset_cache();
        // 画布素材的原名，用于命名 LibTV 节点——提示词里的 @名称 就是按显示名解析的。
        let asset_names = string_list_extra(request, "libtv_asset_names").unwrap_or_default();
        // 音频节点名（`角色名音色`），让 @角色音色 也能挂上。
        let audio_names = string_list_extra(request, "libtv_audio_names").unwrap_or_default();
        // 诊断用：名字没到后端时节点会叫 huayi-xxx，@素材名 必然失效。
        // 这里把「有效名字 / 参考图总数」写进日志，一眼能看出是前端没带还是后端没用。
        let image_total = count_items(request.reference_images.as_ref());
        let image_named = asset_names
            .iter()
            .take(image_total)
            .filter(|item| !item.trim().is_empty())
            .count();
        info!(
            "[LibTV] 素材名 {}/{} 有效{}",
            image_named,
            image_total,
            if image_named < image_total {
                "（空名会退回 huayi-xxx 命名，@素材名 对不上）"
            } else {
                ""
            }
        );
        // 拿到 nodeKey 后作为 --left 的入边端点（ID 优先，天然唯一）。
        let mut left_keys: Vec<String> = Vec::new();

        for (index, source) in request.reference_images.iter().flatten().enumerate() {
            let trimmed = source.trim();
            if trimmed.is_empty() {
                continue;
            }
            let path = Self::materialize_one(trimmed, temp_dir, "image", index, stamp).await?;
            let preferred = asset_names
                .get(index)
                .map(|item| item.trim())
                .filter(|item| !item.is_empty());
            let key = Self::ensure_media_node(
                project_uuid,
                &mut existing_nodes,
                &mut cache,
                preferred,
                format!("huayi-{}-img-{}", stamp, index),
                &path,
                "image",
            )
            .await?;
            left_keys.push(key);
        }
        for (index, source) in request.reference_videos.iter().flatten().enumerate() {
            let trimmed = source.trim();
            if trimmed.is_empty() {
                continue;
            }
            let path = Self::materialize_one(trimmed, temp_dir, "video", index, stamp).await?;
            let key = Self::ensure_media_node(
                project_uuid,
                &mut existing_nodes,
                &mut cache,
                None,
                format!("huayi-{}-vid-{}", stamp, index),
                &path,
                "video",
            )
            .await?;
            left_keys.push(key);
        }
        for (index, source) in request.reference_audios.iter().flatten().enumerate() {
            let trimmed = source.trim();
            if trimmed.is_empty() {
                continue;
            }
            let path = Self::materialize_one(trimmed, temp_dir, "audio", index, stamp).await?;
            let preferred = audio_names
                .get(index)
                .map(|item| item.trim())
                .filter(|item| !item.is_empty());
            let key = Self::ensure_media_node(
                project_uuid,
                &mut existing_nodes,
                &mut cache,
                preferred,
                format!("huayi-{}-aud-{}", stamp, index),
                &path,
                "audio",
            )
            .await?;
            left_keys.push(key);
        }

        Self::write_asset_cache(&cache);
        Ok(left_keys)
    }

    /// 删除一个节点（素材内容变化后重建同名节点用）。失败不算致命：上传会给出真实原因。
    async fn delete_node(project_uuid: &str, node_key: &str) -> bool {
        let args = vec![
            "node".to_string(),
            "delete".to_string(),
            node_key.to_string(),
            "-p".to_string(),
            project_uuid.to_string(),
        ];
        match Self::run_cli(&args, 60).await {
            Ok(output) => output.is_success(),
            Err(error) => {
                info!("[LibTV] 删除素材节点失败（继续尝试上传）: {}", error);
                false
            }
        }
    }

    /// 素材内容指纹缓存：`项目 -> 素材名 -> {hash, nodeKey}`。
    /// 存在意义是识别「同名但图换了」，避免 LibTV 继续拿旧素材出片。
    fn asset_cache_path() -> Option<PathBuf> {
        Self::project_cache_path().map(|path| path.with_file_name("libtv-assets.json"))
    }

    fn read_asset_cache() -> Value {
        let value = Self::asset_cache_path()
            .and_then(|path| std::fs::read_to_string(path).ok())
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .unwrap_or_else(|| json!({}));
        if value.is_object() {
            value
        } else {
            json!({})
        }
    }

    fn write_asset_cache(cache: &Value) {
        let Some(path) = Self::asset_cache_path() else {
            return;
        };
        if let Some(parent) = path.parent() {
            if let Err(error) = std::fs::create_dir_all(parent) {
                info!("[LibTV] 创建素材缓存目录失败: {}", error);
                return;
            }
        }
        match serde_json::to_string(cache) {
            Ok(text) => {
                if let Err(error) = std::fs::write(path, text) {
                    info!("[LibTV] 写素材缓存失败: {}", error);
                }
            }
            Err(error) => info!("[LibTV] 序列化素材缓存失败: {}", error),
        }
    }

    // ---------------------------------------------------------------- 模式判定

    /// 决定 modeType。规则来自实测：有媒体入边必须显式指定，否则 CLI 会拒绝。
    ///
    /// 不同模型的 `modeType.items` 不一样（有的只支持单图、有的支持混合参考），
    /// 所以这里先按前端选的生成模式 + 素材数量得出首选，再用模型自己声明的
    /// `libtv_mode_types` 校正——声明里没有的绝不发过去，否则 CLI 校验直接失败。
    fn resolve_mode_type(request: &GenerateRequest) -> Option<String> {
        let images = count_items(request.reference_images.as_ref());
        let videos = count_items(request.reference_videos.as_ref());
        let audios = count_items(request.reference_audios.as_ref());
        let mode = string_extra(request, "video_generation_mode")
            .or_else(|| string_extra(request, "generation_mode"))
            .unwrap_or_default()
            .to_ascii_lowercase();

        let wants_frames = matches!(
            mode.as_str(),
            "first_last_frame" | "frames2video" | "first_frame_last_frame"
        );
        let wants_universal = matches!(
            mode.as_str(),
            "universal_reference" | "reference" | "image_reference" | "multimodal2video"
        );

        let no_media = images == 0 && videos == 0 && audios == 0;

        let preferred: Option<&str> = if no_media {
            // 纯文生不传 modeType，CLI 自己填 text2video。
            None
        } else if videos > 0 || audios > 0 {
            Some("mixed2video")
        } else if images == 2 && wants_frames {
            Some("frames2video")
        } else if images == 1 && !wants_universal {
            Some("image2video")
        } else if images >= 2 {
            Some("mixed2video")
        } else {
            Some("image2video")
        };

        let supported = string_list_extra(request, "libtv_mode_types");
        let Some(supported) = supported else {
            return preferred.map(str::to_string);
        };
        if supported.is_empty() {
            return preferred.map(str::to_string);
        }

        if let Some(candidate) = preferred {
            if supported.iter().any(|item| item == candidate) {
                return Some(candidate.to_string());
            }
        }

        // 首选不被该模型支持，按素材形态退到它确实支持的模式。
        let mut fallbacks: Vec<&str> = Vec::new();
        if no_media {
            fallbacks.push("text2video");
        } else if videos > 0 || audios > 0 {
            fallbacks.extend(["mixed2video", "image2video", "singleImage2video"]);
        } else if images == 2 && wants_frames {
            fallbacks.extend(["frames2video", "image2video", "singleImage2video"]);
        } else if images >= 1 {
            fallbacks.extend(["image2video", "singleImage2video", "mixed2video"]);
        }

        for fallback in fallbacks {
            if supported.iter().any(|item| item == fallback) {
                info!("[LibTV] modeType 回退: {} -> {}", mode, fallback);
                return Some(fallback.to_string());
            }
        }

        // 一个都不匹配时宁可不传，让 CLI 给明确报错，也不要发非法值。
        info!("[LibTV] 模型支持的 modeType 与素材形态不匹配: {:?}", supported);
        None
    }

    /// 分辨率直接透传。各模型 schema 的枚举值大小写、档位都不一样
    /// （720p / 720P / std / pro / auto / 768P / 2K），任何"纠正"都会导致 CLI 校验失败。
    fn resolve_resolution(request: &GenerateRequest) -> String {
        // 节点自带的分辨率下拉（`resolution`）最权威：它是用户当场的实际选择，
        // 每次提交都会带上。`video_resolution` 只是老模型定义留下的默认值，
        // 放前面会让用户在节点上改的档位失效，所以放在后面兜底。
        let raw = string_extra(request, "resolution")
            .or_else(|| string_extra(request, "video_resolution"))
            .or_else(|| {
                let size = request.size.trim();
                if size.is_empty() {
                    None
                } else {
                    Some(size.to_string())
                }
            });
        raw.unwrap_or_else(|| "720p".to_string())
    }

    /// 比例原样透传——值来自各模型自己的 schema 枚举（adaptive / auto / 16:9 …），
    /// 按"常识"改名会让只接受 auto 的模型校验失败。
    fn resolve_ratio(request: &GenerateRequest) -> String {
        let raw = request.aspect_ratio.trim();
        if raw.is_empty() {
            "16:9".to_string()
        } else {
            raw.to_string()
        }
    }

    /// 时长按前端选择透传，只做防离谱值的边界保护（真实范围由各模型 schema 约束）。
    fn resolve_duration(request: &GenerateRequest) -> i64 {
        let value = number_extra(request, "duration")
            .or_else(|| number_extra(request, "video_duration"))
            .unwrap_or(5.0);
        value.round().clamp(1.0, 60.0) as i64
    }

    fn resolve_enable_sound(request: &GenerateRequest) -> String {
        if let Some(value) = request
            .extra_params
            .as_ref()
            .and_then(|params| params.get("enableSound").or_else(|| params.get("enable_sound")))
        {
            let on = match value {
                Value::Bool(flag) => *flag,
                Value::String(text) => {
                    matches!(text.to_ascii_lowercase().as_str(), "on" | "true" | "1")
                }
                Value::Number(number) => number.as_i64().unwrap_or(0) != 0,
                _ => false,
            };
            return if on { "on" } else { "off" }.to_string();
        }
        "off".to_string()
    }

    // ---------------------------------------------------------------- 提交

    async fn submit_libtv_task(
        &self,
        request: &GenerateRequest,
    ) -> Result<ProviderTaskSubmission, AIError> {
        let project_uuid = Self::resolve_project_uuid().await?;
        let stamp = short_stamp();
        let temp_dir = env::temp_dir().join("huayi-libtv").join(&stamp);
        tokio::fs::create_dir_all(&temp_dir).await.map_err(AIError::Io)?;

        // 素材统一走 ensure_assets：素材名用画布原名（@名称 靠它解析）、内容一致就复用、
        // 内容变了就删旧节点重传，并发的多条分镜也不会互相撞重名。
        let left_keys = Self::ensure_assets(&project_uuid, request, &temp_dir, &stamp).await?;

        let video_node_name = format!("huayi-{}-video", stamp);
        let mut args: Vec<String> = vec![
            "node".to_string(),
            "create".to_string(),
            video_node_name.clone(),
            "-t".to_string(),
            "video".to_string(),
            "-p".to_string(),
            project_uuid.clone(),
        ];

        let prompt = request.prompt.trim();
        if !prompt.is_empty() {
            args.push("--prompt".to_string());
            args.push(prompt.to_string());
        }

        args.push("-s".to_string());
        args.push(format!("model={}", Self::model_name(request)));

        if let Some(mode_type) = Self::resolve_mode_type(request) {
            args.push("-s".to_string());
            args.push(format!("modeType={}", mode_type));
        }

        // 各模型 schema 支持的设置字段不一样，CLI 对未知字段是硬报错
        // （实测 MAGI-2 传 enableSound 会直接 `params 顶层不允许设置未知字段`）。
        // 所以只发模型声明支持的那些，白名单来自模型定义的 libtv_param_keys。
        let supported = string_list_extra(request, "libtv_param_keys");

        if key_supported(&supported, "ratio", "ratio_auto") {
            args.push("-s".to_string());
            args.push(format!("ratio={}", Self::resolve_ratio(request)));
        }
        if key_supported(&supported, "resolution", "resolution_auto") {
            args.push("-s".to_string());
            args.push(format!("resolution={}", Self::resolve_resolution(request)));
        }
        if key_supported(&supported, "duration", "duration_auto") {
            args.push("-s".to_string());
            args.push(format!("duration={}", Self::resolve_duration(request)));
        }
        if key_supported(&supported, "enableSound", "enableSound") {
            args.push("-s".to_string());
            args.push(format!("enableSound={}", Self::resolve_enable_sound(request)));
        }

        for key in &left_keys {
            args.push("--left".to_string());
            args.push(key.clone());
        }

        info!("[LibTV] create video node: {}", video_node_name);
        let output = Self::run_cli(&args, CLI_TIMEOUT_SECS).await?;
        let combined = output.combined();
        if !output.is_success() {
            let _ = tokio::fs::remove_dir_all(&temp_dir).await;
            return Err(AIError::Provider(format!(
                "在 LibTV 上建视频节点失败：{}\n提示：若报「已连接媒体输入」，说明素材与模式不匹配；\
                 若担心重复扣费，请先到 LibTV 画布确认是否已有同名节点 {}",
                compact(&combined, 800),
                video_node_name
            )));
        }

        let value = parse_json_output(&combined).ok_or_else(|| {
            AIError::Provider(format!(
                "建视频节点返回无法解析：{}",
                compact(&combined, 800)
            ))
        })?;

        // 实测：带 --run 时返回 newNodeKey，不带 --run 时返回 nodeKey，两者要都认。
        let node_key = value
            .get("newNodeKey")
            .and_then(Value::as_str)
            .or_else(|| value.get("nodeKey").and_then(Value::as_str))
            .map(str::trim)
            .filter(|item| !item.is_empty())
            .ok_or_else(|| {
                AIError::Provider(format!(
                    "建视频节点返回里没有 newNodeKey/nodeKey：{}",
                    compact(&combined, 800)
                ))
            })?
            .to_string();

        let _ = tokio::fs::remove_dir_all(&temp_dir).await;

        // 触发运行放后台：--run 会阻塞到出片结束，不能挡在提交路径上。
        Self::trigger_run_in_background(&project_uuid, &node_key);

        // 触发不能是「发出去就不管」：之前就出现过进程起了、服务端 taskInfo 却一直是 null
        // 的静默失败，界面只能干等 20 分钟后报超时。这里确认服务端真的开始跑了；
        // 只有「明确查到节点却没有任务状态」才重试触发（查不到状态时不猜，免得重复扣费），
        // 重试后仍未启动就立刻报明确错误，并让用户去 LibTV 手动点。
        match Self::wait_run_start(&project_uuid, &node_key, RUN_START_CONFIRM_SECS).await {
            RunStart::Started | RunStart::Unknown => {}
            // 后台 --run 已经明确失败（会员限制 / 参数被拒…）：立刻把原因报出来，不重试也不扣费。
            RunStart::Failed(reason) => {
                return Err(AIError::Provider(reason));
            }
            RunStart::NotStarted => {
                info!("[LibTV] 首次触发未生效，重试一次: {}", node_key);
                Self::trigger_run_in_background(&project_uuid, &node_key);
                match Self::wait_run_start(&project_uuid, &node_key, RUN_START_CONFIRM_SECS).await {
                    RunStart::Failed(reason) => return Err(AIError::Provider(reason)),
                    RunStart::NotStarted => {
                        return Err(AIError::Provider(format!(
                            "LibTV 节点已建好（{}），但生成没有启动：两次触发服务端都没有开始跑。\n\
                             请到 LibTV 画布打开该项目，手动点一次这个节点的生成；素材和节点都已在项目里，\
                             手动点不会重复上传。不要在这里反复重试，以免重复扣积分。",
                            node_key
                        )));
                    }
                    _ => {}
                }
            }
        }

        Ok(ProviderTaskSubmission::Queued(ProviderTaskHandle {
            task_id: node_key.clone(),
            metadata: Some(json!({
                "provider": "libtv",
                "projectUuid": project_uuid,
                "nodeKey": node_key,
                "nodeName": video_node_name,
                "startedAtMs": now_ms(),
            })),
        }))
    }

    /// 后台拉起 `node <key> --run`，不等待、不读输出。
    /// 后台触发运行。
    ///
    /// 原来用 `std::process::Command::spawn()` 且 stdout/stderr 全丢弃，结果在应用里
    /// 进程起来了却什么都没发生（节点 taskInfo 一直是 null），而同样的命令在 shell 里
    /// 把输出丢到 /dev/null 却能 57 秒正常跑完。所以改成走应用里已验证可用的 tokio
    /// 子进程通道（与 create/查询同一条路），并把输出写进日志，失败能看到原因。
    fn trigger_run_in_background(project_uuid: &str, node_key: &str) {
        let project = project_uuid.to_string();
        let key = node_key.to_string();
        tauri::async_runtime::spawn(async move {
            let args = vec![
                "node".to_string(),
                key.clone(),
                "-p".to_string(),
                project,
                "--run".to_string(),
            ];
            info!("[LibTV] 开始运行节点: {}", key);
            match LibtvProvider::run_cli(&args, 1800).await {
                Ok(output) => {
                    let combined = output.combined();
                    info!(
                        "[LibTV] 运行结束 code={:?}: {}",
                        output.code,
                        compact(&combined, 600)
                    );
                    if output.is_success() {
                        let _ = take_run_failure(&key);
                    } else {
                        record_run_failure(&key, friendly_run_failure(&combined));
                    }
                }
                Err(error) => info!("[LibTV] 运行失败: {}", error),
            }
        });
    }

    // ---------------------------------------------------------------- 轮询

    /// 观察一个节点的运行状态。
    /// `Some(true)` 已开始、`Some(false)` 明确查到节点但没有任何任务状态（=没启动）、
    /// `None` 这次查询没拿到可用结果（CLI 报错/解析失败）——这种情况不能据此重触发，
    /// 否则可能对一条其实正在跑的任务重复发起，白白扣积分。
    async fn probe_run_state(project_uuid: &str, node_key: &str) -> Option<bool> {
        let args = vec![
            "node".to_string(),
            node_key.to_string(),
            "-p".to_string(),
            project_uuid.to_string(),
        ];
        let output = Self::run_cli(&args, 30).await.ok()?;
        let value = parse_json_output(&output.combined())?;
        let data = value.get("data")?;
        if first_non_empty_url(data.get("url")).is_some() {
            return Some(true);
        }
        let status = data
            .get("taskInfo")
            .and_then(|info| info.get("status"))
            .and_then(Value::as_i64);
        Some(status.is_some())
    }

    /// 等运行生效，最多 `wait_secs` 秒。
    async fn wait_run_start(project_uuid: &str, node_key: &str, wait_secs: u64) -> RunStart {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(wait_secs);
        let mut confirmed_queries = 0usize;
        loop {
            match Self::probe_run_state(project_uuid, node_key).await {
                Some(true) => return RunStart::Started,
                Some(false) => {
                    confirmed_queries += 1;
                    // 后台 `--run` 已经明确报错了（会员限制等），别让它干等到超时。
                    if let Some(reason) = take_run_failure(node_key) {
                        return RunStart::Failed(reason);
                    }
                }
                None => {}
            }
            if tokio::time::Instant::now() >= deadline {
                break;
            }
            tokio::time::sleep(Duration::from_secs(3)).await;
        }
        if confirmed_queries > 0 {
            RunStart::NotStarted
        } else {
            RunStart::Unknown
        }
    }

    async fn poll_libtv_task(
        &self,
        handle: ProviderTaskHandle,
    ) -> Result<ProviderTaskPollResult, AIError> {
        let metadata = handle.metadata.clone().unwrap_or(Value::Null);
        let project_uuid = metadata
            .get("projectUuid")
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| {
                AIError::Provider("LibTV 任务句柄缺少 projectUuid，无法查询进度".to_string())
            })?;
        let started_at_ms = metadata
            .get("startedAtMs")
            .and_then(Value::as_u64)
            .unwrap_or_else(|| now_ms().min(u64::MAX as u128) as u64);

        if now_ms().saturating_sub(started_at_ms as u128) > POLL_TIMEOUT_MS {
            return Ok(ProviderTaskPollResult::Failed(
                "LibTV 生成超时（超过 20 分钟没有拿到结果）。请到 LibTV 画布查看该节点是否仍在生成，\
                 不要直接重试，以免重复扣积分。"
                    .to_string(),
            ));
        }

        let args = vec![
            "node".to_string(),
            handle.task_id.clone(),
            "-p".to_string(),
            project_uuid,
        ];
        let output = Self::run_cli(&args, 60).await?;
        let combined = output.combined();

        let Some(value) = parse_json_output(&combined) else {
            // 节点刚创建、CLI 侧还没同步到时会查不到，继续等。
            if combined.contains("不存在") || combined.contains("not found") {
                return Ok(ProviderTaskPollResult::Running);
            }
            if !output.is_success() {
                return Ok(ProviderTaskPollResult::Running);
            }
            return Ok(ProviderTaskPollResult::Running);
        };

        let data = value.get("data").cloned().unwrap_or(Value::Null);
        let task_info = data.get("taskInfo").cloned().unwrap_or(Value::Null);
        let status = task_info.get("status").and_then(Value::as_i64);

        // 先看结果：url 有值就是出片了，不必依赖 status。
        if let Some(url) = first_non_empty_url(data.get("url")) {
            return Ok(ProviderTaskPollResult::Succeeded(url));
        }

        match status {
            Some(STATUS_FAILED) => {
                let reason = task_info
                    .get("failedReason")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|item| !item.is_empty())
                    .unwrap_or("LibTV 未返回失败原因")
                    .to_string();
                Ok(ProviderTaskPollResult::Failed(format!(
                    "LibTV 生成失败：{}",
                    reason
                )))
            }
            Some(STATUS_SUCCEEDED) => {
                // 状态已成功但 url 还没写回来，再等一轮。
                Ok(ProviderTaskPollResult::Running)
            }
            _ => {
                // taskInfo 一直是空的：不是「慢」，是根本没跑起来，早报比干等好。
                if status.is_none()
                    && now_ms().saturating_sub(started_at_ms as u128) > RUN_NEVER_STARTED_MS
                {
                    return Ok(ProviderTaskPollResult::Failed(format!(
                        "LibTV 生成没有启动：节点 {} 超过 {} 秒仍然没有任何任务状态。\n\
                         请到 LibTV 画布手动点一次该节点的生成；素材与节点都在项目里，不需要重新提交。",
                        handle.task_id,
                        RUN_NEVER_STARTED_MS / 1000
                    )));
                }
                Ok(ProviderTaskPollResult::Running)
            }
        }
    }
}

#[async_trait::async_trait]
impl AIProvider for LibtvProvider {
    fn name(&self) -> &str {
        "libtv"
    }

    fn supports_model(&self, model: &str) -> bool {
        model.starts_with("libtv/")
    }

    fn list_models(&self) -> Vec<String> {
        SUPPORTED_MODELS.iter().map(|item| item.to_string()).collect()
    }

    fn supports_task_resume(&self) -> bool {
        true
    }

    /// LibTV 用本机 CLI 的登录态，没有 API Key。前端统一会调一次 set_api_key
    /// （拿占位值 cli-auth），这里按 no-op 放行，否则整条生成链路会在这里断掉。
    async fn set_api_key(&self, _api_key: String) -> Result<(), AIError> {
        Ok(())
    }

    async fn submit_task(
        &self,
        request: GenerateRequest,
    ) -> Result<ProviderTaskSubmission, AIError> {
        self.submit_libtv_task(&request).await
    }

    async fn poll_task(
        &self,
        handle: ProviderTaskHandle,
    ) -> Result<ProviderTaskPollResult, AIError> {
        self.poll_libtv_task(handle).await
    }

    async fn generate(&self, request: GenerateRequest) -> Result<String, AIError> {
        let handle = match self.submit_task(request).await? {
            ProviderTaskSubmission::Succeeded(result) => return Ok(result),
            ProviderTaskSubmission::Queued(handle) => handle,
        };
        loop {
            match self.poll_task(handle.clone()).await? {
                ProviderTaskPollResult::Running => {
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
                ProviderTaskPollResult::Succeeded(result) => return Ok(result),
                ProviderTaskPollResult::Failed(message) => {
                    return Err(AIError::TaskFailed(message))
                }
            }
        }
    }
}

// ---------------------------------------------------------------- 工具函数

fn find_on_path(name: &str) -> Option<PathBuf> {
    let path_var = env::var_os("PATH")?;
    env::split_paths(&path_var)
        .map(|dir| dir.join(name))
        .find(|candidate| candidate.is_file())
}

/// 素材内容指纹：用来判断「同名素材还是不是原来那张图」。
/// 只做本地比对，不上传、不花钱；读不到文件时返回 0（后续会按「内容变了」处理）。
fn asset_fingerprint(path: &Path) -> u64 {
    use std::hash::{Hash, Hasher};
    let Ok(bytes) = std::fs::read(path) else {
        return 0;
    };
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    bytes.hash(&mut hasher);
    hasher.finish()
}

fn store_asset_fingerprint(
    cache: &mut Value,
    project_uuid: &str,
    name: &str,
    hash: &str,
    node_key: &str,
) {
    if !cache.is_object() {
        *cache = json!({});
    }
    let Some(root) = cache.as_object_mut() else {
        return;
    };
    let entry = root
        .entry(project_uuid.to_string())
        .or_insert_with(|| json!({}));
    if !entry.is_object() {
        *entry = json!({});
    }
    if let Some(map) = entry.as_object_mut() {
        map.insert(
            name.to_string(),
            json!({ "hash": hash, "nodeKey": node_key }),
        );
    }
}

/// 把 `--run` 的报错翻成人能看懂的原因。LibTV 的部分错误码很隐晦，
/// 例如 `{ code: 1200000162, msg: 'vip专属模型-会员' }` 实际是「会员专属模型」。
fn friendly_run_failure(raw: &str) -> String {
    let text = compact(raw, 500);
    if raw.contains("1200000162") || raw.contains("vip专属模型") || raw.contains("会员专属") {
        return format!(
            "LibTV 拒绝生成：这个模型是会员（VIP）专属，当前账号不可用。\n\
             换一个非 VIP 模型（如 Seedance 2.5 Flash / Kling 3.0 Turbo），或在 LibTV 升级会员后再试。\n\
             原始返回：{text}"
        );
    }
    if raw.contains("积分") && (raw.contains("不足") || raw.contains("余额")) {
        return format!("LibTV 积分不足，无法发起生成。原始返回：{text}");
    }
    format!("LibTV 启动生成失败：{text}")
}

fn count_items(items: Option<&Vec<String>>) -> usize {
    items
        .map(|items| {
            items
                .iter()
                .filter(|item| !item.trim().is_empty())
                .count()
        })
        .unwrap_or(0)
}

fn string_extra(request: &GenerateRequest, key: &str) -> Option<String> {
    request
        .extra_params
        .as_ref()
        .and_then(|params| params.get(key))
        .and_then(|value| match value {
            Value::String(text) => Some(text.trim().to_string()).filter(|item| !item.is_empty()),
            Value::Number(number) => Some(number.to_string()),
            Value::Bool(flag) => Some(flag.to_string()),
            _ => None,
        })
}

/// 该参数是否允许发给这个模型。白名单缺失时按"允许"处理（老调用方/测试不传它）。
fn key_supported(supported: &Option<Vec<String>>, key: &str, alias: &str) -> bool {
    match supported {
        None => true,
        Some(list) => list.iter().any(|item| item == key || item == alias),
    }
}

fn string_list_extra(request: &GenerateRequest, key: &str) -> Option<Vec<String>> {
    let value = request.extra_params.as_ref()?.get(key)?;
    let array = value.as_array()?;
    let items: Vec<String> = array
        .iter()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(ToString::to_string)
        .collect();
    if items.is_empty() {
        None
    } else {
        Some(items)
    }
}

fn number_extra(request: &GenerateRequest, key: &str) -> Option<f64> {
    let value = request.extra_params.as_ref()?.get(key)?;
    match value {
        Value::Number(number) => number.as_f64(),
        Value::String(text) => text.trim().parse::<f64>().ok(),
        _ => None,
    }
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
}

/// 任务短标识：毫秒时间戳，用于节点命名（同一次任务内素材同名会冲突，所以带它）。
fn short_stamp() -> String {
    let millis = now_ms();
    let suffix = millis % 100_000;
    format!("{}{:05}", millis, suffix)
}

fn first_non_empty_url(value: Option<&Value>) -> Option<String> {
    let array = value?.as_array()?;
    array
        .iter()
        .filter_map(Value::as_str)
        .map(str::trim)
        .find(|item| !item.is_empty())
        .map(ToString::to_string)
}

/// CLI 输出偶尔会夹日志行（如 `[run] task=... progress=...`），这里从文本里抠出 JSON 对象。
fn parse_json_output(text: &str) -> Option<Value> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
        return Some(value);
    }

    // 取最后一个完整的 JSON 对象：--run 的输出会把结论 JSON 放在末尾。
    let bytes = trimmed.as_bytes();
    let mut candidates: Vec<usize> = Vec::new();
    for (index, byte) in bytes.iter().enumerate() {
        if *byte == b'{' {
            candidates.push(index);
        }
    }
    for start in candidates.into_iter().rev() {
        let mut depth = 0i32;
        let mut in_string = false;
        let mut escaped = false;
        for (offset, byte) in trimmed[start..].bytes().enumerate() {
            if in_string {
                if escaped {
                    escaped = false;
                } else if byte == b'\\' {
                    escaped = true;
                } else if byte == b'"' {
                    in_string = false;
                }
                continue;
            }
            match byte {
                b'"' => in_string = true,
                b'{' => depth += 1,
                b'}' => {
                    depth -= 1;
                    if depth == 0 {
                        let end = start + offset + 1;
                        if let Ok(value) = serde_json::from_str::<Value>(&trimmed[start..end]) {
                            return Some(value);
                        }
                        break;
                    }
                }
                _ => {}
            }
        }
    }
    None
}

fn compact(text: &str, limit: usize) -> String {
    let normalized = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.chars().count() <= limit {
        normalized
    } else {
        let truncated: String = normalized.chars().take(limit).collect();
        format!("{}…", truncated)
    }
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

async fn write_data_url(
    data_url: &str,
    temp_dir: &Path,
    media_type: &str,
    index: usize,
    prefix: &str,
) -> Result<PathBuf, AIError> {
    let (meta, payload) = data_url
        .split_once(',')
        .ok_or_else(|| AIError::InvalidRequest("LibTV 输入素材 data URL 格式无效。".to_string()))?;
    let mime = meta
        .strip_prefix("data:")
        .and_then(|value| value.split(';').next())
        .unwrap_or("application/octet-stream");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|error| {
            AIError::InvalidRequest(format!("LibTV 输入素材 base64 解码失败：{}", error))
        })?;
    let path = temp_dir.join(format!(
        "src-{}-{}-{}.{}",
        prefix,
        media_type,
        index,
        media_extension(media_type, mime)
    ));
    tokio::fs::write(&path, bytes).await.map_err(AIError::Io)?;
    Ok(path)
}

async fn download_media(
    url: &str,
    temp_dir: &Path,
    media_type: &str,
    index: usize,
    prefix: &str,
) -> Result<PathBuf, AIError> {
    // 用项目统一的客户端：跟随系统代理，避免个别网络环境下直连失败。
    let client = crate::ai::build_http_client();
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| AIError::Provider(format!("下载 LibTV 输入素材失败：{}", error)))?;
    if !response.status().is_success() {
        return Err(AIError::Provider(format!(
            "下载 LibTV 输入素材失败：HTTP {}",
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
        "src-{}-{}-{}.{}",
        prefix,
        media_type,
        index,
        media_extension(media_type, &mime)
    ));
    tokio::fs::write(&path, bytes).await.map_err(AIError::Io)?;
    Ok(path)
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
        "audio/mp4" | "audio/aac" => "m4a",
        _ => match media_type {
            "video" => "mp4",
            "audio" => "mp3",
            _ => "png",
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_json_output_skips_leading_log_lines() {
        let text = "[run] task=123 status=2 progress=100%\n{\"nodeKey\":\"abc\",\"status\":2}";
        let value = parse_json_output(text).expect("should parse trailing json");
        assert_eq!(value.get("nodeKey").and_then(Value::as_str), Some("abc"));
    }

    #[test]
    fn first_non_empty_url_ignores_blank_entries() {
        let value = json!(["", "https://example.com/a.mp4"]);
        assert_eq!(
            first_non_empty_url(Some(&value)),
            Some("https://example.com/a.mp4".to_string())
        );
    }

    #[test]
    fn mode_type_prefers_mixed_when_multi_image() {
        let request = GenerateRequest {
            prompt: "test".to_string(),
            model: "libtv/seedance-2-5-flash".to_string(),
            size: String::new(),
            aspect_ratio: "16:9".to_string(),
            reference_images: Some(vec!["a".to_string(), "b".to_string(), "c".to_string()]),
            reference_videos: None,
            reference_audios: None,
            extra_params: None,
        };
        assert_eq!(LibtvProvider::resolve_mode_type(&request).as_deref(), Some("mixed2video"));
    }

    #[test]
    fn mode_type_is_none_for_pure_text() {
        let request = GenerateRequest {
            prompt: "test".to_string(),
            model: "libtv/seedance-2-5-flash".to_string(),
            size: String::new(),
            aspect_ratio: "16:9".to_string(),
            reference_images: None,
            reference_videos: None,
            reference_audios: None,
            extra_params: None,
        };
        assert_eq!(LibtvProvider::resolve_mode_type(&request), None);
    }

    #[test]
    fn resolution_passes_through_model_schema_value() {
        let mut request = GenerateRequest {
            prompt: "test".to_string(),
            model: "libtv/seedance-2-5-flash".to_string(),
            size: String::new(),
            aspect_ratio: "16:9".to_string(),
            reference_images: None,
            reference_videos: None,
            reference_audios: None,
            extra_params: None,
        };
        let mut params = std::collections::HashMap::new();
        params.insert(
            "video_resolution".to_string(),
            Value::String("1080p".to_string()),
        );
        request.extra_params = Some(params);
        assert_eq!(LibtvProvider::resolve_resolution(&request), "1080p");
    }

    #[test]
    fn node_resolution_beats_stale_model_default() {
        // 节点下拉的 `resolution` 是用户当场选择，`video_resolution` 只是老默认值：
        // 两者同时存在时必须以前者为准，否则在节点上改档位不生效。
        let mut request = GenerateRequest {
            prompt: "test".to_string(),
            model: "libtv/happywan".to_string(),
            size: String::new(),
            aspect_ratio: "16:9".to_string(),
            reference_images: None,
            reference_videos: None,
            reference_audios: None,
            extra_params: None,
        };
        let mut params = std::collections::HashMap::new();
        params.insert(
            "video_resolution".to_string(),
            Value::String("1080P".to_string()),
        );
        params.insert(
            "resolution".to_string(),
            Value::String("720P".to_string()),
        );
        request.extra_params = Some(params);
        assert_eq!(LibtvProvider::resolve_resolution(&request), "720P");
    }

    #[test]
    fn vip_model_error_is_translated_to_actionable_message() {
        // 实测原文（08:33 那次）：code 1200000162 / msg 'vip专属模型-会员'
        let raw = "API Request Error: { code: 1200000162, data: null, msg: 'vip专属模型-会员', \
                   trace_id: 'c0e763c3', time: '388ms' } 创建生成任务失败 [1200000162]: vip专属模型-会员";
        let message = friendly_run_failure(raw);
        assert!(message.contains("会员"), "应说明是会员专属模型，实际：{message}");
        assert!(
            message.contains("Seedance 2.5 Flash"),
            "应给出可用的替代模型，实际：{message}"
        );
        // 普通报错原样带上，不要被吞掉
        let other = friendly_run_failure("some unexpected cli error");
        assert!(other.contains("some unexpected cli error"), "实际：{other}");
    }

    #[test]
    fn model_id_maps_to_libtv_model_name() {
        // `-s model=` 只认 modelName，这条保证 id 与名字的映射不会漂。
        let request = GenerateRequest {
            prompt: "test".to_string(),
            model: "libtv/seedance-2-5-flash".to_string(),
            size: String::new(),
            aspect_ratio: "16:9".to_string(),
            reference_images: None,
            reference_videos: None,
            reference_audios: None,
            extra_params: None,
        };
        assert_eq!(LibtvProvider::model_name(&request), "Seedance 2.5 Flash");
    }

    /// 素材节点命名联调（不触发生成、不消耗积分，只会上传素材）：
    /// 验证三件事：①节点用画布原名 ②内容没变就复用 ③同名但图换了要删旧节点重传。
    /// 后两条是「导进去的素材不对」的根因，必须实测。
    /// `cargo test --lib libtv_asset_name -- --ignored --nocapture`
    #[tokio::test]
    #[ignore = "会真实上传素材到 LibTV（不生成，不扣积分）"]
    async fn libtv_asset_name_is_preserved_and_reused() {
        let project = LibtvProvider::resolve_project_uuid()
            .await
            .expect("项目 uuid");
        let mut existing = LibtvProvider::list_project_nodes(&project).await;
        let mut cache = LibtvProvider::read_asset_cache();
        // 两个内容不同的合法图片：同内容复用、换图重传
        let first = PathBuf::from(
            r"C:\Users\JH\Desktop\New project 4\Huayi-Canvas-main\baolatu-logo.png",
        );
        let second = PathBuf::from(
            r"C:\Users\JH\Desktop\New project 4\Huayi-Canvas-main\src-tauri\icons\128x128.png",
        );
        assert!(first.is_file() && second.is_file(), "测试图片缺失");
        let name = format!("素材名测试-{}", short_stamp());

        let key_first = LibtvProvider::ensure_media_node(
            &project,
            &mut existing,
            &mut cache,
            Some(&name),
            "fallback-name".to_string(),
            &first,
            "image",
        )
        .await
        .expect("首次上传");
        assert!(!key_first.is_empty());

        let after = LibtvProvider::list_project_nodes(&project).await;
        assert!(
            after.contains_key(&name),
            "LibTV 节点名应保留画布原名，实际节点：{:?}",
            after.keys().collect::<Vec<_>>()
        );

        let key_same = LibtvProvider::ensure_media_node(
            &project,
            &mut existing,
            &mut cache,
            Some(&name),
            "fallback-name".to_string(),
            &first,
            "image",
        )
        .await
        .expect("同内容应复用");
        assert_eq!(key_first, key_same, "内容没变应复用同一节点，而不是重复上传");

        let key_changed = LibtvProvider::ensure_media_node(
            &project,
            &mut existing,
            &mut cache,
            Some(&name),
            "fallback-name".to_string(),
            &second,
            "image",
        )
        .await
        .expect("换图后应删旧节点并重传");
        assert_ne!(key_first, key_changed, "同名但内容变了必须重传，否则出片会用旧素材");

        let after_change = LibtvProvider::list_project_nodes(&project).await;
        let same_name_nodes = after_change
            .iter()
            .filter(|(key, _)| key.as_str() == name.as_str())
            .count();
        assert_eq!(same_name_nodes, 1, "同名节点应只剩一个（旧的已删）");

        println!(
            "LIBTV_ASSET_OK {} -> 复用={} 换图={}",
            name, key_same, key_changed
        );
    }

    /// 触发校验联调（不生成、不扣积分）：
    /// 建一个不带 `--run` 的节点，确认 `wait_run_start` 会判成「没启动」而不是「已启动」。
    /// 这条分支一旦判错就会静默失败或重复扣费，必须实测。
    /// `cargo test --lib libtv_run_state -- --ignored --nocapture`
    #[tokio::test]
    #[ignore = "会真实建一个测试节点（不生成，不扣积分）"]
    async fn libtv_run_state_detects_not_started() {
        let project = LibtvProvider::resolve_project_uuid()
            .await
            .expect("项目 uuid");
        let name = format!("probe-norun-{}", short_stamp());
        let args = vec![
            "node".to_string(),
            "create".to_string(),
            name.clone(),
            "-t".to_string(),
            "video".to_string(),
            "-p".to_string(),
            project.clone(),
            "--prompt".to_string(),
            "probe".to_string(),
            "-s".to_string(),
            "model=Seedance 2.5 Flash".to_string(),
            "-s".to_string(),
            "ratio=16:9".to_string(),
            "-s".to_string(),
            "resolution=480p".to_string(),
            "-s".to_string(),
            "duration=4".to_string(),
            "-s".to_string(),
            "enableSound=off".to_string(),
        ];
        let output = LibtvProvider::run_cli(&args, 90).await.expect("建节点");
        assert!(output.is_success(), "建节点失败：{}", output.combined());
        let value = parse_json_output(&output.combined()).expect("解析建节点返回");
        let key = value
            .get("nodeKey")
            .or_else(|| value.get("newNodeKey"))
            .and_then(Value::as_str)
            .expect("nodeKey")
            .to_string();

        let state = LibtvProvider::wait_run_start(&project, &key, 6).await;
        println!("LIBTV_RUN_STATE not-run -> {:?}", state);
        assert_eq!(state, RunStart::NotStarted, "没 --run 的节点必须判成未启动");

        let _ = LibtvProvider::delete_node(&project, &key).await;
    }

    /// 素材名链路联调（不生成、不扣积分）：验证请求里的 `libtv_asset_names`
    /// 真的被用来命名 LibTV 节点。分镜那条路以前完全没传这个名字，
    /// 结果节点叫 huayi-xxx-img-0、@素材名 全部落空，所以必须实测这一层。
    /// `cargo test --lib libtv_asset_names_from_request -- --ignored --nocapture`
    #[tokio::test]
    #[ignore = "会真实上传素材到 LibTV（不生成，不扣积分）"]
    async fn libtv_asset_names_from_request_are_applied() {
        let project = LibtvProvider::resolve_project_uuid()
            .await
            .expect("项目 uuid");
        let first = PathBuf::from(
            r"C:\Users\JH\Desktop\New project 4\Huayi-Canvas-main\baolatu-logo.png",
        );
        let second = PathBuf::from(
            r"C:\Users\JH\Desktop\New project 4\Huayi-Canvas-main\src-tauri\icons\128x128.png",
        );
        assert!(first.is_file() && second.is_file(), "测试图片缺失");

        let stamp = short_stamp();
        let name_a = format!("链路测试甲-{}", stamp);
        let name_b = format!("链路测试乙-{}", stamp);
        let mut params = std::collections::HashMap::new();
        params.insert(
            "libtv_asset_names".to_string(),
            json!([name_a.clone(), name_b.clone()]),
        );
        let request = GenerateRequest {
            prompt: "test".to_string(),
            model: "libtv/seedance-2-5-flash".to_string(),
            size: String::new(),
            aspect_ratio: "16:9".to_string(),
            reference_images: Some(vec![
                first.to_string_lossy().to_string(),
                second.to_string_lossy().to_string(),
            ]),
            reference_videos: None,
            reference_audios: None,
            extra_params: Some(params),
        };

        let temp_dir = env::temp_dir().join("huayi-libtv").join(&stamp);
        tokio::fs::create_dir_all(&temp_dir).await.expect("临时目录");
        let keys = LibtvProvider::ensure_assets(&project, &request, &temp_dir, &stamp)
            .await
            .expect("上传素材");
        assert_eq!(keys.len(), 2, "两张参考图应各传一个节点");

        let nodes = LibtvProvider::list_project_nodes(&project).await;
        assert!(
            nodes.contains_key(&name_a),
            "节点名应是画布原名 {name_a}，实际：{:?}",
            nodes.keys().collect::<Vec<_>>()
        );
        assert!(nodes.contains_key(&name_b), "节点名应是画布原名 {name_b}");

        for name in [&name_a, &name_b] {
            if let Some(key) = nodes.get(name) {
                let _ = LibtvProvider::delete_node(&project, key).await;
            }
        }
        let _ = tokio::fs::remove_dir_all(&temp_dir).await;
        println!("LIBTV_ASSET_NAME_LINK_OK {} / {}", name_a, name_b);
    }

    /// 端到端联调：真实调用 LibTV 生成一条最省参数的视频并等回 MP4 地址。
    ///
    /// 会消耗当前 LibTV 账号的积分，所以默认 ignore，只手动跑：
    /// `cargo test --lib libtv_e2e -- --ignored --nocapture`
    #[tokio::test]
    #[ignore = "会真实消耗 LibTV 积分，按需手动执行"]
    async fn libtv_e2e_generate_returns_url() {
        let provider = LibtvProvider::new();
        let mut params = std::collections::HashMap::new();
        params.insert(
            "video_resolution".to_string(),
            Value::String("480p".to_string()),
        );
        params.insert("duration".to_string(), json!(4));
        params.insert(
            "libtv_model_name".to_string(),
            Value::String("Seedance 2.5 Flash".to_string()),
        );
        let request = GenerateRequest {
            prompt: "一只橘猫在午后窗台上打哈欠，写实风格，自然光".to_string(),
            model: "libtv/star-video2.5-flash".to_string(),
            size: String::new(),
            aspect_ratio: "16:9".to_string(),
            reference_images: None,
            reference_videos: None,
            reference_audios: None,
            extra_params: Some(params),
        };
        match provider.generate(request).await {
            Ok(url) => println!("LIBTV_E2E_OK {}", url),
            Err(error) => panic!("LIBTV_E2E_FAIL {}", error),
        }
    }
}
