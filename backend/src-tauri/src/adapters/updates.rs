use super::{execute, Command, Duration, Result};

const FAILURE: &str = "Could not check for updates. Check your connection and try again.";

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

const PACMAN: &str = "x86_64.pkg.tar.zst";

/// True for a pacman database entry of this package, such as `stacklab-1.14.0-1`.
#[cfg(any(target_os = "linux", test))]
fn pacman_entry(name: &str) -> bool {
    name.strip_prefix("stacklab-")
        .and_then(|rest| rest.split_once('-'))
        .is_some_and(|(release, revision)| stable(release) && revision.parse::<u32>().is_ok())
}

#[cfg(target_os = "linux")]
fn installed_by_pacman() -> bool {
    cfg!(target_arch = "x86_64")
        && std::path::Path::new("/usr/bin/pacman").is_file()
        && std::path::Path::new("/usr/bin/pkexec").is_file()
        && std::env::current_exe()
            .is_ok_and(|path| path == std::path::Path::new("/usr/bin/stacklab"))
        && std::fs::read_dir("/var/lib/pacman/local").is_ok_and(|entries| {
            entries
                .flatten()
                .any(|entry| entry.file_name().to_str().is_some_and(pacman_entry))
        })
}

fn artifact(app: &tauri::AppHandle) -> Option<&'static str> {
    use tauri::utils::{config::BundleType, platform::bundle_type};
    let key = app.config().plugins.0.get("updater")?["pubkey"].as_str()?;
    if key.is_empty() || tauri::is_dev() {
        return None;
    }
    // The Arch package can carry a binary patched for another bundle, so pacman decides first.
    #[cfg(target_os = "linux")]
    if installed_by_pacman() {
        return Some(PACMAN);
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
    } else if filename == PACMAN {
        format!("stacklab-{release}-1-{filename}")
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
    let mut builder = app.updater_builder().timeout(Duration::from_secs(15));
    if filename == PACMAN {
        builder = builder.target("linux-x86_64-pacman");
    }
    let updater = builder.build().map_err(|_| FAILURE)?;
    let update = updater.check().await.map_err(|_| FAILURE)?;
    if let Some(item) = &update {
        if !approved_url(item.download_url.as_str(), &item.version, filename)
            || item.signature.is_empty()
        {
            return Err("Unexpected update package. Check for updates again later.".into());
        }
    }
    Ok(update)
}

/// Installs bytes that `Update::download` has already verified.
pub fn install(
    app: &tauri::AppHandle,
    update: &tauri_plugin_updater::Update,
    bytes: Vec<u8>,
) -> Result<()> {
    const FAILED: &str = "Installation failed. Check permissions and try updating again.";
    #[cfg(target_os = "linux")]
    if artifact(app) == Some(PACMAN) {
        // The directory is private to this user and is removed after installation.
        let folder = tempfile::Builder::new()
            .prefix("stacklab-update-")
            .tempdir()
            .map_err(|_| FAILED)?;
        let package = folder
            .path()
            .join(format!("stacklab-{}-1-{PACMAN}", update.version));
        std::fs::write(&package, bytes).map_err(|_| FAILED)?;
        let status = Command::new("/usr/bin/pkexec")
            .args(["/usr/bin/pacman", "-U", "--noconfirm", "--"])
            .arg(&package)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map_err(|_| FAILED)?;
        return match status.code() {
            Some(0) => Ok(()),
            Some(126 | 127) => {
                Err("Administrator approval was not given. Nothing was installed.".into())
            }
            _ => Err("pacman could not install the update. Close other package managers, update your system and try again.".into()),
        };
    }
    #[cfg(not(target_os = "linux"))]
    let _ = app;
    update.install(bytes).map_err(|_| FAILED.into())
}

pub async fn check(app: &tauri::AppHandle) -> Result<Option<Offer>> {
    // Only installations without an updater need the manual release lookup.
    // A network or validation failure must keep supported users in the signed flow.
    if artifact(app).is_some() {
        return Ok(candidate(app).await?.map(|item| Offer {
            version: item.version,
            notes: item.body.map(|body| body.chars().take(1800).collect()),
            installable: true,
        }));
    }
    let release = tauri::async_runtime::spawn_blocking(latest)
        .await
        .map_err(|_| FAILURE)??;
    Ok(release.map(|version| Offer {
        version,
        notes: None,
        installable: false,
    }))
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
        let arch = "https://github.com/Meng-Hor001/stack_lab/releases/download/v1.14.0/stacklab-1.14.0-1-x86_64.pkg.tar.zst";
        assert!(approved_url(arch, "1.14.0", PACMAN));
        assert!(!approved_url(arch, "1.14.1", PACMAN));
        assert!(!approved_url(arch, "1.14.0", "amd64.deb"));
        assert!(pacman_entry("stacklab-1.14.0-1"));
        for other in [
            "stacklab-git-1.14.0-1",
            "stacklab-1.14.0",
            "stacklab-tools-1",
            "other-1.14.0-1",
        ] {
            assert!(!pacman_entry(other), "{other}");
        }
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
    let feed = std::env::var("STACKLAB_UPDATE_FEED").unwrap();
    let manifest: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.join(feed)).unwrap()).unwrap();
    let mut context = tauri::test::mock_context(tauri::test::noop_assets());
    context.config_mut().plugins.0.insert("updater".into(),serde_json::json!({
        "pubkey":public.trim(),"requireSignedVersion":true,"endpoints":["https://example.test/updates.json"]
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
        ("linux-x86_64-pacman", PACMAN),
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
