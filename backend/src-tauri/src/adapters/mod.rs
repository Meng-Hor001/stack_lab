pub mod alerts;
pub mod api;
pub mod autostart;
pub mod backup;
pub mod build;
#[cfg(target_os = "linux")]
pub mod cli;
pub mod compose;
mod controls;
pub mod copy;
mod create;
mod edit;
pub mod opened;
pub mod uploads;
// Linux uses only the limit types, because every platform has the same commands.
#[cfg_attr(target_os = "linux", allow(dead_code))]
pub mod desktop;
pub mod engine;
pub mod files;
pub mod grpc;
pub mod host;
pub mod https;
pub mod hub;
mod image_file;
pub mod image_review;
pub mod keychain;
mod lines;
pub mod logs;
pub mod mock;
mod ports;
pub mod proto;
pub mod registry;
mod relay;
#[cfg(unix)]
pub mod remote;
pub mod requests;
pub mod sqlite;
pub mod streams;
pub mod terminal;
pub mod tools;
pub mod updates;
pub mod usage;
pub mod volume_schedule;
use engine::Engine;
pub mod inventory;
pub mod metrics;
use crate::domain::*;
use std::{
    io::Read,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};
const LIMIT: u64 = 4 * 1024 * 1024;
#[derive(Clone)]
pub struct Docker {
    socket: String,
    pub engine: Engine,
    pub server: String,
    pub connection: crate::domain::engine::Connection,
}
#[cfg(any(test, not(target_os = "linux")))]
#[cfg_attr(target_os = "linux", allow(dead_code))]
mod existing;
#[cfg(any(test, windows))]
mod http;

#[cfg(not(target_os = "linux"))]
fn desktop_cli(socket: &str) -> Command {
    #[cfg(windows)]
    if socket == desktop::wsl::SOCKET {
        return desktop::wsl::docker();
    }
    #[cfg(target_os = "macos")]
    let bundled = desktop::lima::docker(socket);
    let docker = existing::installed().unwrap_or_else(|| "docker".into());
    #[cfg(target_os = "macos")]
    let mut cmd = bundled.unwrap_or_else(|| Command::new(docker));
    #[cfg(not(target_os = "macos"))]
    let mut cmd = Command::new(docker);
    for key in [
        "DOCKER_HOST",
        "DOCKER_CONTEXT",
        "DOCKER_TLS_VERIFY",
        "DOCKER_CERT_PATH",
        "DOCKER_TLS",
    ] {
        cmd.env_remove(key);
    }
    cmd.args(["--host", socket]);
    cmd
}
fn run(socket: &str, args: &[&str]) -> Result<String> {
    run_input(socket, args, None)
}
fn docker_cli(socket: &str) -> Command {
    #[cfg(not(target_os = "linux"))]
    {
        desktop_cli(socket)
    }
    #[cfg(target_os = "linux")]
    {
        let mut cmd = Command::new("/usr/bin/docker");
        cmd.env_clear()
            .env("PATH", "/usr/bin:/bin")
            .args(["--host", socket]);
        cmd
    }
}
fn run_input(socket: &str, args: &[&str], input: Option<String>) -> Result<String> {
    let mut command = docker_cli(socket);
    command.args(args);
    let timeout = if args.starts_with(&["image", "pull"]) {
        300
    } else {
        20
    };
    execute_input(
        command,
        args.first() == Some(&"logs"),
        Duration::from_secs(timeout),
        input,
    )
}
// Translate known failures without forwarding arbitrary engine output to the UI.
fn port_conflict(message: &str) -> Option<String> {
    let lower = message.to_ascii_lowercase();
    if ![
        "address already in use",
        "port is already allocated",
        "port is already in use",
    ]
    .iter()
    .any(|m| lower.contains(m))
    {
        return None;
    }
    let port = lower.split(':').skip(1).find_map(|part| {
        part.split(|c: char| !c.is_ascii_digit())
            .next()?
            .parse::<u16>()
            .ok()
            .filter(|n| *n != 0)
    });
    let label = port.map_or_else(|| "A host port".to_string(), |n| format!("Host port {n}"));
    Some(format!("{label} was already in use. Free the port or change the host mapping in Compose and run docker compose up -d again."))
}

#[test]
fn bind_errors_expose_only_the_port() {
    let error =
        port_conflict("secret: rootlessport listen tcp :9543: bind: address already in use")
            .unwrap();
    assert!(error.contains("9543"));
    assert!(!error.contains("secret"));
    assert!(
        port_conflict("Bind for 0.0.0.0:9543 failed: port is already allocated")
            .unwrap()
            .contains("9543")
    );
    assert!(port_conflict("unknown error").is_none());
}

/// Keeps a helper program from opening its own terminal window on Windows.
fn quiet(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
}

/// Lets command line modes print to the terminal that started this desktop program.
#[cfg(windows)]
pub fn attach_terminal() {
    #[link(name = "kernel32")]
    extern "system" {
        fn AttachConsole(process: u32) -> i32;
    }
    const PARENT: u32 = u32::MAX;
    // SAFETY: the call takes no pointers. It fails harmlessly when there is no terminal.
    unsafe { AttachConsole(PARENT) };
}

pub(crate) fn execute(command: Command, logs: bool, timeout: Duration) -> Result<String> {
    execute_input(command, logs, timeout, None)
}
fn execute_input(
    command: Command,
    logs: bool,
    timeout: Duration,
    input: Option<String>,
) -> Result<String> {
    let buf = execute_bytes(command, logs, timeout, input)?;
    Ok(String::from_utf8_lossy(&buf).trim().to_owned())
}

fn execute_bytes(
    command: Command,
    logs: bool,
    timeout: Duration,
    input: Option<String>,
) -> Result<Vec<u8>> {
    execute_piped(command, logs, timeout, input, false)
}

/// Sends one request and reads the answer. Docker cancels a request when its sender closes the
/// connection first, so the input stays open until the command ends by itself.
#[cfg(any(test, windows))]
fn exchange(command: Command, timeout: Duration, request: String) -> Result<Vec<u8>> {
    execute_piped(command, false, timeout, Some(request), true)
}

fn execute_piped(
    mut command: Command,
    logs: bool,
    timeout: Duration,
    input: Option<String>,
    hold: bool,
) -> Result<Vec<u8>> {
    let mut child = quiet(&mut command)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "Required local command unavailable.")?;
    // Compose configurations can exceed a pipe buffer. Drain output and enforce
    // the deadline while the child consumes stdin.
    let writer = input.map(|request| {
        use std::io::Write;
        let mut pipe = child.stdin.take().expect("piped stdin");
        thread::spawn(move || {
            pipe.write_all(request.as_bytes())?;
            // The thread's result keeps the pipe open until it is joined below.
            Ok::<_, std::io::Error>(hold.then_some(pipe))
        })
    });
    let mut pipe = child.stdout.take().unwrap().take(LIMIT + 1);
    let reader = thread::spawn(move || {
        let mut buf = Vec::new();
        pipe.read_to_end(&mut buf).map(|_| buf)
    });
    let errors = child.stderr.take().map(|pipe| {
        thread::spawn(move || {
            let mut buf = Vec::new();
            pipe.take(LIMIT + 1).read_to_end(&mut buf).map(|_| buf)
        })
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if start.elapsed() < timeout => thread::sleep(Duration::from_millis(25)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(UNCERTAIN.into());
            }
        }
    };
    if writer.is_some_and(|w| !matches!(w.join(), Ok(Ok(_)))) {
        return Err("Docker input was interrupted. Refresh before retrying.".into());
    }
    let mut buf = reader
        .join()
        .map_err(|_| "Reading Docker output failed.")?
        .map_err(|_| "Docker output unavailable.")?;
    if let Some(errors) = errors {
        let other = errors
            .join()
            .map_err(|_| "Log reader failed.")?
            .map_err(|_| "Cannot read log stream.")?;
        if buf.len().saturating_add(other.len()) > LIMIT as usize {
            return Err("Docker output exceeded 4 MiB.".into());
        }
        if !status.success() {
            if registry::refused(&String::from_utf8_lossy(&other)) {
                return Err(registry::REFUSED.into());
            }
            if String::from_utf8_lossy(&other).contains("Failed to open() /dev/net/tun") {
                return Err(
                    "Rootless networking cannot open /dev/net/tun. Check the host TUN device."
                        .into(),
                );
            }
            if let Some(reason) = port_conflict(&String::from_utf8_lossy(&other)) {
                return Err(reason);
            }
        }
        if logs {
            let stdout = String::from_utf8_lossy(&buf);
            let stderr = String::from_utf8_lossy(&other);
            let mut lines: Vec<_> = stdout
                .lines()
                .rev()
                .take(200)
                .map(|l| format!("{l} [stdout]"))
                .chain(
                    stderr
                        .lines()
                        .rev()
                        .take(200)
                        .map(|l| format!("{l} [stderr]")),
                )
                .collect();
            lines.sort();
            buf = lines[lines.len().saturating_sub(200)..]
                .join("\n")
                .into_bytes();
        }
    }
    if buf.len() > LIMIT as usize {
        return Err("Docker output exceeded 4 MiB.".into());
    }
    if !status.success() {
        return Err("Docker command failed. Check engine access, container state, image and port availability.".into());
    }
    Ok(buf)
}
#[cfg(unix)]
#[test]
fn a_request_stays_open_until_its_answer() {
    let command = || {
        let mut c = Command::new("/bin/sh");
        c.args(["-c", "exec 3<&0; cat <&3 >/dev/null & p=$!; sleep 0.3; kill -0 $p 2>/dev/null && echo open || echo closed; kill $p 2>/dev/null; exit 0"]);
        c
    };
    let limit = Duration::from_secs(5);
    assert_eq!(exchange(command(), limit, "x".into()).unwrap(), b"open\n");
    let closed = execute_bytes(command(), false, limit, Some("x".into()));
    assert_eq!(closed.unwrap(), b"closed\n");
}

/// Reads the lists the way Windows does. Only reads.
#[test]
#[ignore = "requires a running Docker"]
fn live_dial_stdio() -> Result<()> {
    let socket = engine::Engine::Local.socket()?;
    for path in [
        "/info",
        "/containers/json?all=1",
        "/images/json",
        "/networks",
    ] {
        let mut command = docker_cli(&socket);
        command.args(["system", "dial-stdio"]);
        let raw = exchange(command, Duration::from_secs(20), api::request(path))?;
        http::body(path, &raw).map_err(|error| format!("{path}: {error}"))?;
    }
    Ok(())
}

impl Docker {
    pub fn create(&self, d: &Draft) -> Result<String> {
        self.check_affinity(&d.limits)?;
        let remote = self.engine == Engine::Remote;
        if remote && !d.binds.is_empty() {
            return Err(
                "Host directories are unavailable on Remote Docker. Use a named volume.".into(),
            );
        }
        let mut args = d.arguments()?;
        #[cfg(target_os = "macos")]
        if self.engine == Engine::Native {
            desktop::lima::check_mounts(d.binds.iter().map(|bind| bind.name.as_str()))?;
        }
        #[cfg(windows)]
        if self.engine == Engine::Native {
            for bind in &d.binds {
                let source = format!("type=bind,source={},", bind.name);
                let inside = format!(
                    "type=bind,source={},",
                    desktop::wsl::guest_path(&bind.name)?
                );
                for arg in args.iter_mut().filter(|arg| arg.starts_with(&source)) {
                    *arg = arg.replacen(&source, &inside, 1);
                }
            }
        }
        let image = if let Some(source) = &d.copy_from {
            if !valid_id(&source.id)
                || self.server != source.server
                || self.connection.generation != source.generation
            {
                return Err(CONTAINER_GONE.into());
            }
            // Never inherit host mounts, environment, credentials or privileged options.
            run(
                &self.socket,
                &[
                    "container",
                    "inspect",
                    "--format",
                    "{{.Image}}",
                    "--",
                    &source.id,
                ],
            )?
        } else {
            if !self.images()?.contains(&d.image) {
                return Err("Image is no longer available locally.".into());
            }
            run(
                &self.socket,
                &["image", "inspect", "--format", "{{.Id}}", "--", &d.image],
            )?
        };
        if !valid_id(image.strip_prefix("sha256:").unwrap_or(&image)) {
            return Err("Cannot resolve the local image ID.".into());
        }
        *args.last_mut().ok_or("Missing image.")? = image;
        args.extend(d.command.iter().cloned());
        let rows = self.list()?;
        if rows.iter().any(|r| r.name == d.name) {
            return Err("That name is already in use.".into());
        }
        for port in d.mappings()? {
            self.port_free(port.host, &port.protocol, rows.iter())?;
        }
        self.verify()?;
        let id = create::run_create(&self.socket, &args, &d.environment)?;
        if d.limits != Limits::default()
            && (!valid_id(&id)
                || !self.inspect(&[&id]).is_ok_and(|rows| {
                    rows.iter()
                        .any(|r| r.id == id && d.limits.matches(&r.limits))
                }))
        {
            return Err(CREATE_UNVERIFIED.into());
        }
        Ok(id)
    }
    /// Whether a new container can open this port.
    fn port_free<'a>(
        &self,
        host: u16,
        protocol: &str,
        mut rows: impl Iterator<Item = &'a Container>,
    ) -> Result<()> {
        let taken = rows.any(|r| {
            r.ports
                .iter()
                .any(|p| p.host == host.to_string() && p.target.ends_with(&format!("/{protocol}")))
        }) || if self.engine == Engine::Remote {
            // The port opens on the remote host. Its engine reports conflicts.
            false
        } else if protocol == "udp" {
            std::net::UdpSocket::bind(("127.0.0.1", host)).is_err()
        } else {
            std::net::TcpListener::bind(("127.0.0.1", host)).is_err()
        };
        if taken {
            return Err(format!("Host port {host} is unavailable."));
        }
        Ok(())
    }
    /// Checks added folders and writes them the way the engine sees them.
    #[cfg_attr(target_os = "linux", allow(unused_variables))]
    fn reach_folders(&self, body: &mut serde_json::Value, binds: &[Mount]) -> Result<()> {
        if self.engine == Engine::Remote && !binds.is_empty() {
            return Err(
                "Host directories are unavailable on Remote Docker. Use a named volume.".into(),
            );
        }
        #[cfg(target_os = "macos")]
        if self.engine == Engine::Native {
            desktop::lima::check_mounts(binds.iter().map(|bind| bind.name.as_str()))?;
        }
        #[cfg(windows)]
        if self.engine == Engine::Native {
            for mount in body["HostConfig"]["Mounts"]
                .as_array_mut()
                .into_iter()
                .flatten()
            {
                if let Some(bind) = binds
                    .iter()
                    .find(|b| mount["Type"] == "bind" && mount["Target"] == *b.destination)
                {
                    mount["Source"] = desktop::wsl::guest_path(&bind.name)?.into();
                }
            }
        }
        Ok(())
    }
    /// Fails when the container is no longer the one the page showed.
    fn unchanged(&self, edit: &Edit) -> Result<()> {
        let source = &edit.source;
        if !valid_id(&source.id)
            || self.server != source.server
            || self.connection.generation != source.generation
        {
            return Err(CONTAINER_GONE.into());
        }
        self.verify()?;
        let row = self.inspect(&[&source.id])?.pop().ok_or(CONTAINER_GONE)?;
        if row.id != source.id
            || row.name != edit.name
            || row.started != edit.started
            || row.state != edit.state
            || row.limits != edit.previous
        {
            return Err("Container changed. Refresh and reopen settings.".into());
        }
        Ok(())
    }
    pub fn configure(
        &self,
        edit: &Edit,
        confirm: impl FnOnce(String) -> bool,
    ) -> Result<serde_json::Value> {
        let id = edit.source.id.as_str();
        let check = || self.unchanged(edit);
        check()?;
        if edit.operation != Operation::Update {
            return self.control(edit, confirm, check);
        }
        self.check_affinity(&edit.changes)?;
        let flags = edit.changes.flags(self.engine.is_podman())?;
        if flags.is_empty() {
            return Err("Choose at least one change.".into());
        }
        if !edit.changes.valid_memory_update(&edit.previous) {
            return Err("Set memory at or below memory + swap.".into());
        }
        if !confirm(format!(
            "Update {} on {}?\n{}\nLowering memory may terminate the workload.",
            edit.name,
            crate::domain::engine::Identity::place(self),
            flags.join(" ")
        )) {
            return Err(CANCELLED.into());
        }
        check()?;
        let mut args = vec!["update"];
        args.extend(flags.iter().map(String::as_str));
        args.extend(["--", id]);
        run(&self.socket, &args).map_err(|_| UPDATE_UNVERIFIED)?;
        self.verify().map_err(|_| UPDATE_UNVERIFIED)?;
        if !self
            .inspect(&[id])
            .map_err(|_| UPDATE_UNVERIFIED)?
            .iter()
            .any(|r| r.id == id && edit.changes.matches(&r.limits))
        {
            return Err(UPDATE_UNVERIFIED.into());
        }
        Ok(serde_json::Value::Null)
    }
}
impl Docker {
    pub fn window(&self, id: &str, since: &str, until: &str) -> Result<Vec<String>> {
        let text = run(
            &self.socket,
            &[
                "logs",
                "--timestamps",
                "--since",
                since,
                "--until",
                until,
                "--tail",
                "200",
                id,
            ],
        )?;
        Ok(text.lines().map(clean).collect())
    }
    pub fn recent(&self, id: &str) -> Result<Vec<String>> {
        if !valid_id(id) {
            return Err("Invalid container ID.".into());
        }
        let text = run(&self.socket, &["logs", "--timestamps", "--tail", "200", id])?;
        Ok(text.lines().map(clean).collect())
    }
}

fn clean(line: &str) -> String {
    let lower = line
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .to_ascii_lowercase();
    if [
        "authorization",
        "token",
        "cookie",
        "password",
        "secret",
        "api_key",
        "apikey",
        "api key",
        "passwd",
        "passphrase",
        "access_key",
        "x-auth",
        "sessionid",
        "session_id",
        "basic ",
        "credential",
        "api-key",
        "bearer ",
        "private key",
        "://",
        "?",
    ]
    .iter()
    .any(|word| lower.contains(word))
    {
        return "[sensitive line hidden]".into();
    }
    let mut safe: String = line
        .chars()
        .filter(|c| !c.is_control())
        .take(2048)
        .collect();
    if line.chars().count() > 2048 {
        safe.push_str(" … [truncated]")
    }
    safe
}
#[derive(serde::Serialize)]
pub struct Response {
    status: String,
    ms: u128,
    bytes: usize,
    body: String,
}
pub fn probe(url: &str) -> Result<Response> {
    let mut command = Command::new(if cfg!(windows) {
        "curl.exe"
    } else {
        "/usr/bin/curl"
    });
    command.env_clear().args([
        "-q",
        "--silent",
        "--noproxy",
        "*",
        "--proto",
        "=http",
        "--max-time",
        "5",
        "--max-filesize",
        "65536",
        "--write-out",
        "\n%{http_code}",
        url,
    ]);
    let start = Instant::now();
    let output = execute(command, false, Duration::from_secs(6)).map_err(|_| {
        "Health check failed. Check curl, service availability and the 64 KiB response limit."
    })?;
    let (body, status) = output.rsplit_once('\n').unwrap_or(("", &output));
    Ok(Response {
        status: status.into(),
        ms: start.elapsed().as_millis(),
        bytes: body.len(),
        body: body.lines().map(clean).collect::<Vec<_>>().join("\n"),
    })
}
#[test]
fn redact() {
    for key in [
        "Authorization: Bearer",
        "Access_Key",
        "APIKey",
        "passphrase",
        "Pass\tword",
        "Cookie",
        "GET /?token=",
    ] {
        assert!(!clean(&format!("{key} DUMMY_339")).contains("DUMMY_339"));
    }
    assert!(clean(&"a".repeat(3000)).ends_with("[truncated]"));
}

#[cfg(test)]
mod live {
    use super::*;

    #[test]
    #[ignore = "requires the disposable Compose service"]
    fn compose_discovery() -> Result<()> {
        let expected = std::env::var("STACKLAB_COMPOSE_ID").map_err(|_| "Missing Compose ID")?;
        let docker = Docker::connect(Engine::Local)?;
        let rows = docker.list()?;
        let row = rows
            .iter()
            .find(|r| r.id == expected)
            .ok_or("Compose container missing")?;
        assert_eq!(row.compose_project.as_deref(), Some("stacklab-ci"));
        assert_eq!(row.compose_service.as_deref(), Some("web"));
        assert_eq!(row.state, "running");
        docker.verify()
    }

    #[test]
    #[ignore = "requires a running engine and a local nginx:alpine image"]
    fn container_lifecycle() -> Result<()> {
        let engine = match std::env::var("STACKLAB_TEST_ENGINE").as_deref() {
            Ok("local") => Engine::Local,
            Ok("podman") => Engine::Podman,
            Ok("native") => Engine::Native,
            _ => return Err("Select local or native with STACKLAB_TEST_ENGINE.".into()),
        };
        let docker = Docker::connect(engine)?;
        docker.verify()?;
        // Podman lists images by their fully qualified name.
        let image = docker
            .images()?
            .into_iter()
            .find(|s| s == "nginx:alpine" || s == "docker.io/library/nginx:alpine")
            .ok_or("Pull nginx:alpine")?;
        let draft = Draft {
            name: format!("stacklab-smoke-{}", std::process::id()),
            image,
            host: None,
            target: None,
            ..Default::default()
        };
        let id = docker.create(&draft)?;
        if !valid_id(&id) {
            return Err("Expected the full ID of the test container.".into());
        }
        let exercise = || -> Result<()> {
            for action in [Action::Start, Action::Restart, Action::Stop, Action::Remove] {
                let rows = docker.inspect(&[id.as_str()])?;
                let row = rows.first().ok_or("Missing test container.")?;
                if row.name != draft.name {
                    return Err("Unexpected test container name.".into());
                }
                if action == Action::Stop {
                    docker.inventory()?;
                    docker.recent(&id)?;
                }
                docker.verify()?;
                crate::domain::engine::Lifecycle::change(&docker, action, row)?;
            }
            Ok(())
        };
        if let Err(error) = exercise() {
            // Only clean up the new ID, and only on the original server.
            if docker.verify().is_ok() {
                if let Err(cleanup) = run(&docker.socket, &["rm", "-f", &id]) {
                    return Err(format!("{error}. Cleanup of {id} failed: {cleanup}"));
                }
            }
            return Err(error);
        }
        docker.verify()?;
        if docker.list()?.iter().any(|row| row.id == id) {
            return Err("Test container still present after removal.".into());
        }
        Ok(())
    }
}

#[cfg(all(test, unix))]
#[test]
fn timed_out_command_reports_uncertain_result() {
    let mut command = Command::new("/bin/sleep");
    command.arg("1");
    assert_eq!(
        execute(command, false, Duration::from_millis(10)).unwrap_err(),
        UNCERTAIN
    );
}

#[test]
#[ignore = "Requires disposable Alpine and STACKLAB_TEST_ENGINE"]
fn live_limits() -> Result<()> {
    let engine = match std::env::var("STACKLAB_TEST_ENGINE").as_deref() {
        Ok("podman") => Engine::Podman,
        Ok("native") => Engine::Native,
        Ok("local") => Engine::Local,
        _ => return Err("Choose native or local.".into()),
    };
    let docker = Docker::connect(engine)?;
    let name = format!("sl-limits-{}", uuid::Uuid::new_v4());
    let image = docker
        .images()?
        .into_iter()
        .find(|s| s == "alpine:3.21" || s == "docker.io/library/alpine:3.21")
        .ok_or("Pull alpine:3.21")?;
    let port = std::net::TcpListener::bind(("127.0.0.1", 0))
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    // macOS temporary directories often start with /var, a symlink to /private/var.
    let base = std::env::temp_dir()
        .canonicalize()
        .map_err(|_| "Cannot resolve temporary directory.")?;
    #[cfg(windows)]
    let base = std::path::PathBuf::from(
        base.to_str()
            .and_then(|s| s.strip_prefix(r"\\?\"))
            .ok_or("Choose a local temporary directory.")?,
    );
    let dir = base.join(&name);
    std::fs::create_dir(&dir).map_err(|_| "Cannot prepare disposable directory.")?;
    let draft = Draft {
        binds: vec![Mount {
            name: dir.to_string_lossy().into_owned(),
            destination: "/shared".into(),
            readonly: true,
        }],
        environment: vec!["SL_MODE=initial".into()],
        labels: vec!["example.stage=test".into()],
        probe: Some(Probe {
            command: "test -f /tmp/ready".into(),
            interval: 1,
            timeout: 3,
            retries: 2,
            grace: 1,
        }),
        name: name.clone(),
        image,
        limits: Limits {
            cpu: Some(500),
            memory: Some(128),
            restart: Some("on-failure:3".into()),
            affinity: None,
            pids: Some(64),
            swap: Some(192),
        },
        ports: ["tcp", "udp"]
            .map(|p| Mapping {
                host: port,
                target: 8080,
                protocol: p.into(),
            })
            .to_vec(),
        entrypoint: Some("/bin/sleep".into()),
        command: vec!["90".into()],
        workdir: Some("/tmp".into()),
        ..Default::default()
    };
    let mut owned = Vec::new();
    let result = (|| {
        let id = docker.create(&draft)?;
        owned.push(id.clone());
        run(&docker.socket, &["start", "--", &id])?;
        let row = docker.inspect(&[&id])?.pop().ok_or(CONTAINER_GONE)?;
        if row.state != "running" || row.ports.len() != 2 || !draft.limits.matches(&row.limits) {
            return Err(format!("Unexpected configuration: {row:?}"));
        }
        let exec = |script: &str| run(&docker.socket, &["exec", &id, "sh", "-ec", script]);
        exec(r#"grep -q ' /shared [^ ]* ro,' /proc/mounts && ! touch /shared/forbidden"#)?;
        let wait_health = |expected: &str| -> Result<()> {
            for _ in 0..30 {
                let status = docker.inspect(&[&id])?.pop().ok_or(CONTAINER_GONE)?.health;
                if status == expected {
                    return Ok(());
                }
                std::thread::sleep(std::time::Duration::from_millis(500));
            }
            Err(format!("Health did not reach {expected}"))
        };
        wait_health("unhealthy")?;
        exec("touch /tmp/ready")?;
        wait_health("healthy")?;
        let mut edit = Edit {
            operation: Operation::Update,
            new_name: None,
            source: CopySource {
                id: id.clone(),
                server: docker.server.clone(),
                generation: docker.connection.generation.clone(),
            },
            name: name.clone(),
            started: row.started,
            state: row.state,
            previous: row.limits,
            changes: Limits {
                cpu: Some(750),
                memory: Some(96),
                restart: Some("always".into()),
                ..Default::default()
            },
        };
        for op in [
            Operation::Rename,
            Operation::Pause,
            Operation::Resume,
            Operation::Events,
            Operation::Settings,
        ] {
            edit.operation = op;
            edit.new_name = Some(format!("{}-new", name));
            if op != Operation::Events
                && docker.configure(&edit, |_| false) != Err(CANCELLED.into())
            {
                return Err("Dismissed control was not cancelled.".into());
            }
            // The second call also rejects a changed snapshot if cancellation mutated state.
            let response = docker.configure(&edit, |_| true)?;
            match op {
                Operation::Rename => edit.name = edit.new_name.take().unwrap(),
                Operation::Pause => edit.state = "paused".into(),
                Operation::Resume => edit.state = "running".into(),
                Operation::Events if response.as_array().is_none_or(Vec::is_empty) => {
                    return Err("No lifecycle events".into())
                }
                Operation::Settings
                    if response["entrypoint"] != "/bin/sleep"
                        || !response["environment"]
                            .as_array()
                            .is_some_and(|a| a.iter().any(|v| v == "SL_MODE=initial"))
                        || !response["labels"]
                            .as_array()
                            .is_some_and(|a| a.iter().any(|v| v == "example.stage=test")) =>
                {
                    return Err("Invalid settings".into())
                }
                _ => {}
            }
        }
        edit.operation = Operation::Update;
        edit.new_name = None;
        if docker.configure(&edit, |_| false) != Err(CANCELLED.into()) {
            return Err("Cancelled update was not rejected.".into());
        }
        docker.configure(&edit, |_| true)?;
        if docker.configure(&edit, |_| true).is_ok() {
            return Err("Stale settings were accepted.".into());
        }
        if engine.is_podman() {
            let actual = run(
                &docker.socket,
                &[
                    "exec",
                    &edit.source.id,
                    "cat",
                    "/sys/fs/cgroup/cpu.max",
                    "/sys/fs/cgroup/memory.max",
                ],
            )?;
            if actual.split_whitespace().collect::<Vec<_>>() != ["75000", "100000", "100663296"] {
                return Err(format!("Unexpected cgroup limits: {actual}"));
            }
        }
        let mut update = |changes: Limits| -> Result<()> {
            edit.previous = docker.inspect(&[&id])?.pop().ok_or(CONTAINER_GONE)?.limits;
            edit.changes = changes;
            docker.configure(&edit, |_| true)?;
            Ok(())
        };
        update(Limits {
            pids: Some(48),
            ..Default::default()
        })?;
        exec("test $(cat /sys/fs/cgroup/pids.max) = 48")?;
        update(Limits {
            swap: Some(160),
            ..Default::default()
        })?;
        // cgroup v2 reports swap alone, excluding the 96 MiB memory limit.
        exec("test $(cat /sys/fs/cgroup/memory.swap.max) = 67108864")?;
        if let Ok(cpu) = std::env::var("STACKLAB_TEST_CPU") {
            let index = cpu
                .parse::<u16>()
                .map_err(|_| "Choose one delegated CPU index.")?;
            update(Limits {
                affinity: Some(index.to_string()),
                ..Default::default()
            })?;
            if exec("awk '/^Cpus_allowed_list:/ {print $2}' /proc/1/status")? != index.to_string() {
                return Err("Unexpected CPU affinity".into());
            }
        }
        // Changing a port and a variable replaces the container under the same name.
        edit.previous = docker.inspect(&[&id])?.pop().ok_or(CONTAINER_GONE)?.limits;
        let shown = docker.inspection(&id)?;
        let shown = edit::Shown::read(&shown).json(&shown);
        let lines = |key: &str| -> Vec<String> {
            serde_json::from_value(shown[key].clone()).unwrap_or_default()
        };
        let mut wanted = Draft {
            name: edit.name.clone(),
            environment: vec!["SL_MODE=edited".into()],
            labels: vec!["example.stage=edited".into()],
            command: lines("command"),
            entrypoint: shown["entrypoint"].as_str().map(String::from),
            workdir: shown["workdir"].as_str().map(String::from),
            probe: serde_json::from_value(shown["probe"].clone())
                .map_err(|_| "Invalid health check.")?,
            limits: edit.previous.clone(),
            ports: vec![Mapping {
                host: port,
                target: 9090,
                protocol: "tcp".into(),
            }],
            ..Default::default()
        };
        wanted.environment.extend(
            lines("environment")
                .into_iter()
                .filter(|e| !e.starts_with("SL_MODE=")),
        );
        if docker.edit(&edit, &wanted, |_| false) != Err(CANCELLED.into())
            || docker.inspection(&id)?["State"]["Running"] != true
        {
            return Err("Cancelling an edit changed the container.".into());
        }
        let answer = docker.edit(&edit, &wanted, |_| true)?;
        let new_id = answer["id"].as_str().ok_or("Missing ID.")?.to_owned();
        owned.push(new_id.clone());
        if answer["kept"].is_null() {
            owned.retain(|old| *old != id);
        }
        let now = docker.inspect(&[&new_id])?.pop().ok_or(CONTAINER_GONE)?;
        let config = docker.inspection(&new_id)?["Config"].clone();
        if new_id == id
            || now.name != edit.name
            || now.state != "running"
            || now.limits != edit.previous
            || !now.mounts.contains(&"bind".to_string())
            || now.ports.len() != 1
            || now.ports[0].target != "9090/tcp"
            || config["Labels"]["example.stage"] != "edited"
            || !config["Env"]
                .as_array()
                .is_some_and(|vars| vars.iter().any(|v| v == "SL_MODE=edited"))
        {
            return Err(format!("Editing lost or ignored a setting: {now:?}"));
        }
        Ok(())
    })();
    let mut cleanup = Ok(());
    for id in owned {
        if let Err(error) = run(&docker.socket, &["rm", "--force", "--", &id]) {
            cleanup = Err(format!("Cannot remove test container {id}: {error}"));
        }
    }
    cleanup?;
    std::fs::remove_dir(dir).map_err(|_| "Cannot remove temporary directory.")?;
    result
}
pub mod volume;
#[cfg(target_os = "linux")]
pub mod zoom;
