mod configuration;
pub mod library;
pub use configuration::*;
pub mod diagnosis;
pub mod engine;
pub mod prompt;
pub mod requests;
pub mod resources;
pub mod workspace;
use serde::{Deserialize, Serialize};
pub type Result<T> = std::result::Result<T, String>;
pub const CONTAINER_GONE: &str =
    "This container was removed or replaced. Select the current container before retrying.";
pub const BUSY: &str = "Docker is busy. Retry shortly.";
pub const ENGINE_BUSY: &str = "Engine is busy.";
pub const CREATE_UNVERIFIED: &str =
    "Container created, but limits could not be verified. Review before starting.";
pub const UPDATE_UNVERIFIED:&str="The runtime did not confirm all changes. Review the refreshed settings. Use Duplicate if live updates are unsupported.";
pub const CANCELLED: &str = "Cancelled.";
pub const RESTART_UNVERIFIED: &str =
    "Restart requested, but a new running instance could not be verified. Check the container before retrying.";
pub const UNCERTAIN: &str = "Docker timed out. Outcome uncertain. Refresh before retrying.";

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Port {
    pub host: String,
    pub target: String,
    pub ip: String,
}
#[derive(Serialize, Debug, PartialEq)]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    pub startup_issue: Option<String>,
    /// Why a stopped container failed, when the facts point to a cause.
    pub diagnosis: Option<diagnosis::Diagnosis>,
    pub compose_project: Option<String>,
    pub compose_service: Option<String>,
    pub state: String,
    pub created: String,
    pub health: String,
    pub networks: Vec<String>,
    pub mounts: Vec<String>,
    pub ports: Vec<Port>,
    pub started: String,
    pub finished: String,
    pub limits: Limits,
    pub restarts: u64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Mount {
    pub name: String,
    pub destination: String,
    pub readonly: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CopySource {
    pub id: String,
    pub server: String,
    pub generation: String,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    pub copy_from: Option<CopySource>,
    #[serde(default)]
    pub recreate: bool,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub binds: Vec<Mount>,
    pub probe: Option<Probe>,
    pub name: String,
    pub image: String,
    pub host: Option<u16>,
    pub target: Option<u16>,
    #[serde(default)]
    pub ports: Vec<Mapping>,
    #[serde(default)]
    pub limits: Limits,
    #[serde(default)]
    pub command: Vec<String>,
    pub entrypoint: Option<String>,
    pub workdir: Option<String>,
    #[serde(default)]
    pub environment: Vec<String>,
    #[serde(default)]
    pub volumes: Vec<Mount>,
}
#[derive(Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Start,
    Stop,
    Restart,
    Remove,
}
impl Action {
    pub fn verb(self) -> &'static str {
        match self {
            Self::Start => "start",
            Self::Stop => "stop",
            Self::Restart => "restart",
            Self::Remove => "rm",
        }
    }
    /// The word people see on buttons and in questions.
    pub fn label(self) -> &'static str {
        match self {
            Self::Start => "Start",
            Self::Stop => "Stop",
            Self::Restart => "Restart",
            Self::Remove => "Delete",
        }
    }
    pub fn allowed(self, state: &str) -> bool {
        match self {
            Self::Stop | Self::Restart => state == "running",
            Self::Start => matches!(state, "created" | "exited"),
            Self::Remove => matches!(state, "created" | "exited" | "dead"),
        }
    }
}
pub fn valid_id(id: &str) -> bool {
    id.len() == 64 && id.bytes().all(|b| b.is_ascii_hexdigit())
}
impl Draft {
    pub fn arguments(&self) -> Result<Vec<String>> {
        if !(2..=128).contains(&self.name.len())
            || !self.name.as_bytes()[0].is_ascii_alphanumeric()
            || !self
                .name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
        {
            return Err("Use 2–128 letters, digits, dots, underscores or hyphens. Start with a letter or digit.".into());
        }
        if self.copy_from.is_none()
            && (self.image.len() > 512
                || !self
                    .image
                    .as_bytes()
                    .first()
                    .is_some_and(u8::is_ascii_alphanumeric)
                || !self
                    .image
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_./:-".contains(&b))
                || !self
                    .image
                    .rsplit('/')
                    .next()
                    .unwrap()
                    .split_once(':')
                    .is_some_and(|(n, t)| !n.is_empty() && !t.is_empty()))
        {
            return Err("Choose a tagged local image.".into());
        }
        let mut args = vec![
            "create".into(),
            "--pull=never".into(),
            "--name".into(),
            self.name.clone(),
        ];
        self.configuration(&mut args)?;
        if self.environment.len() > 64
            || self.environment.iter().map(|s| s.len() + 1).sum::<usize>() > 4096
            || self.volumes.len() > 16
        {
            return Err("Use up to 64 variables (4 KiB) and 16 named volumes.".into());
        }
        let mut keys = std::collections::HashSet::new();
        for line in &self.environment {
            let (key, _) = line
                .split_once('=')
                .ok_or("Use NAME=value for each variable.")?;
            if key.is_empty()
                || key.as_bytes()[0].is_ascii_digit()
                || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                || line.chars().any(char::is_control)
                || !keys.insert(key)
            {
                return Err(
                    "Use unique environment names with letters, digits and underscores.".into(),
                );
            }
        }
        let mut destinations = std::collections::HashSet::new();
        for mount in &self.volumes {
            let dest = &mount.destination;
            if !(2..=128).contains(&mount.name.len())
                || !mount.name.as_bytes()[0].is_ascii_alphanumeric()
                || !mount
                    .name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
                || !dest.starts_with('/')
                || dest.len() > 512
                || dest[1..]
                    .split('/')
                    .any(|part| matches!(part, "" | "." | ".."))
                || !dest
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"/_.-".contains(&b))
                || !destinations.insert(dest)
            {
                return Err(
                    "Enter a named volume and a unique absolute container path such as /data."
                        .into(),
                );
            }
            args.extend([
                "--mount".into(),
                format!(
                    "type=volume,source={},target={}{}",
                    mount.name,
                    dest,
                    if mount.readonly { ",readonly" } else { "" }
                ),
            ]);
        }
        args.push(self.image.clone());
        Ok(args)
    }
}
#[test]
fn creation_policy() {
    let mut d = Draft {
        name: "qa-api".into(),
        image: "fixture:local".into(),
        host: Some(18080),
        target: Some(8000),
        ..Default::default()
    };
    let a = d.arguments().unwrap();
    assert!(a.contains(&"--pull=never".into()));
    assert!(a.contains(&"127.0.0.1:18080:8000/tcp".into()));
    d.host = None;
    assert!(d.arguments().is_err());
    d.target = None;
    d.name = "--privileged".into();
    assert!(d.arguments().is_err());
    d.name = "valid".into();
    d.image = "localhost:5000/api".into();
    assert!(d.arguments().is_err());
}
#[test]
fn removal_policy() {
    assert!(!Action::Remove.allowed("running"));
    assert!(!Action::Remove.allowed("paused"));
    assert_eq!(Action::Remove.label(), "Delete");
    assert!(Action::Remove.allowed("exited"));
    assert!(!valid_id("abc"));
}

fn valid_port(value: &str) -> bool {
    value
        .parse::<u16>()
        .is_ok_and(|port| port > 0 && port.to_string() == value)
}

impl Port {
    pub fn local_tcp(&self) -> bool {
        self.target.strip_suffix("/tcp").is_some_and(valid_port)
            && matches!(self.ip.as_str(), "127.0.0.1" | "0.0.0.0")
            && valid_port(&self.host)
    }
    pub fn allows_health(&self, url: &str) -> bool {
        self.local_tcp() && url == format!("http://127.0.0.1:{}/health", self.host)
    }
}
#[test]
fn health_scope() {
    let port = Port {
        host: "8080".into(),
        target: "80/tcp".into(),
        ip: "127.0.0.1".into(),
    };
    assert!(port.allows_health("http://127.0.0.1:8080/health"));
    for url in [
        "http://127.0.0.1:80/health",
        "http://example.org:8080/health",
        "http://127.0.0.1:8080/health?secret",
    ] {
        assert!(!port.allows_health(url))
    }
}

#[test]
fn health_ports_require_canonical_tcp_bindings() {
    for (host, target, ip) in [
        ("8080", "80/tcp", "::"),
        ("8080", "80/tcp", "10.0.0.1"),
        ("8080", "80/udp", "127.0.0.1"),
        ("8080", "0/tcp", "127.0.0.1"),
        ("08080", "80/tcp", "127.0.0.1"),
        ("65536", "80/tcp", "0.0.0.0"),
    ] {
        let port = Port {
            host: host.into(),
            target: target.into(),
            ip: ip.into(),
        };
        assert!(!port.allows_health(&format!("http://127.0.0.1:{host}/health")));
    }
}

#[test]
fn advanced_creation() {
    let mut draft = Draft {
        name: "test".into(),
        image: "test:latest".into(),
        environment: vec!["APP_MODE=hello world".into()],
        volumes: vec![Mount {
            name: "example".into(),
            destination: "/app/data".into(),
            readonly: true,
        }],
        ..Default::default()
    };
    let args = draft.arguments().unwrap();
    assert!(args.contains(&"type=volume,source=example,target=/app/data,readonly".into()));
    assert!(!args.join(" ").contains("hello world"));
    draft.volumes[0].name = "/tmp".into();
    assert!(draft.arguments().is_err());
    draft.volumes.clear();
    draft.environment.push("APP_MODE=second".into());
    assert!(draft.arguments().is_err());
}
