use super::{download, finish, quiet, Download, State};
use crate::domain::Result;
use std::{
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};

const DISTRIBUTION: &str = "stacklab-engine";
/// Not a network address. It selects the private distribution in `desktop_cli`.
pub const SOCKET: &str = "wsl://stacklab-engine";
const GUEST: &str = include_str!("guest.sh");
/// Where Docker listens inside the distribution.
pub const ENDPOINT: &str = "/run/docker.sock";
const CONTROL: &str = "/usr/local/bin/stacklab-engine";
const ROOTFS: Download = Download {
    url: "https://dl-cdn.alpinelinux.org/alpine/v3.25/releases/x86_64/alpine-minirootfs-3.25.1-x86_64.tar.gz",
    sha256: "b1382140c8e6c1b83d2aa7a1e2f1ea96d049110e9e75f79ea64af63ec0fa5a53",
};
const MISSING: &str = "WSL 2 is not installed.";

fn system(name: &str) -> PathBuf {
    std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .filter(|root| root.is_absolute())
        .unwrap_or_else(|| r"C:\Windows".into())
        .join("System32")
        .join(name)
}

fn wsl() -> Command {
    let mut command = Command::new(system("wsl.exe"));
    // Without this, wsl.exe prints UTF-16.
    command.env("WSL_UTF8", "1").env_remove("WSLENV");
    command
}

fn guest() -> Command {
    let mut command = wsl();
    command.args(["-d", DISTRIBUTION, "-u", "root", "--cd", "/", "--exec"]);
    command
}

/// curl inside the distribution, for reading the Docker API over its private socket.
pub fn curl() -> Command {
    let mut command = guest();
    command.arg("/usr/bin/curl");
    command
}

/// The Docker CLI inside the distribution, so Windows needs no Docker program or open port.
pub fn docker() -> Command {
    let mut command = guest();
    command.args(["/usr/bin/docker", "--host", "unix:///run/docker.sock"]);
    command
}

fn control(action: &str, seconds: u64) -> Result<bool> {
    let mut command = guest();
    command.args([CONTROL, action]);
    finish(command, None, Duration::from_secs(seconds))
}

fn listed(output: &str) -> bool {
    output
        .lines()
        .any(|line| line.trim().trim_start_matches('\u{feff}') == DISTRIBUTION)
}

fn list(running: bool) -> bool {
    let mut command = wsl();
    command.args(["--list", "--quiet"]);
    if running {
        command.arg("--running");
    }
    quiet(&mut command)
        .stdin(Stdio::null())
        .output()
        .is_ok_and(|out| listed(&String::from_utf8_lossy(&out.stdout)))
}

fn available() -> bool {
    let mut command = wsl();
    command.arg("--version");
    finish(command, None, Duration::from_secs(20)).unwrap_or(false)
}

/// Separate from the app, so removing or updating StackLab keeps containers.
fn home() -> Result<PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .map(|path| path.join("dev.stacklab.engine"))
        .ok_or_else(|| "Local application data directory unavailable.".into())
}

/// The marker is a Windows file, so checking it does not wake the distribution.
fn installed() -> bool {
    list(false) && home().is_ok_and(|home| home.join("ready").is_file())
}

/// The path of a Windows file inside the distribution, such as /mnt/c/Projects.
pub fn guest_path(path: &str) -> Result<String> {
    const UNSUPPORTED: &str = "StackLab Engine can use folders on a local drive only.";
    let path = path.strip_prefix(r"\\?\").unwrap_or(path);
    let bytes = path.as_bytes();
    if bytes.len() < 3
        || !bytes[0].is_ascii_alphabetic()
        || bytes[1] != b':'
        || !matches!(bytes[2], b'\\' | b'/')
        || path[3..].contains(':')
    {
        return Err(UNSUPPORTED.into());
    }
    let drive = bytes[0].to_ascii_lowercase() as char;
    Ok(format!("/mnt/{drive}/{}", path[3..].replace('\\', "/")))
}

/// The reverse of `guest_path`. Other paths belong to Linux and have no Windows folder.
pub fn host_path(path: &str) -> Option<String> {
    let rest = path.strip_prefix("/mnt/")?;
    let (drive, rest) = rest.split_once('/')?;
    let letter = drive.as_bytes();
    (letter.len() == 1 && letter[0].is_ascii_lowercase() && !rest.contains(['\\', ':'])).then(
        || {
            format!(
                "{}:\\{}",
                drive.to_ascii_uppercase(),
                rest.replace('/', "\\")
            )
        },
    )
}

pub fn state() -> State {
    let wsl = available();
    let ready = wsl && installed();
    let mut packages = Vec::new();
    if !wsl {
        packages.push("WSL 2".into());
    }
    if !ready {
        packages.push("StackLab Engine".into());
    }
    State {
        active: Some(ready && list(true) && control("status", 30).unwrap_or(false)),
        checks: vec![
            ("WSL 2", wsl, MISSING.into()),
            ("StackLab Engine", ready, "Not installed yet".into()),
        ],
        packages,
    }
}

pub fn install() -> Result<()> {
    if !available() {
        let mut command = Command::new(
            system("WindowsPowerShell")
                .join("v1.0")
                .join("powershell.exe"),
        );
        // Windows asks for administrator approval. The arguments are fixed.
        command.args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "$p = Start-Process -FilePath \"$env:SystemRoot\\System32\\wsl.exe\" -ArgumentList '--install','--no-distribution' -Verb RunAs -Wait -PassThru; exit $p.ExitCode",
        ]);
        if !finish(command, None, Duration::from_secs(1800))? {
            return Err("WSL 2 was not installed. Approve the Windows prompt, or run wsl --install --no-distribution in an administrator terminal.".into());
        }
        if !available() {
            return Err(
                "WSL 2 is installed. Restart Windows, then set up StackLab Engine again.".into(),
            );
        }
    }
    let home = home()?;
    if installed() {
        return Ok(());
    }
    std::fs::create_dir_all(&home).map_err(|_| "Cannot create the StackLab Engine directory.")?;
    let marker = home.join("ready");
    let _ = std::fs::remove_file(&marker);
    if !list(false) {
        let archive = home.join("rootfs.tar.gz");
        download(&system("curl.exe"), &ROOTFS, &archive)?;
        import(&home.join("disk"), &archive)?;
        let _ = std::fs::remove_file(archive);
    }
    // The script arrives on stdin, so no Windows path or shell quoting is involved.
    let mut command = guest();
    command.args([
        "/bin/sh",
        "-c",
        "umask 022; cat > /usr/local/bin/stacklab-engine && chmod 755 /usr/local/bin/stacklab-engine",
    ]);
    let script = GUEST.replace("\r\n", "\n");
    if !finish(command, Some(&script), Duration::from_secs(120))? {
        return Err("Could not prepare StackLab Engine in WSL. Try again.".into());
    }
    if !control("install", 3600)? {
        return Err(
            "Could not download Docker for StackLab Engine. Check your connection and try again."
                .into(),
        );
    }
    // Apply the distribution settings. Nothing is running in it yet.
    let mut command = wsl();
    command.args(["--terminate", DISTRIBUTION]);
    finish(command, None, Duration::from_secs(60))?;
    std::fs::write(marker, "1").map_err(|_| "Could not save StackLab Engine setup.".into())
}

fn import(disk: &Path, archive: &Path) -> Result<()> {
    let mut command = wsl();
    command
        .args(["--import", DISTRIBUTION])
        .arg(disk)
        .arg(archive)
        .args(["--version", "2"]);
    if finish(command, None, Duration::from_secs(600))? && list(false) {
        return Ok(());
    }
    Err("Windows could not create the WSL 2 environment. Turn on virtualization in the BIOS and Virtual Machine Platform in Windows features, then try again.".into())
}

/// The wsl.exe process stays open because WSL stops a distribution that has none.
pub fn start() -> Result<()> {
    if !installed() {
        return Err("Set up StackLab Engine first.".into());
    }
    if control("status", 60)? {
        return Ok(());
    }
    let mut command = guest();
    command.args([CONTROL, "start"]);
    let mut child = quiet(&mut command)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| MISSING)?;
    for _ in 0..120 {
        std::thread::sleep(Duration::from_millis(500));
        if !matches!(child.try_wait(), Ok(None)) {
            break;
        }
        if control("status", 30)? {
            return Ok(());
        }
    }
    Err("StackLab Engine did not start. Run wsl --shutdown, then try again.".into())
}

pub fn stop() -> Result<()> {
    if !list(true) {
        return Ok(());
    }
    if !control("stop", 90)? {
        return Err("Could not confirm StackLab Engine shutdown. Refresh to check.".into());
    }
    let mut command = wsl();
    command.args(["--terminate", DISTRIBUTION]);
    finish(command, None, Duration::from_secs(60))?;
    Ok(())
}

#[test]
fn paths_convert_between_windows_and_the_distribution() {
    for (windows, linux) in [
        (r"C:\Projects\my app", "/mnt/c/Projects/my app"),
        (r"\\?\D:\data", "/mnt/d/data"),
        ("E:/code/api", "/mnt/e/code/api"),
    ] {
        assert_eq!(guest_path(windows).unwrap(), linux);
    }
    assert_eq!(host_path("/mnt/c/a b/c").unwrap(), r"C:\a b\c");
    for path in [r"\\server\share", r"relative\a", "", "C:", r"C:\a:stream"] {
        assert!(guest_path(path).is_err(), "{path}");
    }
    for path in ["/var/lib/data", "/mnt/cd/x", "/mnt/c", r"/mnt/c/a\b"] {
        assert!(host_path(path).is_none(), "{path}");
    }
}

#[test]
fn only_the_exact_distribution_counts() {
    assert!(listed("Ubuntu\r\nstacklab-engine\r\n"));
    assert!(!listed("stacklab-engine-old\nUbuntu\n"));
    let args: Vec<_> = docker()
        .get_args()
        .map(|a| a.to_str().unwrap().to_owned())
        .collect();
    assert_eq!(args[..3], ["-d", DISTRIBUTION, "-u"]);
    assert!(args.ends_with(&["--host".into(), "unix:///run/docker.sock".into()]));
    assert!(!GUEST.contains("tcp://"));
}
