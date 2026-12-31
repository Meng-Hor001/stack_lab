use super::{docker_cli, execute, relay::Relay, Docker};
use crate::domain::{valid_id, Result, UNCERTAIN};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
    process::Stdio,
    time::{Duration, Instant},
};

const MAGIC: &[u8] = b"StackLab backup v1\n";
const INVALID: &str = "Invalid or incomplete StackLab backup.";
const IO: &str = "Cannot read or write the backup file. Check permissions and free space.";
const DEADLINE: Duration = Duration::from_secs(900);
fn payload() -> u64 {
    (MAGIC.len() + 64 + 32) as u64
}
fn digest(file: &mut File, id: &[u8]) -> Result<[u8; 32]> {
    file.seek(SeekFrom::Start(payload())).map_err(|_| IO)?;
    let mut hash = Sha256::new();
    hash.update(id);
    let mut buffer = vec![0; 1024 * 1024];
    loop {
        let n = file.read(&mut buffer).map_err(|_| IO)?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    Ok(hash.finalize().into())
}
fn seal(file: &mut File, id: &str) -> Result<()> {
    if !valid_id(id) || file.metadata().map_err(|_| IO)?.len() <= payload() {
        return Err(INVALID.into());
    }
    let hash = digest(file, id.as_bytes())?;
    file.rewind()
        .and_then(|_| file.write_all(MAGIC))
        .and_then(|_| file.write_all(id.as_bytes()))
        .and_then(|_| file.write_all(&hash))
        .and_then(|_| file.sync_all())
        .map_err(|_| IO.into())
}
pub(super) fn read_header(file: &mut File) -> Result<String> {
    if !file.metadata().map_err(|_| IO)?.is_file() {
        return Err(INVALID.into());
    }
    let mut header = vec![0; payload() as usize];
    file.rewind()
        .and_then(|_| file.read_exact(&mut header))
        .map_err(|_| INVALID)?;
    let raw = header.strip_prefix(MAGIC).ok_or(INVALID)?;
    let (id, hash) = raw.split_at(64);
    let id = std::str::from_utf8(id).map_err(|_| INVALID)?;
    if !valid_id(id) || digest(file, id.as_bytes())? != hash {
        return Err(INVALID.into());
    }
    file.seek(SeekFrom::Start(payload())).map_err(|_| IO)?;
    Ok(format!("sha256:{id}"))
}
/// Whether a file starts like a container backup.
pub(super) fn recognizes(head: &[u8]) -> bool {
    head.starts_with(MAGIC)
}
pub fn valid_name(name: &str) -> bool {
    (2..=128).contains(&name.len())
        && name.as_bytes()[0].is_ascii_alphanumeric()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
}

// Stream directly between Docker and a file handle. The archive never crosses IPC.
pub(super) fn transfer(socket: &str, file: &File, save: Option<&str>) -> Result<()> {
    transfer_job(socket, file, save, &super::volume::Job::default())
}
/// Reports the moved bytes to `job` and stops when it is cancelled.
pub(super) fn transfer_job(
    socket: &str,
    file: &File,
    save: Option<&str>,
    job: &super::volume::Job,
) -> Result<()> {
    job.check()?;
    let mut position = file;
    let mut cmd = docker_cli(socket);
    if let Some(image) = save {
        cmd.args(["image", "save", image]);
    } else {
        cmd.args(["image", "load"]);
    }
    let archive = file.try_clone().map_err(|_| IO)?;
    let mut relay = Relay::attach(&mut cmd, socket, archive, save.is_some());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Docker CLI unavailable.")?;
    relay.start(&mut child);
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return relay.finish(),
            Ok(Some(_)) => {
                return Err(
                    "Image transfer failed. Check runtime compatibility, archive and disk space."
                        .into(),
                )
            }
            Ok(None) if start.elapsed() < DEADLINE && job.check().is_ok() => {
                if let Ok(bytes) = position.stream_position() {
                    job.transferred
                        .store(bytes, std::sync::atomic::Ordering::Relaxed);
                }
                std::thread::sleep(Duration::from_millis(100))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                job.check()?;
                return Err(UNCERTAIN.into());
            }
        }
    }
}
impl Docker {
    pub fn backup(&self, id: &str, path: &Path) -> Result<String> {
        self.verify()?;
        if !valid_id(id) {
            return Err("Invalid container ID.".into());
        }
        let rows = self.inspect(&[id])?;
        let row = rows
            .first()
            .filter(|r| r.id == id && matches!(r.state.as_str(), "exited" | "created"))
            .ok_or("Stop the container before backing it up.")?;
        let mut options = OpenOptions::new();
        options.create_new(true).write(true).read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(path).map_err(|_| {
            "Choose a new, writable backup filename. Existing files are never replaced."
        })?;
        let result = (|| {
            file.seek(SeekFrom::Start(payload())).map_err(|_| IO)?;
            let marker = format!("StackLab backup {}", uuid::Uuid::new_v4());
            let mut cmd = docker_cli(&self.socket);
            cmd.args(["commit", "--message", &marker, id]);
            let image = execute(cmd, false, DEADLINE)?;
            let hash = image.strip_prefix("sha256:").unwrap_or(&image);
            if !valid_id(hash) {
                return Err(
                    "The runtime did not return a snapshot ID. Review local images.".into(),
                );
            }
            let snapshot = format!("sha256:{hash}");
            let saved = self
                .verify()
                .and_then(|_| transfer(&self.socket, &file, Some(&snapshot)))
                .and_then(|_| seal(&mut file, hash));
            let cleaned = self
                .verify()
                .and_then(|_| super::run(&self.socket, &["image", "rm", "--no-prune", &snapshot]))
                .is_ok();
            saved?;
            Ok(format!(
                "Backup saved for {}.{}",
                row.name,
                if cleaned {
                    String::new()
                } else {
                    format!(" Review temporary image {}.", &hash[..12])
                }
            ))
        })();
        drop(file);
        if result.is_err() {
            let _ = std::fs::remove_file(path);
        }
        result
    }

    pub fn restore(&self, name: &str, path: &Path, job: &super::volume::Job) -> Result<String> {
        if !valid_name(name) {
            return Err("Enter a new container name.".into());
        }
        let mut file = File::open(path).map_err(|_| IO)?;
        let image = read_header(&mut file)?;
        self.verify()?;
        let size = file.metadata().map_err(|_| IO)?.len();
        job.total.store(size, std::sync::atomic::Ordering::Relaxed);
        job.stage.store(3, std::sync::atomic::Ordering::Relaxed);
        transfer_job(&self.socket, &file, None, job)?;
        self.verify()?;
        let id=super::run(&self.socket,&["create","--pull=never","--network=none","--name",name,&image])
            .map_err(|_|format!("Image loaded. Could not confirm creation of {name}. Check the name and refresh before retrying."))?;
        if !valid_id(&id) {
            return Err(UNCERTAIN.into());
        }
        Ok(format!(
            "Restored {name} as a stopped container. Review settings before starting."
        ))
    }
}

#[test]
fn archive_integrity() {
    let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let mut file = File::create_new(&path).unwrap();
    let id = "a".repeat(64);
    file.seek(SeekFrom::Start(payload())).unwrap();
    file.write_all(b"archive\0data").unwrap();
    seal(&mut file, &id).unwrap();
    assert_eq!(read_header(&mut file).unwrap(), format!("sha256:{id}"));
    file.write_all(b"X").unwrap();
    assert!(read_header(&mut file).is_err());
    file.set_len(5).unwrap();
    assert!(read_header(&mut file).is_err());
    drop(file);
    std::fs::remove_file(path).unwrap();
    assert!(!valid_name("--privileged"));
    assert!(valid_name("orders-copy"));
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires a disposable local Docker test and alpine:3.21"]
fn live_backup_round_trip() {
    use super::run;
    let docker = super::volume::tests::runtime();
    let unique = format!("sl-test-{}", uuid::Uuid::new_v4());
    let copy = format!("{unique}-copy");
    let path = std::env::temp_dir().join(format!("{unique}.slbackup"));
    let cli = |args: &[&str]| run(&docker.socket, args);
    let id = cli(&[
        "create",
        "--network=none",
        "--name",
        &unique,
        "--env",
        "STACKLAB_CHECK=passed",
        "alpine:3.21",
        "sh",
        "-c",
        "if [ -e /marker ]; then cat /marker; else echo $STACKLAB_CHECK >/marker; fi",
    ])
    .unwrap();
    let result = (|| -> Result<()> {
        cli(&["start", "-a", &id])?;
        docker.backup(&id, &path)?;
        if docker.backup(&id, &path).is_ok() {
            return Err("Existing backup overwritten".into());
        }
        let found = super::opened::peek(&path)?;
        assert!(found.kind == super::opened::Kind::Container && !found.locked);
        docker.restore(&copy, &path, &super::volume::Job::default())?;
        if cli(&["inspect", "--format", "{{.State.Running}}", &copy])? != "false" {
            return Err("Restore started a container".into());
        }
        if cli(&["start", "-a", &copy])? != "passed" {
            return Err("Missing writable layer or command".into());
        }
        Ok(())
    })();
    let _ = cli(&["rm", "-f", &copy]);
    let _ = cli(&["rm", "-f", &id]);
    if let Ok(mut file) = File::open(&path) {
        if let Ok(image) = read_header(&mut file) {
            let _ = cli(&["image", "rm", "--no-prune", &image]);
        }
        let _ = std::fs::remove_file(path);
    }
    result.unwrap();
}
