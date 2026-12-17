pub mod engine;
pub mod requests;
pub mod workspace;
use serde::{Deserialize, Serialize};
pub type Result<T> = std::result::Result<T, String>;
pub const BUSY: &str = "Docker is busy. Retry shortly.";
pub const ENGINE_BUSY: &str = "Engine is busy.";
pub const CANCELLED: &str = "Cancelled.";
pub const RESTART_UNVERIFIED: &str =
    "Restart requested, but a new running instance could not be verified. Check the container before retrying.";
pub const UNCERTAIN: &str = "Docker timed out. Outcome uncertain. Refresh before retrying.";

#[derive(Serialize, Debug, PartialEq)]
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
    pub restarts: u64,
}
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    pub name: String,
    pub image: String,
    pub host: Option<u16>,
    pub target: Option<u16>,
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
        if self.image.len() > 512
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
                .is_some_and(|(n, t)| !n.is_empty() && !t.is_empty())
        {
            return Err("Choose a tagged local image.".into());
        }
        let mut args = vec![
            "create".into(),
            "--pull=never".into(),
            "--name".into(),
            self.name.clone(),
        ];
        match (self.host, self.target) {
            (None, None) => {}
            (Some(h), Some(t)) if h > 0 && t > 0 => {
                args.extend(["--publish".into(), format!("127.0.0.1:{h}:{t}/tcp")])
            }
            _ => return Err("Supply both TCP ports in the range 1–65535.".into()),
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
    assert!(Action::Remove.allowed("exited"));
    assert!(!valid_id("abc"));
}

fn valid_port(value: &str) -> bool {
    value
        .parse::<u16>()
        .is_ok_and(|port| port > 0 && port.to_string() == value)
}

impl Port {
    pub fn allows_health(&self, url: &str) -> bool {
        self.target.strip_suffix("/tcp").is_some_and(valid_port)
            && matches!(self.ip.as_str(), "127.0.0.1" | "0.0.0.0")
            && valid_port(&self.host)
            && url == format!("http://127.0.0.1:{}/health", self.host)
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
