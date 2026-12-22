//! Huayi receipts contain only the remote id. This module never creates a job.
use super::{
    active_non_resumable_job_ids, custom_video_cache_dir, extract_retry_after_seconds,
    is_failed_custom_task_status, is_succeeded_custom_task_status, now_ms, update_generation_job,
};
use reqwest::{Client, Response};
use rusqlite::{params, Connection};
use serde_json::Value;
use std::time::Duration;
use tauri::AppHandle;

pub(super) const BASE: &str = "https://huayi-canvas.top/v1";
pub(super) const UNCONFIRMED: &str = "视频提交结果待核实，请先查看原任务，勿重复提交。";

pub(super) fn valid_id(id: &str) -> bool {
    id.starts_with("vid_")
        && (5..=128).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

pub(super) fn save(db: &Connection, job: &str, task: &str) -> Result<(), String> {
    if valid_id(task)
        && matches!(
            db.execute(
                "UPDATE ai_generation_jobs SET resumable=1,external_task_id=?1,updated_at=?2
         WHERE job_id=?3 AND status='running' AND provider_id='custom-huayi'
         AND (external_task_id IS NULL OR external_task_id=?1)",
                params![task, now_ms(), job]
            ),
            Ok(1)
        )
    {
        return Ok(());
    }
    Err(format!(
        "视频查询待核实，未能保存任务号 {task}，请勿重复提交。"
    ))
}

pub(super) fn transient(status: u16) -> bool {
    matches!(status, 408 | 425 | 429 | 500..=599)
}

pub(super) fn delay(failures: u32, retry_after: u64) -> u64 {
    (3u64 << failures.saturating_sub(1).min(4))
        .min(30)
        .max(retry_after.min(300))
}

enum Step {
    Pending(u64),
    Retry(u64),
    Done(String),
}

fn check(response: &Response, content: bool) -> Result<Option<Step>, String> {
    let status = response.status().as_u16();
    if transient(status) || (content && status == 409) {
        let after = response
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok())
            .unwrap_or_default();
        return Ok(Some(Step::Retry(after)));
    }
    if !response.status().is_success() {
        return Err(format!(
            "视频查询待核实（HTTP {status}），请核对原账号及任务记录，勿重复提交。"
        ));
    }
    Ok(None)
}

async fn query(client: &Client, base: &str, key: &str, id: &str) -> Result<Step, String> {
    let url = format!("{base}/videos/{id}");
    let Ok(response) = client
        .get(&url)
        .bearer_auth(key)
        .timeout(Duration::from_secs(30))
        .send()
        .await
    else {
        return Ok(Step::Retry(0));
    };
    if let Some(step) = check(&response, false)? {
        return Ok(step);
    }
    let Ok(body) = response.json::<Value>().await else {
        return Ok(Step::Retry(0));
    };
    if body["id"].as_str() != Some(id) {
        return Ok(Step::Retry(0));
    }
    let state = body["status"].as_str().unwrap_or_default();
    if is_failed_custom_task_status(state) || matches!(state, "expired" | "refunded") {
        return Err(format!("视频任务失败（{id}，{state}）"));
    }
    if !is_succeeded_custom_task_status(state) {
        return Ok(match state {
            "unknown" | "" => Step::Retry(30),
            _ => Step::Pending(extract_retry_after_seconds(&body)),
        });
    }

    // Never forward the credential to a URL from the receipt or response.
    let Ok(media) = client
        .get(format!("{url}/content"))
        .bearer_auth(key)
        .timeout(Duration::from_secs(900))
        .send()
        .await
    else {
        return Ok(Step::Retry(0));
    };
    if let Some(step) = check(&media, true)? {
        return Ok(step);
    }
    let kind = media
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !kind.starts_with("video/") && !kind.starts_with("application/octet-stream") {
        return Ok(Step::Retry(0));
    }
    let Ok(bytes) = media.bytes().await else {
        return Ok(Step::Retry(0));
    };
    if bytes.len() < 1024 {
        return Ok(Step::Retry(0));
    }
    let error = || format!("视频查询待核实，原任务 {id} 已完成，但无法保存文件，请检查磁盘空间。");
    let dir = custom_video_cache_dir().ok_or_else(error)?;
    tokio::fs::create_dir_all(&dir).await.map_err(|_| error())?;
    let file = dir.join(format!("{id}.mp4"));
    tokio::fs::write(&file, bytes).await.map_err(|_| error())?;
    Ok(Step::Done(file.to_string_lossy().into_owned()))
}

pub(super) async fn poll(
    key: &str,
    id: &str,
    job: Option<(&AppHandle, &str)>,
) -> Result<String, String> {
    let client = crate::ai::build_http_client();
    let mut failures = 0;
    let mut previous = None;
    for _ in 0..1200 {
        let (seconds, notice) = match query(&client, BASE, key, id).await? {
            Step::Done(result) => return Ok(result),
            Step::Pending(wait) => {
                failures = 0;
                (wait, None)
            }
            Step::Retry(after) => {
                failures += 1;
                let wait = delay(failures, after);
                (
                    wait,
                    Some(format!(
                        "暂未取回视频，{wait} 秒后继续查询原任务，无需重新生成。"
                    )),
                )
            }
        };
        if previous != notice {
            if let Some((app, local)) = job {
                let _ = update_generation_job(app, local, "running", None, notice.as_deref());
            }
            previous = notice;
        }
        tokio::time::sleep(Duration::from_secs(seconds)).await;
    }
    Err(format!(
        "视频查询待核实，原任务 {id} 长时间未返回结果，请勿重复提交。"
    ))
}

pub(super) fn resume(app: AppHandle, local: String, task: String, key: String) {
    tauri::async_runtime::spawn(async move {
        let result = poll(key.trim(), &task, Some((&app, &local))).await;
        let saved = match result {
            Ok(path) => update_generation_job(&app, &local, "succeeded", Some(&path), None),
            Err(error) => update_generation_job(&app, &local, "failed", None, Some(&error)),
        };
        if let Err(e) = saved {
            tracing::warn!("Unable to save video job outcome: {}", e);
        }
        active_non_resumable_job_ids().write().await.remove(&local);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn receipt_is_immutable_and_limited_to_the_original_job() {
        let db = Connection::open_in_memory().unwrap();
        super::super::ensure_generation_jobs_table(&db).unwrap();
        db.execute(
            "INSERT INTO ai_generation_jobs (job_id,provider_id,status,created_at,updated_at)
            VALUES ('local','custom-huayi','running',1,1)",
            [],
        )
        .unwrap();
        assert!(save(&db, "local", "vid_../wrong").is_err());
        save(&db, "local", "vid_123-abc").unwrap();
        assert!(save(&db, "local", "vid_other").is_err());
        let receipt: (bool, String, Option<String>) = db
            .query_row(
                "SELECT resumable,external_task_id,external_task_meta_json FROM ai_generation_jobs",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(receipt, (true, "vid_123-abc".into(), None));
        assert_eq!(
            (1..=6).map(|i| delay(i, 0)).collect::<Vec<_>>(),
            [3, 6, 12, 24, 30, 30]
        );
        assert_eq!(delay(1, 45), 45);
    }

    #[tokio::test]
    async fn gateway_errors_and_truncated_download_only_repeat_get() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            for (suffix, code, body) in [
                ("", 502, ""),
                ("", 429, ""),
                ("", 200, "{"),
                ("", 200, r#"{"id":"vid_test","status":"in_progress"}"#),
                ("", 200, r#"{"id":"vid_test","status":"completed"}"#),
                ("/content", 503, ""),
                ("", 200, r#"{"id":"vid_test","status":"failed"}"#),
                ("", 401, ""),
            ] {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut buf = [0; 4096];
                let n = socket.read(&mut buf).await.unwrap();
                assert!(String::from_utf8_lossy(&buf[..n])
                    .starts_with(&format!("GET /videos/vid_test{suffix} HTTP/")));
                socket.write_all(format!("HTTP/1.1 {code} Mock\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();
            }
        });
        let client = Client::builder().no_proxy().build().unwrap();
        for code in [0, 0, 0, 1, 0, 2, 2] {
            let actual = match query(&client, &base, "fake", "vid_test").await {
                Ok(Step::Retry(_)) => 0,
                Ok(Step::Pending(_)) => 1,
                Err(_) => 2,
                _ => 3,
            };
            assert_eq!(actual, code);
        }
        server.await.unwrap();
    }
}
