pub mod api;
pub mod engine;
pub mod host;
mod ports;
pub mod requests;
pub mod sqlite;
pub mod terminal;
pub mod tools;
pub mod updates;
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
#[cfg(any(test, windows))]
mod http;
#[cfg(not(target_os = "linux"))]
fn desktop_cli(socket: &str) -> Command {
    #[cfg(windows)]
    let mut cmd = Command::new("docker.exe");
    #[cfg(not(windows))]
    let mut cmd = Command::new(
        [
            "/Applications/Docker.app/Contents/Resources/bin/docker",
            "/usr/local/bin/docker",
            "/opt/homebrew/bin/docker",
        ]
        .into_iter()
        .find(|p| std::path::Path::new(p).is_file())
        .unwrap_or("docker"),
    );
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
fn run_input(socket: &str, args: &[&str], input: Option<String>) -> Result<String> {
    #[cfg(not(target_os = "linux"))]
    let mut command = desktop_cli(socket);
    #[cfg(not(target_os = "linux"))]
    command.args(args);
    #[cfg(target_os = "linux")]
    let mut command = Command::new("/usr/bin/docker");
    #[cfg(target_os = "linux")]
    command
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .args(["--host", socket])
        .args(args);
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

fn execute(command: Command, logs: bool, timeout: Duration) -> Result<String> {
    execute_input(command, logs, timeout, None)
}
fn execute_input(
    mut command: Command,
    logs: bool,
    timeout: Duration,
    input: Option<String>,
) -> Result<String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "Required local command unavailable.")?;
    if let Some(request) = input {
        use std::io::Write;
        if child
            .stdin
            .take()
            .unwrap()
            .write_all(request.as_bytes())
            .is_err()
        {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Docker API unavailable.".into());
        }
    }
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
    if !logs && buf.starts_with(b"HTTP/") {
        return String::from_utf8(buf).map_err(|_| "Invalid HTTP data.".into());
    }
    Ok(String::from_utf8_lossy(&buf).trim().to_owned())
}
impl Docker {
    pub fn create(&self, d: &Draft) -> Result<String> {
        let args = d.arguments()?;
        if !self.images()?.contains(&d.image) {
            return Err("Image is no longer available locally.".into());
        }
        let rows = self.list()?;
        if rows.iter().any(|r| r.name == d.name) {
            return Err("That name is already in use.".into());
        }
        if let Some(h) = d.host {
            if rows.iter().any(|r| {
                r.ports
                    .iter()
                    .any(|p| p.host == h.to_string() && p.target.ends_with("/tcp"))
            }) || std::net::TcpListener::bind(("127.0.0.1", h)).is_err()
            {
                return Err(format!("Host port {h} is unavailable."));
            }
        }
        self.verify()?;
        run_input(
            &self.socket,
            &args.iter().map(String::as_str).collect::<Vec<_>>(),
            (!d.environment.is_empty()).then(|| d.environment.join("\n") + "\n"),
        )
    }
}
impl Docker {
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
            Ok("native") => Engine::Native,
            _ => return Err("Select local or native with STACKLAB_TEST_ENGINE.".into()),
        };
        let docker = Docker::connect(engine)?;
        docker.verify()?;
        let draft = Draft {
            name: format!("stacklab-smoke-{}", std::process::id()),
            image: "nginx:alpine".into(),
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
