//! 本机 CLI 引擎接入层。
//!
//! WorkBuddy CLI 走 ACP（JSON-RPC over stdio），Codex 走 app-server 协议。
//! 只做纯文本：不启用任何工具，避免第三方模型误改项目文件。

use base64::Engine;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{mpsc, oneshot, Mutex};
use tokio::time::timeout;

const CHAT_TIMEOUT: Duration = Duration::from_secs(290);
const MODEL_TIMEOUT: Duration = Duration::from_secs(60);
const STATUS_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CliAuthMethodDto {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CliStatusDto {
    pub engine: String,
    pub installed: bool,
    pub cli_path: Option<String>,
    pub runtime_path: Option<String>,
    pub version: Option<String>,
    pub logged_in: bool,
    pub account_label: Option<String>,
    pub auth_methods: Vec<CliAuthMethodDto>,
    pub message: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CliModelDto {
    pub id: String,
    pub label: String,
    pub context_window: Option<u64>,
    pub max_output_tokens: Option<u64>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CliLoginDto {
    pub logged_in: bool,
    pub account_label: Option<String>,
    pub auth_url: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone)]
struct ResolvedCli {
    cli: PathBuf,
    runtime: PathBuf,
}

#[derive(Debug)]
enum RpcEvent {
    AuthUrl(String),
    Text(String),
}

#[derive(Debug)]
enum CodexEvent {
    Text(String),
    TurnCompleted { status: String, error: Option<String> },
    Error(String),
}

type PendingMap = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

struct RpcClient {
    child: Child,
    stdin: Arc<Mutex<ChildStdin>>,
    pending: PendingMap,
    next_id: u64,
}

impl Drop for RpcClient {
    fn drop(&mut self) {
        let _ = self.child.start_kill();
    }
}

impl RpcClient {
    async fn notify(&mut self, method: &str, params: Value) -> Result<(), String> {
        let payload = serde_json::to_vec(&json!({ "method": method, "params": params }))
            .map_err(|error| format!("通知序列化失败：{error}"))?;
        let mut stdin = self.stdin.lock().await;
        stdin
            .write_all(&payload)
            .await
            .map_err(|error| format!("CLI 写入失败：{error}"))?;
        stdin
            .write_all(b"\n")
            .await
            .map_err(|error| format!("CLI 写入失败：{error}"))?;
        let _ = stdin.flush().await;
        Ok(())
    }

    async fn request(
        &mut self,
        method: &str,
        params: Value,
        wait: Duration,
    ) -> Result<Value, String> {
        let id = self.next_id;
        self.next_id += 1;
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);
        let payload = serde_json::to_vec(&json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        }))
        .map_err(|error| format!("请求序列化失败：{error}"))?;
        {
            let mut stdin = self.stdin.lock().await;
            if let Err(error) = stdin.write_all(&payload).await {
                self.pending.lock().await.remove(&id);
                return Err(format!("CLI 写入失败：{error}"));
            }
            if let Err(error) = stdin.write_all(b"\n").await {
                self.pending.lock().await.remove(&id);
                return Err(format!("CLI 写入失败：{error}"));
            }
            let _ = stdin.flush().await;
        }
        match timeout(wait, rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err("CLI 连接已关闭".to_string()),
            Err(_) => {
                self.pending.lock().await.remove(&id);
                Err(format!("{method} 等待超时"))
            }
        }
    }
}

fn apply_no_window(command: &mut Command) {
    #[cfg(windows)]
    {
        command.creation_flags(0x0800_0000);
    }
}

fn apply_clean_env(command: &mut Command) {
    const KEEP: &[&str] = &[
        "PATH",
        "Path",
        "SystemRoot",
        "SYSTEMROOT",
        "WINDIR",
        "COMSPEC",
        "PATHEXT",
        "TEMP",
        "TMP",
        "APPDATA",
        "LOCALAPPDATA",
        "HOME",
        "USERPROFILE",
        "LANG",
        "LC_ALL",
        "CODEX_HOME",
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
        "NO_PROXY",
        "http_proxy",
        "https_proxy",
        "all_proxy",
        "no_proxy",
    ];
    command.env_clear();
    for key in KEEP {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
}

fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("."))
}

fn find_on_path(exe: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        let candidate = dir.join(exe);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn find_node() -> Option<PathBuf> {
    if let Some(value) = std::env::var_os("HUAYI_CODEFRIEND_NODE") {
        let path = PathBuf::from(value);
        if path.is_file() {
            return Some(path);
        }
    }
    let versions = home_dir()
        .join(".workbuddy")
        .join("binaries")
        .join("node")
        .join("versions");
    if let Ok(entries) = std::fs::read_dir(&versions) {
        let mut candidates: Vec<PathBuf> = entries
            .flatten()
            .map(|entry| entry.path().join("node.exe"))
            .filter(|path| path.is_file())
            .collect();
        candidates.sort();
        if let Some(last) = candidates.pop() {
            return Some(last);
        }
    }
    find_on_path("node.exe").or_else(|| find_on_path("node"))
}

#[cfg(windows)]
fn workbuddy_from_drives() -> Option<PathBuf> {
    let suffix = [
        "WorkBuddy",
        "resources",
        "app.asar.unpacked",
        "cli",
        "bin",
        "codebuddy",
    ];
    for letter in b'C'..=b'Z' {
        let root = PathBuf::from(format!("{}:\\", letter as char));
        if !root.exists() {
            continue;
        }
        let direct = suffix.iter().fold(root.clone(), |path, part| path.join(part));
        if direct.is_file() {
            return Some(direct);
        }
        let Ok(entries) = std::fs::read_dir(&root) else {
            continue;
        };
        let mut visited = 0usize;
        for entry in entries.flatten() {
            if !entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
                continue;
            }
            visited += 1;
            if visited > 300 {
                break;
            }
            let candidate = suffix
                .iter()
                .fold(entry.path(), |path, part| path.join(part));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}
fn workbuddy_cli_candidates() -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(value) = std::env::var_os("HUAYI_CODEFRIEND_CLI") {
        candidates.push(PathBuf::from(value));
    }
    if let Some(resources) = std::env::var_os("WORKBUDDY_RESOURCES_PATH") {
        candidates.push(
            PathBuf::from(resources)
                .join("app.asar.unpacked")
                .join("cli")
                .join("bin")
                .join("codebuddy"),
        );
    }
    #[cfg(windows)]
    if let Some(path) = workbuddy_from_drives() {
        candidates.push(path);
    }
    let home = home_dir();
    for base in [
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from),
        std::env::var_os("ProgramFiles").map(PathBuf::from),
        std::env::var_os("ProgramFiles(x86)").map(PathBuf::from),
    ]
    .into_iter()
    .flatten()
    {
        candidates.push(
            base.join("WorkBuddy")
                .join("resources")
                .join("app.asar.unpacked")
                .join("cli")
                .join("bin")
                .join("codebuddy"),
        );
        candidates.push(
            base.join("Programs")
                .join("WorkBuddy")
                .join("resources")
                .join("app.asar.unpacked")
                .join("cli")
                .join("bin")
                .join("codebuddy"),
        );
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        candidates.push(
            PathBuf::from(appdata)
                .join("npm")
                .join("node_modules")
                .join("@tencent-ai")
                .join("codebuddy-code")
                .join("bin")
                .join("codebuddy"),
        );
    }
    candidates.push(
        home.join(".workbuddy")
            .join("binaries")
            .join("cli")
            .join("bin")
            .join("codebuddy"),
    );
    candidates
}

fn bundled_runtime_candidates(app: &AppHandle) -> Vec<PathBuf> {
    let relative = Path::new("codebuddy")
        .join("node_modules")
        .join("@tencent-ai")
        .join("codebuddy-code")
        .join("bin")
        .join("codebuddy");
    let mut candidates = Vec::new();
    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(resource_dir.join(&relative));
        candidates.push(resource_dir.join("resources").join(&relative));
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join(&relative),
    );
    candidates
}

fn strip_verbatim(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) => PathBuf::from(rest),
        None => path,
    }
}

fn resolve_workbuddy(app: &AppHandle) -> Option<ResolvedCli> {
    let cli = bundled_runtime_candidates(app)
        .into_iter()
        .chain(workbuddy_cli_candidates())
        .find(|path| path.is_file())?;
    let runtime = find_node()?;
    Some(ResolvedCli {
        cli: strip_verbatim(cli),
        runtime: strip_verbatim(runtime),
    })
}

fn resolve_codex() -> Option<PathBuf> {
    if let Some(value) = std::env::var_os("HUAYI_CODEX_CLI") {
        let path = PathBuf::from(value);
        if path.is_file() {
            return Some(path);
        }
    }
    let exe = if cfg!(windows) { "codex.exe" } else { "codex" };
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        let bin = local.join("OpenAI").join("Codex").join("bin");
        if let Ok(entries) = std::fs::read_dir(&bin) {
            let mut found: Vec<(std::time::SystemTime, PathBuf)> = entries
                .flatten()
                .map(|entry| entry.path().join(exe))
                .filter(|path| path.is_file())
                .filter_map(|path| {
                    let modified = std::fs::metadata(&path).ok()?.modified().ok()?;
                    Some((modified, path))
                })
                .collect();
            found.sort_by(|a, b| a.0.cmp(&b.0));
            if let Some((_, path)) = found.pop() {
                return Some(path);
            }
        }
        let installed = local
            .join("Programs")
            .join("Codex")
            .join("resources")
            .join(exe);
        if installed.is_file() {
            return Some(installed);
        }
    }
    find_on_path(exe)
}

fn cli_version(cli: &ResolvedCli) -> Option<String> {
    let output = super::background::command(&cli.runtime)
        .arg(&cli.cli)
        .arg("--version")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text.lines().last().unwrap_or_default().trim().to_string())
    }
}

fn workspace_dir(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("cli-workspace");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

async fn spawn_acp(
    cli: &Path,
    node: &Path,
    cwd: &Path,
    extra_args: &[String],
) -> Result<(RpcClient, mpsc::UnboundedReceiver<RpcEvent>), String> {
    let mut command = Command::new(node);
    command
        .arg(cli)
        .arg("--acp")
        .arg("--tools")
        .arg("")
        .arg("--strict-mcp-config")
        .arg("--mcp-config")
        .arg("{\"mcpServers\":{}}")
        .arg("--no-session-persistence");
    for arg in extra_args {
        command.arg(arg);
    }
    command
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    apply_clean_env(&mut command);
    command.env("CODEBUDDY_SKIP_GIT_BASH_CHECK", "1");
    if let Some(home) = std::env::var_os("HUAYI_CODEFRIEND_HOME") {
        command.env("HOME", &home).env("USERPROFILE", &home);
    }
    apply_no_window(&mut command);

    let mut child = command
        .spawn()
        .map_err(|error| format!("无法启动 WorkBuddy CLI：{error}"))?;
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "WorkBuddy CLI 未提供 stdin".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "WorkBuddy CLI 未提供 stdout".to_string())?;
    let stdin = Arc::new(Mutex::new(stdin));
    let pending: PendingMap = Arc::new(Mutex::new(HashMap::new()));
    let (event_tx, event_rx) = mpsc::unbounded_channel();

    let pending_reader = pending.clone();
    let stdin_reader = stdin.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if line.trim().is_empty() {
                continue;
            }
            let Ok(message) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let id = message.get("id").and_then(Value::as_u64);
            let method = message
                .get("method")
                .and_then(Value::as_str)
                .map(str::to_string);
            match (id, method) {
                (Some(id), Some(method)) => {
                    let response = if method == "session/request_permission" {
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "outcome": { "outcome": "cancelled" } }
                        })
                    } else {
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32601, "message": "客户端不支持该操作" }
                        })
                    };
                    let mut stdin = stdin_reader.lock().await;
                    let _ = stdin
                        .write_all(format!("{response}\n").as_bytes())
                        .await;
                    let _ = stdin.flush().await;
                }
                (Some(id), None) => {
                    let sender = pending_reader.lock().await.remove(&id);
                    if let Some(sender) = sender {
                        let result = match message.get("error") {
                            Some(error) => Err(error
                                .get("message")
                                .and_then(Value::as_str)
                                .unwrap_or("CLI 请求失败")
                                .to_string()),
                            None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
                        };
                        let _ = sender.send(result);
                    }
                }
                (None, Some(method)) => {
                    if method == "_codebuddy.ai/authUrl" {
                        if let Some(url) = message
                            .pointer("/params/authUrl")
                            .and_then(Value::as_str)
                        {
                            let _ = event_tx.send(RpcEvent::AuthUrl(url.to_string()));
                        }
                    } else if method == "session/update" {
                        if let Some(text) = message
                            .pointer("/params/update/content/text")
                            .and_then(Value::as_str)
                        {
                            let _ = event_tx.send(RpcEvent::Text(text.to_string()));
                        }
                    }
                }
                (None, None) => {}
            }
        }
        let mut pending = pending_reader.lock().await;
        for (_, sender) in pending.drain() {
            let _ = sender.send(Err("CLI 连接已关闭".to_string()));
        }
    });

    Ok((
        RpcClient {
            child,
            stdin,
            pending,
            next_id: 1,
        },
        event_rx,
    ))
}

fn parse_workbuddy_models(value: &Value) -> Vec<CliModelDto> {
    let list = value
        .pointer("/models/availableModels")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut seen = std::collections::HashSet::new();
    list.into_iter()
        .filter(|item| {
            item.get("hidden").and_then(Value::as_bool) != Some(true)
                && item.get("isHidden").and_then(Value::as_bool) != Some(true)
        })
        .filter_map(|item| {
            let id = item.get("modelId").and_then(Value::as_str)?.trim().to_string();
            if id.is_empty() || id.starts_with("custom-local:") || !seen.insert(id.clone()) {
                return None;
            }
            let label = item
                .get("name")
                .and_then(Value::as_str)
                .filter(|value| !value.trim().is_empty())
                .unwrap_or(&id)
                .to_string();
            Some(CliModelDto {
                id,
                label,
                context_window: item.get("contextWindow").and_then(Value::as_u64),
                max_output_tokens: item.get("maxOutputTokens").and_then(Value::as_u64),
            })
        })
        .collect()
}

fn parse_auth_methods(init: &Value) -> Vec<CliAuthMethodDto> {
    init.get("authMethods")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let id = item.get("id").and_then(Value::as_str)?.to_string();
                    let name = item
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or(&id)
                        .to_string();
                    Some(CliAuthMethodDto { id, name })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn account_from_workbuddy(result: &Value) -> Option<String> {
    result
        .pointer("/_meta/codebuddy.ai/userinfo/userNickname")
        .and_then(Value::as_str)
        .or_else(|| {
            result
                .pointer("/_meta/codebuddy.ai/userinfo/userName")
                .and_then(Value::as_str)
        })
        .map(str::to_string)
}

async fn workbuddy_status(app: &AppHandle, engine: &str) -> CliStatusDto {
    let Some(resolved) = resolve_workbuddy(app) else {
        return CliStatusDto {
            engine: engine.to_string(),
            installed: false,
            cli_path: None,
            runtime_path: None,
            version: None,
            logged_in: false,
            account_label: None,
            auth_methods: vec![],
            message: "未找到 WorkBuddy 官方 CLI。请先安装 WorkBuddy 后重试。".to_string(),
        };
    };
    let version = cli_version(&resolved);
    let workspace = workspace_dir(app);
    let mut status = CliStatusDto {
        engine: engine.to_string(),
        installed: true,
        cli_path: Some(resolved.cli.display().to_string()),
        runtime_path: Some(resolved.runtime.display().to_string()),
        version: version.clone(),
        logged_in: false,
        account_label: None,
        auth_methods: vec![],
        message: "已找到 WorkBuddy CLI，但未检测到登录状态。".to_string(),
    };
    let Ok((mut client, _events)) =
        spawn_acp(&resolved.cli, &resolved.runtime, &workspace, &[]).await
    else {
        status.message = "WorkBuddy CLI 启动失败，请检查 Node 运行时。".to_string();
        return status;
    };
    let init = client
        .request(
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientInfo": { "name": "huayi-canvas", "version": "0.1.0" },
                "clientCapabilities": {}
            }),
            STATUS_TIMEOUT,
        )
        .await;
    if let Ok(init) = init {
        status.auth_methods = parse_auth_methods(&init);
    }
    match client
        .request(
            "session/new",
            json!({ "cwd": workspace.display().to_string(), "mcpServers": [] }),
            STATUS_TIMEOUT,
        )
        .await
    {
        Ok(session) => {
            status.logged_in = true;
            status.account_label = account_from_workbuddy(&session);
            status.message = format!(
                "已登录，当前可用 {} 个模型。",
                parse_workbuddy_models(&session).len()
            );
        }
        Err(error) => {
            if error.to_lowercase().contains("auth") {
                status.message = "CLI 尚未登录，请点「登录 / 扫码」完成授权。".to_string();
            } else {
                status.message = format!("CLI 会话检测失败：{error}");
            }
        }
    }
    status
}

#[tauri::command]
pub async fn cli_agent_status(app: AppHandle, engine: String) -> Result<CliStatusDto, String> {
    match engine.as_str() {
        "workbuddy" => Ok(workbuddy_status(&app, "workbuddy").await),
        "codex" => Ok(codex_status(&app, "codex").await),
        other => Err(format!("未知的 CLI 引擎：{other}")),
    }
}

#[tauri::command]
pub async fn cli_agent_login(
    app: AppHandle,
    engine: String,
    method_id: Option<String>,
) -> Result<CliLoginDto, String> {
    match engine.as_str() {
        "workbuddy" => workbuddy_login(&app, method_id.as_deref().unwrap_or("internal")).await,
        "codex" => codex_login(&app).await,
        other => Err(format!("未知的 CLI 引擎：{other}")),
    }
}

async fn workbuddy_login(app: &AppHandle, method_id: &str) -> Result<CliLoginDto, String> {
    let resolved = resolve_workbuddy(app)
        .ok_or_else(|| "未找到 WorkBuddy 官方 CLI，请先安装 WorkBuddy。".to_string())?;
    let workspace = workspace_dir(app);
    let (mut client, mut events) =
        spawn_acp(&resolved.cli, &resolved.runtime, &workspace, &[]).await?;
    client
        .request(
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientInfo": { "name": "huayi-canvas", "version": "0.1.0" },
                "clientCapabilities": {}
            }),
            STATUS_TIMEOUT,
        )
        .await?;

    let app_handle = app.clone();
    let mut auth_url: Option<String> = None;
    let request = client.request(
        "authenticate",
        json!({ "methodId": method_id }),
        Duration::from_secs(240),
    );
    tokio::pin!(request);
    let result = loop {
        tokio::select! {
            result = &mut request => break result,
            event = events.recv() => {
                if let Some(RpcEvent::AuthUrl(url)) = event {
                    auth_url = Some(url.clone());
                    let _ = app_handle.emit(
                        "cli-agent://auth-url",
                        json!({ "engine": "workbuddy", "url": url }),
                    );
                }
            }
        }
    }?;
    let account = account_from_workbuddy(&result);
    Ok(CliLoginDto {
        logged_in: true,
        account_label: account.clone(),
        auth_url,
        message: match account {
            Some(name) => format!("登录成功：{name}"),
            None => "登录成功。".to_string(),
        },
    })
}

async fn workbuddy_models(app: &AppHandle) -> Result<Vec<CliModelDto>, String> {
    let resolved = resolve_workbuddy(app)
        .ok_or_else(|| "未找到 WorkBuddy 官方 CLI，请先安装 WorkBuddy。".to_string())?;
    let workspace = workspace_dir(app);
    let (mut client, _events) =
        spawn_acp(&resolved.cli, &resolved.runtime, &workspace, &[]).await?;
    client
        .request(
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientInfo": { "name": "huayi-canvas", "version": "0.1.0" },
                "clientCapabilities": {}
            }),
            STATUS_TIMEOUT,
        )
        .await?;
    let session = client
        .request(
            "session/new",
            json!({ "cwd": workspace.display().to_string(), "mcpServers": [] }),
            MODEL_TIMEOUT,
        )
        .await
        .map_err(|error| {
            if error.to_lowercase().contains("auth") {
                "WorkBuddy CLI 尚未登录，请先在「CLI 引擎」里完成登录。".to_string()
            } else {
                error
            }
        })?;
    let models = parse_workbuddy_models(&session);
    if models.is_empty() {
        return Err("WorkBuddy CLI 没有返回可用文本模型。".to_string());
    }
    Ok(models)
}

async fn workbuddy_chat(
    app: &AppHandle,
    model: &str,
    prompt: &str,
) -> Result<String, String> {
    let resolved = resolve_workbuddy(app)
        .ok_or_else(|| "未找到 WorkBuddy 官方 CLI，请先安装 WorkBuddy。".to_string())?;
    let workspace = workspace_dir(app);
    let (mut client, mut events) =
        spawn_acp(&resolved.cli, &resolved.runtime, &workspace, &[]).await?;
    client
        .request(
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientInfo": { "name": "huayi-canvas", "version": "0.1.0" },
                "clientCapabilities": {}
            }),
            STATUS_TIMEOUT,
        )
        .await?;
    let session = client
        .request(
            "session/new",
            json!({ "cwd": workspace.display().to_string(), "mcpServers": [] }),
            MODEL_TIMEOUT,
        )
        .await
        .map_err(|error| {
            if error.to_lowercase().contains("auth") {
                "WorkBuddy CLI 尚未登录，请先在「设置 → CLI 引擎」完成登录。".to_string()
            } else {
                error
            }
        })?;
    let session_id = session
        .get("sessionId")
        .and_then(Value::as_str)
        .ok_or_else(|| "WorkBuddy CLI 未返回会话 ID".to_string())?
        .to_string();
    if !model.trim().is_empty() {
        client
            .request(
                "session/set_model",
                json!({ "sessionId": session_id, "modelId": model }),
                Duration::from_secs(20),
            )
            .await
            .ok();
    }
    let prompt_future = client.request(
        "session/prompt",
        json!({
            "sessionId": session_id,
            "prompt": [{ "type": "text", "text": prompt }]
        }),
        CHAT_TIMEOUT,
    );
    tokio::pin!(prompt_future);
    let mut collected = String::new();
    let result = loop {
        tokio::select! {
            result = &mut prompt_future => break result,
            event = events.recv() => {
                match event {
                    Some(RpcEvent::Text(text)) => collected.push_str(&text),
                    Some(RpcEvent::AuthUrl(_)) | None => {}
                }
            }
        }
    };
    match result {
        Ok(_) => {
            if collected.trim().is_empty() {
                Err("WorkBuddy CLI 返回了空内容。".to_string())
            } else {
                Ok(collected)
            }
        }
        Err(error) => Err(if error.to_lowercase().contains("auth") {
            "WorkBuddy CLI 尚未登录，请先在「设置 → CLI 引擎」完成登录。".to_string()
        } else {
            error
        }),
    }
}

fn codex_auth_label() -> Option<String> {
    let path = home_dir().join(".codex").join("auth.json");
    let text = std::fs::read_to_string(path).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    let mode = value.get("auth_mode").and_then(Value::as_str).unwrap_or("");
    if mode != "chatgpt" {
        return None;
    }
    let token = value.pointer("/tokens/id_token").and_then(Value::as_str)?;
    let payload = token.split('.').nth(1)?;
    let decoded = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(payload)
        .ok()?;
    let claims: Value = serde_json::from_slice(&decoded).ok()?;
    claims
        .get("email")
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn codex_workspace(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("codex-workspace");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

async fn codex_status(app: &AppHandle, engine: &str) -> CliStatusDto {
    let Some(path) = resolve_codex() else {
        return CliStatusDto {
            engine: engine.to_string(),
            installed: false,
            cli_path: None,
            runtime_path: None,
            version: None,
            logged_in: false,
            account_label: None,
            auth_methods: vec![],
            message: "未找到 Codex CLI。请先安装 Codex 后重试。".to_string(),
        };
    };
    let version = super::background::command(&path)
        .arg("--version")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .filter(|value| !value.is_empty());
    let mut status = CliStatusDto {
        engine: engine.to_string(),
        installed: true,
        cli_path: Some(path.display().to_string()),
        runtime_path: Some(path.display().to_string()),
        version,
        logged_in: false,
        account_label: None,
        auth_methods: vec![],
        message: "已找到 Codex CLI，但未检测到登录状态。".to_string(),
    };
    let workspace = codex_workspace(app);
    let Ok((mut client, _events)) = spawn_codex(&path, &workspace).await else {
        status.message = "Codex CLI 启动失败。".to_string();
        return status;
    };
    if codex_initialize(&mut client).await.is_err() {
        status.message = "Codex app-server 初始化失败。".to_string();
        return status;
    }
    if let Ok(read) = client
        .request(
            "account/read",
            json!({ "refreshToken": false }),
            STATUS_TIMEOUT,
        )
        .await
    {
        if let Some(account) = read.get("account").filter(|value| !value.is_null()) {
            status.logged_in = true;
            let email = account
                .get("email")
                .and_then(Value::as_str)
                .unwrap_or("ChatGPT 账号");
            let plan = account.get("planType").and_then(Value::as_str);
            status.account_label = Some(match plan {
                Some(plan) if !plan.is_empty() => format!("{email} · {plan}"),
                _ => email.to_string(),
            });
            status.message = "已登录 Codex。".to_string();
        } else {
            status.message = "Codex 尚未登录，请点「登录」完成 ChatGPT 授权。".to_string();
        }
    }
    if !status.logged_in {
        if let Some(label) = codex_auth_label() {
            status.logged_in = true;
            status.account_label = Some(label);
            status.message =
                "已检测到本机 Codex 登录态（app-server 暂未返回账号，可能受网络影响）。".to_string();
        }
    }
    status
}

async fn codex_login(app: &AppHandle) -> Result<CliLoginDto, String> {
    let path = resolve_codex().ok_or_else(|| "未找到 Codex CLI，请先安装 Codex。".to_string())?;
    let workspace = codex_workspace(app);
    let (mut client, _events) = spawn_codex(&path, &workspace).await?;
    codex_initialize(&mut client).await?;
    let start = client
        .request(
            "account/login/start",
            json!({ "type": "chatgpt" }),
            Duration::from_secs(30),
        )
        .await?;
    let auth_url = start
        .get("authUrl")
        .and_then(Value::as_str)
        .map(str::to_string);
    if let Some(url) = &auth_url {
        let _ = app.emit(
            "cli-agent://auth-url",
            json!({ "engine": "codex", "url": url }),
        );
    }
    let deadline = tokio::time::Instant::now() + Duration::from_secs(240);
    loop {
        if tokio::time::Instant::now() >= deadline {
            return Err("Codex 登录等待超时，请重新发起登录。".to_string());
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
        let Ok(read) = client
            .request(
                "account/read",
                json!({ "refreshToken": false }),
                Duration::from_secs(15),
            )
            .await
        else {
            continue;
        };
        if let Some(account) = read.get("account").filter(|value| !value.is_null()) {
            let email = account
                .get("email")
                .and_then(Value::as_str)
                .unwrap_or("ChatGPT 账号");
            let plan = account.get("planType").and_then(Value::as_str);
            let label = match plan {
                Some(plan) if !plan.is_empty() => format!("{email} · {plan}"),
                _ => email.to_string(),
            };
            return Ok(CliLoginDto {
                logged_in: true,
                account_label: Some(label.clone()),
                auth_url,
                message: format!("登录成功：{label}"),
            });
        }
    }
}

async fn codex_models(app: &AppHandle) -> Result<Vec<CliModelDto>, String> {
    let path = resolve_codex().ok_or_else(|| "未找到 Codex CLI，请先安装 Codex。".to_string())?;
    let workspace = codex_workspace(app);
    let (mut client, _events) = spawn_codex(&path, &workspace).await?;
    codex_initialize(&mut client).await?;
    let read = client
        .request(
            "account/read",
            json!({ "refreshToken": false }),
            STATUS_TIMEOUT,
        )
        .await?;
    if read.get("account").map_or(true, Value::is_null) {
        return Err("Codex 尚未登录，请先在「CLI 引擎」里完成登录。".to_string());
    }
    let mut models = Vec::new();
    let mut cursor: Option<String> = None;
    for _ in 0..20 {
        let mut params = json!({ "limit": 100, "includeHidden": false });
        if let Some(cursor) = &cursor {
            params["cursor"] = json!(cursor);
        }
        let page = client
            .request("model/list", params, MODEL_TIMEOUT)
            .await?;
        if let Some(items) = page.get("data").and_then(Value::as_array) {
            for item in items {
                if item.get("hidden").and_then(Value::as_bool) == Some(true) {
                    continue;
                }
                let id = item.get("id").and_then(Value::as_str).unwrap_or("").trim();
                if id.is_empty() {
                    continue;
                }
                let label = item
                    .get("displayName")
                    .and_then(Value::as_str)
                    .filter(|value| !value.trim().is_empty())
                    .unwrap_or(id);
                models.push(CliModelDto {
                    id: id.to_string(),
                    label: label.to_string(),
                    context_window: item.get("contextWindow").and_then(Value::as_u64),
                    max_output_tokens: item.get("maxOutputTokens").and_then(Value::as_u64),
                });
            }
        }
        cursor = page
            .get("nextCursor")
            .and_then(Value::as_str)
            .map(str::to_string);
        if cursor.is_none() {
            break;
        }
    }
    models.sort_by(|a, b| a.label.cmp(&b.label));
    models.dedup_by(|a, b| a.id == b.id);
    if models.is_empty() {
        return Err("Codex 没有返回可用模型。".to_string());
    }
    Ok(models)
}

async fn codex_chat(app: &AppHandle, model: &str, prompt: &str) -> Result<String, String> {
    let path = resolve_codex().ok_or_else(|| "未找到 Codex CLI，请先安装 Codex。".to_string())?;
    let workspace = codex_workspace(app);
    let (mut client, mut events) = spawn_codex(&path, &workspace).await?;
    codex_initialize(&mut client).await?;
    let read = client
        .request(
            "account/read",
            json!({ "refreshToken": false }),
            STATUS_TIMEOUT,
        )
        .await?;
    if read.get("account").map_or(true, Value::is_null) {
        return Err("Codex 尚未登录，请先在「设置 → CLI 引擎」完成登录。".to_string());
    }
    let thread = client
        .request(
            "thread/start",
            json!({
                "cwd": workspace.display().to_string(),
                "model": if model.trim().is_empty() { Value::Null } else { json!(model) },
                "approvalPolicy": "never",
                "sandbox": "read-only",
                "ephemeral": true,
                "baseInstructions": "你是文本生成助手。严格按用户要求输出正文，不要执行命令、不要读写文件、不要附加解释。"
            }),
            MODEL_TIMEOUT,
        )
        .await?;
    let thread_id = thread
        .pointer("/thread/id")
        .and_then(Value::as_str)
        .ok_or_else(|| "Codex 未返回会话 ID".to_string())?
        .to_string();
    client
        .request(
            "turn/start",
            json!({
                "threadId": thread_id,
                "input": [{ "type": "text", "text": prompt }],
                "model": if model.trim().is_empty() { Value::Null } else { json!(model) },
                "approvalPolicy": "never"
            }),
            MODEL_TIMEOUT,
        )
        .await?;

    let mut collected = String::new();
    let mut last_error: Option<String> = None;
    let deadline = tokio::time::Instant::now() + CHAT_TIMEOUT;
    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            return Err(last_error.unwrap_or_else(|| "Codex 回复超时。".to_string()));
        }
        match timeout(remaining, events.recv()).await {
            Ok(Some(CodexEvent::Text(text))) => collected.push_str(&text),
            Ok(Some(CodexEvent::TurnCompleted { status, error })) => {
                if status == "completed" && !collected.trim().is_empty() {
                    return Ok(collected);
                }
                return Err(error
                    .or(last_error)
                    .unwrap_or_else(|| format!("Codex 对话结束状态：{status}")));
            }
            Ok(Some(CodexEvent::Error(message))) => {
                last_error = Some(message);
            }
            Ok(None) => return Err("Codex 连接已关闭。".to_string()),
            Err(_) => {
                return Err(last_error.unwrap_or_else(|| "Codex 回复超时。".to_string()));
            }
        }
    }
}

async fn spawn_codex(
    exe: &Path,
    cwd: &Path,
) -> Result<(RpcClient, mpsc::UnboundedReceiver<CodexEvent>), String> {
    let mut command = Command::new(exe);
    command
        .arg("app-server")
        .arg("-c")
        .arg("mcp_servers={}")
        .arg("--listen")
        .arg("stdio://")
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    apply_clean_env(&mut command);
    apply_no_window(&mut command);
    let mut child = command
        .spawn()
        .map_err(|error| format!("无法启动 Codex CLI：{error}"))?;
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Codex CLI 未提供 stdin".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Codex CLI 未提供 stdout".to_string())?;
    let stdin = Arc::new(Mutex::new(stdin));
    let pending: PendingMap = Arc::new(Mutex::new(HashMap::new()));
    let (event_tx, event_rx) = mpsc::unbounded_channel();

    let pending_reader = pending.clone();
    let stdin_reader = stdin.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if line.trim().is_empty() {
                continue;
            }
            let Ok(message) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let id = message.get("id").and_then(Value::as_u64);
            let method = message
                .get("method")
                .and_then(Value::as_str)
                .map(str::to_string);
            match (id, method) {
                (Some(id), Some(_)) => {
                    let response = json!({
                        "id": id,
                        "error": { "code": -32601, "message": "客户端不支持该操作" }
                    });
                    let mut stdin = stdin_reader.lock().await;
                    let _ = stdin
                        .write_all(format!("{response}\n").as_bytes())
                        .await;
                    let _ = stdin.flush().await;
                }
                (Some(id), None) => {
                    let sender = pending_reader.lock().await.remove(&id);
                    if let Some(sender) = sender {
                        let result = match message.get("error") {
                            Some(error) => Err(error
                                .get("message")
                                .and_then(Value::as_str)
                                .unwrap_or("Codex 请求失败")
                                .to_string()),
                            None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
                        };
                        let _ = sender.send(result);
                    }
                }
                (None, Some(method)) => {
                    let params = message.get("params").cloned().unwrap_or(Value::Null);
                    match method.as_str() {
                        "item/agentMessage/delta" => {
                            if let Some(delta) = params.get("delta").and_then(Value::as_str) {
                                let _ = event_tx.send(CodexEvent::Text(delta.to_string()));
                            }
                        }
                        "turn/completed" => {
                            let status = params
                                .pointer("/turn/status")
                                .and_then(Value::as_str)
                                .unwrap_or("unknown")
                                .to_string();
                            let error = params
                                .pointer("/turn/error/message")
                                .and_then(Value::as_str)
                                .map(str::to_string);
                            let _ = event_tx.send(CodexEvent::TurnCompleted { status, error });
                        }
                        "error" => {
                            let message = params
                                .get("message")
                                .and_then(Value::as_str)
                                .or_else(|| {
                                    params
                                        .pointer("/error/message")
                                        .and_then(Value::as_str)
                                })
                                .unwrap_or("Codex 返回错误");
                            let _ = event_tx.send(CodexEvent::Error(message.to_string()));
                        }
                        _ => {}
                    }
                }
                (None, None) => {}
            }
        }
        let mut pending = pending_reader.lock().await;
        for (_, sender) in pending.drain() {
            let _ = sender.send(Err("Codex 连接已关闭".to_string()));
        }
    });

    Ok((
        RpcClient {
            child,
            stdin,
            pending,
            next_id: 1,
        },
        event_rx,
    ))
}

async fn codex_initialize(client: &mut RpcClient) -> Result<(), String> {
    client
        .request(
            "initialize",
            json!({
                "clientInfo": { "name": "huayi-canvas", "title": "华艺画布", "version": "0.1.0" },
                "capabilities": { "experimentalApi": true }
            }),
            STATUS_TIMEOUT,
        )
        .await?;
    client.notify("initialized", json!({})).await
}

#[tauri::command]
pub async fn cli_agent_models(app: AppHandle, engine: String) -> Result<Vec<CliModelDto>, String> {
    match engine.as_str() {
        "workbuddy" => workbuddy_models(&app).await,
        "codex" => codex_models(&app).await,
        other => Err(format!("未知的 CLI 引擎：{other}")),
    }
}

#[tauri::command]
pub async fn cli_agent_chat(
    app: AppHandle,
    engine: String,
    model: String,
    prompt: String,
) -> Result<String, String> {
    if prompt.trim().is_empty() {
        return Err("提示词为空".to_string());
    }
    match engine.as_str() {
        "workbuddy" => workbuddy_chat(&app, &model, &prompt).await,
        "codex" => codex_chat(&app, &model, &prompt).await,
        other => Err(format!("未知的 CLI 引擎：{other}")),
    }
}
