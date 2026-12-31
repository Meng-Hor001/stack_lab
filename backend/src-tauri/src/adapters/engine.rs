use super::{execute, Docker};
use crate::domain::Result;
use std::{path::Path, process::Command, time::Duration};

pub use crate::domain::engine::Engine;
pub(crate) fn supported_socket(path: &Path) -> bool {
    !path.starts_with("/run/kiri")
}

impl Engine {
    pub(crate) fn socket(self) -> Result<String> {
        #[cfg(unix)]
        if self == Self::Remote {
            return super::remote::socket();
        }
        #[cfg(not(target_os = "linux"))]
        {
            return if self == Self::Native {
                #[cfg(windows)]
                {
                    Ok(super::desktop::wsl::SOCKET.into())
                }
                #[cfg(target_os = "macos")]
                {
                    super::desktop::lima::socket()
                }
                #[cfg(not(any(windows, target_os = "macos")))]
                Err("This engine requires Linux.".into())
            } else if self == Self::Local {
                #[cfg(windows)]
                {
                    Ok("npipe:////./pipe/docker_engine".into())
                }
                #[cfg(not(windows))]
                {
                    let home = std::env::var("HOME").map_err(|_| "Home directory unavailable.")?;
                    let path = format!("{home}/.docker/run/docker.sock");
                    if Path::new(&path).exists() {
                        Ok(format!("unix://{path}"))
                    } else {
                        Ok("unix:///var/run/docker.sock".into())
                    }
                }
            } else {
                Err("This engine requires Linux.".into())
            };
        }
        #[cfg(target_os = "linux")]
        if self == Self::Desktop {
            let home = std::env::var("HOME").map_err(|_| "Home directory unavailable.")?;
            return desktop_endpoint(&home);
        }
        #[cfg(target_os = "linux")]
        self.endpoint(std::env::var("XDG_RUNTIME_DIR").ok().as_deref())
    }
    #[cfg(target_os = "linux")]
    fn endpoint(self, runtime: Option<&str>) -> Result<String> {
        let path = match self {
            Self::Local => "/var/run/docker.sock".to_owned(),
            Self::Desktop => return Err("Docker Desktop uses a socket in the home folder.".into()),
            Self::Remote => return Err("Remote Docker has no local endpoint.".into()),
            Self::Rootless | Self::Stacklab | Self::Native | Self::Podman => {
                let dir = runtime
                    .filter(|d| Path::new(d).is_absolute())
                    .ok_or("A Linux user runtime directory is required.")?;
                if self == Self::Native {
                    return Ok(stacklab_engine::endpoint(dir));
                }
                let suffix = if self == Self::Podman {
                    "podman/podman.sock"
                } else if self == Self::Stacklab {
                    "stacklab-engine/docker.sock"
                } else {
                    "docker.sock"
                };
                format!("{dir}/{suffix}")
            }
        };
        Ok(format!("unix://{path}"))
    }
}

#[cfg(target_os = "linux")]
fn desktop_endpoint(home: &str) -> Result<String> {
    if !Path::new(home).is_absolute() {
        return Err("Home directory unavailable.".into());
    }
    Ok(format!("unix://{home}/.docker/desktop/docker.sock"))
}

const UNIT: &str = "stacklab-engine.service";

fn start_command(runtime: &str, home: &str) -> Command {
    let dir = format!("{runtime}/stacklab-engine");
    let mut cmd = Command::new("/usr/bin/systemd-run");
    cmd.args([
        "--user",
        "--collect",
        "--unit",
        UNIT,
        "--expand-environment=no",
        "--property=Delegate=yes",
        "--property=RuntimeDirectory=stacklab-engine",
        "--property=RuntimeDirectoryMode=0700",
        "--property=TimeoutStopSec=60",
        "--setenv=PATH=/usr/bin:/bin",
        &format!("--setenv=XDG_RUNTIME_DIR={dir}"),
        &format!("--setenv=XDG_CONFIG_HOME={home}/.config/stacklab-engine"),
        &format!("--setenv=DOCKERD_ROOTLESS_ROOTLESSKIT_STATE_DIR={dir}/rootlesskit"),
        "/usr/bin/dockerd-rootless.sh",
        &format!("--host=unix://{dir}/docker.sock"),
        &format!("--data-root={home}/.local/share/stacklab-engine/docker"),
        &format!("--exec-root={dir}/exec"),
        &format!("--pidfile={dir}/docker.pid"),
    ]);
    cmd
}

const PRIVATE_TOOLS: &[&str] = &[
    "systemd-run",
    "dockerd-rootless.sh",
    "rootlesskit",
    "dockerd",
    "newuidmap",
    "newgidmap",
    "docker",
    "curl",
    "systemctl",
];

pub fn start() -> Result<Docker> {
    for tool in PRIVATE_TOOLS {
        if !Path::new("/usr/bin").join(tool).is_file() {
            return Err(format!("Missing /usr/bin/{tool}. Install the rootless Docker prerequisites listed in docs/guide.md."));
        }
    }
    let runtime = std::env::var("XDG_RUNTIME_DIR").map_err(|_| "Missing Linux user session.")?;
    let home = std::env::var("HOME").map_err(|_| "Missing home directory.")?;
    if !Path::new(&home).is_absolute() || !Path::new(&runtime).is_absolute() {
        return Err("Invalid Linux user directories.".into());
    }
    let socket = Engine::Stacklab.socket()?;
    if Path::new(socket.trim_start_matches("unix://"))
        .try_exists()
        .map_err(|_| "Cannot inspect StackLab socket.")?
    {
        return Docker::connect(Engine::Stacklab);
    }
    execute(
        start_command(&runtime, &home),
        false,
        Duration::from_secs(10),
    )
    .map_err(|_| "Could not start StackLab Engine. Check the systemd user session and refresh.")?;
    for _ in 0..40 {
        std::thread::sleep(Duration::from_millis(250));
        if Path::new(socket.trim_start_matches("unix://")).exists() {
            if let Ok(engine) = Docker::connect(Engine::Stacklab) {
                return Ok(engine);
            }
        }
    }
    Err("Engine not ready. Refresh or check journalctl --user -u stacklab-engine.service.".into())
}

pub fn stop() -> Result<()> {
    let mut cmd = Command::new("/usr/bin/systemctl");
    cmd.args(["--user", "stop", UNIT]);
    execute(cmd, false, Duration::from_secs(70))
        .map_err(|_| "Could not confirm StackLab Engine shutdown. Refresh to check.".to_owned())?;
    Ok(())
}

pub fn install(confirm: impl FnOnce(&[&str]) -> bool) -> Result<()> {
    #[cfg(target_os = "linux")]
    {
        static INSTALL: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = INSTALL
            .try_lock()
            .map_err(|_| "Installation already in progress.")?;
        let plan = stacklab_engine::setup::InstallPlan::current()
            .ok_or("No automatic installation is available. Check again.")?;
        if !confirm(plan.packages()) {
            return Err(crate::domain::CANCELLED.into());
        }
        plan.install()
    }
    #[cfg(not(target_os = "linux"))]
    {
        static INSTALL: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = INSTALL
            .try_lock()
            .map_err(|_| "Installation already in progress.")?;
        if !confirm(&[]) {
            return Err(crate::domain::CANCELLED.into());
        }
        super::desktop::platform::install()
    }
}

#[derive(serde::Serialize)]
pub struct Check {
    name: String,
    ok: bool,
    problem: Option<String>,
}

impl Check {
    fn new(name: &str, ok: bool, message: String) -> Self {
        Self {
            name: name.into(),
            ok,
            problem: (!ok).then_some(message),
        }
    }
}

#[derive(serde::Serialize)]
pub struct Report {
    socket: String,
    resolved: Option<String>,
    version: Option<String>,
    server: Option<String>,
    error: Option<String>,
    active: Option<bool>,
    checks: Vec<Check>,
    packages: Vec<String>,
    /// Whether a plain `docker` command in a terminal uses this engine.
    terminal: bool,
}

impl Engine {
    pub fn report(self) -> Result<Report> {
        let socket = self.socket()?;
        let mut checks = Vec::new();
        #[cfg(not(target_os = "linux"))]
        let mut packages = Vec::new();
        let active = match self {
            #[cfg(not(target_os = "linux"))]
            Engine::Native => {
                let state = super::desktop::platform::state();
                checks.extend(
                    state
                        .checks
                        .into_iter()
                        .map(|(name, ok, message)| Check::new(name, ok, message)),
                );
                packages = state.packages;
                state.active
            }
            #[cfg(target_os = "linux")]
            Engine::Native => {
                checks.push(Check::new(
                    "Docker CLI",
                    Path::new("/usr/bin/docker").is_file(),
                    "Missing Docker CLI for container actions".into(),
                ));
                let runtime = stacklab_engine::Runtime::current()?;
                checks.extend(
                    runtime
                        .checks()
                        .into_iter()
                        .map(|(name, ok, message)| Check::new(name, ok, message)),
                );
                if checks.iter().any(|c| c.name == "User systemd" && !c.ok) {
                    None
                } else {
                    runtime.active().ok()
                }
            }
            #[cfg(target_os = "linux")]
            Engine::Stacklab => {
                for tool in PRIVATE_TOOLS {
                    checks.push(Check::new(
                        tool,
                        Path::new("/usr/bin").join(tool).is_file(),
                        format!("Missing /usr/bin/{tool}"),
                    ));
                }
                let available = stacklab_engine::user_session();
                checks.push(Check::new(
                    "User systemd",
                    available,
                    "Cannot reach the systemd user session".into(),
                ));
                if available {
                    let mut cmd = Command::new("/usr/bin/systemctl");
                    cmd.args(["--user", "is-active", "--quiet", UNIT]);
                    Some(execute(cmd, false, Duration::from_secs(3)).is_ok())
                } else {
                    None
                }
            }
            _ => None,
        };
        let resolved = Path::new(socket.trim_start_matches("unix://"))
            .canonicalize()
            .ok()
            .filter(|path| supported_socket(path))
            .map(|p| format!("unix://{}", p.display()));
        #[cfg(target_os = "linux")]
        let packages = if self == Engine::Native {
            stacklab_engine::setup::InstallPlan::current()
                .map(|plan| plan.packages().iter().map(|s| s.to_string()).collect())
                .unwrap_or_default()
        } else {
            Vec::new()
        };
        #[cfg(target_os = "linux")]
        let terminal =
            self == Engine::Native && super::cli::Cli::current().is_ok_and(|cli| cli.linked());
        #[cfg(not(target_os = "linux"))]
        let terminal = false;
        let mut report = Report {
            terminal,
            packages,
            socket,
            resolved,
            active,
            checks,
            version: None,
            server: None,
            error: None,
        };
        // Asking a stopped WSL distribution for its version would start it.
        #[cfg(not(target_os = "linux"))]
        if self == Engine::Native && active != Some(true) {
            return Ok(report);
        }
        match Docker::connect(self) {
            Ok(d) => {
                report.server = Some(d.server);
                report.version = Some(d.connection.version);
            }
            Err(reason) => report.error = Some(reason),
        }
        Ok(report)
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    #[test]
    fn engines_never_fall_back() {
        assert!(!supported_socket(Path::new("/run/kiri/docker.sock")));
        assert!(supported_socket(Path::new("/run/docker.sock")));
        let dir = Some("/run/user/123");
        assert_eq!(
            Engine::Stacklab.endpoint(dir).unwrap(),
            "unix:///run/user/123/stacklab-engine/docker.sock"
        );
        assert_eq!(
            Engine::Rootless.endpoint(dir).unwrap(),
            "unix:///run/user/123/docker.sock"
        );
        assert_eq!(
            Engine::Local.endpoint(dir).unwrap(),
            "unix:///var/run/docker.sock"
        );
        assert_eq!(
            Engine::Native.endpoint(dir).unwrap(),
            "unix:///run/user/123/stacklab-runtime/docker.sock"
        );
        assert_eq!(
            Engine::Podman.endpoint(dir).unwrap(),
            "unix:///run/user/123/podman/podman.sock"
        );
        assert_eq!(
            desktop_endpoint("/home/test").unwrap(),
            "unix:///home/test/.docker/desktop/docker.sock"
        );
        assert!(desktop_endpoint("relative").is_err());
        assert!(Engine::Desktop.endpoint(dir).is_err());
        assert_eq!(
            serde_json::from_str::<Engine>("\"desktop\"").unwrap(),
            Engine::Desktop
        );
        assert!(Engine::Podman.endpoint(None).is_err());
        assert!(Engine::Podman.endpoint(Some("relative")).is_err());
        assert!(Engine::Native.endpoint(None).is_err());
        assert!(Engine::Stacklab.endpoint(None).is_err());
        assert!(Engine::Rootless.endpoint(Some("relative")).is_err());
        assert!(serde_json::from_str::<Engine>("\"tcp://example.com\"").is_err());
    }
    #[test]
    fn private_daemon_paths() {
        let cmd = start_command("/run/user/123", "/home/test");
        let args: Vec<_> = cmd.get_args().map(|v| v.to_str().unwrap()).collect();
        assert!(args.contains(&"--user"));
        assert!(args.contains(&"--host=unix:///run/user/123/stacklab-engine/docker.sock"));
        assert!(args.contains(&"--data-root=/home/test/.local/share/stacklab-engine/docker"));
        assert!(!args
            .iter()
            .any(|s| s.contains("/run/kiri") || s.contains("/var/run/docker")));
    }
}
