// Only Rust chooses API paths. No generic HTTP or socket command is exposed to the UI.
use super::{engine::Engine, Docker};
use super::{execute, LIMIT};
use crate::domain::{valid_id, Container, Port, Result};
use serde::Deserialize;
use serde_json::Value;
use std::process::Command;
use std::time::Duration;
#[cfg(unix)]
use std::{io::ErrorKind, path::Path};

#[derive(Deserialize)]
struct Info {
    #[cfg(target_os = "linux")]
    #[serde(rename = "DockerRootDir", default)]
    root: String,
    #[serde(rename = "ID", alias = "Id")]
    id: String,
    #[serde(rename = "ServerVersion", default)]
    version: String,
}

use crate::domain::engine::Connection;
#[cfg(unix)]
use std::os::unix::fs::FileTypeExt;
pub(super) fn get(socket: &str, path: &str) -> Result<String> {
    get_within(socket, path, 5)
}
#[cfg(any(test, windows))]
pub(super) fn request(path: &str) -> String {
    format!("GET {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
}
#[cfg(windows)]
pub(super) fn get_within(socket: &str, path: &str, seconds: u32) -> Result<String> {
    use super::desktop::wsl;
    if socket == wsl::SOCKET {
        return read(wsl::curl(), wsl::ENDPOINT, path, seconds);
    }
    let mut cmd = super::desktop_cli(socket);
    cmd.args(["system", "dial-stdio"]);
    let limit = Duration::from_secs(u64::from(seconds) + 3);
    let raw = super::exchange(cmd, limit, request(path)).map_err(|_| {
        super::existing::problem(socket)
            .unwrap_or("Docker did not answer. Restart Docker Desktop, then refresh.")
    })?;
    super::http::body(path, &raw)
}
#[cfg(unix)]
pub(super) fn get_within(socket: &str, path: &str, seconds: u32) -> Result<String> {
    let file = socket
        .strip_prefix("unix://")
        .ok_or("Local socket required.")?;
    let mut command = Command::new("/usr/bin/curl");
    command.env_clear();
    read(command, file, path, seconds)
}

fn read(mut command: Command, file: &str, path: &str, seconds: u32) -> Result<String> {
    command.args([
        "-q",
        "--silent",
        "--write-out",
        "%{http_code}",
        "--globoff",
        "--proto",
        "=http",
        "--noproxy",
        "*",
        "--unix-socket",
        file,
        "--max-time",
        &seconds.to_string(),
        "--max-filesize",
        &LIMIT.to_string(),
        &format!("http://localhost{path}"),
    ]);
    let response = execute(command, false, Duration::from_secs(u64::from(seconds) + 1))
        .map_err(|_| format!("GET {path} failed on {file} before a complete response arrived. Check the engine in Engine Center."))?;
    api_response(path, &response)
}

/// Sends JSON. The body goes through a pipe, because it can hold passwords.
pub(super) fn post(socket: &str, path: &str, body: &Value) -> Result<String> {
    const SECONDS: u64 = 30;
    let body = body.to_string();
    #[cfg(windows)]
    let (mut command, file) = {
        use super::desktop::wsl;
        if socket != wsl::SOCKET {
            let mut cmd = super::desktop_cli(socket);
            cmd.args(["system", "dial-stdio"]);
            let request = format!("POST {path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            let raw = super::exchange(cmd, Duration::from_secs(SECONDS), request)?;
            return super::http::body(path, &raw);
        }
        (wsl::curl(), wsl::ENDPOINT)
    };
    #[cfg(unix)]
    let (mut command, file) = {
        let mut command = Command::new("/usr/bin/curl");
        command.env_clear();
        let file = socket.strip_prefix("unix://");
        (command, file.ok_or("Local socket required.")?)
    };
    command.args([
        "-q",
        "--silent",
        "--write-out",
        "%{http_code}",
        "--globoff",
        "--proto",
        "=http",
        "--noproxy",
        "*",
        "--unix-socket",
        file,
        "--max-time",
        &SECONDS.to_string(),
        "--header",
        "Content-Type: application/json",
        "--header",
        "Expect:",
        "--data-binary",
        "@-",
        &format!("http://localhost{path}"),
    ]);
    let timeout = Duration::from_secs(SECONDS + 1);
    let raw = super::execute_input(command, false, timeout, Some(body))
        .map_err(|_| crate::domain::UNCERTAIN)?;
    let end = raw
        .len()
        .checked_sub(3)
        .ok_or("Incomplete engine response.")?;
    let (answer, status) = raw
        .split_at_checked(end)
        .ok_or("Incomplete engine response.")?;
    if matches!(status, "200" | "201" | "204") {
        return Ok(answer.trim().to_owned());
    }
    #[cfg(test)]
    eprintln!("POST {path}: {raw}");
    Err(super::port_conflict(answer)
        .unwrap_or_else(|| format!("The engine did not accept these settings (HTTP {status}).")))
}

fn api_response(path: &str, raw: &str) -> Result<String> {
    // curl appends the three digit status to the body.
    let (body, status) = raw
        .len()
        .checked_sub(3)
        .and_then(|end| raw.split_at_checked(end))
        .ok_or("Incomplete engine response.")?;
    let status = status.parse::<u16>().map_err(|_| "Invalid HTTP status.")?;
    match status {
        200 => Ok(body.trim_end().to_owned()),
        404 if path.starts_with("/containers/") && path.ends_with("/json") => {
            Err(crate::domain::CONTAINER_GONE.into())
        }
        _ => Err(format!(
            "GET {path} returned HTTP {status}. Check Engine Center."
        )),
    }
}

fn read_inventory(mut read: impl FnMut() -> Result<Vec<Container>>) -> Result<Vec<Container>> {
    match read() {
        Err(error) if error == crate::domain::CONTAINER_GONE => read(),
        result => result,
    }
}

fn info(socket: &str) -> Result<Info> {
    let data: Info = serde_json::from_str(&get(socket, "/info")?)
        .map_err(|_| "Docker did not return a server identity.")?;
    if data.id.trim().is_empty() {
        return Err("Missing Docker server identity.".into());
    }
    Ok(data)
}

#[cfg(target_os = "linux")]
fn podman_storage(home: &Path, data: Option<&Path>) -> std::path::PathBuf {
    data.filter(|p| p.is_absolute())
        .map(Path::to_owned)
        .unwrap_or_else(|| home.join(".local/share"))
        .join("containers/storage")
}

#[cfg(all(test, target_os = "linux"))]
#[test]
fn podman_data_location() {
    let home = Path::new("/home/user");
    for data in [None, Some(Path::new("relative"))] {
        assert_eq!(
            podman_storage(home, data),
            home.join(".local/share/containers/storage")
        );
    }
    assert_eq!(
        podman_storage(home, Some(Path::new("/data"))),
        Path::new("/data/containers/storage")
    );
}

// Podman's Docker-compatible /info can generate a fresh UUID on every read.
// Bind rootless profiles to the verified socket and storage directory.
#[cfg(target_os = "linux")]
fn normalize_podman(engine: Engine, path: &Path, mut data: Info) -> Result<Info> {
    use std::os::unix::fs::MetadataExt;
    if !engine.is_podman() {
        return Ok(data);
    }
    let home = std::env::var_os("HOME").ok_or("Missing HOME.")?;
    let external = engine == Engine::Podman;
    let expected = if external {
        podman_storage(
            Path::new(&home),
            std::env::var_os("XDG_DATA_HOME").as_deref().map(Path::new),
        )
    } else {
        Path::new(&home).join(".local/share/stacklab-runtime/storage")
    };
    if Path::new(&data.root) != expected {
        return Err("Unexpected Podman storage directory. Check the selected profile and storage configuration.".into());
    }
    let uid = std::fs::metadata("/proc/self")
        .map_err(|_| "Cannot verify user.")?
        .uid();
    let socket = path
        .symlink_metadata()
        .map_err(|_| "StackLab socket unavailable.")?;
    let dir = path
        .parent()
        .and_then(|p| p.symlink_metadata().ok())
        .ok_or("Missing runtime directory.")?;
    let storage = expected
        .symlink_metadata()
        .map_err(|_| "Missing Podman storage.")?;
    if !socket.file_type().is_socket()
        || !dir.is_dir()
        || !storage.is_dir()
        || dir.mode() & (if external { 0o022 } else { 0o077 }) != 0
        || (external
            && !path
                .parent()
                .and_then(Path::parent)
                .and_then(|p| p.symlink_metadata().ok())
                .is_some_and(|m| m.is_dir() && m.uid() == uid && m.mode() & 0o077 == 0))
        || storage.uid() != uid
        || socket.uid() != uid
        || dir.uid() != uid
    {
        return Err("Podman runtime ownership or permissions changed.".into());
    }
    data.id = format!(
        "{}-{}-{}-{}-{}-{}-{}",
        if external { "podman" } else { "native" },
        storage.dev(),
        storage.ino(),
        socket.dev(),
        socket.ino(),
        socket.ctime(),
        socket.ctime_nsec()
    );
    Ok(data)
}

fn ids(raw: &str) -> Result<Vec<String>> {
    #[derive(Deserialize)]
    struct Summary {
        #[serde(rename = "Id")]
        id: String,
    }
    let rows: Vec<Summary> =
        serde_json::from_str(raw).map_err(|_| "Invalid Docker container list.")?;
    rows.into_iter()
        .map(|row| {
            if valid_id(&row.id) {
                Ok(row.id)
            } else {
                Err("Invalid container ID.".into())
            }
        })
        .collect()
}

fn parse_network_names(raw: &str) -> Result<Vec<String>> {
    #[derive(Deserialize)]
    struct Network {
        #[serde(rename = "Name")]
        name: String,
    }
    let networks: Vec<Network> = serde_json::from_str(raw).map_err(|_| "Invalid network list.")?;
    let mut names: Vec<_> = networks.into_iter().map(|n| n.name).collect();
    if names.iter().any(|name| name.trim().is_empty()) {
        return Err("Missing network name.".into());
    }
    names.sort_unstable();
    names.dedup();
    Ok(names)
}

fn tags(raw: &str) -> Result<Vec<String>> {
    #[derive(Deserialize)]
    struct Image {
        #[serde(rename = "RepoTags")]
        tags: Option<Vec<String>>,
    }
    let rows: Vec<Image> = serde_json::from_str(raw).map_err(|_| "Invalid Docker image list.")?;
    let mut names: Vec<_> = rows
        .into_iter()
        .flat_map(|r| r.tags.unwrap_or_default())
        .filter(|s| {
            !s.contains("<none>")
                && !s.contains('@')
                && s.rsplit('/').next().is_some_and(|name| name.contains(':'))
        })
        .collect();
    names.sort_unstable();
    names.dedup();
    Ok(names)
}

/// What the inspection needs from the engine: whether it runs without root and how
/// to look at a mounted host folder. Remote engines cannot see this computer's folders.
pub(super) struct Context<'a> {
    pub rootless: bool,
    pub folder: &'a dyn Fn(&str) -> crate::domain::diagnosis::Folder,
    /// How the container with this ID ended at this time.
    pub end: &'a dyn Fn(&str, &str) -> crate::domain::diagnosis::End,
}

/// A mounted host folder as seen on this computer. Unreadable folders count as fine.
fn local_folder(path: &str) -> crate::domain::diagnosis::Folder {
    use crate::domain::diagnosis::Folder;
    let path = std::path::Path::new(path);
    let Ok(meta) = path.metadata() else {
        return if path.symlink_metadata().is_err() {
            Folder::Missing
        } else {
            Folder::Fine
        };
    };
    if !meta.is_dir() || !std::fs::read_dir(path).is_ok_and(|mut entries| entries.next().is_none())
    {
        return Folder::Fine;
    }
    #[cfg(unix)]
    let root_owned = std::os::unix::fs::MetadataExt::uid(&meta) == 0;
    #[cfg(not(unix))]
    let root_owned = false;
    Folder::Empty { root_owned }
}

#[cfg(test)]
fn inspect_row(id: &str, raw: &str) -> Result<Container> {
    inspect_with(
        id,
        raw,
        &Context {
            rootless: false,
            folder: &|_| crate::domain::diagnosis::Folder::Fine,
            end: &|_, _| crate::domain::diagnosis::End::ByItself,
        },
    )
}

fn inspect_with(id: &str, raw: &str, context: &Context) -> Result<Container> {
    let v: Value = serde_json::from_str(raw).map_err(|_| "Invalid Docker inspection.")?;
    if !valid_id(id) || v["Id"].as_str() != Some(id) {
        return Err("Container identity changed. Refresh.".into());
    }
    let text = |path: &str| {
        v.pointer(path)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    let name = text("/Name").trim_start_matches('/').to_owned();
    let state = if v["State"]["Paused"] == true {
        "paused".to_string()
    } else {
        text("/State/Status")
    };
    if name.is_empty() || state.is_empty() {
        return Err("Incomplete Docker inspection.".into());
    }
    let mut ports = vec![];
    // HostConfig describes intent, not proof of a live port mapping.
    let configured = (state != "running").then_some(&v["HostConfig"]["PortBindings"]);
    for source in std::iter::once(&v["NetworkSettings"]["Ports"]).chain(configured) {
        for (target, bindings) in source.as_object().into_iter().flatten() {
            if ports.iter().any(|p: &Port| p.target == *target) {
                continue;
            }
            for b in bindings.as_array().into_iter().flatten() {
                let Some(host) = b["HostPort"].as_str().filter(|s| !s.is_empty()) else {
                    continue;
                };
                let ip = b["HostIp"].as_str().unwrap_or_default();
                // Docker lists a port opened on every address twice, for IPv4 and IPv6.
                let every = |ip: &str| matches!(ip, "" | "0.0.0.0" | "::");
                if let Some(same) = ports.iter_mut().find(|p: &&mut Port| {
                    p.target == *target && p.host == host && every(&p.ip) && every(ip)
                }) {
                    if ip == "0.0.0.0" {
                        same.ip = ip.into();
                    }
                    continue;
                }
                ports.push(Port {
                    target: target.clone(),
                    host: host.to_owned(),
                    ip: ip.into(),
                });
            }
        }
    }
    let compose = |key: &str| {
        v["Config"]["Labels"][key]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 255 && !s.chars().any(char::is_control))
            .map(str::to_owned)
    };
    let diagnosis = (state == "exited")
        .then(|| {
            use crate::domain::diagnosis::{diagnose, normal, seconds_between, End, Facts};
            let exit_code = v["State"]["ExitCode"].as_i64().unwrap_or_default();
            let error = v["State"]["Error"].as_str().unwrap_or_default();
            let policy = v["HostConfig"]["RestartPolicy"]["Name"].as_str();
            // Docker starts these again after a crash, so one that rests was stopped by somebody.
            let end = if normal(exit_code)
                || error.is_empty() && matches!(policy, Some("always" | "unless-stopped"))
            {
                End::Asked
            } else {
                (context.end)(id, &text("/State/FinishedAt"))
            };
            let binds = v["Mounts"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|m| m["Type"] == "bind")
                .filter_map(|m| Some((m["Source"].as_str()?, m["Destination"].as_str()?)))
                .map(|(host, target)| (host, target, (context.folder)(host)))
                .collect();
            diagnose(&Facts {
                end,
                state: &state,
                exit_code,
                oom_killed: v["State"]["OOMKilled"] == true,
                error,
                privileged: v["HostConfig"]["Privileged"] == true,
                rootless: context.rootless,
                quick: seconds_between(&text("/State/StartedAt"), &text("/State/FinishedAt"))
                    .is_some_and(|s| s < 5.0),
                binds,
            })
        })
        .flatten();
    // Docker keeps the last result after a container stops. It says nothing about now.
    let health = v["State"]["Health"]["Status"]
        .as_str()
        .filter(|_| matches!(state.as_str(), "running" | "paused" | "restarting"))
        .unwrap_or("No health check")
        .into();
    Ok(Container {
        diagnosis,
        startup_issue: if state == "running" {
            None
        } else {
            super::port_conflict(&text("/State/Error"))
        },
        compose_project: compose("com.docker.compose.project"),
        compose_service: compose("com.docker.compose.service"),
        id: id.to_owned(),
        name,
        state,
        image: text("/Config/Image"),
        created: text("/Created"),
        started: text("/State/StartedAt"),
        finished: text("/State/FinishedAt"),
        limits: crate::domain::Limits::observed(&v["HostConfig"]),
        restarts: v["RestartCount"].as_u64().unwrap_or_default(),
        health,
        networks: v["NetworkSettings"]["Networks"]
            .as_object()
            .into_iter()
            .flat_map(|m| m.keys().cloned())
            .collect(),
        mounts: v["Mounts"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|m| m["Type"].as_str().map(String::from))
            .collect(),
        ports,
    })
}

impl Docker {
    #[cfg(windows)]
    pub fn connect(engine: Engine) -> Result<Self> {
        let socket = engine.socket()?;
        if socket == super::desktop::wsl::SOCKET {
            super::desktop::wsl::awake()?;
        }
        let data = info(&socket)?;
        Ok(Self {
            engine,
            server: data.id,
            connection: Connection {
                host: None,
                affinity_unavailable: false,
                generation: uuid::Uuid::new_v4().to_string(),
                socket: socket.clone(),
                version: data.version,
            },
            socket,
        })
    }
    #[cfg(unix)]
    pub fn connect(engine: Engine) -> Result<Self> {
        let socket = engine.socket()?;
        #[cfg(target_os = "macos")]
        if engine == Engine::Local {
            if let Some(problem) = super::existing::problem(&socket) {
                return Err(problem.into());
            }
        }
        let file = Path::new(socket.trim_start_matches("unix://"));
        let resolved = file.canonicalize().map_err(|err| match err.kind() {
            ErrorKind::NotFound if matches!(engine, Engine::Local | Engine::Desktop) => format!(
                "{} is not running. Its socket is missing at {}. Start it, then check again.",
                engine.label(),
                file.display()
            ),
            ErrorKind::NotFound => format!(
                "{} socket is missing at {}. Start the engine and refresh.",
                engine.label(),
                file.display()
            ),
            ErrorKind::PermissionDenied => format!("Access denied to {}.", file.display()),
            _ => format!("Cannot resolve {}.", file.display()),
        })?;
        if !super::engine::supported_socket(&resolved) {
            return Err(
                "Unsupported socket redirect. Connect a Docker or StackLab runtime.".into(),
            );
        }
        if engine.is_podman() && resolved != file {
            return Err(
                "Rootless Podman requires its own socket. Refusing a redirected endpoint.".into(),
            );
        }
        if !resolved.metadata().is_ok_and(|m| m.file_type().is_socket()) {
            return Err("Selected Docker endpoint is not a Unix socket.".into());
        }
        if !Path::new("/usr/bin/curl").is_file() {
            return Err("Install curl for Docker API access.".into());
        }
        let socket = format!("unix://{}", resolved.display());
        let data = info(&socket)?;
        #[cfg(target_os = "linux")]
        let data = normalize_podman(engine, &resolved, data)?;
        let host = (engine == Engine::Remote)
            .then(super::remote::host)
            .flatten();
        Ok(Self {
            socket,
            server: data.id,
            engine,
            connection: Connection {
                host,
                affinity_unavailable: false,
                generation: uuid::Uuid::new_v4().to_string(),
                socket: resolved.display().to_string(),
                version: data.version,
            },
        })
    }

    pub fn verify(&self) -> Result<()> {
        #[cfg(unix)]
        {
            let selected = self.engine.socket()?;
            let path = Path::new(selected.trim_start_matches("unix://"));
            if path.canonicalize().ok().as_deref() != Some(Path::new(&self.connection.socket)) {
                return Err("The selected engine socket moved or disappeared. Check the engine and restart StackLab if the path changed.".into());
            }
        }
        #[cfg(windows)]
        if self.socket == super::desktop::wsl::SOCKET {
            super::desktop::wsl::awake()?;
        }
        let data = info(&self.socket)?;
        #[cfg(target_os = "linux")]
        let data = normalize_podman(self.engine, Path::new(&self.connection.socket), data)?;
        if data.id != self.server {
            return Err("Docker identity changed. Restart StackLab.".into());
        }
        Ok(())
    }

    pub fn inspect(&self, ids: &[&str]) -> Result<Vec<Container>> {
        ids.iter()
            .map(|id| {
                if !valid_id(id) {
                    return Err("Invalid container ID.".into());
                }
                inspect_with(
                    id,
                    &get(&self.socket, &format!("/containers/{id}/json"))?,
                    &Context {
                        rootless: self.engine.rootless(),
                        folder: if self.engine == Engine::Remote {
                            &|_| crate::domain::diagnosis::Folder::Fine
                        } else {
                            &local_folder
                        },
                        end: &|id, finished| super::alerts::end(&self.socket, id, finished),
                    },
                )
            })
            .collect()
    }

    pub fn list(&self) -> Result<Vec<Container>> {
        read_inventory(|| {
            let all = ids(&get(&self.socket, "/containers/json?all=1")?)?;
            // Each read starts a program, which is slow on Windows.
            let mut rows = Vec::with_capacity(all.len());
            for group in all.chunks(8) {
                let found: Vec<_> = std::thread::scope(|scope| {
                    let reads: Vec<_> = group
                        .iter()
                        .map(|id| scope.spawn(move || self.inspect(&[id.as_str()])))
                        .collect();
                    reads.into_iter().map(|read| read.join()).collect()
                });
                for row in found {
                    rows.extend(row.map_err(|_| "Reading a container failed.")??);
                }
            }
            Ok(rows)
        })
    }

    pub fn network_names(&self) -> Result<Vec<String>> {
        parse_network_names(&get(&self.socket, "/networks")?)
    }

    pub fn images(&self) -> Result<Vec<String>> {
        tags(&get(&self.socket, "/images/json")?)
    }

    pub(super) fn stats_json(&self, id: &str) -> Result<String> {
        if !valid_id(id) {
            return Err("Invalid container ID.".into());
        }
        get(
            &self.socket,
            &format!("/containers/{id}/stats?stream=false"),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    #[cfg(unix)]
    fn missing_inspection_retries_only_inventory_once() {
        assert_eq!(
            api_response("/containers/old/json", "secret\n404").unwrap_err(),
            crate::domain::CONTAINER_GONE
        );
        assert_eq!(api_response("/info", "{}\n200").unwrap(), "{}");
        assert!(!api_response("/info", "secret\n500")
            .unwrap_err()
            .contains("secret"));
        let mut attempts = 0;
        assert!(read_inventory(|| {
            attempts += 1;
            Err(crate::domain::CONTAINER_GONE.into())
        })
        .is_err());
        assert_eq!(attempts, 2);
    }

    #[test]
    fn inventory_includes_stopped_and_rejects_partial_data() {
        let id = "a".repeat(64);
        assert!(ids("[]").unwrap().is_empty());
        assert_eq!(
            ids(&json!([{"Id":id,"State":"exited"}]).to_string()).unwrap(),
            [id]
        );
        assert!(ids(r#"[{"Id":"../other"}]"#).is_err());
        assert!(ids(r#"{"message":"unavailable"}"#).is_err());
    }

    #[test]
    fn inspection_uses_bound_ports_and_excludes_secrets() {
        let id = "a".repeat(64);
        let mut raw = json!({"Id":id,"Name":"/orders","State":{"Status":"running","Health":{"Status":"healthy"}},
            "Config":{"Image":"orders:v1","Env":["secret"]},"Mounts":[{"Type":"bind","Source":"secret"}],
            "NetworkSettings":{"Networks":{"qa":{}},"Ports":{"80/tcp":[{"HostPort":"8080","HostIp":"127.0.0.1"}]}},
            "HostConfig":{"PortBindings":{"80/tcp":[{"HostPort":"9090","HostIp":"127.0.0.1"}]}}});
        let row = inspect_row(&id, &raw.to_string()).unwrap();
        assert_eq!(row.name, "orders");
        assert_eq!(row.networks, ["qa"]);
        assert_eq!(row.health, "healthy");
        assert_eq!(row.ports.len(), 1);
        assert_eq!(row.ports[0].host, "8080");
        assert!(!serde_json::to_string(&row).unwrap().contains("secret"));
        for order in [["0.0.0.0", "::"], ["::", "0.0.0.0"]] {
            raw["NetworkSettings"]["Ports"] = json!({"80/tcp":[
                {"HostPort":"8080","HostIp":order[0]}, {"HostPort":"8080","HostIp":order[1]},
                {"HostPort":"8081","HostIp":"127.0.0.1"}, {"HostPort":"8081","HostIp":"192.168.1.5"}]});
            let ports = inspect_row(&id, &raw.to_string()).unwrap().ports;
            let shown: Vec<_> = ports.iter().map(|p| (&*p.host, &*p.ip)).collect();
            assert_eq!(
                shown,
                [
                    ("8080", "0.0.0.0"),
                    ("8081", "127.0.0.1"),
                    ("8081", "192.168.1.5")
                ]
            );
        }
        raw["NetworkSettings"]["Ports"] = Value::Null;
        assert!(inspect_row(&id, &raw.to_string()).unwrap().ports.is_empty());
        raw["State"]["Error"] =
            json!("rootlessport listen tcp :9543: bind: address already in use");
        assert!(inspect_row(&id, &raw.to_string())
            .unwrap()
            .startup_issue
            .is_none());
        raw["State"]["Status"] = json!("exited");
        assert!(inspect_row(&id, &raw.to_string())
            .unwrap()
            .startup_issue
            .unwrap()
            .contains("9543"));
        assert_eq!(
            inspect_row(&id, &raw.to_string()).unwrap().ports[0].host,
            "9090"
        );
        assert!(inspect_row(&"b".repeat(64), &raw.to_string()).is_err());
    }

    #[test]
    fn refresh_reads_pause_health_and_updated_limits() {
        let id = "a".repeat(64);
        let mut raw = json!({"Id":id,"Name":"/worker","State":{"Status":"running","Paused":true,
            "Health":{"Status":"unhealthy","Log":[{"Output":"private output"}]}},
            "HostConfig":{"Memory":100663296,"MemorySwap":167772160,"PidsLimit":48,"CpusetCpus":"2"}});
        let paused = inspect_row(&id, &raw.to_string()).unwrap();
        assert_eq!(paused.state, "paused");
        assert_eq!(paused.health, "unhealthy");
        assert_eq!(paused.limits.memory, Some(96));
        assert_eq!(paused.limits.swap, Some(160));
        assert_eq!(paused.limits.pids, Some(48));
        assert_eq!(paused.limits.affinity.as_deref(), Some("2"));
        assert!(!serde_json::to_string(&paused)
            .unwrap()
            .contains("private output"));
        raw["State"]["Paused"] = json!(false);
        raw["State"]["Health"]["Status"] = json!("healthy");
        raw["Name"] = json!("/renamed");
        let resumed = inspect_row(&id, &raw.to_string()).unwrap();
        assert_eq!(resumed.id, paused.id);
        assert_eq!(resumed.name, "renamed");
        assert_eq!(resumed.state, "running");
        assert_eq!(resumed.health, "healthy");
        raw["State"]["Status"] = json!("exited");
        raw["State"]["Health"]["Status"] = json!("unhealthy");
        let stopped = inspect_row(&id, &raw.to_string()).unwrap();
        assert_eq!(stopped.health, "No health check");
    }

    #[test]
    fn network_names_are_exact_and_incomplete_scans_are_unknown() {
        assert_eq!(
            parse_network_names(
                r#"[{"Name":"dev-net","Labels":{"secret":"hidden"}},{"Name":"bridge"}]"#
            )
            .unwrap(),
            ["bridge", "dev-net"]
        );
        assert!(parse_network_names(r#"[{"Name":"dev-net"},{}]"#).is_err());
        assert!(parse_network_names("[]").unwrap().is_empty());
    }

    #[test]
    fn local_tags_only() {
        assert_eq!(tags(r#"[{"RepoTags":null},{"RepoTags":["<none>:<none>","localhost:5000/app","app:dev","app:dev"]}]"#).unwrap(),["app:dev"]);
    }
}

// Query a closed interval on the pinned socket. Event payloads (including labels)
// stay in Rust. Only an invalidation signal and the next cursor cross IPC.
impl Docker {
    pub fn inventory_events(&self, since: u64) -> Result<(u64, bool)> {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| "Clock unavailable.")?
            .as_secs();
        if since > now || now - since > 60 {
            return Ok((now, true));
        }
        let path = format!("/events?since={since}&until={now}");
        let body = get(&self.socket, &path)?;
        self.verify()?;
        Ok((now, inventory_changed(&body)))
    }

    /// True when no container is running and nothing changed for this many minutes.
    pub fn idle(&self, minutes: u64) -> Result<bool> {
        let states = super::run(&self.socket, &["ps", "-a", "--format", "{{.State}}"])?;
        if !at_rest(&states) {
            return Ok(false);
        }
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| "Clock unavailable.")?
            .as_secs();
        let since = now.saturating_sub(minutes * 60);
        let body = get(&self.socket, &format!("/events?since={since}&until={now}"))?;
        Ok(!inventory_changed(&body))
    }
}

/// Unknown states count as running.
fn at_rest(states: &str) -> bool {
    states
        .lines()
        .all(|state| matches!(state.trim(), "created" | "exited" | "dead" | ""))
}

#[test]
fn only_stopped_containers_let_the_engine_rest() {
    assert!(at_rest("") && at_rest("exited\ncreated"));
    for state in ["running", "paused", "restarting", "removing", "unknown"] {
        assert!(!at_rest(&format!("exited\n{state}")), "{state}");
    }
}

fn inventory_changed(body: &str) -> bool {
    body.lines().filter(|line| !line.is_empty()).any(|line| {
        let Ok(event) = serde_json::from_str::<Value>(line) else {
            return true;
        };
        match event["Type"].as_str() {
            Some("container") => !event["Action"].as_str().is_some_and(|action| {
                action.starts_with("exec_")
                    || matches!(
                        action,
                        "attach" | "detach" | "resize" | "top" | "export" | "logs"
                    )
            }),
            Some("network" | "image" | "volume") | None => true,
            _ => false,
        }
    })
}

#[test]
fn events_invalidate_inventory_without_terminal_noise() {
    assert!(!inventory_changed(""));
    assert!(!inventory_changed(
        r#"{"Type":"container","Action":"exec_start: bash"}"#
    ));
    assert!(inventory_changed(
        r#"{"Type":"container","Action":"restart"}"#
    ));
    assert!(inventory_changed(
        r#"{"Type":"network","Action":"connect"}"#
    ));
    assert!(inventory_changed("incomplete"));
}
