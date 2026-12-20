use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::env;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tokio::process::Command;

const WINDOWS_BINARY_URL: &str = "https://lf3-static.bytednsdoc.com/obj/eden-cn/psj_hupthlyk/ljhwZthlaukjlkulzlp/dreamina_cli_beta/dreamina_cli_windows_amd64.exe";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DreaminaCliStatusDto {
    pub installed: bool,
    pub command_path: Option<String>,
    pub logged_in: bool,
    pub user_id: Option<String>,
    pub total_credit: Option<String>,
    pub version: Option<String>,
    pub message: String,
    pub raw: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DreaminaCliLoginStartDto {
    pub status: String,
    pub message: String,
    pub verification_uri: Option<String>,
    pub user_code: Option<String>,
    pub device_code: Option<String>,
    pub command_path: Option<String>,
    pub raw: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DreaminaCliCommandDto {
    pub ok: bool,
    pub message: String,
    pub command_path: Option<String>,
    pub raw: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DreaminaCliLoginPollRequest {
    pub device_code: String,
    pub poll_seconds: Option<u64>,
}

#[derive(Debug)]
struct CliOutput {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

#[tauri::command]
pub async fn dreamina_cli_status(app: AppHandle) -> Result<DreaminaCliStatusDto, String> {
    let command_path = resolve_cli_path(&app).ok();
    let Some(command_path_buf) = command_path else {
        return Ok(DreaminaCliStatusDto {
            installed: false,
            command_path: None,
            logged_in: false,
            user_id: None,
            total_credit: None,
            version: None,
            message: "未安装即梦 CLI，点击“安装/修复 CLI”自动准备。".to_string(),
            raw: None,
        });
    };

    let version = run_cli_path(&command_path_buf, &["version".to_string()], 10)
        .await
        .ok()
        .and_then(|output| parse_version(&output.combined()));

    let credit_output = run_cli_path(&command_path_buf, &["user_credit".to_string()], 20).await;
    match credit_output {
        Ok(output) if output.is_success() => {
            let combined = output.combined();
            let (user_id, total_credit) = parse_credit(&combined);
            Ok(DreaminaCliStatusDto {
                installed: true,
                command_path: Some(command_path_buf.to_string_lossy().to_string()),
                logged_in: true,
                user_id,
                total_credit,
                version,
                message: "即梦已登录".to_string(),
                raw: Some(compact_text(&combined, 1600)),
            })
        }
        Ok(output) => {
            let combined = output.combined();
            Ok(DreaminaCliStatusDto {
                installed: true,
                command_path: Some(command_path_buf.to_string_lossy().to_string()),
                logged_in: false,
                user_id: None,
                total_credit: None,
                version,
                message: normalize_cli_message(&combined, "即梦未登录，点击登录后按提示授权。"),
                raw: Some(compact_text(&combined, 1600)),
            })
        }
        Err(error) => Ok(DreaminaCliStatusDto {
            installed: true,
            command_path: Some(command_path_buf.to_string_lossy().to_string()),
            logged_in: false,
            user_id: None,
            total_credit: None,
            version,
            message: format!("读取即梦状态失败：{}", error),
            raw: None,
        }),
    }
}

#[tauri::command]
pub async fn dreamina_cli_ensure_installed(
    app: AppHandle,
) -> Result<DreaminaCliCommandDto, String> {
    if let Ok(path) = resolve_cli_path(&app) {
        return Ok(DreaminaCliCommandDto {
            ok: true,
            message: "即梦 CLI 已安装".to_string(),
            command_path: Some(path.to_string_lossy().to_string()),
            raw: None,
        });
    }

    let target_path = managed_cli_path(&app)?;
    if let Some(parent) = target_path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|error| format!("创建即梦 CLI 目录失败：{}", error))?;
    }

    let bytes = reqwest::get(WINDOWS_BINARY_URL)
        .await
        .map_err(|error| format!("下载即梦 CLI 失败：{}", error))?
        .error_for_status()
        .map_err(|error| format!("下载即梦 CLI 失败：{}", error))?
        .bytes()
        .await
        .map_err(|error| format!("读取即梦 CLI 下载内容失败：{}", error))?;

    if bytes.len() < 1024 * 1024 {
        return Err("下载到的即梦 CLI 文件异常偏小，请稍后重试。".to_string());
    }

    tokio::fs::write(&target_path, bytes)
        .await
        .map_err(|error| format!("写入即梦 CLI 失败：{}", error))?;

    let help_output = run_cli_path(&target_path, &["-h".to_string()], 15).await;
    match help_output {
        Ok(output) if output.is_success() => Ok(DreaminaCliCommandDto {
            ok: true,
            message: "即梦 CLI 已安装完成".to_string(),
            command_path: Some(target_path.to_string_lossy().to_string()),
            raw: Some(compact_text(&output.combined(), 1200)),
        }),
        Ok(output) => Err(format!(
            "即梦 CLI 已下载但自检失败：{}",
            compact_text(&output.combined(), 1200)
        )),
        Err(error) => Err(format!("即梦 CLI 已下载但无法运行：{}", error)),
    }
}

#[tauri::command]
pub async fn dreamina_cli_login_start(
    app: AppHandle,
    force: Option<bool>,
) -> Result<DreaminaCliLoginStartDto, String> {
    let command_path = resolve_cli_path(&app).or_else(|_| managed_cli_path(&app))?;
    if !command_path.is_file() {
        return Err("未安装即梦 CLI，请先点击“安装/修复 CLI”。".to_string());
    }

    let subcommand = if force.unwrap_or(false) {
        "relogin"
    } else {
        "login"
    };
    let output = run_cli_path(
        &command_path,
        &[subcommand.to_string(), "--headless".to_string()],
        45,
    )
    .await?;
    let combined = output.combined();
    let oauth = extract_oauth_material(&combined);
    let reused_or_success = output.is_success()
        && (combined.contains("已复用")
            || combined.contains("登录成功")
            || combined.to_ascii_lowercase().contains("login_success"));

    if reused_or_success && oauth.device_code.is_none() {
        return Ok(DreaminaCliLoginStartDto {
            status: "success".to_string(),
            message: normalize_cli_message(&combined, "即梦已登录"),
            verification_uri: None,
            user_code: None,
            device_code: None,
            command_path: Some(command_path.to_string_lossy().to_string()),
            raw: Some(compact_text(&combined, 1800)),
        });
    }

    if let Some(device_code) = oauth.device_code {
        return Ok(DreaminaCliLoginStartDto {
            status: "pending".to_string(),
            message: oauth
                .user_code
                .as_ref()
                .map(|code| format!("请打开授权链接并输入验证码：{}", code))
                .unwrap_or_else(|| "请打开授权链接完成授权".to_string()),
            verification_uri: oauth.verification_uri,
            user_code: oauth.user_code,
            device_code: Some(device_code),
            command_path: Some(command_path.to_string_lossy().to_string()),
            raw: Some(compact_text(&combined, 1800)),
        });
    }

    if output.is_success() {
        Ok(DreaminaCliLoginStartDto {
            status: "success".to_string(),
            message: normalize_cli_message(&combined, "即梦登录流程已完成"),
            verification_uri: oauth.verification_uri,
            user_code: oauth.user_code,
            device_code: None,
            command_path: Some(command_path.to_string_lossy().to_string()),
            raw: Some(compact_text(&combined, 1800)),
        })
    } else {
        Err(normalize_cli_message(&combined, "启动即梦登录失败"))
    }
}

#[tauri::command]
pub async fn dreamina_cli_login_poll(
    app: AppHandle,
    request: DreaminaCliLoginPollRequest,
) -> Result<DreaminaCliCommandDto, String> {
    let device_code = request.device_code.trim();
    if device_code.is_empty() {
        return Err("缺少 device_code".to_string());
    }
    let command_path = resolve_cli_path(&app)?;
    let poll_seconds = request.poll_seconds.unwrap_or(120).clamp(10, 300);
    let output = run_cli_path(
        &command_path,
        &[
            "login".to_string(),
            "checklogin".to_string(),
            format!("--device_code={}", device_code),
            format!("--poll={}", poll_seconds),
        ],
        poll_seconds + 20,
    )
    .await?;
    let combined = output.combined();
    if output.is_success() || combined.contains("登录成功") {
        Ok(DreaminaCliCommandDto {
            ok: true,
            message: normalize_cli_message(&combined, "即梦登录成功"),
            command_path: Some(command_path.to_string_lossy().to_string()),
            raw: Some(compact_text(&combined, 1800)),
        })
    } else {
        Ok(DreaminaCliCommandDto {
            ok: false,
            message: normalize_cli_message(&combined, "等待即梦授权超时或登录失败"),
            command_path: Some(command_path.to_string_lossy().to_string()),
            raw: Some(compact_text(&combined, 1800)),
        })
    }
}

#[tauri::command]
pub async fn dreamina_cli_logout(app: AppHandle) -> Result<DreaminaCliCommandDto, String> {
    let command_path = resolve_cli_path(&app)?;
    let output = run_cli_path(&command_path, &["logout".to_string()], 20).await?;
    let combined = output.combined();
    Ok(DreaminaCliCommandDto {
        ok: output.is_success(),
        message: normalize_cli_message(
            &combined,
            if output.is_success() {
                "即梦已退出登录"
            } else {
                "即梦退出登录失败"
            },
        ),
        command_path: Some(command_path.to_string_lossy().to_string()),
        raw: Some(compact_text(&combined, 1200)),
    })
}

fn managed_cli_path(app: &AppHandle) -> Result<PathBuf, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法获取应用数据目录：{}", error))?;
    Ok(app_data_dir
        .join("dreamina-cli-runtime")
        .join("profile")
        .join("bin")
        .join(exe_name("dreamina")))
}

fn resolve_cli_path(app: &AppHandle) -> Result<PathBuf, String> {
    let mut candidates = Vec::new();
    for key in ["DREAMINA_EXE", "DREAMINA_CLI_EXE", "AIC_DREAMINA_CLI_EXE"] {
        push_candidate(&mut candidates, env::var_os(key).map(PathBuf::from));
    }
    push_candidate(&mut candidates, Some(managed_cli_path(app)?));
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
    candidates
        .into_iter()
        .find(|path| path.is_file())
        .ok_or_else(|| "未找到即梦 CLI".to_string())
}

async fn run_cli_path(
    path: &PathBuf,
    args: &[String],
    timeout_secs: u64,
) -> Result<CliOutput, String> {
    let mut command = Command::new(path);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(home_path) = cli_profile_home(path).or_else(|| {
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
    .map_err(|_| format!("即梦 CLI 执行超时：{}", args.join(" ")))?
    .map_err(|error| format!("执行即梦 CLI 失败：{}", error))?;
    Ok(CliOutput {
        code: output.status.code(),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
    })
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

#[derive(Default)]
struct OauthMaterial {
    verification_uri: Option<String>,
    user_code: Option<String>,
    device_code: Option<String>,
}

fn extract_oauth_material(text: &str) -> OauthMaterial {
    let mut out = OauthMaterial::default();
    for value in parse_json_values(text) {
        out.verification_uri = out.verification_uri.or_else(|| {
            find_string_by_keys(
                &value,
                &[
                    "verification_uri_complete",
                    "verification_url",
                    "verification_uri",
                ],
            )
        });
        out.user_code = out
            .user_code
            .or_else(|| find_string_by_keys(&value, &["user_code", "userCode"]));
        out.device_code = out
            .device_code
            .or_else(|| find_string_by_keys(&value, &["device_code", "deviceCode"]));
    }
    out.verification_uri = out
        .verification_uri
        .or_else(|| extract_labeled_value(text, "verification_uri_complete"));
    out.verification_uri = out
        .verification_uri
        .or_else(|| extract_labeled_value(text, "verification_url"));
    out.verification_uri = out
        .verification_uri
        .or_else(|| extract_labeled_value(text, "verification_uri"));
    out.user_code = out
        .user_code
        .or_else(|| extract_labeled_value(text, "user_code"));
    out.device_code = out
        .device_code
        .or_else(|| extract_labeled_value(text, "device_code"));
    out
}

fn parse_credit(text: &str) -> (Option<String>, Option<String>) {
    for value in parse_json_values(text) {
        let user_id = find_string_by_keys(&value, &["user_id", "userId", "uid"]);
        let total_credit = find_string_by_keys(
            &value,
            &[
                "total_credit",
                "totalCredit",
                "credit",
                "credits",
                "balance",
            ],
        );
        if user_id.is_some() || total_credit.is_some() {
            return (user_id, total_credit);
        }
    }
    (
        extract_labeled_value(text, "user_id"),
        extract_labeled_value(text, "total_credit")
            .or_else(|| extract_labeled_value(text, "credit")),
    )
}

fn parse_version(text: &str) -> Option<String> {
    for value in parse_json_values(text) {
        if let Some(version) = find_string_by_keys(&value, &["version"]) {
            return Some(version);
        }
    }
    None
}

fn parse_json_values(text: &str) -> Vec<Value> {
    let mut values = Vec::new();
    let trimmed = text.trim();
    if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
        values.push(value);
    }
    for line in text.lines() {
        let line = line.trim();
        if (line.starts_with('{') && line.ends_with('}'))
            || (line.starts_with('[') && line.ends_with(']'))
        {
            if let Ok(value) = serde_json::from_str::<Value>(line) {
                values.push(value);
            }
        }
    }
    values
}

fn find_string_by_keys(value: &Value, keys: &[&str]) -> Option<String> {
    match value {
        Value::Object(map) => {
            for key in keys {
                if let Some(found) = map.get(*key).and_then(value_to_string) {
                    return Some(found);
                }
            }
            for nested_key in ["data", "result", "account", "user", "payload"] {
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

fn value_to_string(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => Some(text.trim().to_string()),
        Value::Number(number) => Some(number.to_string()),
        Value::Bool(flag) => Some(flag.to_string()),
        _ => None,
    }
    .filter(|text| !text.is_empty())
}

fn extract_labeled_value(text: &str, key: &str) -> Option<String> {
    for line in text.lines() {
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

fn normalize_cli_message(text: &str, fallback: &str) -> String {
    let compact = compact_text(text, 900);
    if compact.is_empty() {
        fallback.to_string()
    } else if compact.contains("没有 dreamina_cli 使用权限") {
        "登录成功，但当前账号没有 dreamina_cli 使用权限：仅限高级或高级以上会员。".to_string()
    } else {
        compact
    }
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
