//! LibTV CLI 的设置页命令：只做「状态检测」和「打开浏览器授权」。
//!
//! 安装由官方脚本负责（`install-libtv-cli.ps1`），登录走 `libtv login web`，
//! 凭据落在 `~/.libtv/credentials.json`。这里不重复实现安装器。

use serde::Serialize;
use serde_json::Value;
use tracing::info;

use crate::ai::providers::libtv::LibtvProvider;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibtvCliStatusDto {
    pub installed: bool,
    pub command_path: Option<String>,
    pub version: Option<String>,
    pub logged_in: bool,
    pub nickname: Option<String>,
    pub account_name: Option<String>,
    pub project_uuid: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibtvCliCommandDto {
    pub ok: bool,
    pub message: String,
    pub command_path: Option<String>,
}

fn parse_json_output(text: &str) -> Option<Value> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
        return Some(value);
    }
    // CLI 报错时会给 {"code":..,"msg":..}，正常输出是纯 JSON，这里兜底取首个对象。
    let start = trimmed.find('{')?;
    let end = trimmed.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str::<Value>(&trimmed[start..=end]).ok()
}

fn compact(text: &str, limit: usize) -> String {
    let normalized = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.chars().count() <= limit {
        normalized
    } else {
        normalized.chars().take(limit).collect::<String>() + "…"
    }
}

#[tauri::command]
pub async fn libtv_cli_status() -> Result<LibtvCliStatusDto, String> {
    let Ok(cli_path) = LibtvProvider::resolve_cli_path() else {
        return Ok(LibtvCliStatusDto {
            installed: false,
            command_path: None,
            version: None,
            logged_in: false,
            nickname: None,
            account_name: None,
            project_uuid: None,
            message: "未检测到 LibTV CLI。请在终端执行官方安装脚本，装完在 ~/.libtv/libtv.exe。"
                .to_string(),
        });
    };

    let command_path = Some(cli_path.to_string_lossy().to_string());

    let version = LibtvProvider::run_cli(&["--version".to_string()], 20)
        .await
        .ok()
        .map(|output| output.combined().trim().to_string())
        .filter(|text| !text.is_empty());

    let account_output = LibtvProvider::run_cli(&["account".to_string(), "info".to_string()], 30)
        .await
        .map_err(|error| error.to_string())?;
    let combined = account_output.combined();
    let account = parse_json_output(&combined);

    let logged_in = account
        .as_ref()
        .and_then(|value| value.get("user"))
        .is_some();

    if !logged_in {
        return Ok(LibtvCliStatusDto {
            installed: true,
            command_path,
            version,
            logged_in: false,
            nickname: None,
            account_name: None,
            project_uuid: None,
            message: format!(
                "LibTV CLI 已安装但未登录，点「打开浏览器登录」完成授权。{}",
                compact(&combined, 200)
            ),
        });
    }

    let nickname = account
        .as_ref()
        .and_then(|value| value.get("user"))
        .and_then(|user| user.get("nickname"))
        .and_then(Value::as_str)
        .map(str::to_string);

    let account_name = account
        .as_ref()
        .and_then(|value| value.get("activeAccount"))
        .and_then(|item| item.get("memberAccount"))
        .and_then(|item| item.get("memberName"))
        .and_then(Value::as_str)
        .or_else(|| {
            account
                .as_ref()
                .and_then(|value| value.get("activeAccount"))
                .and_then(|item| item.get("accountName"))
                .and_then(Value::as_str)
        })
        .map(str::to_string);

    // 解析（首次会自动建一个「华艺画布」项目）失败不影响登录态展示。
    let project_uuid = match LibtvProvider::resolve_project_uuid().await {
        Ok(uuid) => Some(uuid),
        Err(error) => {
            info!("[LibTV] 解析画布项目失败: {}", error);
            None
        }
    };

    let who = nickname.clone().unwrap_or_else(|| "已登录账号".to_string());
    Ok(LibtvCliStatusDto {
        installed: true,
        command_path,
        version,
        logged_in: true,
        nickname,
        account_name,
        project_uuid,
        message: format!("LibTV 已登录：{}，生视频会消耗该账号积分。", who),
    })
}

/// 打开浏览器完成授权。`libtv login web` 会一直等到浏览器回调，
/// 所以这里后台拉起，不阻塞设置界面。
#[tauri::command]
pub async fn libtv_cli_login_open() -> Result<LibtvCliCommandDto, String> {
    let cli_path = LibtvProvider::resolve_cli_path().map_err(|error| error.to_string())?;

    let mut command = std::process::Command::new(&cli_path);
    command
        .arg("login")
        .arg("web")
        .arg("--open")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }

    command
        .spawn()
        .map_err(|error| format!("启动 LibTV 登录失败：{}", error))?;

    Ok(LibtvCliCommandDto {
        ok: true,
        message: "已在浏览器中打开 LibTV 授权页，登录完成后关闭浏览器即可。".to_string(),
        command_path: Some(cli_path.to_string_lossy().to_string()),
    })
}
