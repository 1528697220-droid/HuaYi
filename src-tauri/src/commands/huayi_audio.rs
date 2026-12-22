//! 华艺 /v1/videos 接受 HTTPS 或内嵌音频，网关负责发布临时素材。
use super::decode_tauri_asset_url_path;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::path::PathBuf;
use tokio::io::AsyncReadExt;

const MAX_AUDIO: usize = 32 * 1024 * 1024;
const MAX_BODY: usize = 64 * 1024 * 1024;
const TOO_LARGE: &str = "参考素材和提示词编码后超过 64 MB，请压缩素材或减少数量。";

// 按实际文件头判断，避免把其他本地文件当作音频发出。
fn audio_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"ID3")
        || (bytes.len() >= 4 && bytes[0] == 0xff && bytes[1] & 0xe6 == 0xe2)
    {
        Some("audio/mpeg")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WAVE") {
        Some("audio/wav")
    } else if bytes.get(4..8) == Some(b"ftyp") {
        Some("audio/mp4")
    } else if bytes.starts_with(b"OggS") {
        Some("audio/ogg")
    } else if bytes.len() >= 7 && bytes[0] == 0xff && bytes[1] & 0xf6 == 0xf0 {
        Some("audio/aac")
    } else if bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        Some("audio/webm")
    } else {
        None
    }
}

fn local_path(source: &str) -> Option<PathBuf> {
    let path = if source.starts_with("file:") {
        reqwest::Url::parse(source).ok()?.to_file_path().ok()?
    } else if let Some(decoded) = decode_tauri_asset_url_path(source) {
        PathBuf::from(decoded)
    } else {
        PathBuf::from(source)
    };
    if !path.is_absolute() || (cfg!(windows) && path.to_string_lossy().starts_with(['\\', '/'])) {
        return None;
    }
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    matches!(
        extension.as_str(),
        "mp3" | "wav" | "m4a" | "aac" | "ogg" | "opus" | "webm"
    )
    .then_some(path)
}

async fn encode(source: &str) -> Result<String, &'static str> {
    let bytes = if let Some(data) = source.strip_prefix("data:") {
        let (header, encoded) = data.split_once(',').ok_or("音频数据不完整")?;
        if !header.starts_with("audio/") || !header.ends_with(";base64") {
            return Err("音频数据格式错误");
        }
        if encoded.len() > MAX_AUDIO.div_ceil(3) * 4 {
            return Err("单个音频不能超过 32 MB");
        }
        STANDARD.decode(encoded).map_err(|_| "无法解码音频")?
    } else if source.starts_with("https://") && !source.starts_with("https://asset.localhost/") {
        let url = reqwest::Url::parse(source).map_err(|_| "音频链接无效")?;
        if url.username().is_empty()
            && url.password().is_none()
            && !matches!(
                url.host_str(),
                None | Some("localhost" | "127.0.0.1" | "[::1]")
            )
        {
            return Ok(source.to_owned());
        }
        return Err("请使用可公开访问的 HTTPS 音频链接");
    } else {
        let path = local_path(source).ok_or("请使用本地音频文件或 HTTPS 原文件链接")?;
        let file = tokio::fs::File::open(path)
            .await
            .map_err(|_| "找不到或无法打开文件，请重新选择音频")?;
        let meta = file.metadata().await.map_err(|_| "无法读取音频文件信息")?;
        if !meta.is_file() || meta.len() > MAX_AUDIO as u64 {
            return Err("请选择不超过 32 MB 的音频文件");
        }
        let mut bytes = Vec::with_capacity(meta.len() as usize);
        file.take(MAX_AUDIO as u64 + 1)
            .read_to_end(&mut bytes)
            .await
            .map_err(|_| "音频读取失败")?;
        bytes
    };
    if bytes.len() > MAX_AUDIO {
        return Err("单个音频不能超过 32 MB");
    }
    let mime = audio_mime(&bytes)
        .ok_or("文件为空、损坏或格式不支持，请使用 MP3、WAV、M4A、AAC、OGG 或 WebM")?;
    let mut data = format!("data:{mime};base64,");
    STANDARD.encode_string(&bytes, &mut data);
    Ok(data)
}

pub(super) async fn prepare(sources: &[String]) -> Result<Vec<String>, String> {
    let mut result = Vec::with_capacity(sources.len());
    let mut total = 0;
    for (index, source) in sources.iter().enumerate() {
        let audio = encode(source.trim())
            .await
            .map_err(|reason| format!("第 {} 段参考音频：{reason}。", index + 1))?;
        total += audio.len();
        if total > MAX_BODY {
            return Err(TOO_LARGE.to_owned());
        }
        result.push(audio);
    }
    Ok(result)
}

pub(super) fn check_request_size(body: &serde_json::Value) -> Result<(), String> {
    // 和网关的 JSON 上限一致，不额外分配一整份包含图片、音频的请求体。
    struct Counter(usize);
    impl std::io::Write for Counter {
        fn write(&mut self, part: &[u8]) -> std::io::Result<usize> {
            self.0 += part.len();
            Ok(part.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut count = Counter(0);
    serde_json::to_writer(&mut count, body).map_err(|_| "无法编码视频参考素材")?;
    if count.0 > MAX_BODY {
        return Err(TOO_LARGE.to_owned());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn local_voices_preserve_order_and_bytes() {
        let path = std::env::temp_dir().join(format!("角色 音色-{}.mp3", uuid::Uuid::new_v4()));
        let bytes = b"ID3\x03\x00\x00\x00\x00\x00\x00";
        tokio::fs::write(&path, bytes).await.unwrap();
        let url = reqwest::Url::from_file_path(&path).unwrap();
        let remote = "https://example.org/voice.mp3?x=1";
        let encoded = format!("data:audio/mpeg;base64,{}", STANDARD.encode(bytes));
        let sources = vec![
            path.to_string_lossy().into_owned(),
            remote.to_string(),
            url.to_string(),
            format!(
                "https://asset.localhost/{}",
                urlencoding::encode(&path.to_string_lossy())
            ),
            encoded.clone(),
        ];
        let result = prepare(&sources).await;
        tokio::fs::remove_file(&path).await.unwrap();
        assert_eq!(
            result.unwrap(),
            [
                encoded.clone(),
                remote.to_string(),
                encoded.clone(),
                encoded.clone(),
                encoded
            ]
        );
        let error = prepare(&sources[1..3]).await.unwrap_err();
        assert!(error.contains("第 2 段") && !error.contains("音色-"));
    }

    #[tokio::test]
    async fn invalid_voice_never_silently_becomes_text_only() {
        for bad in [
            "",
            "http://example.org/voice.mp3",
            "data:audio/mp3;base64,AAAA",
            "data:audio/wav;base64,??",
            "https://localhost/a.mp3",
        ] {
            assert!(prepare(&[bad.to_owned()]).await.is_err());
        }
        assert!(prepare(&[]).await.unwrap().is_empty());
        let path = std::env::temp_dir().join(format!("large-{}.wav", uuid::Uuid::new_v4()));
        let file = tokio::fs::File::create(&path).await.unwrap();
        file.set_len(MAX_AUDIO as u64 + 1).await.unwrap();
        drop(file);
        let result = prepare(&[path.to_string_lossy().into_owned()]).await;
        tokio::fs::remove_file(path).await.unwrap();
        assert!(result.unwrap_err().contains("32 MB"));
    }

    #[test]
    fn gateway_audio_types() {
        assert_eq!(audio_mime(b"RIFF0000WAVE"), Some("audio/wav"));
        assert_eq!(audio_mime(b"0000ftypM4A "), Some("audio/mp4"));
        assert_eq!(audio_mime(b"OggS"), Some("audio/ogg"));
        assert_eq!(audio_mime(b"\xff\xfb\x90\x00"), Some("audio/mpeg"));
        assert_eq!(
            audio_mime(b"\xff\xf1\x00\x00\x00\x00\x00"),
            Some("audio/aac")
        );
        assert_eq!(audio_mime(b"fLaC"), None);
    }
}
