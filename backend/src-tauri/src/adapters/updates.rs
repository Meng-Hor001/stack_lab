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
    curl.env_clear().args([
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

#[cfg(test)]
mod tests {
    use super::*;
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
