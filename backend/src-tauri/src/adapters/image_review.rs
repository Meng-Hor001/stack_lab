use super::{backup, execute, run, Docker};
use crate::domain::{valid_id, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{fs::File, io::BufReader, path::PathBuf, process::Command, sync::Mutex, time::Duration};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Request {
    Check {
        id: String,
        host: String,
        repository: String,
        tag: String,
    },
    Scan {
        id: String,
    },
}

fn image_id(id: &str) -> &str {
    id.strip_prefix("sha256:").unwrap_or(id)
}
fn host_ok(host: &str) -> bool {
    let (domain, port) = host
        .split_once(':')
        .map_or((host, None), |(d, p)| (d, Some(p)));
    host.len() <= 253
        && (domain == "localhost" || domain.contains('.') || port.is_some())
        && port.is_none_or(|p| {
            p.bytes().all(|c| c.is_ascii_digit()) && p.parse::<u16>().is_ok_and(|n| n > 0)
        })
        && domain.split('.').all(|part| {
            (1..=63).contains(&part.len())
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        })
}

impl Request {
    pub fn valid(&self) -> bool {
        match self {
            Self::Scan { id } => valid_id(image_id(id)),
            Self::Check {
                id,
                host,
                repository,
                tag,
            } => {
                valid_id(image_id(id))
                    && host_ok(host)
                    && host.len() + repository.len() < 255
                    && repository.split('/').all(|part| {
                        !part.is_empty()
                            && part.as_bytes()[0].is_ascii_alphanumeric()
                            && part.ends_with(|c: char| c.is_ascii_alphanumeric())
                            && part.bytes().all(|c| {
                                c.is_ascii_lowercase() || c.is_ascii_digit() || b"._-".contains(&c)
                            })
                    })
                    && (1..=128).contains(&tag.len())
                    && !tag.starts_with(['.', '-'])
                    && tag
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
            }
        }
    }
}

fn compare(local: &[String], name: &str, remote: &str) -> Value {
    let mut known = Vec::new();
    for entry in local {
        let Some((repo, digest)) = entry.split_once('@') else {
            continue;
        };
        let repo = if repo.starts_with("docker.io/") {
            repo.to_owned()
        } else if !repo.contains('/') {
            format!("docker.io/library/{repo}")
        } else if !repo.split('/').next().unwrap_or("").contains(['.', ':'])
            && !repo.starts_with("localhost/")
        {
            format!("docker.io/{repo}")
        } else {
            repo.into()
        };
        if repo == name && digest.strip_prefix("sha256:").is_some_and(valid_id) {
            known.push(digest);
        }
    }
    let state = if known.is_empty() {
        "unknown"
    } else if known.contains(&remote) {
        "current"
    } else {
        "changed"
    };
    json!({"state":state,"remote":remote,"local":known})
}

impl Docker {
    pub fn review_image(&self, request: Request) -> Result<Value> {
        if !request.valid() {
            return Err("Invalid image reference.".into());
        }
        self.verify()?;
        match request {
            Request::Scan { id } => scan(self, &id),
            Request::Check {
                id,
                host,
                repository,
                tag,
            } => {
                let name = format!("{host}/{repository}");
                let reference = format!("{name}:{tag}");
                let inspect = || {
                    run(
                        &self.socket,
                        &["image", "inspect", "--format", "{{.Id}}", "--", &reference],
                    )
                };
                let changed = "The selected tag changed. Refresh Images and try again.";
                if image_id(&inspect()?) != image_id(&id) {
                    return Err(changed.into());
                }
                let raw = run(
                    &self.socket,
                    &[
                        "image",
                        "inspect",
                        "--format",
                        "{{json .RepoDigests}}",
                        "--",
                        &id,
                    ],
                )?;
                let local = serde_json::from_str::<Option<Vec<String>>>(&raw)
                    .map_err(|_| "Cannot read local repository digests.")?
                    .unwrap_or_default();
                let unavailable =
                    "Cannot check this tag. Verify public image access and engine support.";
                let response =
                    super::api::get(&self.socket, &format!("/distribution/{reference}/json"))
                        .map_err(|_| unavailable)?;
                let data: Value = serde_json::from_str(&response).map_err(|_| unavailable)?;
                let remote = data["Descriptor"]["digest"]
                    .as_str()
                    .filter(|s| s.strip_prefix("sha256:").is_some_and(valid_id))
                    .ok_or(unavailable)?;
                self.verify()?;
                if image_id(&inspect()?) != image_id(&id) {
                    return Err(changed.into());
                }
                Ok(compare(&local, &name, remote))
            }
        }
    }
}

static SCANNING: Mutex<()> = Mutex::new(());
const MISSING: &str =
    "Install Trivy on this computer and restart StackLab. Ensure trivy is on PATH.";
const INVALID: &str = "Trivy did not return a complete vulnerability report.";
const IO: &str = "Could not create the temporary image archive. Check free space and permissions.";

fn scanner() -> Result<PathBuf> {
    let mut dirs =
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect::<Vec<_>>();
    #[cfg(unix)]
    dirs.extend(["/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"].map(PathBuf::from));
    let name = if cfg!(windows) { "trivy.exe" } else { "trivy" };
    dirs.into_iter()
        .filter(|d| d.is_absolute())
        .map(|d| d.join(name))
        .find(|p| p.is_file())
        .ok_or_else(|| MISSING.into())
}

fn scan(docker: &Docker, id: &str) -> Result<Value> {
    let _lock = SCANNING
        .try_lock()
        .map_err(|_| "Another image scan is in progress.")?;
    let bin = scanner()?;
    let dir = tempfile::tempdir().map_err(|_| IO)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o700))
            .map_err(|_| IO)?;
    }
    let archive = tempfile::Builder::new()
        .suffix(".tar")
        .tempfile_in(dir.path())
        .map_err(|_| IO)?;
    backup::transfer(&docker.socket, archive.as_file(), Some(id))?;
    docker.verify()?;
    let archive = archive.into_temp_path();
    let output = dir.path().join("report.json");
    let mut cmd = Command::new(bin);
    cmd.current_dir(dir.path());
    for (key, _) in std::env::vars_os() {
        if key
            .to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("TRIVY_")
        {
            cmd.env_remove(key);
        }
    }
    cmd.args([
        "image",
        "--quiet",
        "--disable-telemetry",
        "--skip-version-check",
        "--offline-scan",
        "--scanners",
        "vuln",
        "--format",
        "json",
        "--timeout",
        "10m",
        "--output",
    ])
    .arg(&output)
    .arg("--input")
    .arg(&archive);
    execute(cmd,false,Duration::from_secs(630)).map_err(|_|"Trivy scan failed. Check the local Trivy installation, database connectivity and free space.")?;
    let file = File::open(output).map_err(|_| INVALID)?;
    if file.metadata().map_err(|_| INVALID)?.len() > 128 * 1024 * 1024 {
        return Err("Report exceeds 128 MiB. Review with Trivy directly.".into());
    }
    parse(BufReader::new(file))
}

#[derive(Deserialize)]
struct Report {
    #[serde(rename = "SchemaVersion")]
    schema: u32,
    #[serde(rename = "Results")]
    results: Option<Vec<Group>>,
}
#[derive(Deserialize)]
struct Group {
    #[serde(rename = "Vulnerabilities")]
    findings: Option<Vec<Finding>>,
}
#[derive(Deserialize)]
struct Finding {
    #[serde(rename = "VulnerabilityID")]
    code: String,
    #[serde(rename = "PkgName")]
    package: String,
    #[serde(rename = "InstalledVersion")]
    installed: String,
    #[serde(rename = "FixedVersion", default)]
    fixed: String,
    #[serde(rename = "Severity")]
    severity: String,
}
fn parse(reader: impl std::io::Read) -> Result<Value> {
    let report: Report = serde_json::from_reader(reader).map_err(|_| INVALID)?;
    if report.schema != 2 {
        return Err(INVALID.into());
    }
    let groups = report
        .results
        .filter(|r| !r.is_empty())
        .ok_or("No supported software targets found. The image could not be assessed.")?;
    let mut counts = [0usize; 5];
    let mut rows = Vec::new();
    for item in groups
        .into_iter()
        .flat_map(|g| g.findings.unwrap_or_default())
    {
        let level = match item.severity.as_str() {
            "CRITICAL" => 0,
            "HIGH" => 1,
            "MEDIUM" => 2,
            "LOW" => 3,
            _ => 4,
        };
        counts[level] += 1;
        rows.push((level, item));
    }
    rows.sort_by_key(|(level, _)| *level);
    let short = |s: &str| s.chars().take(180).collect::<String>();
    let findings=rows.into_iter().take(500).map(|(level,f)|json!({"level":level,"code":short(&f.code),"package":short(&f.package),"installed":short(&f.installed),"fixed":short(&f.fixed)})).collect::<Vec<_>>();
    Ok(json!({"counts":counts,"findings":findings}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compares_only_matching_repository_digests() {
        let digest = format!("sha256:{}", "a".repeat(64));
        let local = [format!("alpine@{digest}")];
        assert_eq!(
            compare(&local, "docker.io/library/alpine", &digest)["state"],
            "current"
        );
        assert_eq!(
            compare(&local, "docker.io/library/alpine", "different")["state"],
            "changed"
        );
        assert_eq!(
            compare(&local, "private.example/alpine", &digest)["state"],
            "unknown"
        );
    }
    #[test]
    fn incomplete_scan_is_not_clean() {
        assert!(parse(br#"{"SchemaVersion":2}"#.as_slice()).is_err());
        let data = json!({"SchemaVersion":2,"Results":[{"Vulnerabilities":[{"VulnerabilityID":"sample","Severity":"HIGH","PkgName":"sample","InstalledVersion":"1","FixedVersion":"2","Description":"omitted"}]}]});
        let result = parse(data.to_string().as_bytes()).unwrap();
        assert_eq!(result["counts"][1], 1);
        assert!(!result.to_string().contains("omitted"));
    }
    #[test]
    #[cfg(target_os = "linux")]
    #[ignore = "requires local alpine:3.21, registry access and Trivy"]
    fn live_review() -> Result<()> {
        let docker = Docker::connect(crate::domain::engine::Engine::Native)?;
        let id = run(
            &docker.socket,
            &["image", "inspect", "--format", "{{.Id}}", "alpine:3.21"],
        )?;
        let check = docker.review_image(Request::Check {
            id: id.clone(),
            host: "docker.io".into(),
            repository: "library/alpine".into(),
            tag: "3.21".into(),
        })?;
        assert!(check["remote"].as_str().is_some());
        let report = docker.review_image(Request::Scan { id })?;
        assert_eq!(report["counts"].as_array().unwrap().len(), 5);
        Ok(())
    }
}
