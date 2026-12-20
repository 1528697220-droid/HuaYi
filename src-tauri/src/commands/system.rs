use serde::Serialize;
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeSystemInfo {
    pub os_name: String,
    pub os_version: String,
    pub os_build: String,
}

fn command_output(program: &str, args: &[&str]) -> Option<Vec<u8>> {
    let output = super::background::command(program)
        .args(args)
        .output()
        .ok()?;
    output.status.success().then_some(output.stdout)
}

fn run_command(program: &str, args: &[&str]) -> Option<String> {
    let text = String::from_utf8(command_output(program, args)?).ok()?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

#[cfg(target_os = "windows")]
fn resolve_windows_info() -> RuntimeSystemInfo {
    // 中文 Windows 的 ver 可输出本地代码页。只提取版本数字，不改变设备码的解码规则。
    let ver = command_output("cmd", &["/D", "/C", "ver"]).unwrap_or_default();
    let normalized_version = String::from_utf8_lossy(&ver)
        .split(|c: char| !c.is_ascii_digit() && c != '.')
        .find(|part| part.split('.').count() >= 3 && part.split('.').all(|n| !n.is_empty()))
        .unwrap_or("unknown")
        .to_string();
    let build = normalized_version
        .split('.')
        .nth(2)
        .unwrap_or("unknown")
        .to_string();

    let product_name = run_command(
        "reg",
        &[
            "query",
            r#"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion"#,
            "/v",
            "ProductName",
        ],
    )
    .and_then(|raw| {
        raw.lines()
            .find(|line| line.contains("ProductName"))
            .map(|line| {
                line.split_whitespace()
                    .last()
                    .unwrap_or("Windows")
                    .to_string()
            })
    })
    .unwrap_or_else(|| "Windows".to_string());

    RuntimeSystemInfo {
        os_name: product_name,
        os_version: normalized_version,
        os_build: build,
    }
}

#[cfg(target_os = "macos")]
fn resolve_macos_info() -> RuntimeSystemInfo {
    let version =
        run_command("sw_vers", &["-productVersion"]).unwrap_or_else(|| "unknown".to_string());
    let build = run_command("sw_vers", &["-buildVersion"]).unwrap_or_else(|| "unknown".to_string());

    RuntimeSystemInfo {
        os_name: "macOS".to_string(),
        os_version: version,
        os_build: build,
    }
}

#[cfg(target_os = "linux")]
fn resolve_linux_info() -> RuntimeSystemInfo {
    let mut os_name = "Linux".to_string();
    let mut os_version = "unknown".to_string();

    if let Ok(content) = std::fs::read_to_string("/etc/os-release") {
        for line in content.lines() {
            if let Some(value) = line.strip_prefix("NAME=") {
                os_name = value.trim_matches('"').to_string();
            } else if let Some(value) = line.strip_prefix("VERSION_ID=") {
                os_version = value.trim_matches('"').to_string();
            }
        }
    }

    let build = run_command("uname", &["-r"]).unwrap_or_else(|| "unknown".to_string());
    RuntimeSystemInfo {
        os_name,
        os_version,
        os_build: build,
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn resolve_generic_info() -> RuntimeSystemInfo {
    RuntimeSystemInfo {
        os_name: std::env::consts::OS.to_string(),
        os_version: "unknown".to_string(),
        os_build: "unknown".to_string(),
    }
}

#[cfg(target_os = "windows")]
fn resolve_machine_seed() -> Option<String> {
    let machine_guid = run_command(
        "reg",
        &[
            "query",
            r#"HKLM\SOFTWARE\Microsoft\Cryptography"#,
            "/v",
            "MachineGuid",
        ],
    )
    .and_then(|raw| {
        raw.lines()
            .find(|line| line.contains("MachineGuid"))
            .and_then(|line| line.split_whitespace().last())
            .map(str::to_string)
    });

    if machine_guid.is_some() {
        return machine_guid;
    }

    run_command("wmic", &["csproduct", "get", "uuid"]).and_then(|raw| {
        raw.lines()
            .map(str::trim)
            .find(|line| !line.is_empty() && *line != "UUID")
            .map(str::to_string)
    })
}

#[cfg(target_os = "macos")]
fn resolve_machine_seed() -> Option<String> {
    run_command("ioreg", &["-rd1", "-c", "IOPlatformExpertDevice"]).and_then(|raw| {
        raw.lines()
            .find(|line| line.contains("IOPlatformUUID"))
            .and_then(|line| {
                line.split_once('=')
                    .map(|(_, right)| right.trim().trim_matches('"').to_string())
            })
    })
}

#[cfg(target_os = "linux")]
fn resolve_machine_seed() -> Option<String> {
    std::fs::read_to_string("/etc/machine-id")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn resolve_machine_seed() -> Option<String> {
    None
}

#[tauri::command]
pub fn get_runtime_system_info() -> RuntimeSystemInfo {
    #[cfg(target_os = "windows")]
    {
        return resolve_windows_info();
    }

    #[cfg(target_os = "macos")]
    {
        return resolve_macos_info();
    }

    #[cfg(target_os = "linux")]
    {
        return resolve_linux_info();
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        resolve_generic_info()
    }
}

#[tauri::command]
pub fn get_machine_code() -> String {
    // 登录与在线心跳共享本次运行的设备码，不把原始设备标识写入缓存。
    static CODE: OnceLock<String> = OnceLock::new();
    cached_machine_code(&CODE, resolve_machine_seed)
}

fn cached_machine_code(
    cache: &OnceLock<String>,
    resolve: impl FnOnce() -> Option<String>,
) -> String {
    if let Some(code) = cache.get() {
        return code.clone();
    }
    let encode = |seed: &str| format!("huayi-{:x}", md5::compute(seed.as_bytes()));
    if let Some(seed) = resolve() {
        return cache.get_or_init(|| encode(&seed)).clone();
    }
    // 临时查询失败时沿用旧版回退值，下次仍可重试真实设备信息。
    encode(&format!(
        "{}:{}:{}",
        std::env::consts::OS,
        std::env::consts::ARCH,
        std::env::var("USERNAME")
            .or_else(|_| std::env::var("USER"))
            .unwrap_or_else(|_| "unknown".to_string())
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn heartbeat_reuses_device_code_and_retries_a_failed_lookup() {
        let cache = OnceLock::new();
        let _ = cached_machine_code(&cache, || None);
        assert!(cache.get().is_none());
        let code = cached_machine_code(&cache, || Some("test-device".to_string()));
        assert_eq!(code, format!("huayi-{:x}", md5::compute(b"test-device")));
        for _ in 0..120 {
            assert_eq!(
                cached_machine_code(&cache, || panic!("unexpected lookup")),
                code
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn windows_diagnostics_capture_output_and_preserve_errors() {
        let info = resolve_windows_info();
        assert!(info.os_build.parse::<u32>().is_ok());
        assert!(info.os_version.contains('.'));
        assert_eq!(
            run_command("cmd", &["/D", "/C", "echo", "ok"]).as_deref(),
            Some("ok")
        );
        assert!(run_command("cmd", &["/D", "/C", "exit 1"]).is_none());
        assert!(run_command("cmd", &["/D", "/C", "exit 0"]).is_none());
    }
}
