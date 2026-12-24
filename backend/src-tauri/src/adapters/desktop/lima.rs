use super::{
    capture, download, finish,
    resources::{host, Limits, Resources},
    Download, State,
};
use crate::domain::Result;
use std::{
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, Instant},
};

const MACHINE: &str = "stacklab";

/// Memory of a new virtual machine in GB. Lima would take up to 4. Settings can raise it.
const MEMORY: u32 = 2;

struct Tools {
    lima: Download,
    docker: Download,
    compose: Download,
    buildx: Download,
}

const INTEL: Tools = Tools {
    lima: Download {
        url: "https://github.com/lima-vm/lima/releases/download/v2.3.1/lima-2.3.1-Darwin-x86_64.tar.gz",
        sha256: "56a2c9f6a78267d333ebd48da3e254898dc5dce81eb16757e8908404de909baf",
    },
    docker: Download {
        url: "https://download.docker.com/mac/static/stable/x86_64/docker-29.10.2.tgz",
        sha256: "9c6e016313cca6e838e902a8506e3da2aed0ebcbe0f1d40ca483e65e5523a14d",
    },
    compose: Download {
        url: "https://github.com/docker/compose/releases/download/v5.8.1/docker-compose-darwin-x86_64",
        sha256: "59ddcb7f6a077b2b11b361fca4c62a1de20fd44054ec6c98188c9bb993db4fbb",
    },
    buildx: Download {
        url: "https://github.com/docker/buildx/releases/download/v0.39.1/buildx-v0.39.1.darwin-amd64",
        sha256: "52f6c18ba57d1d103aaaecd9c38087af124909c83aa8aa66fd6f130fc6c0619d",
    },
};
const APPLE: Tools = Tools {
    lima: Download {
        url: "https://github.com/lima-vm/lima/releases/download/v2.3.1/lima-2.3.1-Darwin-arm64.tar.gz",
        sha256: "79d2b6c357cfd1c4a93ead440d7f545c5b5e159d1c2090c4a2b418cfa4198bc1",
    },
    docker: Download {
        url: "https://download.docker.com/mac/static/stable/aarch64/docker-29.10.2.tgz",
        sha256: "d014808f55a299eb8f61c8c13c47fc673bf8092a92ff87c48b33dc975fe895f6",
    },
    compose: Download {
        url: "https://github.com/docker/compose/releases/download/v5.8.1/docker-compose-darwin-aarch64",
        sha256: "775ddf9cfad37b21a29dd83707481d3806c2a83ed2139bc5f19543857d341d81",
    },
    buildx: Download {
        url: "https://github.com/docker/buildx/releases/download/v0.39.1/buildx-v0.39.1.darwin-arm64",
        sha256: "7a7f10602f0826d36b046e8db012b4cbfaa4ba56f9d2a5d374fe5bb7ae864fc4",
    },
};

/// Kept short because macOS limits a socket path to 104 bytes.
fn home() -> Result<PathBuf> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .map(|path| path.join(".stacklab"))
        .ok_or_else(|| "Home directory unavailable.".into())
}

fn tools(home: &Path) -> PathBuf {
    // A new set of versions gets a new directory, so a partial update is never used.
    home.join("tools-1")
}

fn socket_in(home: &Path) -> String {
    format!("unix://{}/lima/{MACHINE}/sock/docker.sock", home.display())
}

pub fn socket() -> Result<String> {
    Ok(socket_in(&home()?))
}

/// The Docker CLI that belongs to this engine, or None when the socket is another engine's.
pub fn docker(socket: &str) -> Option<Command> {
    let home = home().ok()?;
    if socket != socket_in(&home) {
        return None;
    }
    let tools = tools(&home);
    let mut command = Command::new(tools.join("docker/docker"));
    command.env("DOCKER_CONFIG", tools.join("config"));
    Some(command)
}

/// The virtual machine sees only the home folder.
pub fn check_mounts<'a>(paths: impl IntoIterator<Item = &'a str>) -> Result<()> {
    let user = home()?;
    let user = user.parent().ok_or("Home directory unavailable.")?;
    if paths
        .into_iter()
        .all(|path| Path::new(path).starts_with(user))
    {
        return Ok(());
    }
    Err("StackLab Engine can mount folders inside your home folder only. Move the project there, or use a named volume.".into())
}

fn limactl(home: &Path) -> Command {
    let mut command = Command::new(tools(home).join("lima/bin/limactl"));
    command
        .env("LIMA_HOME", home.join("lima"))
        .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin");
    command
}

fn ready(home: &Path) -> bool {
    tools(home).join("ready").is_file()
        && home.join("lima").join(MACHINE).join("lima.yaml").is_file()
}

fn running(home: &Path) -> Result<bool> {
    let mut command = limactl(home);
    command.args(["list", MACHINE, "--format", "{{.Status}}"]);
    let status = capture(command, Duration::from_secs(20)).map_err(|_| {
        "The StackLab Engine virtual machine is not responding. Restart your Mac, then check again."
    })?;
    Ok(status.trim() == "Running")
}

/// The virtual machine counts as running while its first start still installs Docker, which
/// continues if StackLab closes.
fn wait_for_docker(home: &Path) -> Result<()> {
    let started = Instant::now();
    loop {
        let mut command = docker(&socket_in(home)).ok_or("Home directory unavailable.")?;
        command.args(["--host", &socket_in(home), "version"]);
        if finish(command, None, Duration::from_secs(15)).unwrap_or(false) {
            return Ok(());
        }
        if started.elapsed() > Duration::from_secs(600) {
            return Err("The StackLab Engine virtual machine is running, but Docker does not answer. Stop the engine in Engine Center, then start it again.".into());
        }
        std::thread::sleep(Duration::from_secs(2));
    }
}

fn virtualization() -> bool {
    Command::new("/usr/sbin/sysctl")
        .args(["-n", "kern.hv_support"])
        .output()
        .is_ok_and(|out| out.stdout.trim_ascii() == b"1")
}

pub fn state() -> State {
    let supported = virtualization();
    let home = home().ok();
    let ready = home.as_deref().is_some_and(ready);
    State {
        active: match home.as_deref() {
            Some(home) if ready => running(home).ok(),
            _ => Some(false),
        },
        checks: vec![
            (
                "Virtualization",
                supported,
                "This Mac cannot run virtual machines".into(),
            ),
            ("StackLab Engine", ready, "Not installed yet".into()),
        ],
        packages: if supported && !ready {
            vec!["StackLab Engine".into()]
        } else {
            Vec::new()
        },
    }
}

fn unpack(archive: &Path, target: &Path) -> Result<()> {
    std::fs::create_dir_all(target).map_err(|_| "Cannot create the StackLab Engine directory.")?;
    let mut command = Command::new("/usr/bin/tar");
    command.arg("-xzf").arg(archive).arg("-C").arg(target);
    if finish(command, None, Duration::from_secs(300))? {
        return Ok(());
    }
    Err("Could not unpack StackLab Engine. Check free disk space.".into())
}

fn fetch(home: &Path) -> Result<()> {
    let set = if std::env::consts::ARCH == "aarch64" {
        &APPLE
    } else {
        &INTEL
    };
    let tools = tools(home);
    if tools.join("ready").is_file() {
        return Ok(());
    }
    let plugins = tools.join("config/cli-plugins");
    std::fs::create_dir_all(&plugins)
        .map_err(|_| "Cannot create the StackLab Engine directory.")?;
    let curl = Path::new("/usr/bin/curl");
    for (item, name) in [(&set.lima, "lima"), (&set.docker, "docker")] {
        let archive = tools.join(format!("{name}.tgz"));
        download(curl, item, &archive)?;
        // The Docker archive already contains a docker directory.
        let target = if name == "docker" {
            tools.clone()
        } else {
            tools.join(name)
        };
        unpack(&archive, &target)?;
        let _ = std::fs::remove_file(archive);
    }
    for (item, name) in [
        (&set.compose, "docker-compose"),
        (&set.buildx, "docker-buildx"),
    ] {
        let file = plugins.join(name);
        download(curl, item, &file)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755))
                .map_err(|_| "Could not prepare the Docker tools.")?;
        }
    }
    std::fs::write(tools.join("ready"), "1")
        .map_err(|_| "Could not save StackLab Engine setup.".into())
}

pub fn install() -> Result<()> {
    if !virtualization() {
        return Err("This Mac cannot run virtual machines.".into());
    }
    let home = home()?;
    fetch(&home)?;
    if ready(&home) {
        return Ok(());
    }
    let mut command = limactl(&home);
    command.args([
        "create",
        "--tty=false",
        "--name",
        MACHINE,
        "--vm-type=vz",
        "--mount-type=virtiofs",
        // Projects in the home folder can be bind mounted for writing, as with Docker Desktop.
        "--mount-writable",
        &format!("--memory={MEMORY}"),
        "template:docker",
    ]);
    if finish(command, None, Duration::from_secs(1800))? && ready(&home) {
        return Ok(());
    }
    Err("Could not create the StackLab Engine virtual machine. It needs macOS 13 or later.".into())
}

pub fn start() -> Result<()> {
    let home = home()?;
    if !ready(&home) {
        return Err("Set up StackLab Engine first.".into());
    }
    if running(&home)? {
        return wait_for_docker(&home);
    }
    let mut command = limactl(&home);
    // The first start downloads Linux and Docker inside the virtual machine.
    command.args(["start", "--tty=false", "--timeout=30m", MACHINE]);
    if finish(command, None, Duration::from_secs(1900))? && running(&home)? {
        return Ok(());
    }
    Err(
        "StackLab Engine did not start. Check your connection and free disk space, then try again."
            .into(),
    )
}

pub fn stop() -> Result<()> {
    let home = home()?;
    if !ready(&home) || !running(&home)? {
        return Ok(());
    }
    let mut command = limactl(&home);
    command.args(["stop", MACHINE]);
    if finish(command, None, Duration::from_secs(180))? && !running(&home)? {
        return Ok(());
    }
    Err("Could not confirm StackLab Engine shutdown. Refresh to check.".into())
}

/// Lima prints the CPU count and the memory in bytes.
fn parse_limits(text: &str) -> Option<(u64, u32)> {
    let (cpus, memory) = text.trim().split_once(' ')?;
    let memory: u64 = memory.parse().ok()?;
    Some((memory / 1024 / 1024, cpus.parse().ok()?))
}

pub fn resources() -> Result<Option<Resources>> {
    let home = home()?;
    if !ready(&home) {
        return Ok(None);
    }
    let mut command = limactl(&home);
    command.args(["list", MACHINE, "--format", "{{.CPUs}} {{.Memory}}"]);
    let text = capture(command, Duration::from_secs(20))?;
    let (memory, cpus) = parse_limits(&text).ok_or("Could not read the engine limits.")?;
    let host = host()?;
    Ok(Some(Resources {
        memory,
        cpus,
        host_memory: host.0,
        host_cpus: host.1,
        running: running(&home)?,
        shared: false,
        live: false,
    }))
}

/// Lima changes a virtual machine only while it is stopped.
pub fn configure(limits: Limits) -> Result<()> {
    limits.check(host()?)?;
    let home = home()?;
    if !ready(&home) {
        return Err("Set up StackLab Engine first.".into());
    }
    let running = running(&home)?;
    if running {
        stop()?;
    }
    let mut command = limactl(&home);
    command.args([
        "edit",
        "--tty=false",
        &format!("--memory={}", limits.memory),
        &format!("--cpus={}", limits.cpus),
        MACHINE,
    ]);
    let changed = finish(command, None, Duration::from_secs(60)).unwrap_or(false);
    // Start again even if the change failed, so the engine is left as it was found.
    if running {
        start()?;
    }
    if changed {
        return Ok(());
    }
    Err("Could not change the engine limits. The previous limits are still in use.".into())
}

#[test]
fn limits_are_read_from_lima() {
    assert_eq!(parse_limits("4 4294967296\n"), Some((4096, 4)));
    assert_eq!(parse_limits(""), None);
    assert_eq!(parse_limits("<no value> x"), None);
}

#[test]
fn socket_fits_macos_and_selects_only_this_engine() {
    if std::env::var_os("HOME").is_none() {
        return; // Windows has no HOME, and never uses this engine.
    }
    let home = Path::new("/Users/a-rather-long-account-name-here/.stacklab");
    let socket = socket_in(home);
    assert!(socket.trim_start_matches("unix://").len() < 104, "{socket}");
    assert!(docker("unix:///var/run/docker.sock").is_none());
    let user = std::env::var("HOME").unwrap_or_default();
    assert!(check_mounts([format!("{user}/project").as_str()]).is_ok());
    assert!(check_mounts(["/private/var/folders/x"]).is_err());
    assert!(check_mounts([format!("{user}-other/project").as_str()]).is_err());
    for set in [&INTEL, &APPLE] {
        for item in [&set.lima, &set.docker, &set.compose, &set.buildx] {
            assert!(item.url.starts_with("https://") && item.sha256.len() == 64);
        }
    }
}
