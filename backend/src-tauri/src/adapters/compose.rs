pub mod project;
use super::{execute_input, Docker};
use crate::domain::{Result, CANCELLED, UNCERTAIN};
use serde_json::Value;
use std::{path::Path, process::Command, time::Duration};

pub mod workspace;

const UNSUPPORTED: &str =
    "StackLab cannot read this Compose project. Use docker compose in a terminal for it.";
/// Names the line that StackLab cannot use yet.
fn unsupported(place: &str, option: &str) -> String {
    format!("{place} uses {option}. StackLab does not support this yet, so use docker compose in a terminal for this project.")
}
fn unknown(spec: &Value, known: &[&str]) -> Option<String> {
    spec.as_object()?
        .keys()
        .find(|key| !known.contains(&key.as_str()))
        .cloned()
}
/// The address of a published port, and whether other computers can reach it.
fn published(port: &Value) -> Option<(std::net::IpAddr, bool)> {
    let host = match port.get("host_ip").and_then(Value::as_str) {
        None | Some("") => std::net::Ipv4Addr::UNSPECIFIED.into(),
        Some(text) => text.parse::<std::net::IpAddr>().ok()?,
    };
    Some((host, !host.is_loopback()))
}
fn safe(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
}

pub(crate) fn review(model: &Value) -> Result<(String, Vec<String>, String)> {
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
                let place = format!("{} {key}", kind.trim_end_matches('s'));
                let known: &[&str] = if spec["external"] == true {
                    &["name", "external", "ipam"]
                } else if kind == "networks" {
                    &["name", "ipam", "driver"]
                } else {
                    &["name", "ipam"]
                };
                if let Some(option) = unknown(spec, known) {
                    return Err(unsupported(&place, &option));
                }
                if spec
                    .get("ipam")
                    .is_some_and(|v| v != &serde_json::json!({}))
                {
                    return Err(unsupported(&place, "ipam"));
                }
                if spec["external"] == true {
                    let name = spec["name"]
                        .as_str()
                        .filter(|n| safe(n))
                        .ok_or(UNSUPPORTED)?;
                    if !safe(key)
                        || (kind == "networks" && matches!(name, "host" | "none" | "bridge"))
                    {
                        return Err(unsupported(&place, &format!("the shared name {name}")));
                    }
                    summary.push(format!(
                        "External {kind}: {key} → {name} (shared, retained)"
                    ));
                    continue;
                }
                if let Some(driver) = spec.get("driver").filter(|d| *d != "bridge") {
                    return Err(unsupported(&place, &format!("driver: {driver}")));
                }
                if spec["name"] != format!("{project}_{key}") {
                    return Err(unsupported(&place, "its own name"));
                }
                if !safe(key) || !spec.is_object() {
                    return Err(UNSUPPORTED.into());
                }
                summary.push(format!("{kind}: {project}_{key}"));
            }
        }
    }
    if let Some(option) = unknown(model, &["name", "services", "networks", "volumes"]) {
        return Err(unsupported("This project", &option));
    }
    for (name, service) in services {
        if let Some(mode) = service.get("network_mode").filter(|mode| {
            *mode != "none" || service.get("networks").is_some() || service.get("ports").is_some()
        }) {
            return Err(unsupported(name, &format!("network_mode: {mode}")));
        }
        if let Some(option) = unknown(
            service,
            &[
                "image",
                "container_name",
                "build",
                "profiles",
                "command",
                "entrypoint",
                "working_dir",
                "environment",
                "depends_on",
                "restart",
                "healthcheck",
                "networks",
                "network_mode",
                "ports",
                "volumes",
                "user",
                "read_only",
                "init",
                "stop_grace_period",
                "expose",
                "tty",
                "stdin_open",
            ],
        ) {
            return Err(unsupported(name, &option));
        }
        if !safe(name) || !service.is_object() {
            return Err(UNSUPPORTED.into());
        }
        let image = service["image"]
            .as_str()
            .or_else(|| service.get("build").map(|_| "project image"))
            .filter(|s| s.len() <= 256 && !s.is_empty() && !s.contains(char::is_control))
            .ok_or(UNSUPPORTED)?;
        let mut line = format!("{name} · {image}");
        if let Some(own) = service.get("container_name") {
            let own = own.as_str().filter(|own| safe(own)).ok_or_else(|| {
                unsupported(
                    name,
                    "a container_name with characters Docker does not allow",
                )
            })?;
            line.push_str(&format!(" · named {own}"));
        }
        if let Some(build) = service.get("build") {
            if build.as_object().is_none_or(|b| {
                b.keys()
                    .any(|k| !matches!(k.as_str(), "context" | "dockerfile" | "args" | "target"))
            }) {
                return Err(
                    "Use a local build context with Dockerfile, optional args and target.".into(),
                );
            }
            let context = build["context"].as_str().ok_or(UNSUPPORTED)?;
            let dockerfile = build["dockerfile"].as_str().unwrap_or("Dockerfile");
            line.push_str(&format!(" · build {context} · {dockerfile}"));
            if let Some(target) = build["target"].as_str() {
                line.push_str(&format!(" · target {target}"));
            }
        }
        if service["network_mode"] == "none" {
            line.push_str(" · no network");
        }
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
                if model["networks"].get(key).is_none() {
                    return Err(UNSUPPORTED.into());
                }
                if !(opts.is_null() || opts.as_object().is_some_and(|o| o.is_empty())) {
                    return Err(unsupported(name, &format!("options on network {key}")));
                }
                line.push_str(&format!(" · network {key}"));
            }
        }
        for p in service["ports"].as_array().into_iter().flatten() {
            let (host, open) = published(p).ok_or(UNSUPPORTED)?;
            let port = p["published"]
                .as_str()
                .and_then(|s| s.parse::<u16>().ok())
                .filter(|n| *n > 0)
                .ok_or_else(|| {
                    unsupported(
                        name,
                        &format!(
                            "port {} without one fixed port on this computer",
                            p["target"]
                        ),
                    )
                })?;
            line.push_str(&format!(
                " · {}{} → {}",
                if open { "OPEN TO YOUR NETWORK " } else { "" },
                std::net::SocketAddr::new(host, port),
                p["target"]
            ));
        }
        for mount in service["volumes"].as_array().into_iter().flatten() {
            let source = mount["source"].as_str().ok_or(UNSUPPORTED)?;
            if mount["type"] == "bind" {
                let option = unknown(mount, &["type", "source", "target", "read_only", "bind"])
                    .or_else(|| unknown(&mount["bind"], &["create_host_path"]));
                if let Some(option) = option {
                    return Err(unsupported(name, &format!("{option} on folder {source}")));
                }
                line.push_str(if mount["read_only"] == true {
                    " · read-only bind"
                } else {
                    " · WRITABLE bind"
                });
            } else if mount["type"] != "volume" || model["volumes"].get(source).is_none() {
                return Err(UNSUPPORTED.into());
            }
            line.push_str(&format!(
                " · {source} → {}",
                mount["target"].as_str().ok_or(UNSUPPORTED)?
            ));
        }
        summary.push(line);
    }
    let text = summary.join("\n");
    if text.len() > 3000 {
        return Err("Project too large for a complete preview.".into());
    }
    Ok((project.to_owned(), services.keys().cloned().collect(), text))
}

fn check_paths(dir: &Path, model: &Value, building: bool) -> Result<()> {
    const BAD:&str="Choose existing files or directories inside the Compose project. Dockerfiles must be inside their build context.";
    let root = dir.canonicalize().map_err(|_| BAD)?;
    if root.parent().is_none() {
        return Err(BAD.into());
    }
    let inside = |base: &Path, raw: &str| {
        if raw.contains(char::is_control) {
            return Err(BAD);
        }
        // StackLab Engine reports the folder as seen from its WSL distribution.
        #[cfg(windows)]
        let mapped = super::desktop::wsl::host_path(raw);
        #[cfg(windows)]
        let raw = mapped.as_deref().unwrap_or(raw);
        let path = base.join(raw).canonicalize().map_err(|_| BAD)?;
        if !path.starts_with(base) || !(path.is_dir() || path.is_file()) {
            return Err(BAD);
        }
        Ok(path)
    };
    for svc in model["services"].as_object().ok_or(UNSUPPORTED)?.values() {
        if building {
            if let Some(b) = svc.get("build") {
                let context = inside(&root, b["context"].as_str().ok_or(BAD)?)?;
                if !context.is_dir()
                    || !inside(&context, b["dockerfile"].as_str().unwrap_or("Dockerfile"))?
                        .is_file()
                {
                    return Err(BAD.into());
                }
            }
        } else {
            for mount in svc["volumes"].as_array().into_iter().flatten() {
                if mount["type"] == "bind" {
                    inside(&root, mount["source"].as_str().ok_or(BAD)?)?;
                }
            }
        }
    }
    Ok(())
}

fn compose(socket: &str, dir: &Path, action: &[&str], input: String) -> Result<String> {
    compose_with_builder(socket, dir, action, input, false)
}

fn compose_with_builder(
    socket: &str,
    dir: &Path,
    action: &[&str],
    input: String,
    podman_build: bool,
) -> Result<String> {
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
    // Podman's Docker API implements classic builds, not the BuildKit session API.
    if podman_build {
        cmd.env("DOCKER_BUILDKIT", "0");
    }
    let project = dir.as_os_str().to_owned();
    #[cfg(windows)]
    let project = if socket == super::desktop::wsl::SOCKET {
        super::desktop::wsl::guest_path(dir.to_str().ok_or("Unsupported project path.")?)?.into()
    } else {
        project
    };
    cmd.current_dir(dir)
        .args(["compose", "--ansi", "never", "--project-directory"])
        .arg(project)
        .args(["-f", "-"])
        .args(action);
    execute_input(
        cmd,
        false,
        Duration::from_secs(if action.first() == Some(&"build") {
            900
        } else {
            90
        }),
        Some(input),
    )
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
    /// The folder of another project that already uses this project name. Compose would treat
    /// its containers as part of this one. A folder that is gone was most likely moved here.
    fn namesake(&self, project: &str, dir: &Path) -> Result<Option<String>> {
        let here = dir.canonicalize().ok();
        let folders = super::run(
            &self.socket,
            &[
                "ps",
                "--all",
                "--filter",
                &format!("label=com.docker.compose.project={project}"),
                "--format",
                r#"{{.Label "com.docker.compose.project.working_dir"}}"#,
            ],
        )?;
        Ok(folders.lines().map(str::trim).find_map(|folder| {
            #[cfg(windows)]
            let mapped = super::desktop::wsl::host_path(folder);
            #[cfg(windows)]
            let folder = mapped.as_deref().unwrap_or(folder);
            let there = Path::new(folder).canonicalize().ok()?;
            (!folder.is_empty() && Some(&there) != here.as_ref()).then(|| folder.to_owned())
        }))
    }

    pub fn project(
        &self,
        file: &Path,
        up: bool,
        confirm: impl FnOnce(String) -> bool,
    ) -> Result<String> {
        self.project_action(file, if up { "up" } else { "down" }, None, &[], confirm)
    }

    fn project_action(
        &self,
        file: &Path,
        operation: &str,
        expected: Option<&Value>,
        profiles: &[String],
        confirm: impl FnOnce(String) -> bool,
    ) -> Result<String> {
        let dir = file.parent().ok_or("Choose a project file.")?;
        let load = || workspace::resolve(&self.socket, file, workspace::read(file)?, profiles);
        let model = load()?;
        if expected.is_some_and(|v| v != &model) {
            return Err("Project configuration changed. Refresh the preview.".into());
        }
        let up = operation == "up";
        let (project, services, summary) = review(&model)?;
        let building = operation == "build";
        if !building {
            if let Some(folder) = self.namesake(&project, dir)? {
                return Err(workspace::shared(&project, &folder));
            }
        }
        if building
            && !model["services"]
                .as_object()
                .unwrap()
                .values()
                .any(|s| s.get("build").is_some())
        {
            return Err("No active service has a build context.".into());
        }
        if up || building {
            #[cfg(target_os = "macos")]
            if self.engine == super::Engine::Native {
                super::desktop::lima::check_mounts(dir.to_str())?;
            }
            check_paths(dir, &model, building)?;
        }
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
        // Compose has already selected services. Freeze that selection even if .env changes.
        let mut active = model.clone();
        for svc in active["services"].as_object_mut().unwrap().values_mut() {
            svc.as_object_mut().unwrap().remove("profiles");
        }
        let frozen = active.to_string().replace('$', "$$");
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
                "Unlisted or excess project containers. Enable profiles for existing containers and check the project name."
                    .into(),
            );
        }
        if !up && !building && before.is_empty() {
            return Err("No matching containers for this action.".into());
        }
        let affected = before
            .iter()
            .map(|r| format!("{} ({}, {})", r.1, r.3, r.0.get(..12).unwrap_or_default()))
            .collect::<Vec<_>>()
            .join("\n");
        let (effect, action): (&str, &[&str]) = match operation {
            "build"=>("Run trusted Dockerfiles. The builder can read context files, access the network and replace image tags. Existing containers stay unchanged.", &["build"]),
            "up"=>("Start services using local images. Existing containers won't be recreated.", &["up","--detach","--no-build","--no-recreate","--pull","never"]),
            "stop"=>("Stop these services. Containers and volumes are retained.", &["stop"]),
            "restart"=>("Restart project containers without applying configuration changes.", &["restart"]),
            "down"=>("Stop and remove these containers and their project network. Writable container layers will be lost. Named volumes stay.", &["down"]),
            _=>return Err(UNSUPPORTED.into())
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
        if up || building {
            check_paths(dir, &model, building)?;
        }
        // Submit only the frozen, reviewed project to the same socket.
        if matches!(operation, "up" | "restart") {
            let rows = self.list()?;
            workspace::check_names(&model, &rows)?;
            workspace::check_ports(&model, &rows)?;
        }
        compose_with_builder(&self.socket, dir, action, frozen, building && self.engine.is_podman()).map_err(|error| {
            if error.contains("/dev/net/tun") || error.starts_with("Port "){format!("{error} Refresh to check for partial changes.")}
            else if building {"Build failed. Check Dockerfiles, buildx, builder connectivity and base images.".into()}
            else { "Compose did not complete. Check local images, external resources, runtime networking and port availability. Refresh before retrying.".into() }
        })?;
        self.verify().map_err(|_| UNCERTAIN)?;
        if building {
            return Ok(format!(
                "Built images for {project}. Existing containers are unchanged."
            ));
        }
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
        } else if matches!(operation, "stop" | "restart") {
            let stopped = operation == "stop";
            if after.len() != before.len()
                || !before.iter().all(|old| {
                    after.iter().any(|row| {
                        row.0 == old.0
                            && if stopped {
                                matches!(row.3.as_str(), "exited" | "created")
                            } else {
                                row.3 == "running" && row.4 != old.4
                            }
                    })
                })
            {
                return Err(UNCERTAIN.into());
            }
            Ok(format!(
                "Project {project} {}.",
                if stopped { "stopped" } else { "restarted" }
            ))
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
        json!({"ports":[{"host_ip":"somewhere","published":"80","target":80}]}),
        json!({"container_name":"--name"}),
        json!({"network_mode":"host"}),
    ] {
        let mut service = bad;
        service["image"] = json!("api:1");
        model["services"]["api"] = service;
        assert!(review(&model).is_err());
    }
}

#[test]
fn usual_options_are_allowed_and_others_are_named() {
    use serde_json::json;
    let mut model = json!({"name":"consul","services":{"server":{"image":"consul:1","container_name":"consul-server",
        "ports":[{"mode":"ingress","target":8500,"published":"8600","protocol":"tcp"},{"host_ip":"127.0.0.1","target":80,"published":"8080"}]}}});
    let summary = review(&model).unwrap().2;
    assert!(summary.contains("named consul-server"));
    assert!(summary.contains("OPEN TO YOUR NETWORK 0.0.0.0:8600 → 8500"));
    assert!(summary.contains(" · 127.0.0.1:8080 → 80"));
    model["services"]["server"]["privileged"] = json!(true);
    assert!(review(&model)
        .unwrap_err()
        .starts_with("server uses privileged."));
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
        json!({"name":"host","external":true}),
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
