use super::{
    capture, download, finish, quiet,
    resources::{host, with_limits, wsl_limits, Limits, Resources},
    Download, State,
};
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
const STUCK: &str =
    "WSL is not responding. Run wsl --shutdown or restart Windows, then check again.";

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

fn list(running: bool) -> Result<bool> {
    let mut command = wsl();
    command.args(["--list", "--quiet"]);
    if running {
        command.arg("--running");
    }
    let output = capture(command, Duration::from_secs(20)).map_err(|_| STUCK)?;
    Ok(listed(&output))
}

/// Any command inside a stopped distribution starts it, so reads check this first.
pub fn awake() -> Result<()> {
    if system("wsl.exe").is_file() && list(true)? {
        return Ok(());
    }
    Err("StackLab Engine is not running.".into())
}

fn available() -> Result<bool> {
    if !system("wsl.exe").is_file() {
        return Ok(false);
    }
    let mut command = wsl();
    command.arg("--version");
    finish(command, None, Duration::from_secs(20)).map_err(|_| STUCK.into())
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
fn installed() -> Result<bool> {
    Ok(list(false)? && home()?.join("ready").is_file())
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

/// Setup is offered only when something is known to be missing, not when WSL fails to answer.
fn describe(wsl: &Result<bool>, ready: &Result<bool>, active: Option<bool>) -> State {
    let stuck = wsl.is_err() || ready.is_err();
    let (wsl, ready) = (*wsl == Ok(true), *ready == Ok(true));
    let mut packages = Vec::new();
    if !stuck && !wsl {
        packages.push("WSL 2".into());
    }
    if !stuck && !ready {
        packages.push("StackLab Engine".into());
    }
    let (problem, setup) = if stuck {
        (STUCK, "Could not check")
    } else {
        (MISSING, "Not installed yet")
    };
    State {
        active,
        checks: vec![
            ("WSL 2", wsl && !stuck, problem.into()),
            ("StackLab Engine", ready, setup.into()),
        ],
        packages,
    }
}

pub fn state() -> State {
    let wsl = available();
    let ready = match &wsl {
        Ok(true) => installed(),
        other => other.clone(),
    };
    let active = match &ready {
        Ok(true) => list(true)
            .ok()
            .map(|running| running && control("status", 30).unwrap_or(false)),
        Ok(false) => Some(false),
        Err(_) => None,
    };
    describe(&wsl, &ready, active)
}

/// Runs a Windows system program after the administrator prompt. The arguments are fixed.
fn elevated(program: &str, arguments: &str) -> Command {
    let mut command = Command::new(
        system("WindowsPowerShell")
            .join("v1.0")
            .join("powershell.exe"),
    );
    command.args(["-NoProfile", "-NonInteractive", "-Command"]);
    // Without Stop, PowerShell continues after a declined prompt and reports success.
    command.arg(format!(
        "$ErrorActionPreference = 'Stop'; $p = Start-Process -FilePath \"$env:SystemRoot\\System32\\{program}\" -ArgumentList {arguments} -Verb RunAs -Wait -PassThru; exit $p.ExitCode"
    ));
    command
}

pub fn install() -> Result<()> {
    if !available()? {
        let command = elevated("wsl.exe", "'--install','--no-distribution'");
        if !finish(command, None, Duration::from_secs(1800))? {
            return Err("WSL 2 was not installed. Approve the Windows prompt, or run wsl --install --no-distribution in an administrator terminal.".into());
        }
        if !available()? {
            return Err("Windows needs a restart to finish installing WSL 2. Restart, then set up StackLab Engine again. If you see this again, run wsl --update in an administrator terminal.".into());
        }
    }
    let home = home()?;
    if installed()? {
        return Ok(());
    }
    std::fs::create_dir_all(&home).map_err(|_| "Cannot create the StackLab Engine directory.")?;
    let marker = home.join("ready");
    let _ = std::fs::remove_file(&marker);
    if !list(false)? {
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
    if finish(command, None, Duration::from_secs(600))? && list(false)? {
        return Ok(());
    }
    Err("Windows could not create the WSL 2 environment. If WSL was just installed, restart Windows and try again. Otherwise turn on virtualization in the BIOS and Virtual Machine Platform in Windows features, then try again.".into())
}

/// The wsl.exe process stays open because WSL stops a distribution that has none.
pub fn start() -> Result<()> {
    if !installed()? {
        return Err("Set up StackLab Engine first.".into());
    }
    // A slow answer is not a failure. The engine script refuses to start twice.
    if control("status", 60).unwrap_or(false) {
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
        if control("status", 30).unwrap_or(false) {
            return Ok(());
        }
    }
    Err("StackLab Engine did not start. Run wsl --shutdown, then try again.".into())
}

pub fn stop() -> Result<()> {
    if !list(true)? {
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

fn config_path() -> Result<PathBuf> {
    std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .map(|path| path.join(".wslconfig"))
        .ok_or_else(|| "User folder unavailable.".into())
}

fn read_config(path: &Path) -> Result<String> {
    match std::fs::read(path) {
        Ok(bytes) => String::from_utf8(bytes).map_err(|_| {
            "Your .wslconfig is not saved as UTF-8, so StackLab did not change it.".into()
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(_) => Err("Could not read .wslconfig in your user folder.".into()),
    }
}

/// Keeps the first original beside the file, then replaces it in one step.
fn save_config(path: &Path, before: &str, after: &str) -> Result<()> {
    use std::io::Write;
    const FAILED: &str = "Could not save .wslconfig in your user folder.";
    let backup = path.with_file_name(".wslconfig.stacklab-backup");
    if !before.is_empty() && !backup.exists() {
        std::fs::write(&backup, before).map_err(|_| FAILED)?;
    }
    let folder = path.parent().ok_or(FAILED)?;
    let mut file = tempfile::NamedTempFile::new_in(folder).map_err(|_| FAILED)?;
    file.write_all(after.as_bytes()).map_err(|_| FAILED)?;
    file.persist(path).map_err(|_| FAILED)?;
    Ok(())
}

fn active() -> Result<bool> {
    Ok(list(true)? && control("status", 30).unwrap_or(false))
}

pub fn resources() -> Result<Option<Resources>> {
    if !available()? || !installed()? {
        return Ok(None);
    }
    let host = host()?;
    let (memory, cpus) = wsl_limits(&read_config(&config_path()?)?, host);
    Ok(Some(Resources {
        memory,
        cpus,
        host_memory: host.0,
        host_cpus: host.1,
        running: active()?,
        shared: true,
        live: false,
    }))
}

/// WSL has one virtual machine for every distribution and reads its limits only when it starts.
pub fn configure(limits: Limits) -> Result<()> {
    limits.check(host()?)?;
    let running = active()?;
    let path = config_path()?;
    let before = read_config(&path)?;
    save_config(&path, &before, &with_limits(&before, limits))?;
    if running {
        stop()?;
    }
    let mut command = wsl();
    command.arg("--shutdown");
    if !finish(command, None, Duration::from_secs(60)).unwrap_or(false) {
        return Err("The limits are saved, but WSL did not restart. Restart Windows to use them, then start the engine.".into());
    }
    if running {
        start()?;
    }
    Ok(())
}

#[test]
fn saving_limits_keeps_the_first_original() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join(".wslconfig");
    let backup = folder.path().join(".wslconfig.stacklab-backup");
    assert_eq!(read_config(&path).unwrap(), "");
    save_config(&path, "", "new").unwrap();
    assert!(!backup.exists());
    std::fs::write(&path, "mine").unwrap();
    save_config(&path, "mine", "first").unwrap();
    save_config(&path, "first", "second").unwrap();
    assert_eq!(read_config(&path).unwrap(), "second");
    assert_eq!(std::fs::read_to_string(backup).unwrap(), "mine");
    std::fs::write(&path, [0xff, 0xfe, b'[', 0]).unwrap();
    assert!(read_config(&path).is_err());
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
fn setup_is_not_offered_while_wsl_is_stuck() {
    let stuck: Result<bool> = Err(STUCK.into());
    for state in [
        describe(&stuck, &stuck, None),
        describe(&Ok(true), &stuck, None),
    ] {
        assert!(state.packages.is_empty());
        assert!(state.checks.iter().all(|check| !check.1));
        assert_eq!(state.checks[0].2, STUCK);
    }
    let missing = describe(&Ok(false), &Ok(false), Some(false));
    assert_eq!(missing.packages, ["WSL 2", "StackLab Engine"]);
    assert_eq!(missing.checks[0].2, MISSING);
    let new = describe(&Ok(true), &Ok(false), Some(false));
    assert_eq!(new.packages, ["StackLab Engine"]);
    let ready = describe(&Ok(true), &Ok(true), Some(true));
    assert!(ready.packages.is_empty() && ready.checks.iter().all(|check| check.1));
}

/// A program that cannot start fails like a declined prompt, but shows no prompt.
#[cfg(windows)]
#[test]
fn a_failed_administrator_request_is_not_success() {
    let command = elevated("stacklab-missing-program.exe", "'--none'");
    assert_eq!(finish(command, None, Duration::from_secs(60)), Ok(false));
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
