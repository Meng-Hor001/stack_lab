use super::{execute, Command, Duration, Result};

const FAILURE: &str = "Could not check GitHub releases. Check your connection and try again.";

fn version(value: &str) -> Option<[u32; 3]> {
    let mut parts = value.split('.');
    let mut numbers = [0; 3];
    for number in &mut numbers {
        let part = parts.next()?;
        *number = part.parse().ok()?;
        if number.to_string() != part {
            return None;
        }
    }
    parts.next().is_none().then_some(numbers)
}

fn newer(raw: &str, installed: &str) -> Result<Option<String>> {
    let release: serde_json::Value = serde_json::from_str(raw).map_err(|_| FAILURE)?;
    let tag = release["tag_name"]
        .as_str()
        .and_then(|s| s.strip_prefix('v'))
        .ok_or(FAILURE)?;
    Ok((version(tag).ok_or(FAILURE)? > version(installed).ok_or(FAILURE)?).then(|| tag.to_owned()))
}

pub fn latest() -> Result<Option<String>> {
    let mut curl = Command::new(if cfg!(windows) {
        "curl.exe"
    } else {
        "/usr/bin/curl"
    });
    curl.env_clear();
    #[cfg(windows)]
    if let Some(root) = std::env::var_os("SystemRoot") {
        curl.env("SystemRoot", root);
    }
    curl.args([
        "-q",
        "--silent",
        "--fail",
        "--proto",
        "=https",
        "--max-time",
        "8",
        "--max-filesize",
        "524288",
        "--user-agent",
        "StackLab-Desktop",
        "https://api.github.com/repos/Meng-Hor001/stack_lab/releases/latest",
    ]);
    let raw = execute(curl, false, Duration::from_secs(10)).map_err(|_| FAILURE)?;
    newer(&raw, env!("CARGO_PKG_VERSION"))
}

pub fn stable(value: &str) -> bool {
    value.len() <= 32 && version(value).is_some()
}

#[derive(serde::Serialize)]
pub struct Offer {
    pub version: String,
    pub notes: Option<String>,
    pub installable: bool,
}

fn artifact(app: &tauri::AppHandle) -> Option<&'static str> {
    use tauri::utils::{config::BundleType, platform::bundle_type};
    let key = app.config().plugins.0.get("updater")?["pubkey"].as_str()?;
    if key.is_empty() || tauri::is_dev() {
        return None;
    }
    match bundle_type()? {
        BundleType::Nsis if cfg!(all(windows, target_arch = "x86_64")) => Some("x64-setup.exe"),
        BundleType::App if cfg!(target_os = "macos") => Some("mac-universal.app.tar.gz"),
        BundleType::AppImage
            if cfg!(all(target_os = "linux", target_arch = "x86_64"))
                && std::env::var_os("APPIMAGE").is_some() =>
        {
            Some("amd64.AppImage")
        }
        // The Arch package may reuse a binary patched during Debian bundling.
        BundleType::Deb
            if cfg!(all(target_os = "linux", target_arch = "x86_64"))
                && std::path::Path::new("/var/lib/dpkg/info/stack-lab.list").is_file()
                && !std::path::Path::new("/etc/arch-release").exists() =>
        {
            Some("amd64.deb")
        }
        _ => None,
    }
}

fn approved_url(url: &str, release: &str, filename: &str) -> bool {
    let asset = if filename == "mac-universal.app.tar.gz" {
        format!("StackLab-{release}-{filename}")
    } else {
        format!("StackLab_{release}_{filename}")
    };
    stable(release)
        && url
            == format!(
                "https://github.com/Meng-Hor001/stack_lab/releases/download/v{release}/{asset}"
            )
}

pub async fn candidate(app: &tauri::AppHandle) -> Result<Option<tauri_plugin_updater::Update>> {
    use tauri_plugin_updater::UpdaterExt;
    let filename = artifact(app).ok_or("Use Downloads to update this installation.")?;
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| FAILURE)?;
    let update = updater.check().await.map_err(|_| FAILURE)?;
    if let Some(item) = &update {
        if !approved_url(item.download_url.as_str(), &item.version, filename)
            || item.signature.is_empty()
        {
            return Err("Unexpected update package. Check the official release.".into());
        }
    }
    Ok(update)
}

pub async fn check(app: &tauri::AppHandle) -> Result<Option<Offer>> {
    match candidate(app).await {
        Ok(update) => Ok(update.map(|item| Offer {
            version: item.version,
            notes: item.body.map(|body| body.chars().take(1800).collect()),
            installable: true,
        })),
        // Unsupported installs and older releases without a manifest retain manual downloads.
        Err(_) => tauri::async_runtime::spawn_blocking(latest)
            .await
            .map_err(|_| FAILURE)?
            .map(|release| {
                release.map(|version| Offer {
                    version,
                    notes: None,
                    installable: false,
                })
            }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn updater_requires_exact_release_platform_and_origin() {
        let url="https://github.com/Meng-Hor001/stack_lab/releases/download/v1.9.1/StackLab_1.9.1_x64-setup.exe";
        assert!(approved_url(url, "1.9.1", "x64-setup.exe"));
        assert!(!approved_url(url, "1.9.2", "x64-setup.exe"));
        assert!(!approved_url(url, "1.9.1", "amd64.deb"));
        assert!(!approved_url(
            &url.replace("github.com", "other.test"),
            "1.9.1",
            "x64-setup.exe"
        ));
        assert!(!stable("1.9.1-beta"));
    }
    #[test]
    fn only_newer_stable_versions_are_offered() {
        let check = |v: &str| newer(&serde_json::json!({"tag_name":v}).to_string(), "0.1.3");
        assert_eq!(check("v0.1.10").unwrap().as_deref(), Some("0.1.10"));
        for tag in ["v0.1.3", "v0.0.99"] {
            assert!(check(tag).unwrap().is_none());
        }
        for tag in ["v0.2.0-beta", "v1.2.3.4", "v1.2.03", "https://example.org"] {
            assert!(check(tag).is_err());
        }
        assert!(newer("{}", "0.1.3").is_err());
    }
}

#[test]
#[ignore = "requires disposable signing fixtures from scripts/check-updater.py"]
fn signed_feed() {
    use tauri_plugin_updater::UpdaterExt;
    let dir = std::path::PathBuf::from(std::env::var_os("STACKLAB_UPDATE_FIXTURE").unwrap());
    let public = std::fs::read_to_string(dir.join("test.key.pub")).unwrap();
    let manifest: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.join("latest.json")).unwrap()).unwrap();
    let mut context = tauri::test::mock_context(tauri::test::noop_assets());
    context.config_mut().plugins.0.insert("updater".into(),serde_json::json!({
        "pubkey":public.trim(),"requireSignedVersion":true,"endpoints":["https://example.test/latest.json"]
    }));
    let app = tauri::test::mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    for (target, filename) in [
        ("windows-x86_64-nsis", "x64-setup.exe"),
        ("darwin-aarch64-app", "mac-universal.app.tar.gz"),
        ("darwin-x86_64-app", "mac-universal.app.tar.gz"),
        ("linux-x86_64-deb", "amd64.deb"),
        ("linux-x86_64-appimage", "amd64.AppImage"),
    ] {
        let updater = app.updater_builder().target(target).build().unwrap();
        let update = updater.restore_update(manifest.clone()).unwrap().unwrap();
        assert!(approved_url(
            update.download_url.as_str(),
            &update.version,
            filename
        ));
        let asset = update
            .download_url
            .path_segments()
            .unwrap()
            .next_back()
            .unwrap();
        let bytes = std::fs::read(dir.join(asset)).unwrap();
        update.verify(&bytes).unwrap();
        let mut tampered = bytes.clone();
        tampered[0] ^= 1;
        assert!(update.verify(&tampered).is_err());
        let mut changed = manifest.clone();
        changed["version"] = "99.0.0".into();
        assert!(updater
            .restore_update(changed)
            .unwrap()
            .unwrap()
            .verify(&bytes)
            .is_err());
    }
}
