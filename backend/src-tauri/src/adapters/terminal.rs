// Local and container shells share PTY handling but have separate launch paths.
use super::Docker;
use crate::domain::{valid_id, Result};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Deserialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::Duration,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Open {
    pub server: String,
    pub started: String,
    pub shell: Shell,
    cols: u16,
    rows: u16,
}

#[derive(Deserialize, Copy, Clone)]
#[serde(rename_all = "lowercase")]
pub enum Shell {
    Sh,
    Bash,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Control {
    Input { data: String },
    Resize { cols: u16, rows: u16 },
    Ack,
    Close,
}

pub(crate) fn size(cols: u16, rows: u16) -> Result<PtySize> {
    if !(2..=1000).contains(&cols) || !(1..=500).contains(&rows) {
        return Err("Invalid terminal dimensions.".into());
    }
    Ok(PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    })
}

impl Open {
    pub fn valid(&self) -> bool {
        !self.server.is_empty()
            && self.server.len() <= 1024
            && !self.started.is_empty()
            && self.started.len() <= 128
            && size(self.cols, self.rows).is_ok()
    }
}

fn docker_command(socket: &str, id: &str, shell: Shell) -> CommandBuilder {
    #[cfg(target_os = "linux")]
    let mut cmd = CommandBuilder::new("/usr/bin/docker");
    #[cfg(not(target_os = "linux"))]
    let mut cmd = {
        let docker = super::desktop_cli(socket);
        let mut cmd = CommandBuilder::new(docker.get_program());
        cmd.args(docker.get_args());
        cmd
    };
    #[cfg(target_os = "linux")]
    {
        cmd.env_clear();
        cmd.env("PATH", "/usr/bin:/bin");
    }
    for key in [
        "DOCKER_HOST",
        "DOCKER_CONTEXT",
        "DOCKER_TLS",
        "DOCKER_TLS_VERIFY",
        "DOCKER_CERT_PATH",
    ] {
        cmd.env_remove(key);
    }
    cmd.env("TERM", "xterm-256color");
    let shell = match shell {
        Shell::Sh => "/bin/sh",
        Shell::Bash => "/bin/bash",
    };
    #[cfg(target_os = "linux")]
    cmd.args(["--host", socket]);
    cmd.args([
        "exec",
        "-it",
        "--env",
        "TERM=xterm-256color",
        "--",
        id,
        shell,
    ]);
    cmd
}

struct Live {
    master: Box<dyn MasterPty + Send>,
    input: mpsc::SyncSender<String>,
    credits: mpsc::SyncSender<()>,
    // Dropping this sender wakes the supervisor even if input is blocked.
    _stop: mpsc::Sender<()>,
}

#[derive(Default, Clone)]
pub struct Terminals(Arc<Mutex<HashMap<String, Live>>>);

const CLOSED: &str = "The terminal session has closed.";
const FAILED: &str = "Cannot open the terminal. Check that the shell is available.";
// Shared by every surface (container dock, local dock, SSH, key tasks), so it
// must exceed any single surface's tab limit.
const MAX_SESSIONS: usize = 16;

impl Terminals {
    pub fn clear(&self) {
        if let Ok(mut sessions) = self.0.lock() {
            sessions.clear();
        }
    }

    pub fn control(&self, session: &str, action: Control) -> Result<()> {
        let mut sessions = self.0.lock().map_err(|_| CLOSED)?;
        if matches!(action, Control::Close) {
            sessions.remove(session);
            return Ok(());
        }
        let live = sessions.get(session).ok_or(CLOSED)?;
        match action {
            Control::Resize { cols, rows } => live
                .master
                .resize(size(cols, rows)?)
                .map_err(|_| "Could not resize terminal.".into()),
            Control::Input { data } if !data.is_empty() && data.len() <= 16384 => live
                .input
                .try_send(data)
                .map_err(|_| "Terminal input stalled. Reconnect before retrying.".into()),
            Control::Ack => live.credits.try_send(()).map_err(|_| CLOSED.into()),
            _ => Err("Invalid terminal action.".into()),
        }
    }

    pub fn open(
        &self,
        docker: &Docker,
        id: &str,
        spec: &Open,
        send: impl Fn(Option<Vec<u8>>) -> bool + Send + 'static,
    ) -> Result<String> {
        if !valid_id(id) || !spec.valid() || spec.server != docker.server {
            return Err("Terminal target changed. Refresh the container list.".into());
        }
        if !docker
            .inspect(&[id])?
            .iter()
            .any(|r| r.id == id && r.state == "running" && r.started == spec.started)
        {
            return Err("Container stopped or restarted. Refresh before connecting.".into());
        }
        docker.verify()?;
        self.spawn(
            docker_command(&docker.socket, id, spec.shell),
            size(spec.cols, spec.rows)?,
            send,
        )
    }

    pub fn open_local(
        &self,
        cols: u16,
        rows: u16,
        send: impl Fn(Option<Vec<u8>>) -> bool + Send + 'static,
    ) -> Result<String> {
        let mut cmd = CommandBuilder::new_default_prog();
        cmd.env("TERM", "xterm-256color");
        if let Some(home) = std::env::home_dir() {
            cmd.cwd(home);
        }
        self.spawn(cmd, size(cols, rows)?, send)
    }

    pub(crate) fn spawn(
        &self,
        cmd: CommandBuilder,
        dimensions: PtySize,
        send: impl Fn(Option<Vec<u8>>) -> bool + Send + 'static,
    ) -> Result<String> {
        let mut sessions = self.0.lock().map_err(|_| CLOSED)?;
        if sessions.len() >= MAX_SESSIONS {
            return Err("Too many terminals are open. Close one before opening another.".into());
        }
        let pair = native_pty_system()
            .openpty(dimensions)
            .map_err(|_| FAILED)?;
        let mut reader = pair.master.try_clone_reader().map_err(|_| FAILED)?;
        let mut writer = pair.master.take_writer().map_err(|_| FAILED)?;
        let mut child = pair.slave.spawn_command(cmd).map_err(|_| FAILED)?;
        drop(pair.slave);
        let id = uuid::Uuid::new_v4().to_string();
        let (input, typing) = mpsc::sync_channel::<String>(32);
        // Limit outstanding output to 8 chunks until xterm parses them.
        let (credits, ready) = mpsc::sync_channel(8);
        for _ in 0..8 {
            credits.try_send(()).map_err(|_| CLOSED)?;
        }
        let (stop, stopped) = mpsc::channel();
        let (exited, wait_for_exit) = mpsc::channel::<()>();
        sessions.insert(
            id.clone(),
            Live {
                master: pair.master,
                input,
                credits,
                _stop: stop,
            },
        );
        drop(sessions);

        let pool = self.clone();
        let key = id.clone();
        thread::spawn(move || {
            while let Ok(data) = typing.recv() {
                if !pool.0.lock().is_ok_and(|all| all.contains_key(&key)) {
                    break;
                }
                if writer.write_all(data.as_bytes()).is_err() || writer.flush().is_err() {
                    let _ = pool.control(&key, Control::Close);
                    break;
                }
            }
            // On Unix the PTY writer sends newline + EOF on drop. Wait for
            // the CLI to exit first so closing a tab cannot submit a draft.
            let _ = wait_for_exit.recv();
        });
        let pool = self.clone();
        let key = id.clone();
        thread::spawn(move || {
            let mut buf = [0; 4096];
            while ready.recv().is_ok() {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if !send(Some(buf[..n].to_vec())) {
                            break;
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
            let _ = pool.control(&key, Control::Close);
            send(None);
        });
        let pool = self.clone();
        let key = id.clone();
        thread::spawn(move || {
            while let Ok(None) = child.try_wait() {
                if stopped
                    .recv_timeout(Duration::from_millis(150))
                    .is_err_and(|e| e == mpsc::RecvTimeoutError::Disconnected)
                {
                    let _ = child.kill();
                    break;
                }
            }
            let _ = child.wait();
            drop(exited);
            let _ = pool.control(&key, Control::Close);
        });
        Ok(id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    #[ignore = "starts the user's interactive login shell"]
    fn local_shell_accepts_input_without_docker() {
        let pool = Terminals::default();
        let (tx, rx) = mpsc::channel();
        let id = pool
            .open_local(80, 24, move |chunk| tx.send(chunk).is_ok())
            .unwrap();
        pool.control(
            &id,
            Control::Input {
                data: "printf 'stacklab-%s\\n' local; exit\r".into(),
            },
        )
        .unwrap();
        let mut bytes = Vec::new();
        while let Some(chunk) = rx.recv_timeout(Duration::from_secs(5)).unwrap() {
            bytes.extend(chunk);
            let _ = pool.control(&id, Control::Ack);
        }
        assert!(String::from_utf8_lossy(&bytes).contains("stacklab-local"));
    }

    #[test]
    fn command_is_pinned_to_docker_exec() {
        let id = "e".repeat(64);
        let cmd = docker_command("unix:///pinned.sock", &id, Shell::Bash);
        let args = cmd.get_argv();
        assert_eq!(args[1], "--host");
        assert_eq!(args[2], "unix:///pinned.sock");
        assert_eq!(args[3], "exec");
        assert_eq!(args[args.len() - 2], id.as_str());
        assert_eq!(args.last().unwrap(), "/bin/bash");
        assert!(size(0, 24).is_err());
        assert!(size(80, 9999).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn real_pty_handles_input_resize_and_exit() {
        let pool = Terminals::default();
        let (tx, rx) = mpsc::channel();
        // A fixed local fixture exercises the PTY without invoking Docker.
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.args([
            "-c",
            "read name; printf 'received-%s\\n' \"$name\"; stty size",
        ]);
        let id = pool
            .spawn(cmd, size(80, 24).unwrap(), move |chunk| {
                tx.send(chunk).is_ok()
            })
            .unwrap();
        pool.control(
            &id,
            Control::Resize {
                cols: 103,
                rows: 27,
            },
        )
        .unwrap();
        pool.control(
            &id,
            Control::Input {
                data: "stacklab\r".into(),
            },
        )
        .unwrap();
        let mut bytes = vec![];
        while let Some(chunk) = rx.recv_timeout(Duration::from_secs(4)).unwrap() {
            bytes.extend(chunk);
            let _ = pool.control(&id, Control::Ack);
        }
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.contains("received-stacklab"), "{text:?}");
        assert!(text.contains("27 103"), "{text:?}");
        assert!(pool
            .control(&id, Control::Input { data: "x".into() })
            .is_err());
        pool.control(&id, Control::Close).unwrap();
    }
    #[cfg(unix)]
    #[test]
    fn close_interrupts_waiting_pty() {
        let pool = Terminals::default();
        let (tx, rx) = mpsc::channel();
        let id = pool
            .spawn(
                CommandBuilder::new("/bin/cat"),
                size(80, 24).unwrap(),
                move |chunk| tx.send(chunk).is_ok(),
            )
            .unwrap();
        pool.control(&id, Control::Close).unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(4)).unwrap().is_none());
    }
}

#[cfg(all(test, target_os = "linux"))]
#[test]
#[ignore = "requires an explicitly supplied, disposable running terminal fixture"]
fn container_shell() -> Result<()> {
    let engine = match std::env::var("STACKLAB_TEST_ENGINE").as_deref() {
        Ok("podman") => crate::domain::engine::Engine::Podman,
        Ok("native") => crate::domain::engine::Engine::Native,
        Ok("local") => crate::domain::engine::Engine::Local,
        _ => return Err("Missing fixture runtime".into()),
    };
    let id = std::env::var("STACKLAB_TEST_TERMINAL_ID").map_err(|_| "Missing fixture ID")?;
    let docker = Docker::connect(engine)?;
    let row = docker.inspect(&[&id])?.pop().ok_or("Missing fixture")?;
    if !row.name.starts_with("stacklab-term-test-") {
        return Err("Expected terminal test container".into());
    }
    let spec = Open {
        server: docker.server.clone(),
        started: row.started,
        shell: Shell::Sh,
        cols: 80,
        rows: 24,
    };
    let pool = Terminals::default();
    let (out, rx) = mpsc::channel();
    let key = pool.open(&docker, &id, &spec, move |chunk| out.send(chunk).is_ok())?;
    let check = || -> Result<()> {
        pool.control(&key, Control::Resize { cols: 94, rows: 29 })?;
        pool.control(
            &key,
            Control::Input {
                data: "printf 'terminal-%s-%s\\n' test ok; exit\r".into(),
            },
        )?;
        let mut bytes = vec![];
        while let Some(chunk) = rx
            .recv_timeout(Duration::from_secs(8))
            .map_err(|_| "Session did not close")?
        {
            bytes.extend(chunk);
            let _ = pool.control(&key, Control::Ack);
        }
        if !String::from_utf8_lossy(&bytes).contains("terminal-test-ok") {
            return Err(format!(
                "Unexpected fixture output: {}",
                String::from_utf8_lossy(&bytes)
            ));
        }
        Ok(())
    };
    let result = check();
    pool.control(&key, Control::Close)?;
    result
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SshTarget {
    key: Option<String>,
    fingerprint: Option<String>,
    host: String,
    user: String,
    port: Option<u16>,
    pub(super) folder: String,
}

impl SshTarget {
    pub(super) fn address(&self) -> String {
        let user = if self.user.is_empty() {
            String::new()
        } else {
            format!("{}@", self.user)
        };
        let host = if self.host.contains(':') {
            format!("[{}]", self.host)
        } else {
            self.host.clone()
        };
        let port = self.port.map(|p| format!(":{p}")).unwrap_or_default();
        format!("{user}{host}{port}")
    }

    pub fn valid(&self) -> bool {
        let name = |s: &str| {
            !s.starts_with('-')
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        };
        (match (&self.key, &self.fingerprint) {
            (None, None) => true,
            (Some(k), Some(fp)) => {
                super::keychain::filename(k) && fp.starts_with("SHA256:") && fp.len() < 100
            }
            _ => false,
        }) && !self.host.is_empty()
            && self.host.len() <= 253
            && (name(&self.host) || self.host.parse::<std::net::Ipv6Addr>().is_ok())
            && self.user.len() <= 128
            && name(&self.user)
            && self.port != Some(0)
            && (self.folder.is_empty()
                || (self.folder.starts_with('/')
                    && self.folder.len() <= 1024
                    && self
                        .folder
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b" /._-+".contains(&b))))
    }

    pub(super) fn connection(&self, mut args: Vec<String>) -> Result<Vec<String>> {
        if !self.valid() {
            return Err("Invalid SSH destination or project path.".into());
        }
        if let (Some(key), Some(fp)) = (&self.key, &self.fingerprint) {
            super::keychain::identity_path(key, fp)?;
            args.extend([
                "-oIdentitiesOnly=yes".into(),
                "-i".into(),
                format!("~/.ssh/{key}"),
            ]);
        }
        if !self.user.is_empty() {
            args.extend(["-l".into(), self.user.clone()]);
        }
        if let Some(port) = self.port {
            args.extend(["-p".into(), port.to_string()]);
        }
        args.extend(["--".into(), self.host.clone()]);
        Ok(args)
    }

    fn arguments(&self) -> Result<Vec<String>> {
        let mut args = self.connection(vec![
            "-t".into(),
            "-a".into(),
            "-oStrictHostKeyChecking=ask".into(),
        ])?;
        if !self.folder.is_empty() {
            args.push(format!(
                r#"cd '{}' && exec "${{SHELL:-/bin/sh}}" -i"#,
                self.folder
            ));
        }
        Ok(args)
    }
}

impl Terminals {
    pub fn open_ssh(
        &self,
        target: SshTarget,
        cols: u16,
        rows: u16,
        send: impl Fn(Option<Vec<u8>>) -> bool + Send + 'static,
    ) -> Result<String> {
        #[cfg(unix)]
        let mut cmd = CommandBuilder::new("/usr/bin/ssh");
        #[cfg(not(unix))]
        let mut cmd = CommandBuilder::new("ssh.exe");
        cmd.args(target.arguments()?);
        cmd.env("TERM", "xterm-256color");
        cmd.env("SSH_ASKPASS_REQUIRE", "never");
        if let Some(home) = std::env::home_dir() {
            cmd.cwd(home);
        }
        self.spawn(cmd, size(cols, rows)?, send)
    }
}

#[test]
fn ssh_targets_keep_alias_defaults_and_reject_options_and_shell_syntax() {
    let mut t = SshTarget {
        key: None,
        fingerprint: None,
        host: "dev".into(),
        user: String::new(),
        port: None,
        folder: String::new(),
    };
    assert!(t
        .arguments()
        .unwrap()
        .ends_with(&["--".into(), "dev".into()]));
    for host in ["-oProxyCommand=id", "user@example.org", "local;id", ""] {
        t.host = host.into();
        assert!(t.arguments().is_err());
    }
    t.host = "::1".into();
    t.folder = "/srv/my app".into();
    assert!(t
        .arguments()
        .unwrap()
        .last()
        .unwrap()
        .contains("cd '/srv/my app'"));
    t.folder = "/srv/' ; id".into();
    assert!(t.arguments().is_err());
}
