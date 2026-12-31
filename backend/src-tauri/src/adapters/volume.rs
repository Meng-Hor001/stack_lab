// A versioned header, digest over metadata + tar, then a restricted tar stream.
use super::{backup::valid_name, docker_cli, relay::Relay, run, Docker};
use crate::domain::{engine::Identity, valid_id, Result, CANCELLED};
use age::secrecy::SecretString;
pub use lock::Lock;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
    process::Stdio,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

mod lock;
#[cfg(test)]
pub(super) mod tests;

pub(super) const IMAGE: &str = "alpine:3.21";
const MAGIC: &[u8] = b"StackLab volume v1\n";
const BAD:&str="Invalid or unsupported volume archive. Only ordinary files and directories with safe UTF-8 paths are supported.";
const IO: &str = "Volume archive I/O failed. Check permissions and free disk space.";
const UNKNOWN: &str = "Cannot verify volume or attachments. Refresh the inventory.";
const OFFSET: u64 = 32;
#[derive(Default)]
pub struct Job {
    #[cfg(test)]
    limit_nested: bool,
    pub cancelled: AtomicBool,
    pub transferred: std::sync::atomic::AtomicU64,
    pub total: std::sync::atomic::AtomicU64,
    pub stage: std::sync::atomic::AtomicU16,
}
impl Job {
    pub(super) fn check(&self) -> Result<()> {
        if self.cancelled.load(Ordering::Relaxed) {
            Err(CANCELLED.into())
        } else {
            Ok(())
        }
    }
}
struct Report {
    source: String,
    files: u64,
    bytes: u64,
    start: u64,
}
fn begin(f: &mut File, name: &str) -> Result<()> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| IO)?
        .as_secs();
    f.write_all(&[0; 32])
        .and_then(|_| f.write_all(MAGIC))
        .and_then(|_| f.write_all(&now.to_le_bytes()))
        .and_then(|_| f.write_all(&[name.len() as u8]))
        .and_then(|_| f.write_all(name.as_bytes()))
        .map_err(|_| IO.into())
}
/// Reads the label at the start of a volume backup: whether it is locked, then its name and time.
pub(super) fn recognize(head: &[u8]) -> Option<(bool, Option<(String, u64)>)> {
    if head.starts_with(lock::MAGIC) {
        return Some((true, None));
    }
    let label = head.get(OFFSET as usize..)?.strip_prefix(MAGIC)?;
    let (time, rest) = label.split_first_chunk::<8>()?;
    let (length, rest) = rest.split_first()?;
    let name = std::str::from_utf8(rest.get(..*length as usize)?).ok()?;
    valid_name(name).then(|| (false, Some((name.into(), u64::from_le_bytes(*time)))))
}
fn copy_chunks(mut input: impl Read, mut output: impl Write, job: &Job) -> Result<()> {
    let mut buf = vec![0; 256 * 1024];
    loop {
        job.check()?;
        let n = input.read(&mut buf).map_err(|_| IO)?;
        if n == 0 {
            return Ok(());
        }
        output.write_all(&buf[..n]).map_err(|_| IO)?;
    }
}
fn validate(f: &mut File, seal: bool, job: &Job) -> Result<Report> {
    job.stage.store(2, Ordering::Relaxed);
    f.rewind().map_err(|_| IO)?;
    let mut expected = [0; 32];
    f.read_exact(&mut expected).map_err(|_| BAD)?;
    let mut hash = Sha256::new();
    copy_chunks(&mut *f, &mut hash, job)?;
    let digest: [u8; 32] = hash.finalize().into();
    if !seal && expected != digest {
        return Err(BAD.into());
    }
    f.seek(SeekFrom::Start(OFFSET)).map_err(|_| IO)?;
    let mut prefix = vec![0; MAGIC.len() + 9];
    f.read_exact(&mut prefix).map_err(|_| BAD)?;
    let meta = prefix.strip_prefix(MAGIC).ok_or(BAD)?;
    let mut name = vec![0; meta[8] as usize];
    f.read_exact(&mut name).map_err(|_| BAD)?;
    let source = String::from_utf8(name).map_err(|_| BAD)?;
    if !valid_name(&source) {
        return Err(BAD.into());
    }
    let start = f.stream_position().map_err(|_| IO)?;
    let mut report = Report {
        source,
        files: 0,
        bytes: 0,
        start,
    };
    let end = f.metadata().map_err(|_| IO)?.len();
    let mut root = false;
    loop {
        job.check()?;
        let mut h = tar::Header::new_ustar();
        f.read_exact(h.as_mut_bytes()).map_err(|_| BAD)?;
        if h.as_bytes() == &[0; 512] {
            let left = end - f.stream_position().map_err(|_| IO)?;
            if !root || left < 512 || left % 512 != 0 {
                return Err(BAD.into());
            }
            for _ in 0..left / 512 {
                job.check()?;
                f.read_exact(h.as_mut_bytes()).map_err(|_| BAD)?;
                if h.as_bytes() != &[0; 512] {
                    return Err(BAD.into());
                }
            }
            break;
        }
        let sum = h.cksum().map_err(|_| BAD)?;
        h.set_cksum();
        let dir = h.entry_type().is_dir();
        let size = h.entry_size().map_err(|_| BAD)?;
        if h.cksum().ok() != Some(sum)
            || !(dir || h.entry_type().is_file())
            || (dir && size != 0)
            || h.link_name_bytes().is_some()
        {
            return Err(BAD.into());
        }
        let raw = h.as_gnu().ok_or(BAD)?;
        if h.as_bytes()[345..].iter().any(|b| *b != 0)
            || raw.size[11] != 0
            || raw.size[..11].iter().any(|b| !matches!(b, 48..=55))
        {
            return Err(BAD.into());
        }
        let path = h.path_bytes();
        let path = std::str::from_utf8(&path).map_err(|_| BAD)?;
        let path = path.strip_suffix('/').unwrap_or(path);
        if !root {
            if path != "." || !dir {
                return Err(BAD.into());
            }
            root = true;
        } else {
            let relative = path.strip_prefix("./").unwrap_or(path);
            if relative.contains('\\') || relative.split('/').any(|p| matches!(p, "" | "." | ".."))
            {
                return Err(BAD.into());
            }
        }
        if !dir {
            report.files += 1;
            report.bytes = report.bytes.checked_add(size).ok_or(BAD)?;
        }
        if size > end {
            return Err(BAD.into());
        }
        f.seek(SeekFrom::Current((size.div_ceil(512) * 512) as i64))
            .map_err(|_| BAD)?;
    }
    if seal {
        f.rewind()
            .and_then(|_| f.write_all(&digest))
            .and_then(|_| f.sync_all())
            .map_err(|_| IO)?;
    }
    Ok(report)
}

fn eligible(v: &Value, name: &str, created: Option<&str>) -> Result<()> {
    if !valid_name(name)
        || valid_id(name)
        || v["Name"] != name
        || v["Driver"] != "local"
        || v["Scope"] != "local"
        || !matches!(v.get("Options"), Some(Value::Null))
            && !v["Options"].as_object().is_some_and(|o| o.is_empty())
        || v["Labels"].get("com.docker.volume.anonymous").is_some()
        || v["Anonymous"] == true
        || created.is_some_and(|s| s.is_empty() || v["CreatedAt"] != s)
    {
        return Err("Choose an unchanged local named volume without driver options.".into());
    }
    Ok(())
}
impl Docker {
    pub(super) fn volume_info(&self, name: &str, created: Option<&str>) -> Result<Value> {
        self.verify()?;
        let json = run(
            &self.socket,
            &["volume", "inspect", "--format", "{{json .}}", name],
        )?;
        let v: Value = serde_json::from_str(&json).map_err(|_| UNKNOWN)?;
        eligible(&v, name, created)?;
        Ok(v)
    }
    fn volume_transfer(
        &self,
        name: &str,
        identity: &Value,
        file: &File,
        save: bool,
        job: &Job,
    ) -> Result<()> {
        job.stage.store(3, Ordering::Relaxed);
        job.check()?;
        let mount = format!(
            "type=volume,src={name},dst=/data,volume-nocopy{}",
            if save { ",readonly" } else { "" }
        );
        let args = vec![
            "create",
            "--pull=never",
            "--network=none",
            "--read-only",
            "--stop-signal=SIGKILL",
            "--mount",
            &mount,
            "--entrypoint",
            "/bin/sleep",
            IMAGE,
            "3700",
        ];
        // Bound only the disposable test subdirectory. Never fill the host disk.
        #[cfg(test)]
        let args = {
            let mut options = args;
            if !save && job.limit_nested {
                options.insert(1, "--tmpfs=/data/nested:rw,size=1048576");
            }
            options
        };
        let id = run(&self.socket, &args).map_err(|_| {
            "Cannot create the offline helper. Ensure alpine:3.21 is available on the selected engine."
        })?;
        if !valid_id(&id) {
            return Err(UNKNOWN.into());
        }
        let result =
            (|| {
                self.check_volume_idle(name)?;
                let current = self.volume_info(name, None)?;
                for key in ["CreatedAt", "Labels", "Mountpoint"] {
                    if current[key] != identity[key] {
                        return Err(UNKNOWN.into());
                    }
                }
                job.check()?;
                let mut cmd = docker_cli(&self.socket);
                run(&self.socket, &["start", &id])?;
                if save {
                    cmd.args(["exec", &id, "/bin/tar", "-cf", "-", "-C", "/data", "."]);
                } else {
                    cmd.args(["exec", "-i", &id, "/bin/tar", "-xpf", "-", "-C", "/data"]);
                }
                let mut cursor = file;
                let offset = cursor.stream_position().map_err(|_| IO)?;
                if !save {
                    job.total.store(
                        file.metadata()
                            .map_err(|_| IO)?
                            .len()
                            .saturating_sub(offset),
                        Ordering::Relaxed,
                    );
                }
                let archive = file.try_clone().map_err(|_| IO)?;
                let mut relay = Relay::attach(&mut cmd, &self.socket, archive, save);
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    cmd.creation_flags(0x08000000);
                }
                let mut child = cmd.stderr(Stdio::null()).spawn().map_err(|_| IO)?;
                relay.start(&mut child);
                let start = Instant::now();
                loop {
                    match child.try_wait() {
                        Ok(Some(s)) if s.success() => {
                            relay.finish()?;
                            return job.check();
                        }
                        Ok(None)
                            if start.elapsed() < Duration::from_secs(3600)
                                && job.check().is_ok() =>
                        {
                            if let Ok(position) = cursor.stream_position() {
                                job.transferred
                                    .store(position.saturating_sub(offset), Ordering::Relaxed);
                            }
                            std::thread::sleep(Duration::from_millis(50))
                        }
                        _ => {
                            let _ = child.kill();
                            let _ = child.wait();
                            job.check()?;
                            #[cfg(test)]
                            if job.limit_nested {
                                // Confirm this was a full filesystem, not an unrelated CLI failure.
                                run(&self.socket, &["exec",&id,"sh","-ec",
                                r#"test "$(df -Pk /data/nested | awk 'END {print $4}')" = 0"#])
                                .map_err(|_|"The limited test mount did not fill")?;
                            }
                            return Err(
                                "Volume transfer failed. Check space, paths and file permissions."
                                    .into(),
                            );
                        }
                    }
                }
            })();
        let cleanup = self
            .verify()
            .and_then(|_| run(&self.socket, &["rm", "-f", &id]));
        if cleanup.is_err() {
            return Err(format!("Check temporary helper {id} before proceeding."));
        }
        result
    }
    pub fn save_volume(&self, name: &str, created: &str, path: &Path, job: &Job) -> Result<String> {
        self.save_volume_locked(name, created, path, job, None)
    }
    /// Encrypts the file when there is a lock. The plain copy never gets a name on disk.
    pub fn save_volume_locked(
        &self,
        name: &str,
        created: &str,
        path: &Path,
        job: &Job,
        lock: Option<&Lock>,
    ) -> Result<String> {
        if !valid_name(name) || path.exists() {
            return Err("Choose a named volume and a new archive filename.".into());
        }
        let identity = self.volume_info(name, Some(created))?;
        self.check_volume_idle(name)?;
        let folder = path.parent().ok_or(IO)?;
        let mut tmp = tempfile::NamedTempFile::new_in(folder).map_err(|_| IO)?;
        let mut plain = match lock {
            Some(_) => tempfile::tempfile_in(folder),
            None => tmp.as_file().try_clone(),
        }
        .map_err(|_| IO)?;
        begin(&mut plain, name)?;
        self.volume_transfer(name, &identity, &plain, true, job)?;
        let report = validate(&mut plain, true, job)?;
        if let Some(lock) = lock {
            lock.seal(&mut plain, tmp.as_file_mut(), job)?;
        }
        job.check()?;
        tmp.persist_noclobber(path)
            .map_err(|_| "Cannot save. Check space and choose an unused filename.")?;
        Ok(format!(
            "Saved {name} · {} files · {} bytes.",
            report.files, report.bytes
        ))
    }
    pub fn load_volume(
        &self,
        name: &str,
        path: &Path,
        job: &Job,
        confirm: impl FnOnce(String) -> bool,
    ) -> Result<String> {
        self.load_volume_locked(name, path, job, None, confirm)
    }
    pub fn load_volume_locked(
        &self,
        name: &str,
        path: &Path,
        job: &Job,
        password: Option<SecretString>,
        confirm: impl FnOnce(String) -> bool,
    ) -> Result<String> {
        if !valid_name(name) || valid_id(name) || !path.is_file() {
            return Err(BAD.into());
        }
        // Never pass a mutable user-selected file to the extractor after checking it.
        job.stage.store(1, Ordering::Relaxed);
        let mut tmp = tempfile::tempfile().map_err(|_| IO)?;
        lock::open(File::open(path).map_err(|_| IO)?, &mut tmp, password, job)?;
        let r = validate(&mut tmp, false, job)?;
        tmp.seek(SeekFrom::Start(r.start)).map_err(|_| IO)?;
        self.verify()?;
        if run(&self.socket, &["volume", "ls", "-q"])?
            .lines()
            .any(|v| v == name)
        {
            return Err("Destination already exists. Choose an unused name.".into());
        }
        job.stage.store(4, Ordering::Relaxed);
        job.check()?;
        if !confirm(format!(
            "Restore {} into new volume {name} on {}? {} files, {} bytes. Only restore trusted archives. Ownership and permissions depend on runtime support.",
            r.source, self.place(), r.files, r.bytes
        )) { return Err(CANCELLED.into()); }
        self.verify()?;
        job.check()?;
        // Docker volume create can silently return an existing volume. Require our unique label.
        let token = uuid::Uuid::new_v4().to_string();
        let result = (|| -> Result<()> {
            run(
                &self.socket,
                &[
                    "volume",
                    "create",
                    "--driver",
                    "local",
                    "--label",
                    &format!("stacklab.restore={token}"),
                    name,
                ],
            )?;
            let v = self.volume_info(name, None)?;
            if v["Labels"]["stacklab.restore"] != token {
                return Err("Destination was not reserved. No files copied.".into());
            }
            self.volume_transfer(name, &v, &tmp, false, job)
        })();
        result.map_err(|e| format!("{e} Inspect {name} before use. It may be incomplete."))?;
        Ok(format!(
            "Restored {name} · {} files · {} bytes.",
            r.files, r.bytes
        ))
    }
}

pub(super) fn verify_archive(path: &Path) -> Result<()> {
    validate(
        &mut File::open(path).map_err(|_| IO)?,
        false,
        &Job::default(),
    )
    .map(|_| ())
}
