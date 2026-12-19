use super::{execute_input, Docker};
use crate::domain::{Result, CANCELLED, UNCERTAIN};
use serde_json::Value;
use std::{path::Path, process::Command, time::Duration};

const UNSUPPORTED: &str = "Use a local image, project bridge networks, named volumes and loopback ports. Builds, host mounts, profiles, privileged settings and external resources aren't supported.";
fn safe(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
}

fn review(model: &Value) -> Result<(String, Vec<String>, String)> {
    let project = model["name"]
        .as_str()
        .filter(|s| safe(s))
        .ok_or("Invalid Compose project name.")?;
    let services = model["services"]
        .as_object()
        .filter(|s| (1..=24).contains(&s.len()))
        .ok_or("Choose a project with 1 to 24 services.")?;
    let mut summary = Vec::new();
    for kind in ["networks", "volumes"] {
        if let Some(resources) = model.get(kind) {
            for (key, spec) in resources.as_object().ok_or(UNSUPPORTED)? {
                if !safe(key)
                    || (kind == "networks" && spec.get("driver").is_some_and(|d| d != "bridge"))
                    || spec["name"] != format!("{project}_{key}")
                    || spec.as_object().is_none_or(|map| {
                        map.keys().any(|k| {
                            !matches!(k.as_str(), "name" | "ipam")
                                && !(kind == "networks" && k == "driver")
                        })
                    })
                    || spec
                        .get("ipam")
                        .is_some_and(|v| v != &serde_json::json!({}))
                {
                    return Err(UNSUPPORTED.into());
                }
                summary.push(format!("{kind}: {project}_{key}"));
            }
        }
    }
    if model.as_object().is_none_or(|obj| {
        obj.keys()
            .any(|key| !matches!(key.as_str(), "name" | "services" | "networks" | "volumes"))
    }) {
        return Err(UNSUPPORTED.into());
    }
    for (name, service) in services {
        if !safe(name)
            || service.as_object().is_none_or(|obj| {
                obj.keys().any(|key| {
                    !matches!(
                        key.as_str(),
                        "image"
                            | "command"
                            | "entrypoint"
                            | "working_dir"
                            | "environment"
                            | "depends_on"
                            | "restart"
                            | "healthcheck"
                            | "networks"
                            | "ports"
                            | "volumes"
                            | "user"
                            | "read_only"
                            | "init"
                            | "stop_grace_period"
                            | "expose"
                            | "tty"
                            | "stdin_open"
                    )
                })
            })
        {
            return Err(UNSUPPORTED.into());
        }
        let image = service["image"]
            .as_str()
            .filter(|s| s.len() <= 256 && !s.is_empty() && !s.contains(char::is_control))
            .ok_or(UNSUPPORTED)?;
        let mut line = format!("{name} · {image}");
        if let Some(deps) = service["depends_on"].as_object() {
            for dep in deps.keys() {
                if !services.contains_key(dep) {
                    return Err(UNSUPPORTED.into());
                }
                line.push_str(&format!(" → {dep}"));
            }
        }
        if let Some(networks) = service.get("networks") {
            for (key, opts) in networks.as_object().ok_or(UNSUPPORTED)? {
                if model["networks"].get(key).is_none()
                    || !(opts.is_null() || opts.as_object().is_some_and(|o| o.is_empty()))
                {
                    return Err(UNSUPPORTED.into());
                }
                line.push_str(&format!(" · network {key}"));
            }
        }
        for p in service["ports"].as_array().into_iter().flatten() {
            if p["host_ip"] != "127.0.0.1" {
                return Err(UNSUPPORTED.into());
            }
            let published = p["published"]
                .as_str()
                .and_then(|s| s.parse::<u16>().ok())
                .filter(|n| *n > 0)
                .ok_or(UNSUPPORTED)?;
            line.push_str(&format!(" · 127.0.0.1:{published} → {}", p["target"]));
        }
        for mount in service["volumes"].as_array().into_iter().flatten() {
            let source = mount["source"].as_str().ok_or(UNSUPPORTED)?;
            if mount["type"] != "volume" || model["volumes"].get(source).is_none() {
                return Err(UNSUPPORTED.into());
            }
            line.push_str(&format!(" · {source}"));
        }
        summary.push(line);
    }
    let text = summary.join("\n");
    if text.len() > 3000 {
        return Err("Project too large for a complete preview.".into());
    }
    Ok((project.to_owned(), services.keys().cloned().collect(), text))
}

fn compose(socket: &str, dir: &Path, action: &[&str], input: String) -> Result<String> {
    #[cfg(target_os = "linux")]
    let mut cmd = {
        let mut c = Command::new("/usr/bin/docker");
        c.env_clear()
            .env("PATH", "/usr/bin:/bin")
            .args(["--host", socket]);
        c
    };
    #[cfg(not(target_os = "linux"))]
    let mut cmd: Command = super::desktop_cli(socket);
    for (k, _) in std::env::vars_os() {
        if k.to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("COMPOSE_")
        {
            cmd.env_remove(k);
        }
    }
    cmd.current_dir(dir)
        .args(["compose", "--ansi", "never", "--project-directory"])
        .arg(dir)
        .args(["-f", "-"])
        .args(action);
    execute_input(cmd, false, Duration::from_secs(90), Some(input))
}

fn matching_ids<'a>(output: &str, expected: impl Iterator<Item = &'a str>) -> bool {
    let mut actual: Vec<_> = output
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    let mut expected: Vec<_> = expected.collect();
    actual.sort_unstable();
    expected.sort_unstable();
    actual == expected && actual.iter().all(|id| crate::domain::valid_id(id))
}

impl Docker {
    pub fn project(
        &self,
        file: &Path,
        up: bool,
        confirm: impl FnOnce(String) -> bool,
    ) -> Result<String> {
        let dir = file.parent().ok_or("Choose a project file.")?;
        let load = || -> Result<Value> {
            use std::io::Read;
            let input = std::fs::File::open(file).map_err(|_| "Cannot open project.")?;
            if !input.metadata().is_ok_and(|m| m.is_file()) {
                return Err("Choose a regular Compose file.".into());
            }
            let mut yaml = String::new();
            input
                .take(1048577)
                .read_to_string(&mut yaml)
                .map_err(|_| "Expected UTF-8 Compose YAML.")?;
            if yaml.len() > 1048576 {
                return Err("Choose a Compose file up to 1 MiB.".into());
            }
            let json = compose(&self.socket, dir, &["config", "--format", "json"], yaml).map_err(
                |_| "Cannot resolve project. Check Docker Compose and the selected YAML.",
            )?;
            serde_json::from_str(&json).map_err(|_| "Invalid Compose configuration.".into())
        };
        let model = load()?;
        let (project, services, summary) = review(&model)?;
        let members = || {
            let mut rows = self
                .list()?
                .into_iter()
                .filter(|r| r.compose_project.as_deref() == Some(&project))
                .map(|r| {
                    (
                        r.id,
                        r.name,
                        r.compose_service.unwrap_or_default(),
                        r.state,
                        r.started,
                    )
                })
                .collect::<Vec<_>>();
            rows.sort();
            Ok::<_, String>(rows)
        };
        let before = members()?;
        let frozen = model.to_string().replace('$', "$$");
        let verify_provider = || -> Result<()> {
            if self.engine.is_podman() {
                self.verify()?;
                let output=compose(&self.socket,dir,&["ps","--all","--quiet"],frozen.clone())
                    .map_err(|_|"Docker Compose cannot query this Podman socket. Check the Compose plugin and socket permissions.")?;
                if !matching_ids(&output, before.iter().map(|r| r.0.as_str())) {
                    return Err("Compose and Podman disagree about project containers. Refresh before retrying.".into());
                }
            }
            Ok(())
        };
        verify_provider()?;
        if before.len() > 24 || before.iter().any(|r| !services.contains(&r.2)) {
            return Err(
                "Unlisted or excess project containers. Check the project name and services."
                    .into(),
            );
        }
        if !up && before.is_empty() {
            return Err("No matching containers to take down.".into());
        }
        let affected = before
            .iter()
            .map(|r| format!("{} ({}, {})", r.1, r.3, r.0.get(..12).unwrap_or_default()))
            .collect::<Vec<_>>()
            .join("\n");
        let effect = if up {
            "Start services using local images. Existing containers won't be recreated."
        } else {
            "Stop and remove these containers and their project network. Writable container layers will be lost. Named volumes stay."
        };
        let message = format!(
            "{effect}\n{} · {project}\n{}\n{summary}\nExisting containers: {}\n{affected}",
            self.engine.label(),
            file.display(),
            before.len()
        );
        if !confirm(message) {
            return Err(CANCELLED.into());
        }
        if load()? != model || members()? != before {
            return Err("Project changed. Review again.".into());
        }
        verify_provider()?;
        self.verify()?;
        // Submit only the frozen, reviewed project to the same socket.
        let action: &[&str] = if up {
            &[
                "up",
                "--detach",
                "--no-build",
                "--no-recreate",
                "--pull",
                "never",
            ]
        } else {
            &["down"]
        };
        compose(&self.socket, dir, action, frozen).map_err(|_| UNCERTAIN)?;
        self.verify().map_err(|_| UNCERTAIN)?;
        let after = members().map_err(|_| UNCERTAIN)?;
        if up {
            if !services
                .iter()
                .all(|s| after.iter().any(|r| &r.2 == s && r.3 == "running"))
                || !before.iter().all(|old| after.iter().any(|r| r.0 == old.0))
            {
                return Err(UNCERTAIN.into());
            }
            Ok(format!("Project {project} is running."))
        } else if after.is_empty() {
            Ok(format!(
                "Project {project} removed. Named volumes retained."
            ))
        } else {
            Err(UNCERTAIN.into())
        }
    }
}

#[test]
fn preview_limits() {
    use serde_json::json;
    let mut model = json!({"name":"sample","services":{"api":{"image":"api:1","depends_on":{"db":{}}},"db":{"image":"db:1"}}});
    assert!(review(&model).unwrap().2.contains("→ db"));
    for bad in [
        json!({"privileged":true}),
        json!({"build":"."}),
        json!({"volumes":[{"type":"bind"}]}),
        json!({"ports":[{"host_ip":"0.0.0.0"}]}),
        json!({"network_mode":"host"}),
    ] {
        let mut service = bad;
        service["image"] = json!("api:1");
        model["services"]["api"] = service;
        assert!(review(&model).is_err());
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires the Docker Compose CLI, no daemon"]
fn local_config_roundtrip() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&dir).unwrap();
    let config = |input: String| {
        compose(
            "unix:///nonexistent",
            &dir,
            &["config", "--format", "json"],
            input,
        )
        .and_then(|s| serde_json::from_str::<Value>(&s).map_err(|e| e.to_string()))
    };
    let yaml = r#"
name: sample
services:
  api:
    image: alpine:3.21
    depends_on: [db]
    networks: [backend]
    ports: ["127.0.0.1:18080:80"]
    volumes: ["data:/srv"]
    environment: { TEST: "fixture" }
  db:
    image: alpine:3.21
    networks: [backend]
networks:
  backend:
    driver: bridge
volumes:
  data: {}
"#;
    let result = config(yaml.into()).and_then(|m| {
        let (_, _, summary) = review(&m)?;
        assert!(
            summary.contains("127.0.0.1:18080")
                && summary.contains("sample_data")
                && summary.contains("sample_backend")
                && !summary.contains("fixture")
        );
        assert_eq!(config(m.to_string().replace('$', "$$"))?, m);
        Ok(())
    });
    std::fs::remove_dir(dir).unwrap();
    result.unwrap();
}

#[test]
#[ignore = "requires the isolated CI Docker fixture"]
fn live_compose_project() -> Result<()> {
    if std::env::var("RUNNER_ENVIRONMENT").as_deref() != Ok("github-hosted") {
        return Err("Requires a disposable hosted runner.".into());
    }
    let file = std::env::var_os("STACKLAB_PROJECT_FIXTURE").ok_or("Missing CI fixture")?;
    let path = Path::new(&file);
    let engine = match std::env::var("STACKLAB_TEST_ENGINE").as_deref() {
        Ok("podman") => super::Engine::Podman,
        Ok("local") | Err(std::env::VarError::NotPresent) => super::Engine::Local,
        _ => return Err("Choose the disposable local or podman profile.".into()),
    };
    let docker = Docker::connect(engine)?;
    if !docker.list()?.is_empty() {
        return Err("Expected an empty Docker daemon.".into());
    }
    assert_eq!(docker.project(path, true, |_| false), Err(CANCELLED.into()));
    assert!(docker.list()?.is_empty());
    docker.project(path, true, |preview| {
        preview.contains("stacklab-ci") && preview.contains("nginx:alpine")
    })?;
    let rows = docker.list()?;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].compose_project.as_deref(), Some("stacklab-ci"));
    assert_eq!(rows[0].state, "running");
    docker.project(path, false, |preview| preview.contains(&rows[0].id[..12]))?;
    assert!(docker.list()?.is_empty());
    Ok(())
}

#[test]
fn project_bridge_networks() {
    use serde_json::json;
    let mut model = json!({"name":"demo","networks":{"db":{"name":"demo_db","driver":"bridge"}},"services":{"orders":{"image":"api:1","networks":{"db":null}}}});
    assert!(review(&model).unwrap().2.contains("network db"));
    for bad in [
        json!({"name":"demo_db","driver":"host"}),
        json!({"name":"shared","external":true}),
        json!({"name":"demo_db","driver_opts":{"foo":"bar"}}),
    ] {
        model["networks"]["db"] = bad;
        assert!(review(&model).is_err());
    }
}

#[test]
fn podman_membership_requires_exact_container_ids() {
    let a = "a".repeat(64);
    let b = "b".repeat(64);
    let matches = |raw: &str| matching_ids(raw, [a.as_str(), b.as_str()].into_iter());
    assert!(matches(&format!("{b}\r\n{a}\n")));
    assert!(!matches(&format!("{a}\n{a}")));
    assert!(!matches(&format!("{a}\n{}", &b[..12])));
    assert!(!matches(&a));
    assert!(matching_ids("", std::iter::empty()));
}
