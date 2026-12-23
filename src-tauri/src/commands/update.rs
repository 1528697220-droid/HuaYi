use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;

use reqwest::{header, Client};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

const DEFAULT_UPDATE_MANIFEST_URL: &str = "https://huayi-canvas.top/updates/latest.json";
const DOWNLOAD_ROOT: &str = "https://github.com/1528697220-droid/HuaYi/releases/download";
const PLATFORM: &str = std::env::consts::OS;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateManifest {
    version: String,
    notes: Option<String>,
    pub_date: Option<String>,
    url: String,
    size: Option<u64>,
}

fn installer_name(platform: &str, url: &str, version: &str) -> Result<String, String> {
    let suffix = match platform {
        "macos" => "universal.dmg",
        "windows" => "x64-setup.exe",
        _ => return Err("Unsupported update platform".into()),
    };
    if version.split('.').count() != 3
        || !version
            .split('.')
            .all(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err("Invalid update version".into());
    }
    let name = format!("Huayi-Canvas_{version}_{suffix}");
    if !["", "v"]
        .iter()
        .any(|prefix| url == format!("{DOWNLOAD_ROOT}/{prefix}{version}/{name}"))
    {
        return Err("Unexpected installer URL for this platform and version".into());
    }
    Ok(name)
}

fn select_manifest(mut data: serde_json::Value, platform: &str) -> Result<UpdateManifest, String> {
    // The legacy top-level fields always describe the Windows installer.
    let entry = match data.get_mut("platforms") {
        Some(platforms) => platforms.get_mut(platform).map(serde_json::Value::take),
        None if platform == "windows" => Some(data),
        None => None,
    };
    let mut manifest: UpdateManifest =
        serde_json::from_value(entry.ok_or_else(|| format!("No update metadata for {platform}"))?)
            .map_err(|e| format!("Invalid update metadata: {e}"))?;
    manifest.version = manifest
        .version
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_owned();
    installer_name(platform, &manifest.url, &manifest.version)?;
    Ok(manifest)
}

fn update_client(timeout: u64) -> Result<Client, String> {
    Client::builder()
        .redirect(reqwest::redirect::Policy::limited(5))
        .http1_only()
        .user_agent("HuaYi-Updater")
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(timeout))
        .build()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn fetch_update_manifest(manifest_url: Option<String>) -> Result<UpdateManifest, String> {
    let url = manifest_url
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or(DEFAULT_UPDATE_MANIFEST_URL);
    let data = update_client(30)?
        .get(url)
        .header(header::ACCEPT, "application/json")
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    select_manifest(data, PLATFORM)
}

fn validate_installer(platform: &str, bytes: &[u8], size: Option<u64>) -> Result<(), String> {
    if bytes.len() < 1024 * 1024 || size.is_some_and(|expected| bytes.len() as u64 != expected) {
        return Err("Incomplete installer download".into());
    }
    let valid = match platform {
        "macos" => bytes[bytes.len() - 512..].starts_with(b"koly"),
        "windows" => bytes.starts_with(b"MZ"),
        _ => false,
    };
    if !valid {
        return Err("Unexpected installer format".into());
    }
    Ok(())
}

async fn download_installer(
    url: &str,
    version: &str,
    size: Option<u64>,
) -> Result<PathBuf, String> {
    let name = installer_name(PLATFORM, url, version)?;
    // The universal disk image may take several minutes to download.
    let bytes = update_client(900)?
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|e| e.without_url().to_string())?
        .bytes()
        .await
        .map_err(|e| e.without_url().to_string())?;
    validate_installer(PLATFORM, &bytes, size)?;
    let directory = std::env::temp_dir().join("HuaYi-update").join(version);
    tokio::fs::create_dir_all(&directory)
        .await
        .map_err(|e| e.to_string())?;
    let path = directory.join(name);
    tokio::fs::write(&path, bytes)
        .await
        .map_err(|e| e.to_string())?;
    Ok(path)
}

#[tauri::command]
pub async fn download_and_run_update(
    app: AppHandle,
    url: String,
    version: String,
    size: Option<u64>,
) -> Result<(), String> {
    let path = download_installer(&url, &version, size).await?;
    if cfg!(target_os = "macos") {
        // Finder opens the disk image. Keep the project open until the user exits normally.
        let status = Command::new("/usr/bin/open")
            .arg(&path)
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Could not open the disk image".into());
        }
    } else {
        Command::new(&path).spawn().map_err(|e| e.to_string())?;
        app.exit(0);
    }
    Ok(())
}

#[cfg(test)]
#[path = "update_tests.rs"]
mod tests;
