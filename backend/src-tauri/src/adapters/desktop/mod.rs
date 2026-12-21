//! StackLab Engine on computers without a Linux kernel. Windows runs Docker in a private
//! WSL 2 distribution. macOS runs it in a private Lima virtual machine.
// Tests compile both engines, but only their own system calls them.
#[cfg(any(test, target_os = "macos"))]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub mod lima;
pub mod resources;
#[cfg(any(test, windows))]
#[cfg_attr(not(windows), allow(dead_code))]
pub mod wsl;
#[cfg(target_os = "macos")]
pub use lima as platform;
#[cfg(windows)]
pub use wsl as platform;

use crate::domain::Result;
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{Read, Write},
    path::Path,
    process::{Child, Command, ExitStatus, Stdio},
    time::{Duration, Instant},
};

/// What Engine Center needs to know before it offers to install or start the engine.
pub struct State {
    pub active: Option<bool>,
    /// Name, whether it passed, and the problem to show if it did not.
    pub checks: Vec<(&'static str, bool, String)>,
    pub packages: Vec<String>,
}

pub struct Download {
    pub url: &'static str,
    pub sha256: &'static str,
}

fn quiet(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
}

/// Setup steps print progress that StackLab does not need, and can run for minutes.
fn finish(mut command: Command, input: Option<&str>, limit: Duration) -> Result<bool> {
    let mut child = quiet(&mut command)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Required local command unavailable.")?;
    if let (Some(text), Some(mut pipe)) = (input, child.stdin.take()) {
        // Every input is a few KB, which fits in a pipe buffer.
        let _ = pipe.write_all(text.as_bytes());
    }
    Ok(wait(&mut child, limit)?.success())
}

/// Status checks run whenever the window gains focus, so one that hangs must not stay open.
fn capture(mut command: Command, limit: Duration) -> Result<String> {
    let mut child = quiet(&mut command)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Required local command unavailable.")?;
    let mut pipe = child.stdout.take().ok_or("Command output unavailable.")?;
    let reader = std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = pipe.read_to_end(&mut text);
        text
    });
    wait(&mut child, limit)?;
    let text = reader.join().map_err(|_| "Command output unavailable.")?;
    Ok(String::from_utf8_lossy(&text).into_owned())
}

fn wait(child: &mut Child, limit: Duration) -> Result<ExitStatus> {
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status),
            Ok(None) if started.elapsed() < limit => std::thread::sleep(Duration::from_millis(100)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Setup took too long. Check your connection and try again.".into());
            }
        }
    }
}

fn matches(path: &Path, sha256: &str) -> bool {
    let Ok(mut file) = File::open(path) else {
        return false;
    };
    let mut hash = Sha256::new();
    let mut buffer = [0; 65536];
    loop {
        match file.read(&mut buffer) {
            Ok(0) => break,
            Ok(n) => hash.update(&buffer[..n]),
            Err(_) => return false,
        }
    }
    let found: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    found == sha256
}

/// Downloads over HTTPS and refuses a file that differs from the pinned checksum.
fn download(curl: &Path, item: &Download, target: &Path) -> Result<()> {
    if matches(target, item.sha256) {
        return Ok(());
    }
    let _ = std::fs::remove_file(target);
    let mut command = Command::new(curl);
    command
        .args(["-q", "--silent", "--fail", "--location"])
        .args(["--proto", "=https", "--proto-redir", "=https"])
        .args(["--connect-timeout", "20", "--retry", "2"])
        // Give up on a connection that stays open but stops sending data.
        .args(["--speed-limit", "1000", "--speed-time", "60", "--output"])
        .arg(target)
        .arg(item.url);
    let done = finish(command, None, Duration::from_secs(1800))?;
    if done && matches(target, item.sha256) {
        return Ok(());
    }
    let _ = std::fs::remove_file(target);
    Err(if done {
        "A downloaded file did not match its expected checksum and was deleted. Try again later."
    } else {
        "Download failed. Check your internet connection and try again."
    }
    .into())
}

#[cfg(unix)]
#[test]
fn status_checks_return_output_and_stop_when_stuck() {
    let mut echo = Command::new("echo");
    echo.arg("Running");
    assert_eq!(capture(echo, Duration::from_secs(10)).unwrap(), "Running\n");
    let mut stuck = Command::new("sleep");
    stuck.arg("30");
    let started = Instant::now();
    assert!(capture(stuck, Duration::from_millis(200)).is_err());
    assert!(started.elapsed() < Duration::from_secs(10));
}

#[test]
fn checksums_reject_changed_files() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("file");
    std::fs::write(&file, "abc").unwrap();
    let abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    assert!(matches(&file, abc));
    std::fs::write(&file, "abd").unwrap();
    assert!(!matches(&file, abc));
    assert!(!matches(&dir.path().join("missing"), abc));
}

/// Sets up the real engine, so it runs only on disposable Windows and macOS computers.
#[cfg(all(test, not(target_os = "linux")))]
#[test]
#[ignore = "installs StackLab Engine on this computer"]
fn live_engine() -> Result<()> {
    use super::{run, Docker};
    use crate::domain::{engine::Engine, Draft, Mapping, Mount};
    fn page(port: u16, path: &str) -> Option<String> {
        let mut stream = std::net::TcpStream::connect(("127.0.0.1", port)).ok()?;
        stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
        write!(stream, "GET {path} HTTP/1.0\r\nHost: localhost\r\n\r\n").ok()?;
        let mut text = String::new();
        stream.read_to_string(&mut text).ok()?;
        Some(text)
    }
    fn wait(port: u16, path: &str, expected: &str) -> Result<()> {
        for _ in 0..60 {
            if page(port, path).is_some_and(|text| text.contains(expected)) {
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        Err(format!("{path} on port {port} did not return {expected}"))
    }
    let show = |step: &str, since: Instant| {
        eprintln!("{step}: {:.0} s", since.elapsed().as_secs_f32());
    };
    let since = Instant::now();
    platform::install()?;
    show("install", since);
    platform::install()?;
    let found = platform::state();
    assert!(found.packages.is_empty() && found.checks.iter().all(|check| check.1));
    assert_eq!(found.active, Some(false));
    assert!(Docker::connect(Engine::Native).is_err());
    let since = Instant::now();
    platform::start()?;
    platform::start()?;
    show("start", since);
    assert_eq!(platform::state().active, Some(true));
    let docker = Docker::connect(Engine::Native)?;
    let since = Instant::now();
    run(&docker.socket, &["image", "pull", "--quiet", "alpine:3.21"])?;
    show("pull", since);

    // The home folder, because the macOS virtual machine only shares that one.
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap();
    let folder = Path::new(&home).join(format!("stacklab engine {}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&folder).unwrap();
    std::fs::write(folder.join("shared.txt"), "from this computer").unwrap();
    let port = std::net::TcpListener::bind(("127.0.0.1", 0))
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let draft = Draft {
        name: format!("sl-engine-{}", uuid::Uuid::new_v4()),
        image: "alpine:3.21".into(),
        environment: vec!["GREETING=a $HOME \"quoted\" 中".into()],
        binds: vec![Mount {
            name: folder.to_string_lossy().into_owned(),
            destination: "/www/shared".into(),
            readonly: false,
        }],
        volumes: vec![Mount {
            name: "sl-engine-data".into(),
            destination: "/www/data".into(),
            readonly: false,
        }],
        ports: vec![Mapping {
            host: port,
            target: 8080,
            protocol: "tcp".into(),
        }],
        entrypoint: Some("/bin/sh".into()),
        command: vec![
            "-c".into(),
            "echo engine-ready; echo written > /www/shared/reply.txt; printenv GREETING > /www/data/greeting; exec nc -lk -p 8080 -e sh -c 'read m p v; printf \"HTTP/1.0 200 OK\\r\\n\\r\\n\"; cat /www$p'".into(),
        ],
        ..Default::default()
    };
    let id = docker.create(&draft)?;
    run(&docker.socket, &["start", &id])?;
    wait(port, "/shared/shared.txt", "from this computer")?;
    wait(port, "/data/greeting", "a $HOME \"quoted\" 中")?;
    assert_eq!(
        std::fs::read_to_string(folder.join("reply.txt")).unwrap(),
        "written\n"
    );
    assert!(run(&docker.socket, &["logs", &id])?.contains("engine-ready"));
    assert_eq!(docker.list()?.iter().filter(|row| row.id == id).count(), 1);
    docker.inventory()?;
    assert!(docker.stats_json(&id)?.contains("cpu_stats"));

    // Archives stream binary data through the CLI in both directions.
    run(&docker.socket, &["stop", "-t", "1", &id])?;
    let archive = folder.join("container.slbackup");
    docker.backup(&id, &archive)?;
    let copy = format!("{}-copy", draft.name);
    docker.restore(&copy, &archive)?;

    let since = Instant::now();
    platform::stop()?;
    show("stop", since);
    assert_eq!(platform::state().active, Some(false));
    let limits = resources::Limits { memory: 2, cpus: 1 };
    platform::configure(limits)?;
    let found = platform::resources()?.ok_or("Engine missing.")?;
    assert_eq!((found.memory, found.cpus, found.running), (2048, 1, false));
    let since = Instant::now();
    platform::start()?;
    show("restart", since);
    let since = Instant::now();
    platform::configure(resources::Limits { memory: 3, cpus: 2 })?;
    show("change limits while running", since);
    let found = platform::resources()?.ok_or("Engine missing.")?;
    assert_eq!((found.memory, found.cpus, found.running), (3072, 2, true));
    let docker = Docker::connect(Engine::Native)?;
    // The engine itself must see the new limits, not only the settings file.
    let seen = run(
        &docker.socket,
        &["info", "--format", "{{.NCPU}} {{.MemTotal}}"],
    )?;
    let (cpus, memory) = seen.trim().split_once(' ').ok_or("No engine details.")?;
    assert_eq!(cpus, "2");
    let memory: u64 = memory.parse().unwrap();
    assert!((2 << 30..=3 << 30).contains(&memory), "{memory}");
    run(&docker.socket, &["start", &id])?;
    wait(port, "/data/greeting", "a $HOME")?;
    run(&docker.socket, &["rm", "-f", &id, &copy])?;
    run(&docker.socket, &["volume", "rm", "sl-engine-data"])?;
    std::fs::remove_dir_all(folder).unwrap();
    Ok(())
}
