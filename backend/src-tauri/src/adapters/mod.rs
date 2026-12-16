pub mod metrics;
use crate::domain::*;
use serde_json::Value;
use std::{
    io::Read,
    path::PathBuf,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};
const LIMIT: u64 = 4 * 1024 * 1024;
#[derive(Clone)]
pub struct Docker {
    socket: String,
    pub server: String,
}
fn run(socket: &str, args: &[&str]) -> Result<String> {
    let mut command = Command::new("/usr/bin/docker");
    command
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .args(["--host", socket])
        .args(args);
    execute(
        command,
        args.first() == Some(&"logs"),
        Duration::from_secs(20),
    )
}
fn execute(mut command: Command, logs: bool, timeout: Duration) -> Result<String> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(if logs { Stdio::piped() } else { Stdio::null() })
        .spawn()
        .map_err(|_| "Required local command unavailable.")?;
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
                return Err("Docker timed out. Outcome uncertain. Refresh before retrying.".into());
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
        let stdout = String::from_utf8_lossy(&buf);
        let stderr = String::from_utf8_lossy(&other);
        let mut lines: Vec<_> = stdout
            .lines()
            .map(|l| format!("{l} [stdout]"))
            .chain(stderr.lines().map(|l| format!("{l} [stderr]")))
            .collect();
        lines.sort();
        buf = lines.join("\n").into_bytes();
    }
    if buf.len() > LIMIT as usize {
        return Err("Docker output exceeded 4 MiB.".into());
    }
    if !status.success() {
        return Err("Docker command failed. Check engine access, container state, image and port availability.".into());
    }
    Ok(String::from_utf8_lossy(&buf).trim().to_owned())
}
const FORMAT: &str = r#"{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Config.Image}},"state":{{json .State.Status}},"created":{{json .Created}},"started":{{json .State.StartedAt}},"finished":{{json .State.FinishedAt}},"restarts":{{.RestartCount}},"health":{{if .State.Health}}{{json .State.Health.Status}}{{else}}"No health check"{{end}},"networks":[{{range $k,$v := .NetworkSettings.Networks}}{{json $k}},{{end}}null],"mounts":[{{range .Mounts}}{{json .Type}},{{end}}null],"ports":{{json .NetworkSettings.Ports}},"bindings":{{json .HostConfig.PortBindings}}}"#;
fn parse(line: &str) -> Result<Container> {
    let v: Value = serde_json::from_str(line).map_err(|_| "Invalid Docker inspection.")?;
    let string = |k: &str| v[k].as_str().unwrap_or_default().to_string();
    let list = |k: &str| {
        v[k].as_array()
            .into_iter()
            .flatten()
            .filter_map(|x| x.as_str().map(String::from))
            .collect()
    };
    let id = string("id");
    if !valid_id(&id) {
        return Err("Missing full container ID.".into());
    }
    let mut ports = vec![];
    for k in ["ports", "bindings"] {
        for (target, bindings) in v[k].as_object().into_iter().flatten() {
            if ports.iter().any(|p: &Port| p.target == *target) {
                continue;
            }
            for b in bindings.as_array().into_iter().flatten() {
                ports.push(Port {
                    target: target.clone(),
                    host: b["HostPort"].as_str().unwrap_or_default().into(),
                    ip: b["HostIp"].as_str().unwrap_or_default().into(),
                })
            }
        }
    }
    Ok(Container {
        id,
        name: string("name").trim_start_matches('/').into(),
        image: string("image"),
        state: string("state"),
        created: string("created"),
        started: string("started"),
        finished: string("finished"),
        restarts: v["restarts"].as_u64().unwrap_or_default(),
        health: string("health"),
        networks: list("networks"),
        mounts: list("mounts"),
        ports,
    })
}
impl Docker {
    pub fn connect() -> Result<Self> {
        let socket = std::env::var_os("XDG_RUNTIME_DIR")
            .map(PathBuf::from)
            .map(|p| p.join("docker.sock"))
            .filter(|p| p.is_absolute() && p.exists())
            .unwrap_or_else(|| "/var/run/docker.sock".into());
        let socket = format!("unix://{}", socket.display());
        let server = run(&socket, &["info", "--format", "{{.ID}}"])?;
        if server.is_empty() || server == "<no value>" {
            return Err("Missing Docker server identity.".into());
        }
        Ok(Self { socket, server })
    }
    pub fn verify(&self) -> Result<()> {
        if run(&self.socket, &["info", "--format", "{{.ID}}"])? != self.server {
            return Err("Docker identity changed. Restart StackLab.".into());
        }
        Ok(())
    }
    pub fn inspect(&self, ids: &[&str]) -> Result<Vec<Container>> {
        let mut rows = vec![];
        for chunk in ids.chunks(64) {
            if !chunk.iter().all(|id| valid_id(id)) {
                return Err("Invalid container ID.".into());
            }
            let mut args = vec!["container", "inspect", "--format", FORMAT];
            args.extend_from_slice(chunk);
            rows.extend(
                run(&self.socket, &args)?
                    .lines()
                    .map(parse)
                    .collect::<Result<Vec<_>>>()?,
            )
        }
        Ok(rows)
    }
    pub fn list(&self) -> Result<Vec<Container>> {
        let ids = run(&self.socket, &["ps", "-aq", "--no-trunc"])?;
        self.inspect(&ids.lines().collect::<Vec<_>>())
    }
    pub fn images(&self) -> Result<Vec<String>> {
        Ok(run(
            &self.socket,
            &["image", "ls", "--format", "{{.Repository}}:{{.Tag}}"],
        )?
        .lines()
        .filter(|s| !s.contains("<none>"))
        .map(String::from)
        .collect())
    }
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
        run(
            &self.socket,
            &args.iter().map(String::as_str).collect::<Vec<_>>(),
        )
    }
    pub fn change(&self, action: Action, row: &Container) -> Result<String> {
        if !action.allowed(&row.state) {
            return Err("Action unavailable in this state.".into());
        }
        self.verify()?;
        run(&self.socket, &[action.verb(), &row.id])
    }
}
#[test]
fn inspection() {
    let row=parse(&serde_json::json!({"id":"a".repeat(64),"name":"/orders","env":"secret","networks":["qa",null],"bindings":{"80/tcp":[{"HostPort":"8080","HostIp":"127.0.0.1"}]}}).to_string()).unwrap();
    assert_eq!(row.name, "orders");
    assert_eq!(row.networks, ["qa"]);
    assert_eq!(row.ports[0].host, "8080");
    assert!(!serde_json::to_string(&row).unwrap().contains("secret"));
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
    let lower = line.to_ascii_lowercase();
    if [
        "authorization",
        "token",
        "cookie",
        "password",
        "secret",
        "api_key",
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
    let mut command = Command::new("/usr/bin/curl");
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
    assert!(!clean("Authorization: Bearer xyz").contains("xyz"));
    assert!(clean(&"a".repeat(3000)).ends_with("[truncated]"));
}
