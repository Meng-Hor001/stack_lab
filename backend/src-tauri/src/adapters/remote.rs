//! One Docker host reached through the user's OpenSSH client. The remote Docker
//! socket is forwarded to a private local socket, so every other adapter keeps
//! using a Unix socket and never builds a remote shell command.
use super::{engine::Engine, terminal::SshTarget, Docker};
use crate::domain::Result;
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const DISCONNECTED: &str = "Remote Docker is not connected. Connect a host in Engine Center.";
// Enough to recognize the latest failure. Older output is dropped.
const TAIL: usize = 8192;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Target {
    ssh: SshTarget,
    socket: String,
}

impl Target {
    pub fn valid(&self) -> bool {
        self.ssh.valid() && self.ssh.folder.is_empty() && forwardable(&self.socket)
    }

    fn arguments(&self, local: &str) -> Result<Vec<String>> {
        if !self.valid() || !forwardable(local) {
            return Err("Check the SSH host and the Docker socket path.".into());
        }
        // Command-line options take precedence over ~/.ssh/config. BatchMode
        // never prompts, and an unknown or changed host key is always refused.
        let mut args: Vec<String> = ["-N", "-T", "-a", "-x"].map(String::from).to_vec();
        args.extend(
            [
                "BatchMode=yes",
                "StrictHostKeyChecking=yes",
                "ExitOnForwardFailure=yes",
                "StreamLocalBindMask=0177",
                "StreamLocalBindUnlink=no",
                "ForkAfterAuthentication=no",
                "ControlMaster=no",
                "ControlPath=none",
                "PermitLocalCommand=no",
                "RemoteCommand=none",
                "Tunnel=no",
                "LogLevel=INFO",
                "ConnectTimeout=10",
                "ServerAliveInterval=10",
                "ServerAliveCountMax=3",
            ]
            .map(|option| format!("-o{option}")),
        );
        args.extend(["-L".into(), format!("{local}:{}", self.socket)]);
        self.ssh.connection(args)
    }
}

// OpenSSH splits forwards at colons and expands % and ${} in socket paths.
fn forwardable(path: &str) -> bool {
    path.len() <= 100
        && path.starts_with('/')
        && !path.ends_with('/')
        && path
            .split('/')
            .skip(1)
            .all(|part| !matches!(part, "" | "." | ".."))
        && path
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/._-".contains(&b))
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Action {
    Status,
    Connect { target: Target },
    Disconnect,
}

impl Action {
    pub fn valid(&self) -> bool {
        match self {
            Self::Connect { target } => target.valid(),
            Self::Status | Self::Disconnect => true,
        }
    }
}

#[derive(Serialize)]
pub struct Status {
    host: String,
    socket: String,
    version: String,
    connected: bool,
}

struct Tunnel {
    dir: PathBuf,
    host: String,
    remote: String,
    version: String,
    stop: Arc<AtomicBool>,
    ended: Arc<AtomicBool>,
    output: Arc<Mutex<Vec<u8>>>,
    worker: Option<JoinHandle<()>>,
}

static ACTIVE: Mutex<Option<Tunnel>> = Mutex::new(None);

impl Drop for Tunnel {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
        let _ = std::fs::remove_file(self.dir.join("docker.sock"));
        let _ = std::fs::remove_dir(&self.dir);
    }
}

// A crash leaves a socket behind that nothing accepts. Live ones are kept.
fn remove_stale(runtime: &std::path::Path) {
    use std::{io::ErrorKind, os::unix::net::UnixStream};
    for entry in std::fs::read_dir(runtime).into_iter().flatten().flatten() {
        let stale = entry
            .file_name()
            .to_str()
            .is_some_and(|name| name.starts_with("stacklab-remote-"));
        let socket = entry.path().join("docker.sock");
        if stale
            && UnixStream::connect(&socket)
                .is_err_and(|error| error.kind() == ErrorKind::ConnectionRefused)
        {
            let _ = std::fs::remove_file(socket);
            let _ = std::fs::remove_dir(entry.path());
        }
    }
}

fn private_directory() -> Result<PathBuf> {
    use std::os::unix::fs::DirBuilderExt;
    // macOS gives every user a private temporary directory instead.
    let runtime = if cfg!(target_os = "macos") {
        Some(std::env::temp_dir())
    } else {
        std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from)
    };
    let runtime = runtime
        .and_then(|dir| dir.canonicalize().ok())
        .filter(|dir| dir.to_str().is_some_and(forwardable))
        .ok_or("Your user runtime directory is unavailable.")?;
    remove_stale(&runtime);
    // Socket paths are limited to about 100 bytes and macOS uses half of them.
    let name = uuid::Uuid::new_v4().simple().to_string();
    let dir = runtime.join(format!("stacklab-remote-{}", &name[..8]));
    std::fs::DirBuilder::new()
        .mode(0o700)
        .create(&dir)
        .map_err(|_| "Cannot create a private directory for the SSH connection.")?;
    Ok(dir)
}

// Stops ssh when the pipe from StackLab closes. Arguments are passed through as
// separate words and never become part of the script.
const WATCH: &str = r#"exec 3<&0
/usr/bin/ssh "$@" </dev/null 3<&- & ssh=$!
(read -r _ <&3; kill "$ssh") 2>/dev/null & watch=$!
wait "$ssh"; code=$?
kill "$watch" 2>/dev/null
exit "$code""#;

/// macOS has no parent-death signal, so a small shell watches the pipe instead.
fn watched() -> bool {
    #[cfg(test)]
    if std::env::var_os("STACKLAB_TEST_SSH_WATCH").is_some() {
        return true;
    }
    !cfg!(target_os = "linux")
}

fn command(args: Vec<String>) -> Command {
    let mut cmd = if watched() {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", WATCH, "stacklab-ssh"]);
        cmd
    } else {
        // The kernel stops ssh if StackLab exits without closing the connection.
        let mut cmd = Command::new("/usr/bin/setpriv");
        cmd.args(["--pdeathsig", "TERM", "/usr/bin/ssh"]);
        cmd
    };
    cmd.args(args)
        .env_clear()
        .env("PATH", "/usr/local/bin:/usr/bin:/bin")
        .env("LC_ALL", "C")
        .env("SSH_ASKPASS_REQUIRE", "never");
    for key in [
        "HOME",
        "USER",
        "LOGNAME",
        "XDG_RUNTIME_DIR",
        "SSH_AUTH_SOCK",
    ] {
        if let Some(value) = std::env::var_os(key) {
            cmd.env(key, value);
        }
    }
    cmd.stdin(if watched() {
        Stdio::piped()
    } else {
        Stdio::null()
    })
    .stdout(Stdio::null())
    .stderr(Stdio::piped());
    cmd
}

impl Tunnel {
    fn open(target: &Target) -> Result<Self> {
        let wrapper = if watched() {
            "/bin/sh"
        } else {
            "/usr/bin/setpriv"
        };
        for tool in ["/usr/bin/ssh", wrapper] {
            if !std::path::Path::new(tool).exists() {
                return Err(format!("Missing {tool}. Install OpenSSH and util-linux."));
            }
        }
        let dir = private_directory()?;
        let mut tunnel = Self {
            host: target.ssh.address(),
            remote: target.socket.clone(),
            version: String::new(),
            dir,
            stop: Arc::default(),
            ended: Arc::default(),
            output: Arc::default(),
            worker: None,
        };
        let local = tunnel.path();
        #[allow(unused_mut)]
        let mut args = target.arguments(local.to_str().ok_or("Invalid runtime directory.")?)?;
        // ssh reads the real home directory, so tests supply their own files.
        #[cfg(test)]
        if let Ok(file) = std::env::var("STACKLAB_TEST_SSH_CONFIG") {
            args.splice(0..0, ["-F".into(), file]);
        }
        let (stop, ended, output) = (
            tunnel.stop.clone(),
            tunnel.ended.clone(),
            tunnel.output.clone(),
        );
        // The parent-death signal follows the spawning thread, so this thread
        // owns ssh for the whole connection.
        tunnel.worker = Some(thread::spawn(move || {
            supervise(command(args), &stop, output);
            ended.store(true, Ordering::Relaxed);
        }));
        let started = Instant::now();
        loop {
            if tunnel.ended.load(Ordering::Relaxed) {
                return Err(explain(&tunnel.output()).into());
            }
            if local.exists() {
                return Ok(tunnel);
            }
            if started.elapsed() > Duration::from_secs(25) {
                return Err(
                    "The SSH host did not respond in time. Check the address, port and network."
                        .into(),
                );
            }
            thread::sleep(Duration::from_millis(50));
        }
    }

    fn path(&self) -> PathBuf {
        self.dir.join("docker.sock")
    }

    fn output(&self) -> String {
        self.output
            .lock()
            .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
            .unwrap_or_default()
    }
}

fn supervise(mut cmd: Command, stop: &AtomicBool, output: Arc<Mutex<Vec<u8>>>) {
    use std::io::Read;
    let Ok(mut child) = cmd.spawn() else { return };
    let reader = child.stderr.take().map(|mut pipe| {
        thread::spawn(move || {
            let mut chunk = [0; 1024];
            while let Ok(n @ 1..) = pipe.read(&mut chunk) {
                if let Ok(mut tail) = output.lock() {
                    tail.extend(&chunk[..n]);
                    let excess = tail.len().saturating_sub(TAIL);
                    tail.drain(..excess);
                }
            }
        })
    });
    while !stop.load(Ordering::Relaxed) {
        match child.try_wait() {
            Ok(None) => thread::sleep(Duration::from_millis(50)),
            _ => break,
        }
    }
    if let Some(pipe) = child.stdin.take() {
        // The watching shell stops ssh. Killing the shell first would orphan it.
        drop(pipe);
        for _ in 0..40 {
            if !matches!(child.try_wait(), Ok(None)) {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    // A ProxyCommand can outlive ssh and keep the pipe open after a stop.
    if let Some(reader) = reader.filter(|_| !stop.load(Ordering::Relaxed)) {
        let _ = reader.join();
    }
}

/// Translates known OpenSSH failures. Raw output can contain host banners.
fn explain(output: &str) -> &'static str {
    let has = |text: &str| output.contains(text);
    if has("REMOTE HOST IDENTIFICATION HAS CHANGED") {
        "The host key changed since the last connection. Verify the server before updating known_hosts."
    } else if has("Host key verification failed") || has("host key is known") {
        "This host key is not trusted yet. Connect once with ssh in a terminal, compare the fingerprint and accept it."
    } else if has("open failed: administratively prohibited") {
        "The SSH server does not allow socket forwarding. Set AllowStreamLocalForwarding yes on the server."
    } else if has("open failed") {
        "Cannot open the remote Docker socket. Check that Docker is running, the path is correct and your SSH user can access it."
    } else if has("Permission denied") || has("Too many authentication failures") {
        "SSH sign-in failed. Check the username and key. Load a passphrase-protected key into ssh-agent first."
    } else if has("Could not resolve hostname") {
        "Cannot find this host. Check the hostname or SSH alias."
    } else if has("Connection refused") {
        "The host refused the SSH connection. Check the port and the SSH service."
    } else if has("timed out") || has("No route to host") || has("Network is unreachable") {
        "Cannot reach the SSH host. Check the address, port and network."
    } else {
        "The SSH connection failed. Test the same host with ssh in a terminal."
    }
}

/// The forwarded socket, or the reason there is none. Never a local fallback.
pub fn socket() -> Result<String> {
    let guard = ACTIVE.lock().map_err(|_| DISCONNECTED)?;
    let tunnel = guard.as_ref().ok_or(DISCONNECTED)?;
    if tunnel.ended.load(Ordering::Relaxed) {
        return Err(format!(
            "The SSH connection to {} closed. Reconnect to continue.",
            tunnel.host
        ));
    }
    Ok(format!("unix://{}", tunnel.path().display()))
}

pub fn host() -> Option<String> {
    ACTIVE.lock().ok()?.as_ref().map(|t| t.host.clone())
}

pub fn status() -> Option<Status> {
    ACTIVE.lock().ok()?.as_ref().map(|t| Status {
        host: t.host.clone(),
        socket: t.remote.clone(),
        version: t.version.clone(),
        connected: !t.ended.load(Ordering::Relaxed),
    })
}

pub fn disconnect() {
    let tunnel = ACTIVE.lock().ok().and_then(|mut guard| guard.take());
    drop(tunnel);
}

pub fn connect(target: &Target) -> Result<Docker> {
    disconnect();
    let tunnel = Tunnel::open(target)?;
    *ACTIVE.lock().map_err(|_| DISCONNECTED)? = Some(tunnel);
    let result = Docker::connect(Engine::Remote).and_then(|docker| {
        // Podman's compatible API can report a new identity on every read.
        // Without a stable one, StackLab cannot pin actions to this server.
        docker.verify().map_err(|_| {
            "This engine did not keep a stable server identity. Connect a Docker Engine socket."
                .to_owned()
        })?;
        Ok(docker)
    });
    if let Ok(mut guard) = ACTIVE.lock() {
        match (&result, guard.as_mut()) {
            (Ok(docker), Some(tunnel)) => tunnel.version = docker.connection.version.clone(),
            (Err(reason), Some(tunnel)) => {
                let output = tunnel.output();
                let failed = output.contains("open failed") || tunnel.ended.load(Ordering::Relaxed);
                let reason = if failed {
                    explain(&output).into()
                } else {
                    reason.clone()
                };
                let tunnel = guard.take();
                drop(guard);
                drop(tunnel);
                return Err(reason);
            }
            _ => {}
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(value: serde_json::Value) -> Option<Target> {
        serde_json::from_value(value).ok()
    }
    fn host(name: &str, socket: &str) -> Option<Target> {
        target(
            serde_json::json!({"ssh":{"host":name,"user":"deploy","port":2222,"folder":""},"socket":socket}),
        )
    }

    #[test]
    fn arguments_are_strict_and_keep_the_host_last() {
        let args = host("build.example", "/var/run/docker.sock")
            .unwrap()
            .arguments("/run/user/1000/stacklab-remote-a/docker.sock")
            .unwrap();
        for required in [
            "-N",
            "-a",
            "-oBatchMode=yes",
            "-oStrictHostKeyChecking=yes",
            "-oExitOnForwardFailure=yes",
            "-oStreamLocalBindMask=0177",
            "-oControlPath=none",
            "/run/user/1000/stacklab-remote-a/docker.sock:/var/run/docker.sock",
        ] {
            assert!(args.iter().any(|a| a == required), "{required}");
        }
        assert_eq!(args[args.len() - 2..], ["--", "build.example"]);
        assert!(!args.iter().any(|a| a.contains("StrictHostKeyChecking=no")));
    }

    #[test]
    fn targets_reject_options_shell_syntax_and_extra_forwards() {
        assert!(host("dev", "/run/user/1000/docker.sock").unwrap().valid());
        for name in ["-oProxyCommand=id", "a;id", "user@host", ""] {
            assert!(!host(name, "/var/run/docker.sock").unwrap().valid());
        }
        for socket in [
            "",
            "docker.sock",
            "/var/run/../docker.sock",
            "/tmp/a:/tmp/b",
            "/tmp/%h",
            "/tmp/${HOME}",
            "/tmp/a b",
            "/tmp/",
            "//tmp/a",
        ] {
            assert!(!host("dev", socket).unwrap().valid(), "{socket}");
        }
        assert!(target(serde_json::json!({"ssh":{"host":"dev","user":"","port":null,"folder":""},"socket":"/a","options":["-v"]})).is_none());
        let folder = target(
            serde_json::json!({"ssh":{"host":"dev","user":"","port":null,"folder":"/srv"},"socket":"/a"}),
        );
        assert!(!folder.unwrap().valid());
    }

    #[test]
    fn failures_are_translated_without_raw_output() {
        let cases = [
            ("No ED25519 host key is known for x and you have requested strict checking.\nHost key verification failed.", "not trusted"),
            ("@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\nHost key verification failed.", "host key changed"),
            ("channel 1: open failed: connect failed: Permission denied", "remote Docker socket"),
            ("channel 0: open failed: administratively prohibited: open failed", "AllowStreamLocalForwarding"),
            ("secret banner\nme@x: Permission denied (publickey).", "sign-in failed"),
            ("ssh: connect to host x port 22: Connection refused", "refused"),
            ("secret banner", "Test the same host"),
        ];
        for (output, expected) in cases {
            let message = explain(output);
            assert!(message.contains(expected), "{message}");
            assert!(!message.contains("secret"));
        }
    }

    /// Runs a private sshd on loopback in front of a minimal engine socket.
    #[test]
    #[ignore = "Starts a private SSH server on loopback"]
    fn loopback_tunnel() {
        use crate::domain::engine::Identity;
        use std::{
            io::{BufRead, BufReader, Write},
            os::unix::{fs::MetadataExt, net::UnixListener},
        };
        let dir = tempfile::Builder::new()
            .prefix("sl-")
            .tempdir_in("/tmp")
            .unwrap();
        let root = dir.path().canonicalize().unwrap();
        let file = |name: &str| root.join(name).to_str().unwrap().to_owned();
        for key in ["host", "user"] {
            assert!(Command::new("/usr/bin/ssh-keygen")
                .args(["-q", "-t", "ed25519", "-N", "", "-f", &file(key)])
                .status()
                .unwrap()
                .success());
        }
        let port = std::net::TcpListener::bind(("127.0.0.1", 0))
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        std::fs::copy(file("user.pub"), file("authorized")).unwrap();
        let public = std::fs::read_to_string(file("host.pub")).unwrap();
        std::fs::write(file("known"), format!("[127.0.0.1]:{port} {public}")).unwrap();
        std::fs::write(file("empty"), "").unwrap();
        std::fs::write(file("sshd"), format!("ListenAddress 127.0.0.1\nPort {port}\nHostKey {}\nAuthorizedKeysFile {}\nPidFile none\nStrictModes no\nPasswordAuthentication no\nAllowStreamLocalForwarding yes\n", file("host"), file("authorized"))).unwrap();
        let entry = |name: &str, known: &str| {
            format!("Host {name}\nHostName 127.0.0.1\nPort {port}\nIdentityFile {}\nIdentitiesOnly yes\nUserKnownHostsFile {}\nGlobalKnownHostsFile /dev/null\n", file("user"), file(known))
        };
        std::fs::write(
            file("config"),
            entry("good", "known") + &entry("unknown", "empty"),
        )
        .unwrap();
        struct Server(std::process::Child);
        impl Drop for Server {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        let sshd = ["/usr/sbin/sshd", "/usr/bin/sshd"]
            .into_iter()
            .find(|path| std::path::Path::new(path).is_file())
            .expect("sshd is required");
        let _server = Server(
            Command::new(sshd)
                .args(["-D", "-e", "-f", &file("sshd")])
                .stderr(Stdio::null())
                .spawn()
                .unwrap(),
        );
        for _ in 0..100 {
            if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let engine = UnixListener::bind(file("engine.sock")).unwrap();
        thread::spawn(move || {
            for mut client in engine.incoming().flatten() {
                let mut lines = BufReader::new(client.try_clone().unwrap()).lines();
                while lines.next().is_some_and(|l| l.is_ok_and(|l| !l.is_empty())) {}
                let body = r#"{"ID":"loopback-engine","ServerVersion":"1.0"}"#;
                let _ = write!(
                    client,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        std::env::set_var("STACKLAB_TEST_SSH_CONFIG", file("config"));
        let at = |name: &str, socket: &str| {
            target(serde_json::json!({"ssh":{"host":name,"user":"","port":null,"folder":""},"socket":socket})).unwrap()
        };
        let running = |path: &str| {
            Command::new("/usr/bin/pgrep")
                .args(["-f", &format!("^/usr/bin/ssh .*{path}:")])
                .stdout(Stdio::null())
                .status()
                .unwrap()
                .success()
        };
        // Opt in only with a disposable Docker socket and a cached alpine:3.21.
        if let Ok(socket) = std::env::var("STACKLAB_TEST_VOLUME_SOCKET") {
            let docker = connect(&at("good", &socket)).unwrap();
            super::super::volume::tests::exercise_recovery(docker);
            disconnect();
        }
        for watch in [false, true] {
            if watch {
                std::env::set_var("STACKLAB_TEST_SSH_WATCH", "1");
            }
            let refused = connect(&at("unknown", &file("engine.sock"))).err().unwrap();
            assert!(refused.contains("not trusted"), "{refused}");
            let missing = connect(&at("good", &file("missing.sock"))).err().unwrap();
            assert!(missing.contains("remote Docker socket"), "{missing}");
            assert!(status().is_none());

            let docker = connect(&at("good", &file("engine.sock"))).unwrap();
            assert_eq!(docker.server, "loopback-engine");
            assert_eq!(docker.place(), "Remote Docker (good)");
            docker.verify().unwrap();
            let socket = docker.connection.socket.clone();
            let folder = std::path::Path::new(&socket).parent().unwrap().to_owned();
            assert_eq!(folder.metadata().unwrap().mode() & 0o777, 0o700);
            assert!(running(&socket));
            disconnect();
            assert!(!running(&socket) && !folder.exists());
            assert!(docker.verify().is_err());
        }

        // The watching shell also stops ssh when StackLab disappears.
        let local = root.join("orphan.sock");
        let local = local.to_str().unwrap();
        let mut args = at("good", &file("engine.sock")).arguments(local).unwrap();
        args.splice(0..0, ["-F".into(), file("config")]);
        let mut shell = command(args).spawn().unwrap();
        for _ in 0..100 {
            if std::path::Path::new(local).exists() {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert!(running(local));
        drop(shell.stdin.take());
        let _ = shell.wait();
        assert!(!running(local));
    }

    /// Needs a disposable sshd and Docker daemon. STACKLAB_TEST_SSH_CONFIG defines
    /// the hosts good, badkey, unknown and changed. STACKLAB_TEST_REMOTE_SOCKET is
    /// the daemon socket, which must hold stacklab-test:local.
    #[test]
    #[ignore = "Requires a disposable SSH server and Docker daemon"]
    fn live_remote_lifecycle() -> Result<()> {
        use crate::domain::{engine::Identity, Action as Change, Draft, Mapping, Mount};
        let remote = std::env::var("STACKLAB_TEST_REMOTE_SOCKET").map_err(|_| "Set the socket.")?;
        let at = |name: &str, socket: &str| {
            target(serde_json::json!({"ssh":{"host":name,"user":"","port":null,"folder":""},"socket":socket})).unwrap()
        };
        for (name, socket, expected) in [
            ("unknown", remote.as_str(), "not trusted"),
            ("changed", &remote, "host key changed"),
            ("badkey", &remote, "sign-in failed"),
            ("good", "/tmp/stacklab-no-such.sock", "remote Docker socket"),
        ] {
            let reason = connect(&at(name, socket))
                .err()
                .ok_or("Connected unexpectedly.")?;
            assert!(reason.contains(expected), "{name}: {reason}");
            assert!(status().is_none() && super::socket().is_err());
        }

        let docker = connect(&at("good", &remote))?;
        let dir = PathBuf::from(super::socket()?.trim_start_matches("unix://"));
        let dir = dir.parent().unwrap().to_owned();
        use std::os::unix::fs::MetadataExt;
        assert_eq!(dir.metadata().unwrap().mode() & 0o777, 0o700);
        assert_eq!(
            dir.join("docker.sock").metadata().unwrap().mode() & 0o777,
            0o600
        );
        assert!(status().is_some_and(|s| s.connected && !s.version.is_empty()));
        assert_eq!(docker.place(), "Remote Docker (good)");

        // A port in use here must not block the same port on the remote host.
        let busy = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = busy.local_addr().unwrap().port();
        let mut draft = Draft {
            name: format!("sl-remote-{}", uuid::Uuid::new_v4().simple()),
            image: "stacklab-test:local".into(),
            ports: vec![Mapping {
                host: port,
                target: 8080,
                protocol: "tcp".into(),
            }],
            ..Default::default()
        };
        draft.binds = vec![Mount {
            name: "/tmp".into(),
            destination: "/host".into(),
            readonly: true,
        }];
        assert!(docker
            .create(&draft)
            .unwrap_err()
            .contains("Host directories"));
        draft.binds.clear();
        let id = docker.create(&draft)?;
        let work = || -> Result<()> {
            let row = || {
                docker
                    .inspect(&[&id])?
                    .pop()
                    .ok_or_else(|| "Missing".to_owned())
            };
            crate::domain::engine::Lifecycle::change(&docker, Change::Start, &row()?)?;
            assert_eq!(row()?.state, "running");
            thread::sleep(Duration::from_millis(500));
            assert!(docker
                .recent(&id)?
                .iter()
                .any(|l| l.contains("remote-ready")));
            let files = docker.tool(&id, &docker.server, "list", "/")?;
            assert!(files["entries"].as_array().is_some_and(|e| !e.is_empty()));
            assert!(docker.list()?.iter().any(|r| r.id == id));
            docker.inventory()?;
            docker.sample(&id)?;
            let follow = crate::adapters::logs::Follow::default();
            let token = follow.open(&docker, &id)?;
            thread::sleep(Duration::from_millis(800));
            let batch = serde_json::to_value(follow.read(&token, false)?).unwrap();
            assert!(batch["lines"].to_string().contains("remote-ready"));
            Ok(())
        };
        let result = work();
        crate::adapters::run(&docker.socket, &["rm", "--force", "--", &id])?;
        result?;

        // A new connection must not accept clients from the previous one.
        let next = connect(&at("good", &remote))?;
        assert!(!dir.exists());
        assert!(docker.verify().is_err());
        assert_eq!(next.server, docker.server);
        assert_ne!(next.connection.generation, docker.connection.generation);

        // Losing ssh is reported and never falls back to another engine.
        let path = next.connection.socket.clone();
        let found = Command::new("/usr/bin/pkill")
            .args(["-TERM", "-f", &format!("^/usr/bin/ssh .*{path}:")])
            .status()
            .map_err(|_| "pkill unavailable")?;
        assert!(found.success());
        thread::sleep(Duration::from_millis(500));
        assert!(status().is_some_and(|s| !s.connected));
        assert!(next.verify().unwrap_err().contains("closed"));
        disconnect();
        assert!(status().is_none());
        Ok(())
    }
}
