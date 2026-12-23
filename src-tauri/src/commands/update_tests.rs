use super::*;
use serde_json::json;

fn releases() -> serde_json::Value {
    let windows = json!({"version":"2.1.1", "url":format!("{DOWNLOAD_ROOT}/2.1.1/Huayi-Canvas_2.1.1_x64-setup.exe"), "notes":"Windows"});
    let mac = json!({"version":"2.1.0","url":format!("{DOWNLOAD_ROOT}/v2.1.0/Huayi-Canvas_2.1.0_universal.dmg"), "notes":"Mac", "size":120387253});
    let mut data = windows.clone();
    data["force"] = json!(true);
    data["platforms"] = json!({"windows":windows,"macos":mac});
    data
}

#[test]
fn independent_versions_and_notes() {
    let mac = select_manifest(releases(), "macos").unwrap();
    assert_eq!(mac.version, "2.1.0");
    assert_eq!(mac.notes.as_deref(), Some("Mac"));
    assert_eq!(mac.size, Some(120387253));
    assert!(mac.url.ends_with(".dmg"));
    assert!(serde_json::to_value(&mac).unwrap().get("force").is_none());
    let win = select_manifest(releases(), "windows").unwrap();
    assert_eq!(win.version, "2.1.1");
    assert_eq!(win.notes.as_deref(), Some("Windows"));
    assert!(win.url.ends_with(".exe"));
}

#[test]
fn legacy_windows_never_offered_to_mac() {
    let mut data = releases();
    data["platforms"].as_object_mut().unwrap().remove("macos");
    assert!(select_manifest(data.clone(), "macos").is_err());
    data.as_object_mut().unwrap().remove("platforms");
    assert!(select_manifest(data.clone(), "macos").is_err());
    assert!(select_manifest(data, "windows").is_ok());
}

#[test]
fn wrong_platform_version_or_origin_is_rejected() {
    let mut data = releases();
    data["platforms"]["macos"] = data["platforms"]["windows"].clone();
    assert!(select_manifest(data, "macos").is_err());
    let mac = select_manifest(releases(), "macos").unwrap();
    assert!(installer_name("windows", &mac.url, &mac.version).is_err());
    assert!(installer_name("macos", &mac.url, "2.1.1").is_err());
    assert!(installer_name(
        "macos",
        &mac.url.replace("github.com", "example.org"),
        "2.1.0"
    )
    .is_err());
}

#[test]
fn check_size_and_disk_image_trailer_before_launch() {
    let mut bytes = vec![0; 1024 * 1024];
    let size = bytes.len();
    bytes[..2].copy_from_slice(b"MZ");
    assert!(validate_installer("windows", &bytes, None).is_ok());
    assert!(validate_installer("macos", &bytes, None).is_err());
    bytes.fill(0);
    bytes[size - 512..size - 508].copy_from_slice(b"koly");
    assert!(validate_installer("macos", &bytes, Some(size as u64)).is_ok());
    assert!(validate_installer("macos", &bytes, Some(size as u64 + 1)).is_err());
    assert!(validate_installer("windows", &bytes, None).is_err());
    assert!(validate_installer("macos", &bytes[..256], None).is_err());
}
