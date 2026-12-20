use super::{is_public_https_url, read_reference_media_bytes, GenerateRequestDto};
use base64::Engine;
use serde_json::{json, Value};
use std::error::Error;
use std::time::Duration;

#[path = "grsai_references.rs"]
mod references;

const GLOBAL_BASE: &str = "https://grsaiapi.com";
const CHINA_BASE: &str = "https://grsai.dakka.com.cn";

fn alternate_base(base: &str) -> Option<&'static str> {
    match base {
        GLOBAL_BASE => Some(CHINA_BASE),
        CHINA_BASE => Some(GLOBAL_BASE),
        _ => None,
    }
}

fn network_detail(error: &reqwest::Error) -> String {
    let mut source = error as &dyn Error;
    while let Some(next) = source.source() {
        source = next;
    }
    source.to_string()
}

async fn submit<'a>(
    client: &mut reqwest::Client,
    base: &'a str,
    backup: Option<&'a str>,
    key: &str,
    body: &Value,
) -> Result<(&'a str, reqwest::Response), String> {
    let mut route = base;
    for attempt in 0..2 {
        let endpoint = format!("{route}/v1/api/generate");
        match client
            .post(&endpoint)
            .bearer_auth(key)
            .json(body)
            .timeout(Duration::from_secs(180))
            .send()
            .await
        {
            Ok(res) => return Ok((route, res)),
            Err(error)
                if error.is_connect()
                    && error.url().map(|u| u.as_str()) == Some(endpoint.as_str()) =>
            {
                if attempt == 1 {
                    return Err(format!(
                        "无法连接 Grsai（{route}）。连接详情：{}",
                        network_detail(&error)
                    ));
                }
                tracing::warn!(
                    "Grsai connection failed before submission: {}",
                    network_detail(&error)
                );
                route = backup.unwrap_or(base);
                *client = crate::ai::build_http_client_direct();
            }
            Err(error) => {
                return Err(format!(
                    "未收到 Grsai 的提交确认，请先在供应商后台核对任务。网络详情：{}",
                    network_detail(&error)
                ))
            }
        }
    }
    unreachable!()
}

async fn poll(
    client: &reqwest::Client,
    base: &str,
    key: &str,
    id: &str,
) -> Result<(reqwest::StatusCode, String), String> {
    let url = format!("{base}/v1/api/result");
    for attempt in 0..3 {
        let result = async {
            let res = client
                .get(&url)
                .query(&[("id", id)])
                .bearer_auth(key)
                .timeout(Duration::from_secs(30))
                .send()
                .await?;
            Ok::<_, reqwest::Error>((res.status(), res.text().await?))
        }
        .await;
        match result {
            Ok((status, _))
                if attempt < 2
                    && (status.is_server_error()
                        || status == reqwest::StatusCode::REQUEST_TIMEOUT) => {}
            Ok((status, text)) if !status.is_success() => {
                return Err(format!(
                    "Grsai 任务 {id} 已提交，查询结果返回 HTTP {status}：{}",
                    super::compact_response_preview(&text, 500)
                ))
            }
            Ok(response) => return Ok(response),
            Err(error) if attempt == 2 => {
                return Err(format!(
                    "Grsai 任务 {id} 已提交，暂时无法获取结果。请在供应商后台查看。网络详情：{}",
                    network_detail(&error)
                ))
            }
            Err(_) => {}
        }
        tokio::time::sleep(Duration::from_secs(1 << attempt)).await;
    }
    unreachable!()
}

fn rejected_before_creation(status: reqwest::StatusCode, text: &str) -> bool {
    if status != reqwest::StatusCode::BAD_REQUEST {
        return false;
    }
    let Ok(result) = serde_json::from_str::<Value>(text) else {
        return false;
    };
    result["id"] == ""
        && ["task_id", "taskId"].iter().all(|&key| result[key].is_null() || result[key] == "")
        && result["results"].as_array().is_none_or(Vec::is_empty)
        && result["do_not_retry"] != true
        && result["status"] == "failed"
        && result["error"]
            .as_str()
            .is_some_and(|message| message.starts_with("Parameter data type error"))
}

async fn submit_media<'a>(
    client: &mut reqwest::Client,
    base: &'a str,
    backup: Option<&'a str>,
    key: &str,
    body: &Value,
    is_video: bool,
) -> Result<(&'a str, reqwest::StatusCode, String), String> {
    let mut route = base;
    let mut alternate = backup;
    let mut compact = None;
    loop {
        let payload = compact.as_ref().unwrap_or(body);
        let (used, response) = submit(client, route, alternate, key, payload).await?;
        let status = response.status();
        let text = response.text().await.map_err(|error| {
            format!(
                "未收到 Grsai 的完整提交确认，请先在供应商后台核对任务。网络详情：{}",
                network_detail(&error)
            )
        })?;
        // HappyWan accepts these references on both official routes. Never drop
        // the voice or images, or replay an accepted or ambiguous submission.
        let allow_alternate = if is_video {
            body["model"] == "happywan"
        } else {
            body["images"].is_array()
        };
        if allow_alternate && used == base && rejected_before_creation(status, &text) {
            if let Some(next) = alternate.take() {
                if !is_video {
                    compact = references::compact_for_backup(body);
                }
                tracing::warn!(
                    "Grsai rejected {} without a task ID; trying alternate route once, compacted={}",
                    body["model"], compact.is_some()
                );
                route = next;
                *client = crate::ai::build_http_client_direct();
                continue;
            }
        }
        return Ok((used, status, text));
    }
}

async fn media(items: Option<&Vec<String>>) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for s in items.into_iter().flatten() {
        if is_public_https_url(s) || s.starts_with("data:") {
            out.push(s.clone());
        } else {
            let (bytes, mime) = read_reference_media_bytes(s).await?;
            out.push(format!(
                "data:{};base64,{}",
                mime,
                base64::engine::general_purpose::STANDARD.encode(bytes)
            ));
        }
    }
    Ok(out)
}

/// 图片模型只认这些字段。视频专用字段（duration/resolution/videos/audios/firstFrame…）
/// 混进图片请求时，Grsai 会返回
/// `Parameter data type error, please check if the parameter data type is correct.`
fn retain_fields_for_model(body: &mut Value, model: &str) {
    let is_image_model = model.starts_with("gpt-image-") || model.starts_with("nano-banana");
    if !is_image_model {
        return;
    }
    const IMAGE_KEYS: &[&str] = &[
        "model",
        "prompt",
        "images",
        "aspectRatio",
        "quality",
        "replyType",
        "imageSize",
        "background",
        "outputFormat",
        "webHook",
        "shutProgress",
    ];
    if let Some(object) = body.as_object_mut() {
        object.retain(|key, _| IMAGE_KEYS.contains(&key.as_str()));
    }
}

/// 上游对字段类型很敏感：`duration` 只收数字，`imageSize` 只收字符串，
/// 传错类型就是那条「Parameter data type error」。发之前统一纠一次。
fn sanitize_scalar_types(body: &mut Value) {
    let Some(object) = body.as_object_mut() else {
        return;
    };
    if let Some(value) = object.get("duration").cloned() {
        let fixed = match value {
            Value::Number(number) => number
                .as_i64()
                .or_else(|| {
                    let seconds = number.as_f64()?;
                    (seconds.fract() == 0.0 && (1.0..=i32::MAX as f64).contains(&seconds))
                        .then_some(seconds as i64)
                })
                .map(|seconds| json!(seconds)),
            Value::String(text) => text.trim().parse::<i64>().ok().map(|number| json!(number)),
            _ => None,
        };
        match fixed {
            Some(value) => {
                object.insert("duration".into(), value);
            }
            None => {
                object.remove("duration");
            }
        }
    }
    if let Some(value) = object.get("imageSize").cloned() {
        match value {
            Value::String(_) => {}
            Value::Number(number) => {
                object.insert("imageSize".into(), json!(number.to_string()));
            }
            _ => {
                object.remove("imageSize");
            }
        }
    }
    let null_keys: Vec<String> = object
        .iter()
        .filter(|(_, value)| value.is_null())
        .map(|(key, _)| key.clone())
        .collect();
    for key in null_keys {
        object.remove(&key);
    }
}

/// 不把剧本、音色或图片内容写入日志。
fn redact_media_fields(body: &Value) -> Value {
    let mut copy = body.clone();
    if let Some(prompt) = body["prompt"].as_str() {
        copy["prompt"] = json!(format!("<{} chars>", prompt.chars().count()));
    }
    for key in ["images", "audios", "urls"] {
        if let Some(items) = copy.get_mut(key).and_then(Value::as_array_mut) {
            for item in items.iter_mut() {
                if let Some(text) = item.as_str() {
                    *item = json!(format!("<{} chars>", text.len()));
                }
            }
        }
    }
    if let Some(items) = copy.get_mut("videos").and_then(Value::as_array_mut) {
        for item in items.iter_mut() {
            if let Some(url) = item
                .get("url")
                .and_then(Value::as_str)
                .map(|text| format!("<{} chars>", text.len()))
            {
                item["url"] = json!(url);
            }
        }
    }
    if let Some(text) = copy.get("firstFrame").and_then(Value::as_str) {
        let redacted = format!("<{} chars>", text.len());
        copy["firstFrame"] = json!(redacted);
    }
    if let Some(text) = copy.get("lastFrame").and_then(Value::as_str) {
        let redacted = format!("<{} chars>", text.len());
        copy["lastFrame"] = json!(redacted);
    }
    copy
}

pub(super) async fn generate(
    r: &GenerateRequestDto,
    base: &str,
    key: &str,
    model: &str,
) -> Result<String, String> {
    let extra = r.extra_params.as_ref().ok_or("Missing Grsai parameters")?;
    let mut body = extra
        .get("grsai_parameters")
        .filter(|p| p.is_object())
        .cloned()
        .ok_or("Missing Grsai media parameters")?;
    body["model"] = json!(model);
    body["prompt"] = json!(r.prompt);
    body["replyType"] = json!("async");
    let images = media(r.reference_images.as_ref()).await?;
    let is_video = extra
        .get("custom_provider_media_type")
        .and_then(Value::as_str)
        == Some("video");
    if !is_video {
        if !images.is_empty() {
            body["images"] = json!(images);
        }
    } else if extra.get("video_generation_mode").and_then(Value::as_str) == Some("first_last_frame")
    {
        if images.len() != 2 {
            return Err("Grsai: two frame images required".into());
        }
        body["firstFrame"] = json!(images[0]);
        body["lastFrame"] = json!(images[1]);
    } else {
        if !images.is_empty() {
            body["images"] = json!(images);
        }
        let videos = media(r.reference_videos.as_ref()).await?;
        if !videos.is_empty() {
            body["videos"] = json!(videos
                .iter()
                .map(|url| if model == "agnes-video-2.5" {
                    json!({"url":url,"requireAudio":false})
                } else {
                    json!({"url":url})
                })
                .collect::<Vec<_>>());
        }
        let audios = media(r.reference_audios.as_ref()).await?;
        if !audios.is_empty() {
            body["audios"] = json!(audios);
        }
    }
    sanitize_scalar_types(&mut body);
    retain_fields_for_model(&mut body, model);
    if model == "happywan" && !matches!(body["duration"].as_i64(), Some(2..=45)) {
        return Err("Grsai HappyWan：时长必须是 2 至 45 之间的整数秒。".into());
    }
    tracing::info!("Grsai request body: {}", redact_media_fields(&body));
    let mut client = crate::ai::build_http_client();
    let base = base.trim_end_matches('/');
    let (base, mut status, mut text) = submit_media(
        &mut client,
        base,
        alternate_base(base),
        key,
        &body,
        is_video,
    )
    .await?;
    if rejected_before_creation(status, &text) {
        tracing::warn!("Grsai {}: parameter type rejected without task ID, references={}", model, images.len());
    }
    drop(body);
    let mut id = String::new();
    for attempt in 0..=1440 {
        if !status.is_success() {
            return Err(format!(
                "Grsai HTTP {status}: {}",
                super::compact_response_preview(&text, 500)
            ));
        }
        let v: Value = serde_json::from_str(&text).map_err(|_| {
            if id.is_empty() {
                "无法读取 Grsai 的提交确认，请先在供应商后台核对任务。".to_string()
            } else {
                format!("Grsai 任务 {id} 已提交，暂时无法读取查询结果。请在供应商后台查看。")
            }
        })?;
        if !v["error"].is_null()
            || matches!(
                v["status"].as_str(),
                Some("failed" | "violation" | "error" | "cancelled" | "canceled")
            )
        {
            return Err(format!(
                "Grsai: {}",
                super::compact_response_preview(&text, 500)
            ));
        }
        if model == "nano-banana-3" || model == "nano-banana-2.1" {
            if let Some(urls) = super::serialize_image_outputs_if_multiple(&v["results"]) {
                return Ok(urls);
            }
        }
        if let Some(url) = v
            .pointer("/results/0/url")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            return Ok(url.to_string());
        }
        if id.is_empty() {
            id = v["id"].as_str().unwrap_or("").to_string();
        }
        if id.is_empty() || v["status"] == "succeeded" {
            return Err("Grsai: missing task ID or result URL".into());
        }
        if attempt == 1440 {
            break;
        }
        tokio::time::sleep(Duration::from_secs(5)).await;
        (status, text) = poll(&client, base, key, &id).await?;
    }
    Err(format!("Grsai: task timeout ({id})"))
}

#[cfg(test)]
mod tests {
    use super::{redact_media_fields, retain_fields_for_model, sanitize_scalar_types};
    use serde_json::json;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn test_server(
        responses: &[&'static str],
    ) -> (String, tokio::task::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let responses = responses.to_vec();
        let requests = tokio::spawn(async move {
            let mut requests = Vec::new();
            for response in responses {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut raw = Vec::new();
                let mut buf = [0; 1024];
                loop {
                    let n = stream.read(&mut buf).await.unwrap();
                    assert!(n > 0);
                    raw.extend_from_slice(&buf[..n]);
                    if let Some(end) = raw.windows(4).position(|b| b == b"\r\n\r\n") {
                        let headers = String::from_utf8_lossy(&raw[..end]).to_lowercase();
                        let len = headers
                            .lines()
                            .find_map(|l| l.strip_prefix("content-length: "))
                            .map(|s| s.parse::<usize>().unwrap())
                            .unwrap_or(0);
                        if raw.len() >= end + 4 + len {
                            break;
                        }
                    }
                }
                requests.push(String::from_utf8(raw).unwrap());
                stream.write_all(response.as_bytes()).await.unwrap();
            }
            requests
        });
        (base, requests)
    }

    #[tokio::test]
    async fn connect_failure_uses_backup_with_same_two_refs() {
        let (backup, requests) =
            test_server(&["HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}"]).await;
        let closed = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let primary = format!("http://{}", closed.local_addr().unwrap());
        drop(closed);
        let body = json!({"model":"nano-banana-3","images":["first","second"],"aspectRatio":"21:9","imageSize":"2K"});
        let mut client = crate::ai::build_http_client_direct();
        let (used, _) = super::submit(&mut client, &primary, Some(&backup), "mock", &body)
            .await
            .unwrap();
        assert_eq!(used, backup);
        let sent = requests.await.unwrap();
        assert!(sent[0].starts_with("POST /v1/api/generate "));
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(sent[0].split("\r\n\r\n").nth(1).unwrap())
                .unwrap(),
            body
        );
    }

    #[tokio::test]
    async fn only_definite_rejection_retries_with_references_intact() {
        let rejected = "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n{\"id\":\"\",\"status\":\"failed\",\"error\":\"Parameter data type error\"}";
        let (base, first) = test_server(&[rejected]).await;
        let (backup, second) =
            test_server(&["HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{\"id\":\"ok\"}"]).await;
        let mut client = crate::ai::build_http_client_direct();
        let body = json!({"images":["mask", "scene"], "aspectRatio":"2912x1248","quality":"auto"});
        let (route, status, _) =
            super::submit_media(&mut client, &base, Some(&backup), "mock", &body, false)
                .await
                .unwrap();
        assert_eq!(route, backup);
        assert!(status.is_success());
        for request in [first, second] {
            let sent = request.await.unwrap();
            let (_, payload) = sent[0].split_once("\r\n\r\n").unwrap();
            assert_eq!(
                serde_json::from_str::<serde_json::Value>(payload).unwrap(),
                body
            );
        }
    }

    #[test]
    fn ambiguous_or_unrelated_errors_are_not_retried() {
        for error in [
            json!({"id":"created","status":"failed","error":"Parameter data type error"}),
            json!({"status":"failed","error":"Parameter data type error"}),
            json!({"id":"","status":"failed","error":"Invalid API key"}),
            json!({"id":"","task_id":"created","status":"failed","error":"Parameter data type error"}),
            json!({"id":"","results":[{"url":"ok"}],"status":"failed","error":"Parameter data type error"}),
            json!({"id":"","do_not_retry":true,"status":"failed","error":"Parameter data type error"}),
        ] {
            assert!(!super::rejected_before_creation(
                reqwest::StatusCode::BAD_REQUEST,
                &error.to_string()
            ));
        }
    }

    const REJECTED: &str = "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n{\"id\":\"\",\"status\":\"failed\",\"error\":\"Parameter data type error, please check if the parameter data type is correct.\"}";

    #[tokio::test]
    async fn flare_backup_compacts_only_opaque_images_after_rejection() {
        use base64::Engine;
        let png = |alpha| {
            let pixels = image::RgbaImage::from_fn(512, 512, |x, y| {
                let c = ((x * 173 + y * 349 + x * y) % 256) as u8;
                image::Rgba([c, c, c, alpha])
            });
            let mut data = std::io::Cursor::new(Vec::new());
            pixels.write_to(&mut data, image::ImageFormat::Png).unwrap();
            format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(data.into_inner()))
        };
        let body = json!({
            "model":"gpt-image-2.5-flare", "aspectRatio":"auto", "quality":"auto",
            "images":[png(255), png(80), "https://example.invalid/ref.png"],
            "prompt":"test", "replyType":"async"
        });
        let (base, first) = test_server(&[REJECTED]).await;
        let (backup, second) = test_server(&["HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{\"id\":\"ok\"}"]).await;
        let mut client = crate::ai::build_http_client_direct();
        let (_, status, _) = super::submit_media(&mut client, &base, Some(&backup), "mock", &body, false).await.unwrap();
        assert!(status.is_success());
        let parse = |sent: Vec<String>| {
            assert_eq!(sent.len(), 1);
            serde_json::from_str::<serde_json::Value>(sent[0].split_once("\r\n\r\n").unwrap().1).unwrap()
        };
        assert_eq!(parse(first.await.unwrap()), body);
        let mut sent = parse(second.await.unwrap());
        let smaller = sent["images"][0].as_str().unwrap();
        assert!(smaller.starts_with("data:image/jpeg;base64,"));
        assert!(smaller.len() < body["images"][0].as_str().unwrap().len());
        sent["images"][0] = body["images"][0].clone();
        assert_eq!(sent, body);
    }

    #[tokio::test]
    async fn happywan_preserves_duration_and_references_on_alternate_route() {
        let (base, first) = test_server(&[REJECTED]).await;
        let (backup, second) =
            test_server(&["HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{\"id\":\"accepted\",\"status\":\"running\"}"]).await;
        let mut client = crate::ai::build_http_client_direct();
        let mut body = json!({
            "model":"happywan","prompt":"test","replyType":"async",
            "duration":21.0,"resolution":"480p","aspectRatio":"9:16",
            "images":["data:image/jpeg;base64,AAAA","data:image/jpeg;base64,BBBB"],
            "audios":["data:audio/mpeg;base64,CCCC"]
        });
        sanitize_scalar_types(&mut body);
        assert_eq!(body["duration"].as_i64(), Some(21));
        let (route, status, _) =
            super::submit_media(&mut client, &base, Some(&backup), "mock", &body, true)
                .await
                .unwrap();
        assert_eq!(route, backup);
        assert!(status.is_success());
        for requests in [first, second] {
            let sent = requests.await.unwrap();
            let (_, payload) = sent[0].split_once("\r\n\r\n").unwrap();
            assert_eq!(
                serde_json::from_str::<serde_json::Value>(payload).unwrap(),
                body
            );
        }
    }

    #[tokio::test]
    async fn video_replay_is_limited_to_confirmed_happywan_rejection() {
        for (model, response) in [
            ("wan-3.0", REJECTED),
            ("happywan", "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n{\"id\":\"created\",\"status\":\"failed\",\"error\":\"Parameter data type error\"}"),
            ("happywan", "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n{\"status\":\"failed\",\"error\":\"Parameter data type error\"}"),
            ("happywan", "HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n{}"),
        ] {
            let (base, first) = test_server(&[response]).await;
            let mut client = crate::ai::build_http_client_direct();
            let body = json!({"model":model, "images":["one"], "duration":21});
            let (route, _, _) = super::submit_media(
                &mut client, &base, Some("not-a-route"), "mock", &body, true,
            ).await.unwrap();
            assert_eq!(route, base);
            assert_eq!(first.await.unwrap().len(), 1);
        }
    }

    #[tokio::test]
    async fn lost_confirmation_does_not_resubmit() {
        let (base, requests) = test_server(&[""]).await;
        let mut client = crate::ai::build_http_client_direct();
        let err = super::submit(&mut client, &base, None, "mock", &json!({}))
            .await
            .unwrap_err();
        assert!(err.contains("核对任务"));
        assert_eq!(requests.await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn temporary_result_failure_retries_only_the_existing_id() {
        let (base, requests) = test_server(&[
            "HTTP/1.1 503 Busy\r\nContent-Length: 0\r\n\r\n",
            "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}",
        ])
        .await;
        let client = crate::ai::build_http_client_direct();
        let (status, _) = super::poll(&client, &base, "mock", "test-task")
            .await
            .unwrap();
        assert!(status.is_success());
        assert!(requests
            .await
            .unwrap()
            .iter()
            .all(|r| r.starts_with("GET /v1/api/result?id=test-task ")));
    }

    #[test]
    fn duration_string_becomes_number() {
        let mut body = json!({ "duration": "5" });
        sanitize_scalar_types(&mut body);
        assert_eq!(body["duration"], json!(5));
    }

    #[test]
    fn fractional_duration_is_dropped() {
        let mut body = json!({ "duration": 5.5 });
        sanitize_scalar_types(&mut body);
        assert!(body.get("duration").is_none());
    }

    #[test]
    fn numeric_image_size_becomes_string() {
        let mut body = json!({ "imageSize": 2 });
        sanitize_scalar_types(&mut body);
        assert_eq!(body["imageSize"], json!("2"));
    }

    #[test]
    fn image_models_drop_video_only_fields() {
        let mut body = json!({
            "model": "gpt-image-2.6-sunburst",
            "prompt": "x",
            "aspectRatio": "1024x1024",
            "quality": "auto",
            "duration": 5,
            "resolution": "2k",
            "firstFrame": "a",
        });
        retain_fields_for_model(&mut body, "gpt-image-2.6-sunburst");
        assert!(body.get("duration").is_none());
        assert!(body.get("resolution").is_none());
        assert!(body.get("firstFrame").is_none());
        assert_eq!(body["aspectRatio"], json!("1024x1024"));
    }

    #[test]
    fn video_models_keep_duration() {
        let mut body = json!({ "model": "minimax-h3", "duration": 5 });
        retain_fields_for_model(&mut body, "minimax-h3");
        assert_eq!(body["duration"], json!(5));
    }

    #[test]
    fn redacted_body_hides_base64() {
        let body = json!({ "images": ["data:image/png;base64,AAAA"], "prompt": "x" });
        let redacted = redact_media_fields(&body);
        assert_eq!(redacted["images"][0], json!("<26 chars>"));
        assert_eq!(redacted["prompt"], json!("<1 chars>"));
        assert_eq!(body["prompt"], json!("x"));
    }
}
