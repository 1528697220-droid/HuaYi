use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::Value;

// A local fallback budget, not a documented provider limit. Only used after a
// confirmed rejection; never change the original project files or output size.
fn compact_image(source: &str) -> Option<String> {
    let (meta, data) = source.split_once(',')?;
    if !matches!(meta, "data:image/jpeg;base64" | "data:image/png;base64") {
        return None;
    }
    let bytes = STANDARD.decode(data).ok()?;
    let reader = image::ImageReader::new(std::io::Cursor::new(&bytes))
        .with_guessed_format().ok()?;
    let (width, height) = reader.into_dimensions().ok()?;
    if u64::from(width) * u64::from(height) > 32_000_000 {
        return None;
    }
    let image = image::load_from_memory(&bytes).ok()?;
    if image.color().has_alpha() && image.to_rgba8().pixels().any(|p| p[3] != 255) {
        return None;
    }
    let mut best = None;
    let mut limit = bytes.len();
    for (edge, quality) in [(1536, 88), (1152, 82), (1024, 76)] {
        let resized = super::super::resize_reference_image_to_max_edge(&image, edge);
        let (encoded, _) = super::super::encode_jpeg_reference(resized, quality).ok()?;
        if encoded.len() < limit {
            limit = encoded.len();
            best = Some(encoded);
        }
        if limit <= 144 * 1024 {
            break;
        }
    }
    best.map(|bytes| format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes)))
}

pub(super) fn compact_for_backup(body: &Value) -> Option<Value> {
    let model = body["model"].as_str()?;
    if !model.starts_with("gpt-image-") && !model.starts_with("nano-banana") {
        return None;
    }
    let mut backup = None;
    for (index, value) in body["images"].as_array()?.iter().enumerate() {
        if let Some(smaller) = value.as_str().and_then(compact_image) {
            let copy = backup.get_or_insert_with(|| body.clone());
            copy["images"][index] = Value::String(smaller);
        }
    }
    backup
}
