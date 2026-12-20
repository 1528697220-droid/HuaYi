use std::path::PathBuf;
use std::process::Command;

use reqwest::{header, redirect, Client, StatusCode};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

const DEFAULT_UPDATE_MANIFEST_URL: &str = "https://huayi-canvas.top/updates/latest.json";
const GITHUB_RELEASES_LATEST_API: &str =
    "https://api.github.com/repos/henjicc/Storyboard-Copilot/releases/latest";
const GITHUB_RELEASES_LATEST_REDIRECT: &str =
    "https://github.com/henjicc/Storyboard-Copilot/releases/latest";

#[derive(Debug, Deserialize)]
struct GithubLatestReleaseResponse {
    tag_name: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateManifest {
    pub version: String,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub url: String,
    pub force: Option<bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedInstaller {
    pub path: String,
    pub file_name: String,
}

fn normalize_version(value: &str) -> String {
    value.trim().trim_start_matches(['v', 'V']).to_string()
}

fn extract_tag_from_location(location: &str) -> Option<String> {
    let raw_tag = location
        .rsplit("/tag/")
        .next()
        .or_else(|| location.rsplit("/releases/tag/").next())?;
    let normalized = normalize_version(raw_tag);
    if normalized.is_empty() {
        None
    } else {
        Some(normalized)
    }
}

fn build_http_client(follow_redirect: bool) -> Result<Client, String> {
    let redirect_policy = if follow_redirect {
        redirect::Policy::limited(5)
    } else {
        redirect::Policy::none()
    };

    Client::builder()
        .redirect(redirect_policy)
        .http1_only()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|error| format!("failed to build http client: {error}"))
}

fn sanitize_file_name(value: &str) -> String {
    value
        .chars()
        .map(|ch| match ch {
            'a'..='z' | 'A'..='Z' | '0'..='9' | '.' | '-' | '_' => ch,
            _ => '_',
        })
        .collect()
}

fn installer_file_name_from_url(url: &str, version: &str) -> String {
    let candidate = url
        .split('?')
        .next()
        .unwrap_or(url)
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .trim();

    let file_name = if candidate.to_ascii_lowercase().ends_with(".exe") {
        sanitize_file_name(candidate)
    } else {
        format!("HuaYi_{version}_x64-setup.exe")
    };

    if file_name.is_empty() {
        format!("HuaYi_{version}_x64-setup.exe")
    } else {
        file_name
    }
}

async fn fetch_latest_release_tag() -> Result<String, String> {
    let api_client = build_http_client(true)?;
    let api_response = api_client
        .get(GITHUB_RELEASES_LATEST_API)
        .header(header::ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .header(header::USER_AGENT, "HuaYi-Updater")
        .send()
        .await
        .map_err(|error| format!("github api request failed: {error}"))?;

    if api_response.status().is_success() {
        let payload = api_response
            .json::<GithubLatestReleaseResponse>()
            .await
            .map_err(|error| format!("failed to decode github api response: {error}"))?;
        let tag = normalize_version(payload.tag_name.as_deref().unwrap_or_default());
        if !tag.is_empty() {
            return Ok(tag);
        }
    }

    let redirect_client = build_http_client(false)?;
    let redirect_response = redirect_client
        .get(GITHUB_RELEASES_LATEST_REDIRECT)
        .header(header::USER_AGENT, "HuaYi-Updater")
        .send()
        .await
        .map_err(|error| format!("github releases redirect request failed: {error}"))?;

    if redirect_response.status() != StatusCode::FOUND
        && redirect_response.status() != StatusCode::MOVED_PERMANENTLY
        && !redirect_response.status().is_redirection()
    {
        return Err(format!(
            "failed to resolve latest release: status {}",
            redirect_response.status()
        ));
    }

    let location = redirect_response
        .headers()
        .get(header::LOCATION)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "missing location header in releases redirect".to_string())?;

    extract_tag_from_location(location)
        .ok_or_else(|| format!("failed to parse tag from releases redirect location: {location}"))
}

async fn fetch_update_manifest_from_url(manifest_url: &str) -> Result<UpdateManifest, String> {
    let client = build_http_client(true)?;
    let response = client
        .get(manifest_url)
        .header(header::ACCEPT, "application/json")
        .header(header::USER_AGENT, "HuaYi-Updater")
        .send()
        .await
        .map_err(|error| format!("update check request failed: {error}"))?;

    if !response.status().is_success() {
        return Err(format!("update check failed: {}", response.status()));
    }

    let manifest = response
        .json::<UpdateManifest>()
        .await
        .map_err(|error| format!("failed to parse update manifest: {error}"))?;

    if normalize_version(&manifest.version).is_empty() || manifest.url.trim().is_empty() {
        return Err("update manifest missing version or url".to_string());
    }

    Ok(UpdateManifest {
        version: normalize_version(&manifest.version),
        notes: manifest.notes,
        pub_date: manifest.pub_date,
        url: manifest.url,
        force: manifest.force,
    })
}

fn update_download_dir() -> Result<PathBuf, String> {
    let directory = std::env::temp_dir().join("HuaYi-update");
    std::fs::create_dir_all(&directory)
        .map_err(|error| format!("failed to create update cache directory: {error}"))?;
    Ok(directory)
}

#[tauri::command]
pub async fn check_latest_release_tag() -> Result<Option<String>, String> {
    match fetch_latest_release_tag().await {
        Ok(tag) => Ok(Some(tag)),
        Err(error) => Err(error),
    }
}

#[tauri::command]
pub async fn fetch_update_manifest(manifest_url: Option<String>) -> Result<UpdateManifest, String> {
    let url = manifest_url
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(DEFAULT_UPDATE_MANIFEST_URL);

    fetch_update_manifest_from_url(url).await
}

#[tauri::command]
pub async fn download_update_installer(
    url: String,
    version: String,
) -> Result<DownloadedInstaller, String> {
    let normalized_version = normalize_version(&version);
    if normalized_version.is_empty() {
        return Err("update version is empty".to_string());
    }

    let file_name = installer_file_name_from_url(&url, &normalized_version);
    let target_path = update_download_dir()?.join(&file_name);

    let client = build_http_client(true)?;
    let response = client
        .get(url.trim())
        .header(header::USER_AGENT, "HuaYi-Updater")
        .send()
        .await
        .map_err(|error| format!("failed to download installer: {error}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "failed to download installer: {}",
            response.status()
        ));
    }

    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("failed to read installer: {error}"))?;

    if bytes.len() < 1024 * 1024 {
        return Err("installer file is invalid: smaller than 1MB".to_string());
    }

    tokio::fs::write(&target_path, bytes)
        .await
        .map_err(|error| format!("failed to save installer: {error}"))?;

    Ok(DownloadedInstaller {
        path: target_path.to_string_lossy().to_string(),
        file_name,
    })
}

#[tauri::command]
pub async fn run_update_installer(app: AppHandle, path: String) -> Result<(), String> {
    let installer_path = PathBuf::from(path.trim());
    if !installer_path.is_file() {
        return Err("installer does not exist, please download again".to_string());
    }

    Command::new(&installer_path)
        .spawn()
        .map_err(|error| format!("failed to start installer: {error}"))?;

    app.exit(0);
    Ok(())
}

#[tauri::command]
pub async fn download_and_run_update(
    app: AppHandle,
    url: String,
    version: String,
) -> Result<(), String> {
    let installer = download_update_installer(url, version).await?;
    run_update_installer(app, installer.path).await
}
