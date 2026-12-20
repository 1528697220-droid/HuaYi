use super::{
    decode_tauri_asset_url_path, find_task_id, read_reference_media_bytes, GenerateRequestDto,
};
use reqwest::{Client, RequestBuilder};
use serde_json::{json, Value};
use std::time::Duration;

const BASE: &str = "https://gzydjh.top/v1";

pub(super) async fn prices(key: &str) -> Result<Value, String> {
    let client = crate::ai::build_http_client();
    if let Ok(response) = read_json(client.get(format!("{BASE}/pricing")).bearer_auth(key)).await {
        let prices = parse_pricing(&response);
        if !prices.is_empty() {
            return Ok(Value::Object(prices));
        }
    }
    // Legacy /models returns yuan, unlike /pricing which returns fen.
    let catalog = read_json(
        client.get(format!("{BASE}/models")).bearer_auth(key),
    )
    .await?;
    let models = catalog["data"]
        .as_array()
        .ok_or("JIK: missing model list")?;
    let mut prices = serde_json::Map::new();
    for model in models {
        if let (Some(id), Some(price)) = (
            model["id"].as_str(),
            model["pricing"]["your_price"].as_f64(),
        ) {
            if price >= 0.0 {
                prices.insert(id.to_owned(), json!(price));
            }
        }
    }
    Ok(Value::Object(prices))
}

fn parse_pricing(response: &Value) -> serde_json::Map<String, Value> {
    let mut prices = serde_json::Map::new();
    if let Some(items) = response["items"].as_array() {
        for item in items {
            if let (Some(id), Some(fen)) = (item["model"].as_str(), item["price"].as_f64()) {
                if !id.is_empty() && fen >= 0.0 {
                    prices.insert(id.to_owned(), json!(fen / 100.0));
                }
            }
        }
    }
    prices
}

#[test]
fn jik_pricing_preserves_fractional_fen() {
    let rates = parse_pricing(&json!({"items":[
        {"model":"video-happywan-720p","price":24},
        {"model":"video-happywan-prime-480p","price":19.5},
        {"model":"invalid","price":-1}
    ]}));
    assert_eq!(rates.len(), 2);
    assert_eq!(rates["video-happywan-720p"], 0.24);
    assert_eq!(rates["video-happywan-prime-480p"], 0.195);
}

fn retry_prohibited(value: &Value) -> bool {
    value["do_not_retry"] == true || value["error"]["do_not_retry"] == true
}

fn error_detail(value: &Value) -> String {
    let error = value.get("error").unwrap_or(value);
    if retry_prohibited(value) {
        return format!("\"do_not_retry\":true {error}");
    }
    error.to_string()
}

#[test]
fn jik_rejection_preserves_no_retry() {
    let detail = error_detail(&json!({"error":{"code":"BLOCKED"},"do_not_retry":true}));
    assert!(detail.contains("\"do_not_retry\":true") && detail.contains("BLOCKED"));
    assert!(retry_prohibited(&json!({"error":{"do_not_retry":true}})));
    assert!(!retry_prohibited(&json!({"error":null})));
    assert!(!error_detail(&json!({"error":"busy"})).contains("do_not_retry"));
}

async fn read_json(request: RequestBuilder) -> Result<Value, String> {
    let response = request
        .timeout(Duration::from_secs(120))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = response.status();
    let value: Value = response
        .json()
        .await
        .map_err(|e| format!("JIK HTTP {}: {}", status, e))?;
    if !status.is_success() || value.get("error").is_some_and(|e| !e.is_null()) {
        return Err(format!(
            "JIK HTTP {}: {}",
            status,
            error_detail(&value)
        ));
    }
    Ok(value)
}

pub(super) async fn test_connection(key: &str) -> Result<String, String> {
    read_json(
        crate::ai::build_http_client()
            .get(format!("{BASE}/account"))
            .bearer_auth(key),
    )
    .await?;
    Ok("JIK API OK".into())
}

async fn reference_urls(
    client: &Client,
    key: &str,
    sources: &[String],
) -> Result<Vec<String>, String> {
    let mut urls = Vec::with_capacity(sources.len());
    for source in sources {
        let local = decode_tauri_asset_url_path(source);
        if local.is_none() && source.starts_with("https://") {
            urls.push(source.clone());
            continue;
        }
        let (bytes, mime) = read_reference_media_bytes(local.as_deref().unwrap_or(source)).await?;
        let result = read_json(
            client
                .post(format!("{BASE}/upload"))
                .bearer_auth(key)
                .header("Content-Type", mime)
                .body(bytes),
        )
        .await?;
        let url = result["url"]
            .as_str()
            .filter(|url| url.starts_with("https://"))
            .ok_or("JIK upload returned no HTTPS URL")?;
        urls.push(url.to_string());
    }
    Ok(urls)
}

pub(super) async fn generate(
    request: &GenerateRequestDto,
    key: &str,
    model: &str,
) -> Result<String, String> {
    let image = request
        .extra_params
        .as_ref()
        .and_then(|p| p.get("custom_provider_protocol"))
        .and_then(Value::as_str)
        == Some("jik-image");
    generate_with_kind(request, key, model, image).await
}

/// 用户把即客网关配成「自定义供应商」时（base_url 为 gzydjh.top），
/// 按 custom_provider_media_type 区分图片/视频，走同一套即客上传与请求格式。
pub(super) async fn generate_custom(
    request: &GenerateRequestDto,
    key: &str,
    model: &str,
) -> Result<String, String> {
    let image = request
        .extra_params
        .as_ref()
        .and_then(|p| p.get("custom_provider_media_type"))
        .and_then(Value::as_str)
        == Some("image");
    generate_with_kind(request, key, model, image).await
}

async fn generate_with_kind(
    request: &GenerateRequestDto,
    key: &str,
    model: &str,
    image: bool,
) -> Result<String, String> {
    let client = crate::ai::build_http_client();
    let extra = request.extra_params.as_ref();
    let frames = !image
        && extra
            .and_then(|p| p.get("video_generation_mode"))
            .and_then(Value::as_str)
            == Some("first_last_frame");
    // Old video jobs lack jik_parameters. Keep their original duration when resumed.
    let mut body = extra.and_then(|p| p.get("jik_parameters")).filter(|v| v.is_object()).cloned().unwrap_or_else(|| {
        if image { json!({ "async":true, "aspect_ratio":request.aspect_ratio }) }
        else { json!({ "duration":extra.and_then(|p| p.get("duration_seconds")).and_then(Value::as_u64).unwrap_or(5), "aspect_ratio": request.aspect_ratio }) }
    });
    body["model"] = json!(model);
    body["prompt"] = json!(request.prompt);
    for (field, sources) in [
        ("extra_images", &request.reference_images),
        ("extra_videos", &request.reference_videos),
        ("extra_audios", &request.reference_audios),
    ] {
        if let Some(sources) = sources.as_ref().filter(|s| !s.is_empty()) {
            let urls = reference_urls(&client, key, sources).await?;
            if image {
                if field != "extra_images" {
                    return Err("JIK: image model only accepts image references".into());
                }
                body["image_url"] = json!(urls);
            } else if frames {
                if field != "extra_images" || urls.len() > 2 {
                    return Err("JIK: invalid frame references".into());
                }
                body["first_frame_url"] = json!(urls[0]);
                if let Some(last) = urls.get(1) {
                    body["last_frame_url"] = json!(last);
                }
            } else {
                body[field] = json!(urls);
            }
        }
    }
    let endpoint = format!(
        "{BASE}/{}",
        if image {
            "images/generations"
        } else {
            "videos"
        }
    );
    let created = read_json(client.post(&endpoint).bearer_auth(key).json(&body)).await
        .map_err(|error| {
            if error.starts_with("JIK HTTP 4") || error.contains("\"do_not_retry\":true") {
                error
            } else {
                format!("JIK submission unconfirmed: {error}")
            }
        })?;
    if created["status"] == "failed" || retry_prohibited(&created) {
        return Err(format!("JIK: {}", error_detail(&created)));
    }
    if image {
        if let Some(url) = created
            .pointer("/data/0/url")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            return Ok(url.to_owned());
        }
    }
    let id = find_task_id(&created).ok_or("JIK returned no task ID")?;
    let endpoint = format!("{endpoint}/{}", urlencoding::encode(&id));
    let deadline = tokio::time::Instant::now() + Duration::from_secs(3600);
    while tokio::time::Instant::now() < deadline {
        tokio::time::sleep(Duration::from_secs(if image { 5 } else { 8 })).await;
        let response = match client
            .get(&endpoint)
            .bearer_auth(key)
            .timeout(Duration::from_secs(30))
            .send()
            .await
        {
            Ok(response) => response,
            Err(_) => continue,
        };
        let status = response.status();
        let transient = status.is_server_error() || status.as_u16() == 429;
        let value = match response.json::<Value>().await {
            Ok(value) => value,
            Err(_) if transient => continue,
            Err(_) => return Err(format!("JIK {id}: query unconfirmed (HTTP {status})")),
        };
        if retry_prohibited(&value) {
            return Err(format!("JIK {id} (HTTP {status}): {}", error_detail(&value)));
        }
        if transient {
            continue;
        }
        if value["status"] == "failed" {
            return Err(format!("JIK {id} (HTTP {status}): {}", error_detail(&value)));
        }
        if !status.is_success() {
            return Err(format!("JIK {id}: query unconfirmed (HTTP {status})"));
        }
        if value["status"] == "completed" {
            return value
                .pointer(if image { "/data/0/url" } else { "/video_url" })
                .and_then(Value::as_str)
                .filter(|url| !url.is_empty())
                .map(str::to_owned)
                .ok_or_else(|| format!("JIK {id}: completed without result URL"));
        }
    }
    Err(format!(
        "JIK: 任务查询超时，可凭任务 ID {id} 到供应商后台取回结果。"
    ))
}
