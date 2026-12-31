//! Points the user's `docker` command at StackLab Engine, so nobody has to choose a context.
use super::execute;
use crate::domain::Result;
use std::{ffi::OsString, os::unix::net::UnixStream, process::Command, time::Duration};

const NAME: &str = "stacklab";

pub struct Cli {
    endpoint: String,
    home: Option<OsString>,
    config: Option<OsString>,
}

impl Cli {
    pub fn current() -> Result<Self> {
        Ok(Self {
            endpoint: stacklab_engine::Runtime::current()?.socket(),
            home: std::env::var_os("HOME"),
            config: std::env::var_os("DOCKER_CONFIG"),
        })
    }

    fn context(&self, args: &[&str]) -> Result<String> {
        let mut command = Command::new("/usr/bin/docker");
        command.env_clear().env("PATH", "/usr/bin:/bin");
        for (key, value) in [("HOME", &self.home), ("DOCKER_CONFIG", &self.config)] {
            if let Some(value) = value {
                command.env(key, value);
            }
        }
        command.arg("context").args(args);
        execute(command, false, Duration::from_secs(5)).map(|text| text.trim().to_owned())
    }

    fn registered(&self) -> Result<String> {
        self.context(&["inspect", NAME, "--format", "{{.Endpoints.docker.Host}}"])
    }

    /// Whether a plain `docker` command reaches StackLab Engine.
    pub fn linked(&self) -> bool {
        self.context(&["show"]).is_ok_and(|name| name == NAME)
            && self.registered().is_ok_and(|host| host == self.endpoint)
    }

    /// Registers the context and selects it only when plain `docker` commands have no engine.
    /// A context the user chose, or a working Docker, stays in use.
    pub fn link(&self, docker: bool) -> Result<()> {
        match self.registered() {
            Ok(host) if host != self.endpoint => return Ok(()),
            Ok(_) => {}
            Err(_) => {
                let host = format!("host={}", self.endpoint);
                self.context(&["create", NAME, "--docker", &host])?;
            }
        }
        if !docker && self.context(&["show"])? == "default" {
            self.context(&["use", NAME])?;
        }
        Ok(())
    }
}

/// Whether this user can reach the system Docker, which the default context uses.
pub fn docker_available() -> bool {
    UnixStream::connect("/var/run/docker.sock").is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cli(dir: &std::path::Path) -> Cli {
        Cli {
            endpoint: "unix:///run/user/123/stacklab-runtime/docker.sock".into(),
            home: Some(dir.into()),
            config: Some(dir.into()),
        }
    }

    #[test]
    fn docker_command_is_linked_without_replacing_a_choice() {
        if !std::path::Path::new("/usr/bin/docker").is_file() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let cli = cli(dir.path());
        cli.link(true).unwrap();
        assert_eq!(cli.context(&["show"]).unwrap(), "default");
        assert!(!cli.linked());
        cli.link(false).unwrap();
        assert!(cli.linked());
        cli.link(false).unwrap();
        cli.context(&["create", "work", "--docker", "host=unix:///run/work.sock"])
            .unwrap();
        cli.context(&["use", "work"]).unwrap();
        cli.link(false).unwrap();
        assert_eq!(cli.context(&["show"]).unwrap(), "work");
    }

    #[test]
    fn another_stacklab_context_is_left_alone() {
        if !std::path::Path::new("/usr/bin/docker").is_file() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let cli = cli(dir.path());
        cli.context(&["create", NAME, "--docker", "host=unix:///run/other.sock"])
            .unwrap();
        cli.link(false).unwrap();
        assert_eq!(cli.registered().unwrap(), "unix:///run/other.sock");
        assert_eq!(cli.context(&["show"]).unwrap(), "default");
    }
}
