// Only this list can reach the privileged package manager. The UI supplies no arguments.
use std::{
    fs,
    path::Path,
    process::{Command, Stdio},
};

pub struct InstallPlan(Vec<&'static str>);

fn missing(exists: impl Fn(&str) -> bool) -> Vec<&'static str> {
    let mut packages = Vec::new();
    if !exists("podman") {
        packages.push("podman");
    }
    if !exists("pasta") && !exists("slirp4netns") {
        packages.push("passt");
    }
    if !exists("docker") {
        packages.push("docker");
    }
    if !exists("curl") {
        packages.push("curl");
    }
    if !exists("newuidmap") || !exists("newgidmap") {
        packages.push("shadow");
    }
    packages
}

impl InstallPlan {
    pub fn current() -> Option<Self> {
        let os = fs::read_to_string("/etc/os-release").ok()?;
        if !os.lines().any(|s| matches!(s, "ID=arch" | "ID=\"arch\"")) {
            return None;
        }
        let exists = |name: &str| Path::new("/usr/bin").join(name).is_file();
        if !exists("pkexec") || !exists("pacman") {
            return None;
        }
        let packages = missing(exists);
        (!packages.is_empty()).then_some(Self(packages))
    }
    pub fn packages(&self) -> &[&'static str] {
        &self.0
    }
    fn command(&self) -> Command {
        let mut command = Command::new("/usr/bin/pkexec");
        command
            .args([
                "--disable-internal-agent",
                "/usr/bin/pacman",
                "-S",
                "--needed",
                "--noconfirm",
            ])
            .args(&self.0)
            .stdin(Stdio::null());
        command
    }
    pub fn install(self) -> Result<(), String> {
        let status = self
            .command()
            .status()
            .map_err(|e| format!("Could not open the system installer: {e}"))?;
        match status.code() {
            Some(0) => Ok(()),
            Some(126) => Err("Cancelled.".into()),
            Some(127) => Err("Authorization failed. Check that your desktop has a polkit authentication agent.".into()),
            _ => Err("Package installation failed. Check your network and /var/log/pacman.log, then check again.".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn existing_tools_are_preserved() {
        assert!(missing(|_| true).is_empty());
        assert_eq!(
            missing(|tool| !matches!(tool, "podman" | "pasta")),
            ["podman"]
        );
        assert_eq!(
            missing(|tool| !matches!(tool, "podman" | "pasta" | "slirp4netns")),
            ["podman", "passt"]
        );
    }
    #[test]
    fn install_is_limited_to_fixed_packages() {
        let plan = InstallPlan(missing(|_| false));
        let cmd = plan.command();
        assert_eq!(cmd.get_program(), "/usr/bin/pkexec");
        assert_eq!(
            cmd.get_args().collect::<Vec<_>>(),
            [
                "--disable-internal-agent",
                "/usr/bin/pacman",
                "-S",
                "--needed",
                "--noconfirm",
                "podman",
                "passt",
                "docker",
                "curl",
                "shadow"
            ]
        );
    }
}
