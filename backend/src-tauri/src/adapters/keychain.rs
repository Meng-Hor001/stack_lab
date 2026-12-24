use crate::domain::Result;
use portable_pty::CommandBuilder;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

pub fn directory() -> Result<PathBuf> {
    Ok(std::env::home_dir()
        .ok_or("Home directory unavailable.")?
        .join(".ssh"))
}

fn tool(name: &str) -> PathBuf {
    if cfg!(unix) {
        Path::new("/usr/bin").join(name)
    } else {
        PathBuf::from(format!("{name}.exe"))
    }
}

pub fn filename(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 180
        && !s.starts_with(['.', '-'])
        && !s.ends_with(".pub")
        && !matches!(
            s.to_ascii_lowercase().as_str(),
            "config"
                | "authorized_keys"
                | "authorized_keys2"
                | "known_hosts"
                | "environment"
                | "rc"
        )
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

fn regular(path: &Path, limit: u64) -> bool {
    path.symlink_metadata()
        .is_ok_and(|m| m.is_file() && m.len() <= limit)
}

fn fingerprints(path: &Path) -> Vec<String> {
    if !regular(path, 2_097_152) {
        return vec![];
    }
    super::quiet(&mut Command::new(tool("ssh-keygen")))
        .args(["-l", "-f"])
        .arg(path)
        .stdin(Stdio::null())
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .take(2000)
                .map(String::from)
                .collect()
        })
        .unwrap_or_default()
}

#[derive(Serialize)]
pub struct Key {
    name: String,
    public: String,
    fingerprint: String,
    loaded: bool,
}

fn pair(dir: &Path, name: &str) -> Option<Key> {
    if !filename(name) || !regular(&dir.join(name), 131072) {
        return None;
    }
    let path = dir.join(format!("{name}.pub"));
    if !regular(&path, 16384) {
        return None;
    }
    let content = fs::read_to_string(&path).ok()?;
    let mut fields = content.split_whitespace();
    let kind = fields.next()?;
    if !kind.starts_with("ssh-") && !kind.starts_with("ecdsa-") && !kind.starts_with("sk-") {
        return None;
    }
    let public = format!("{kind} {}", fields.next()?);
    let private = fs::read_to_string(dir.join(name)).ok()?;
    if private.starts_with("-----BEGIN OPENSSH PRIVATE KEY-----") {
        if embedded_public(&private).as_deref() != Some(public.as_str()) {
            return None;
        }
    } else if !private.starts_with("-----BEGIN RSA PRIVATE KEY-----")
        && !private.starts_with("-----BEGIN EC PRIVATE KEY-----")
    {
        return None;
    }
    let fingerprint = fingerprints(&path)
        .first()?
        .split_whitespace()
        .nth(1)?
        .to_owned();
    if !fingerprint.starts_with("SHA256:") {
        return None;
    }
    Some(Key {
        name: name.into(),
        public,
        fingerprint,
        loaded: false,
    })
}

pub fn identity_path(name: &str, fingerprint: &str) -> Result<PathBuf> {
    let dir = directory()?;
    if !pair(&dir, name).is_some_and(|k| k.fingerprint == fingerprint) {
        return Err("Key missing or public fingerprint changed. Check Keychain.".into());
    }
    Ok(dir.join(name))
}

#[derive(Serialize)]
pub struct Inventory {
    keys: Vec<Key>,
    agent: bool,
    known: Vec<String>,
}

pub fn inventory() -> Result<Inventory> {
    let dir = directory()?;
    let output = super::quiet(&mut Command::new(tool("ssh-add")))
        .arg("-l")
        .stdin(Stdio::null())
        .output()
        .ok();
    let agent = output
        .as_ref()
        .is_some_and(|o| matches!(o.status.code(), Some(0 | 1)));
    let list = output
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default();
    let mut keys = Vec::new();
    if dir.exists() {
        for entry in fs::read_dir(&dir)
            .map_err(|_| "Cannot list ~/.ssh.")?
            .flatten()
        {
            let file = entry.file_name();
            if let Some(mut k) = file
                .to_str()
                .and_then(|s| s.strip_suffix(".pub"))
                .and_then(|name| pair(&dir, name))
            {
                k.loaded = list.split_whitespace().any(|s| s == k.fingerprint);
                keys.push(k);
                if keys.len() >= 256 {
                    break;
                }
            }
        }
    }
    keys.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(Inventory {
        keys,
        agent,
        known: fingerprints(&dir.join("known_hosts")),
    })
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Task {
    Generate { name: String, algorithm: String },
    Load { name: String, fingerprint: String },
    Unload { name: String, fingerprint: String },
}
impl Task {
    pub fn valid(&self) -> bool {
        match self {
            Self::Generate { name, algorithm } => {
                filename(name) && matches!(algorithm.as_str(), "ed25519" | "rsa")
            }
            Self::Load { name, fingerprint } | Self::Unload { name, fingerprint } => {
                filename(name) && fingerprint.starts_with("SHA256:") && fingerprint.len() < 100
            }
        }
    }
    pub fn command(&self) -> Result<CommandBuilder> {
        self.command_in(&directory()?)
    }
    fn command_in(&self, dir: &Path) -> Result<CommandBuilder> {
        if !self.valid() {
            return Err("Invalid key operation.".into());
        }
        let mut cmd = match self {
            Self::Generate { name, algorithm } => {
                ensure_dir(dir)?;
                let path = dir.join(name);
                if path.symlink_metadata().is_ok()
                    || dir.join(format!("{name}.pub")).symlink_metadata().is_ok()
                {
                    return Err("Filename already in use. Choose another name.".into());
                }
                let mut cmd = CommandBuilder::new(tool("ssh-keygen"));
                cmd.args(["-t", algorithm, "-a", "64", "-C", name, "-f"]);
                cmd.arg(path);
                if algorithm == "rsa" {
                    cmd.args(["-b", "4096"]);
                }
                cmd
            }
            Self::Load { name, fingerprint } | Self::Unload { name, fingerprint } => {
                let path = identity_path(name, fingerprint)?;
                let mut cmd = CommandBuilder::new(tool("ssh-add"));
                if matches!(self, Self::Load { .. }) {
                    cmd.args(["-t", "3600"]);
                    cmd.arg(path);
                } else {
                    cmd.arg("-d");
                    cmd.arg(path.with_file_name(format!("{name}.pub")));
                }
                cmd
            }
        };
        cmd.env("SSH_ASKPASS_REQUIRE", "never");
        Ok(cmd)
    }
}

#[test]
fn key_names_cannot_escape_or_pass_flags() {
    for name in [
        "",
        "config",
        "authorized_keys",
        "-D",
        "../key",
        "id.pub",
        "a/b",
        "~",
        "a%h",
        "a\\b",
        ".",
    ] {
        assert!(!filename(name));
    }
    assert!(filename("stacklab_dev-2"));
}

// OpenSSH stores the public blob outside the encrypted part of a key file.
// Only export the public fields after ssh-keygen has accepted the public file.
fn embedded_public(data: &str) -> Option<String> {
    use base64::prelude::{Engine as _, BASE64_STANDARD};
    fn number(input: &mut &[u8]) -> Option<usize> {
        let (n, rest) = input.split_at_checked(4)?;
        *input = rest;
        Some(u32::from_be_bytes(n.try_into().ok()?) as usize)
    }
    fn field<'a>(input: &mut &'a [u8]) -> Option<&'a [u8]> {
        let len = number(input)?;
        let (field, rest) = input.split_at_checked(len)?;
        *input = rest;
        Some(field)
    }
    let encoded = data
        .trim()
        .strip_prefix("-----BEGIN OPENSSH PRIVATE KEY-----")?
        .strip_suffix("-----END OPENSSH PRIVATE KEY-----")?
        .split_ascii_whitespace()
        .collect::<String>();
    let raw = BASE64_STANDARD.decode(encoded).ok()?;
    let mut input = raw.strip_prefix(b"openssh-key-v1\0")?;
    for _ in 0..3 {
        field(&mut input)?;
    }
    if number(&mut input)? != 1 {
        return None;
    }
    let blob = field(&mut input)?;
    if field(&mut input)?.is_empty() || !input.is_empty() {
        return None;
    }
    let kind = std::str::from_utf8(field(&mut &blob[..])?).ok()?;
    if !matches!(
        kind,
        "ssh-ed25519"
            | "ssh-rsa"
            | "ecdsa-sha2-nistp256"
            | "ecdsa-sha2-nistp384"
            | "ecdsa-sha2-nistp521"
    ) {
        return None;
    }
    Some(format!("{kind} {}", BASE64_STANDARD.encode(blob)))
}

fn ensure_dir(dir: &Path) -> Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    if !dir.exists() {
        builder.create(dir).map_err(|_| "Cannot create ~/.ssh.")?;
    }
    Ok(())
}

pub fn import(source: &Path, dir: &Path) -> Result<String> {
    use std::io::Write;
    if !regular(source, 131072) {
        return Err("Select a regular OpenSSH private key file.".into());
    }
    let data = fs::read_to_string(source).map_err(|_| "Cannot read key file.")?;
    let public = embedded_public(&data)
        .ok_or("Select an OpenSSH private key in Ed25519, RSA or ECDSA format.")?;
    ensure_dir(dir)?;
    let name = format!("stacklab_{}", uuid::Uuid::new_v4().simple());
    let path = dir.join(&name);
    let pubfile = dir.join(format!("{name}.pub"));
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let write = |path: &Path, bytes: &[u8]| -> Result<()> {
        let mut f = options.open(path).map_err(|_| "Cannot create key file.")?;
        if f.write_all(bytes).is_err() {
            drop(f);
            let _ = fs::remove_file(path);
            return Err("Cannot write key file.".into());
        }
        Ok(())
    };
    write(&pubfile, format!("{public}\n").as_bytes())?;
    if fingerprints(&pubfile).is_empty() {
        let _ = fs::remove_file(pubfile);
        return Err("Invalid public key.".into());
    }
    if let Err(e) = write(&path, data.as_bytes()) {
        let _ = fs::remove_file(pubfile);
        return Err(e);
    }
    Ok(name)
}

#[cfg(unix)]
#[test]
fn encrypted_key_import_preserves_source_and_only_exposes_public_data() {
    use std::os::unix::fs::PermissionsExt;
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    ensure_dir(&dir).unwrap();
    let source = dir.join("original");
    let result = Command::new(tool("ssh-keygen"))
        .args(["-q", "-t", "ed25519", "-N", "fixture", "-f"])
        .arg(&source)
        .status()
        .unwrap();
    assert!(result.success());
    let name = import(&source, &dir).unwrap();
    assert_eq!(
        fs::metadata(dir.join(&name)).unwrap().permissions().mode() & 0o777,
        0o600
    );
    let key = pair(&dir, &name).unwrap();
    assert_eq!(key.public, pair(&dir, "original").unwrap().public);
    assert!(!serde_json::to_string(&key).unwrap().contains("PRIVATE"));
    assert!(import(&dir.join("original.pub"), &dir).is_err());
    fs::write(dir.join(format!("{name}.pub")), "invalid").unwrap();
    assert!(pair(&dir, &name).is_none());
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[test]
fn interactive_keygen_through_terminal() {
    use super::terminal::{size, Control, Terminals};
    use std::{sync::mpsc, time::Duration};
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let task = Task::Generate {
        name: "test_key".into(),
        algorithm: "ed25519".into(),
    };
    let mut cmd = task.command_in(&dir).unwrap();
    cmd.env("LC_ALL", "C");
    let pool = Terminals::default();
    let (tx, rx) = mpsc::channel();
    let id = pool
        .spawn(cmd, size(90, 24).unwrap(), move |chunk| {
            tx.send(chunk).is_ok()
        })
        .unwrap();
    let mut output = String::new();
    let mut prompts = 0;
    while let Some(chunk) = rx.recv_timeout(Duration::from_secs(10)).unwrap() {
        output.push_str(&String::from_utf8_lossy(&chunk));
        let _ = pool.control(&id, Control::Ack);
        if prompts < 2 && output.ends_with(": ") {
            pool.control(
                &id,
                Control::Input {
                    data: "fixture-passphrase\r".into(),
                },
            )
            .unwrap();
            prompts += 1;
        }
    }
    assert_eq!(prompts, 2);
    assert!(!output.contains("fixture-passphrase"));
    assert!(pair(&dir, "test_key").is_some());
    assert!(task.command_in(&dir).is_err());
    fs::remove_dir_all(dir).unwrap();
}
