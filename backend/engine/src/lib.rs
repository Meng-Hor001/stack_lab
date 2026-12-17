pub mod setup;
// Linux user service shared by the desktop and the standalone CLI.
use std::{
    env, fs,
    os::unix::fs::{FileTypeExt, MetadataExt},
    path::Path,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

const UNIT: &str = "stacklab-runtime.service";
type Result<T> = std::result::Result<T, String>;

pub struct Runtime {
    home: String,
    runtime: String,
}

pub fn endpoint(runtime: &str) -> String {
    format!("unix://{runtime}/stacklab-runtime/docker.sock")
}

fn run(cmd: &mut Command, seconds: u64) -> Result<bool> {
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Cannot start {:?}: {e}", cmd.get_program()))?;
    let deadline = Instant::now() + Duration::from_secs(seconds);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status.success()),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(40)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Engine operation interrupted. Check status before retrying.".into());
            }
        }
    }
}

pub fn user_session() -> bool {
    run(
        Command::new("/usr/bin/systemctl").args(["--user", "show", "--property=Version"]),
        3,
    )
    .unwrap_or(false)
}

impl Runtime {
    pub fn current() -> Result<Self> {
        let home = env::var("HOME").map_err(|_| "Missing HOME.")?;
        let runtime = env::var("XDG_RUNTIME_DIR").map_err(|_| "Missing XDG_RUNTIME_DIR.")?;
        Self::new(home, runtime)
    }

    fn new(home: String, runtime: String) -> Result<Self> {
        for dir in [&home, &runtime] {
            if !Path::new(dir).is_absolute() || dir.contains(['\n', '\r', '%']) {
                return Err(
                    "Expected absolute Linux user directories without systemd specifiers.".into(),
                );
            }
        }
        Ok(Self { home, runtime })
    }

    pub fn socket(&self) -> String {
        endpoint(&self.runtime)
    }

    pub fn checks(&self) -> Vec<(&'static str, bool, String)> {
        let mut checks = Vec::new();
        for tool in [
            "podman",
            "systemd-run",
            "systemctl",
            "newuidmap",
            "newgidmap",
            "curl",
        ] {
            let path = Path::new("/usr/bin").join(tool);
            checks.push((tool, path.is_file(), format!("Missing /usr/bin/{tool}")));
        }
        checks.push((
            "Rootless networking",
            ["pasta", "slirp4netns"]
                .iter()
                .any(|t| Path::new("/usr/bin").join(t).is_file()),
            "Missing rootless network helper (pasta or slirp4netns)".into(),
        ));
        let owner = fs::metadata("/proc/self").map(|m| m.uid()).ok();
        checks.push((
            "User account",
            owner.is_some() && owner != Some(0),
            "Run as a normal Linux user".into(),
        ));
        checks.push((
            "Runtime directory",
            fs::symlink_metadata(&self.runtime)
                .is_ok_and(|d| d.is_dir() && Some(d.uid()) == owner && d.mode() & 0o077 == 0),
            "Expected a private XDG_RUNTIME_DIR owned by the current user".into(),
        ));
        checks.push((
            "User systemd",
            user_session(),
            "Cannot reach the systemd user session".into(),
        ));
        checks
    }

    pub fn problems(&self) -> Vec<String> {
        self.checks()
            .into_iter()
            .filter_map(|(_, ok, message)| (!ok).then_some(message))
            .collect()
    }

    fn start_command(&self, legacy_cni: bool) -> Command {
        let data = format!("{}/.local/share/stacklab-runtime", self.home);
        let state = format!("{}/stacklab-podman", self.runtime);
        let mut cmd = Command::new("/usr/bin/systemd-run");
        // systemd 249 lacks this option. Only paths containing '$' need it.
        if self.home.contains('$') || self.runtime.contains('$') {
            cmd.arg("--expand-environment=no");
        }
        let network_flag = if legacy_cni {
            "--cni-config-dir"
        } else {
            "--network-config-dir"
        };
        cmd.args([
            "--user",
            "--collect",
            "--unit",
            UNIT,
            "--property=Type=exec",
            "--property=Delegate=yes",
            "--property=UMask=0077",
            "--property=RuntimeDirectory=stacklab-runtime",
            "--property=RuntimeDirectoryMode=0700",
            "--property=UnsetEnvironment=CONTAINER_HOST CONTAINER_CONNECTION DOCKER_HOST DOCKER_CONTEXT",
            "--setenv=PATH=/usr/bin:/bin",
            "/usr/bin/podman",
            "--remote=false",
            &format!("--root={data}/storage"),
            &format!("--runroot={state}/run"),
            &format!("--tmpdir={state}/tmp"),
            &format!("{network_flag}={data}/networks"),
            "system",
            "service",
            "--time=0",
            &self.socket(),
        ]);
        cmd
    }

    pub fn active(&self) -> Result<bool> {
        run(
            Command::new("/usr/bin/systemctl").args(["--user", "is-active", "--quiet", UNIT]),
            3,
        )
    }

    pub fn ready(&self) -> Result<bool> {
        if !self.active()? {
            return Ok(false);
        }
        let socket = self.socket();
        let path = socket.trim_start_matches("unix://");
        if !fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_socket()) {
            return Ok(false);
        }
        run(
            Command::new("/usr/bin/curl").env_clear().args([
                "-q",
                "--silent",
                "--fail",
                "--max-time",
                "2",
                "--noproxy",
                "*",
                "--unix-socket",
                path,
                "http://localhost/_ping",
            ]),
            3,
        )
    }

    pub fn start(&self) -> Result<()> {
        let issues = self.problems();
        if !issues.is_empty() {
            return Err(issues.join(". "));
        }
        if self.ready()? {
            return Ok(());
        }
        if !self.active()? {
            // Podman 3 names the private network directory differently.
            let modern = run(
                Command::new("/usr/bin/podman").args([
                    &format!(
                        "--network-config-dir={}/.local/share/stacklab-runtime/networks",
                        self.home
                    ),
                    "system",
                    "service",
                    "--help",
                ]),
                3,
            )?;
            if !run(&mut self.start_command(!modern), 10)? {
                return Err(
                    "Start failed. Check journalctl --user -u stacklab-runtime.service.".into(),
                );
            }
        }
        let deadline = Instant::now() + Duration::from_secs(15);
        while Instant::now() < deadline {
            if self.ready()? {
                return Ok(());
            }
            if !self.active()? {
                break;
            }
            thread::sleep(Duration::from_millis(200));
        }
        Err("API did not become ready. Check journalctl --user -u stacklab-runtime.service.".into())
    }

    pub fn stop(&self) -> Result<()> {
        if !run(
            Command::new("/usr/bin/systemctl").args(["--user", "stop", UNIT]),
            100,
        )? {
            return Err("Could not stop the StackLab API service. Check its user unit.".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn isolated_storage_and_endpoint() {
        let runtime = Runtime::new("/home/test user".into(), "/run/user/1000".into()).unwrap();
        let cmd = runtime.start_command(false);
        let args: Vec<_> = cmd.get_args().map(|a| a.to_str().unwrap()).collect();
        assert!(args.contains(&"--root=/home/test user/.local/share/stacklab-runtime/storage"));
        assert!(args.contains(&"--runroot=/run/user/1000/stacklab-podman/run"));
        assert!(args.contains(&"--remote=false"));
        assert!(args.contains(&"--user"));
        assert_eq!(
            args.last(),
            Some(&"unix:///run/user/1000/stacklab-runtime/docker.sock")
        );
        assert!(!args
            .iter()
            .any(|s| s.contains("dockerd") || s.contains("/run/kiri") || s.contains("tcp://")));
    }
    #[test]
    fn legacy_networks_stay_private() {
        let runtime = Runtime::new("/home/test".into(), "/run/user/1000".into()).unwrap();
        let command = runtime.start_command(true);
        assert!(command
            .get_args()
            .any(|a| a == "--cni-config-dir=/home/test/.local/share/stacklab-runtime/networks"));
        assert!(!command.get_args().any(|a| a == "--expand-environment=no"));
        let literal = Runtime::new("/home/$USER".into(), "/run/user/1000".into()).unwrap();
        assert!(literal
            .start_command(false)
            .get_args()
            .any(|a| a == "--expand-environment=no"));
    }
    #[test]
    fn requires_absolute_paths() {
        assert!(Runtime::new("relative".into(), "/run/user/1000".into()).is_err());
        assert!(Runtime::new("/home/user".into(), "%t".into()).is_err());
    }
}
