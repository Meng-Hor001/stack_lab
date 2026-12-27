use super::{Action, Container, Draft, Result};
#[derive(Clone, Copy, serde::Serialize, serde::Deserialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Local,
    /// Docker Desktop on Linux, which has its own socket. Elsewhere it is `Local`.
    Desktop,
    Rootless,
    Stacklab,
    Native,
    Podman,
    Remote,
}

impl Engine {
    /// Runs without root, so privileged containers get no real root on the host.
    pub fn rootless(self) -> bool {
        matches!(self, Self::Rootless | Self::Stacklab | Self::Podman)
            || self == Self::Native && cfg!(target_os = "linux")
    }

    pub fn is_podman(self) -> bool {
        // StackLab Engine is rootless Podman on Linux and Docker elsewhere.
        self == Self::Podman || self == Self::Native && cfg!(target_os = "linux")
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Local => "Local Docker",
            Self::Desktop => "Docker Desktop",
            Self::Rootless => "Rootless Docker",
            Self::Stacklab => "Private Docker",
            Self::Native => "StackLab Engine",
            Self::Podman => "Rootless Podman",
            Self::Remote => "Remote Docker",
        }
    }
}

#[derive(serde::Serialize, Clone)]
pub struct Connection {
    /// SSH address of a remote runtime. Local runtimes have none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    pub affinity_unavailable: bool,
    pub generation: String,
    pub socket: String,
    pub version: String,
}

pub trait Identity {
    fn profile(&self) -> Engine;
    fn server(&self) -> &str;
    fn verify(&self) -> Result<()>;
    /// Names the runtime in confirmations, including the host when it is remote.
    fn place(&self) -> String {
        self.profile().label().into()
    }
}
pub trait Provider: Identity + Clone {
    fn connect(target: Engine) -> Result<Self>;
    fn manage(target: Engine, start: bool) -> Result<Option<Self>>;
}
pub trait InventoryReader: Identity {
    fn connection(&self) -> Connection;
    fn list(&self) -> Result<Vec<Container>>;
    fn images(&self) -> Result<Vec<String>>;
    fn network_names(&self) -> Result<Vec<String>>;
}
pub trait Lifecycle: Identity {
    fn inspect_one(&self, id: &str) -> Result<Option<Container>>;
    fn create(&self, draft: &Draft) -> Result<String>;
    fn change(&self, action: Action, row: &Container) -> Result<String>;
}
pub trait Monitoring {
    type Sample;
    type Resources;
    fn logs(&self, id: &str) -> Result<Vec<String>>;
    fn stats(&self, id: &str) -> Result<Self::Sample>;
    fn resources(&self) -> Result<Self::Resources>;
}
