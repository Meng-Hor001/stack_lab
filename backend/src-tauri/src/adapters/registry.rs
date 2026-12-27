//! Sign-ins for private image registries. Passwords stay in the system credential store. The page
//! can add and remove a sign-in but never read a password back.
use super::{docker_cli, execute_input, lines::follow, volume::Job, Docker};
use crate::domain::{prompt::Prompt, resources::reference_ok, Result, BUSY, CANCELLED};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    time::Duration,
};

const FILE: &str = "registries.json";
const HUB: &str = "docker.io";
const MOST: usize = 50;
const LOCKED: &str = "Cannot use the system credential store. Unlock it and try again.";
const STORAGE: &str = "Cannot save the registry list. Check free disk space.";
pub const REFUSED: &str = "The registry refused access. Check the image name, or sign in to the registry in Images → Registries.";
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    List,
    Save {
        host: String,
        user: String,
        password: String,
    },
    Remove {
        host: String,
    },
}
impl Action {
    pub fn valid(&self) -> bool {
        match self {
            Self::List => true,
            Self::Save {
                host,
                user,
                password,
            } => {
                clean_host(host).is_some()
                    && (1..=256).contains(&user.len())
                    && !user.contains(':')
                    && !user.chars().any(char::is_control)
                    // Access tokens of cloud registries can be several thousand characters.
                    && (1..=16384).contains(&password.len())
                    && !password.chars().any(char::is_control)
            }
            Self::Remove { host } => clean_host(host).is_some(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Entry {
    id: String,
    host: String,
    user: String,
}
#[derive(Debug, PartialEq, Serialize)]
pub struct Account {
    pub host: String,
    pub user: String,
}

/// The registry address without a scheme or path. Every name of Docker Hub becomes `docker.io`.
fn clean_host(raw: &str) -> Option<String> {
    let host = raw.trim().to_ascii_lowercase();
    let host = host.strip_prefix("https://").unwrap_or(&host);
    let host = host.trim_end_matches('/');
    if matches!(
        host,
        "docker.io"
            | "index.docker.io"
            | "registry-1.docker.io"
            | "hub.docker.com"
            | "index.docker.io/v1"
    ) {
        return Some(HUB.into());
    }
    let (name, port) = host
        .rsplit_once(':')
        .map_or((host, None), |(name, port)| (name, Some(port)));
    let fine = (1..=253).contains(&name.len())
        && name.split('.').all(|part| {
            !part.is_empty()
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        && port.is_none_or(|p| p.parse::<u16>().is_ok_and(|n| n > 0));
    // Docker reads a first part without a dot or port as a Docker Hub name.
    (fine && (name.contains('.') || port.is_some() || name == "localhost")).then(|| host.to_owned())
}

/// The registry that an image reference belongs to.
pub fn host_of(reference: &str) -> String {
    reference
        .split_once('/')
        .and_then(|(first, _)| clean_host(first))
        .unwrap_or_else(|| HUB.into())
}

trait Vault: Send + Sync {
    fn get(&self, id: &str) -> Result<String>;
    fn set(&self, id: &str, secret: &str) -> Result<()>;
    fn delete(&self, id: &str) -> Result<()>;
}
struct System;
impl System {
    fn entry(id: &str) -> Result<keyring::Entry> {
        keyring::Entry::new("StackLab registry", id).map_err(|_| LOCKED.into())
    }
}
impl Vault for System {
    fn get(&self, id: &str) -> Result<String> {
        Self::entry(id)?.get_password().map_err(|_| LOCKED.into())
    }
    fn set(&self, id: &str, secret: &str) -> Result<()> {
        Self::entry(id)?
            .set_password(secret)
            .map_err(|_| LOCKED.into())
    }
    fn delete(&self, id: &str) -> Result<()> {
        match Self::entry(id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(LOCKED.into()),
        }
    }
}

pub struct Accounts {
    folder: PathBuf,
    vault: Box<dyn Vault>,
}

/// A private Docker configuration that lasts as long as one command.
pub(super) struct SignIn(tempfile::TempDir);
impl SignIn {
    fn write(folder: &Path, accounts: &[(String, String, String)]) -> Result<Self> {
        let auths: serde_json::Map<_, _> = accounts
            .iter()
            .map(|(host, user, password)| {
                let key = if host == HUB {
                    "https://index.docker.io/v1/"
                } else {
                    host
                };
                let auth =
                    base64::engine::general_purpose::STANDARD.encode(format!("{user}:{password}"));
                (key.to_owned(), serde_json::json!({ "auth": auth }))
            })
            .collect();
        // On Unix only this user can open the folder and the file.
        let mut builder = tempfile::Builder::new();
        builder.prefix("sign-in-");
        #[cfg(unix)]
        builder.permissions(std::os::unix::fs::PermissionsExt::from_mode(0o700));
        let dir = builder.tempdir_in(folder).map_err(|_| STORAGE)?;
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        options
            .open(dir.path().join("config.json"))
            .and_then(|mut file| {
                file.write_all(serde_json::json!({ "auths": auths }).to_string().as_bytes())
            })
            .map_err(|_| STORAGE)?;
        Ok(Self(dir))
    }

    fn command(&self, socket: &str) -> Result<Command> {
        let mut command = docker_cli(socket);
        let path = self.0.path().to_str().ok_or(STORAGE)?;
        #[cfg(windows)]
        let guest;
        #[cfg(windows)]
        let path = if socket == super::desktop::wsl::SOCKET {
            guest = super::desktop::wsl::guest_path(path)?;
            guest.as_str()
        } else {
            path
        };
        command.args(["--config", path]);
        Ok(command)
    }
}

/// A Docker command that uses the sign-in when there is one.
pub(super) fn signed(socket: &str, sign_in: Option<&SignIn>) -> Result<Command> {
    sign_in.map_or_else(|| Ok(docker_cli(socket)), |s| s.command(socket))
}

/// Whether Docker's message says that the registry wants another account.
pub(super) fn refused(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    [
        "unauthorized",
        "authentication required",
        "access denied",
        "access to the resource is denied",
        "requested access to the resource",
        "no basic auth credentials",
        "may require 'docker login'",
        "invalid username/password",
        "incorrect username or password",
    ]
    .iter()
    .any(|text| lower.contains(text))
}

impl Accounts {
    pub fn new(folder: &Path) -> Self {
        Self {
            folder: folder.into(),
            vault: Box::new(System),
        }
    }

    /// Removes sign-in folders that a crash left behind. Call it before any command runs.
    pub fn tidy(folder: &Path) {
        for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
            if entry.file_name().to_string_lossy().starts_with("sign-in-")
                && entry.file_type().is_ok_and(|kind| kind.is_dir())
            {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }

    fn read(&self) -> Vec<Entry> {
        std::fs::read(self.folder.join(FILE))
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default()
    }

    fn write(&self, entries: &[Entry]) -> Result<()> {
        let data = serde_json::to_vec(entries).map_err(|_| STORAGE)?;
        let mut file = tempfile::NamedTempFile::new_in(&self.folder).map_err(|_| STORAGE)?;
        file.write_all(&data).map_err(|_| STORAGE)?;
        file.persist(self.folder.join(FILE)).map_err(|_| STORAGE)?;
        Ok(())
    }

    pub fn list(&self) -> Vec<Account> {
        let mut rows: Vec<_> = self
            .read()
            .into_iter()
            .map(|e| Account {
                host: e.host,
                user: e.user,
            })
            .collect();
        rows.sort_by(|a, b| a.host.cmp(&b.host));
        rows
    }

    pub fn user(&self, host: &str) -> Option<String> {
        self.read()
            .into_iter()
            .find(|e| e.host == host)
            .map(|e| e.user)
    }

    /// Reads only the passwords of these registries. Registries without a sign-in are skipped.
    pub(super) fn sign_in(&self, hosts: &[String]) -> Result<Option<SignIn>> {
        let accounts = self
            .read()
            .into_iter()
            .filter(|e| hosts.contains(&e.host))
            .map(|e| Ok((e.host, e.user, self.vault.get(&e.id)?)))
            .collect::<Result<Vec<_>>>()?;
        if accounts.is_empty() {
            return Ok(None);
        }
        SignIn::write(&self.folder, &accounts).map(Some)
    }

    /// Checks the password with the registry first, so a wrong one is never saved.
    pub fn save(&self, docker: &Docker, host: &str, user: &str, password: &str) -> Result<()> {
        let host = clean_host(host).ok_or("Enter a registry address such as ghcr.io.")?;
        let sign_in = SignIn::write(
            &self.folder,
            &[(host.clone(), user.into(), password.into())],
        )?;
        let mut command = sign_in.command(&docker.socket)?;
        command.args(["login", "--username", user, "--password-stdin"]);
        if host != HUB {
            command.args(["--", &host]);
        }
        execute_input(
            command,
            false,
            Duration::from_secs(40),
            Some(password.into()),
        )
        .map_err(|_| {
            format!("Could not sign in to {host}. Check the address, user name, access token and your connection.")
        })?;
        self.keep(&host, user, password)
    }

    fn keep(&self, host: &str, user: &str, password: &str) -> Result<()> {
        let _guard = LOCK.lock().map_err(|_| BUSY)?;
        let mut entries = self.read();
        let full = entries.len() >= MOST;
        let id = match entries.iter_mut().find(|e| e.host == host) {
            Some(entry) => {
                entry.user = user.into();
                entry.id.clone()
            }
            None if full => return Err("Remove a registry first.".into()),
            None => {
                let id = uuid::Uuid::new_v4().to_string();
                entries.push(Entry {
                    id: id.clone(),
                    host: host.into(),
                    user: user.into(),
                });
                id
            }
        };
        self.vault.set(&id, password)?;
        self.write(&entries)
    }

    pub fn remove(&self, host: &str) -> Result<()> {
        let _guard = LOCK.lock().map_err(|_| BUSY)?;
        let host = clean_host(host).ok_or("Choose a registry.")?;
        let mut entries = self.read();
        if let Some(at) = entries.iter().position(|e| e.host == host) {
            // The password goes first. A locked store keeps the entry, so it can be tried again.
            self.vault.delete(&entries[at].id)?;
            entries.remove(at);
            self.write(&entries)?;
        }
        Ok(())
    }
}

/// Why a tag cannot be uploaded, in words the user can act on.
fn unpushable(reference: &str, host: &str) -> Option<&'static str> {
    let name = reference
        .split_once('/')
        .map_or(reference, |(first, rest)| {
            if clean_host(first).is_some() {
                rest
            } else {
                reference
            }
        });
    if reference.starts_with("localhost/") {
        Some("This tag is only for this computer. Add a tag with your registry first, such as docker.io/yourname/app:1.0.")
    } else if host == HUB && (!name.contains('/') || name.starts_with("library/")) {
        Some("Docker Hub needs your user name in the tag. Add a tag such as docker.io/yourname/app:1.0 first.")
    } else {
        None
    }
}

impl Docker {
    /// Uploads one local tag. The image must still have that tag after the user confirms.
    pub fn push_image(
        &self,
        id: &str,
        reference: &str,
        accounts: &Accounts,
        job: &Job,
        emit: &mut dyn FnMut(Vec<String>),
        confirm: impl FnOnce(Prompt) -> bool,
    ) -> Result<()> {
        const CHANGED: &str = "The image or its tag changed. Refresh and try again.";
        if !reference_ok(reference) {
            return Err(CHANGED.into());
        }
        let host = host_of(reference);
        if let Some(reason) = unpushable(reference, &host) {
            return Err(reason.into());
        }
        let same = || {
            super::run(
                &self.socket,
                &["image", "inspect", "--format", "{{.Id}}", "--", reference],
            )
            .is_ok_and(|now| now.trim_start_matches("sha256:") == id.trim_start_matches("sha256:"))
        };
        if !same() {
            return Err(CHANGED.into());
        }
        let user = accounts.user(&host);
        if user.is_none() && host == HUB {
            return Err("Sign in to docker.io in Images → Registries first.".into());
        }
        if !confirm(Prompt {
            title: "Push image".into(),
            lines: vec![format!(
                "Push {reference} to {host}? Everyone who can read that repository can download the image and everything in it."
            )],
            facts: vec![
                ("Registry".into(), host.clone()),
                ("Account".into(), user.unwrap_or_else(|| "Not signed in".into())),
                ("From".into(), crate::domain::engine::Identity::place(self)),
            ],
            action: "Push".into(),
            danger: false,
        }) {
            return Err(CANCELLED.into());
        }
        self.verify()?;
        if !same() {
            return Err(CHANGED.into());
        }
        let sign_in = accounts.sign_in(&[host])?;
        let mut command = signed(&self.socket, sign_in.as_ref())?;
        command.args(["image", "push", "--", reference]);
        let (done, tail) = follow(command, job, Duration::from_secs(3600), emit)?;
        if done {
            Ok(())
        } else if refused(&tail.join("\n")) {
            Err(REFUSED.into())
        } else {
            Err("The upload failed. Check your connection and the registry address.".into())
        }
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use std::{collections::HashMap, sync::Arc};

    #[derive(Clone, Default)]
    struct Memory(Arc<Mutex<HashMap<String, String>>>);
    impl Vault for Memory {
        fn get(&self, id: &str) -> Result<String> {
            self.0
                .lock()
                .unwrap()
                .get(id)
                .cloned()
                .ok_or_else(|| LOCKED.into())
        }
        fn set(&self, id: &str, secret: &str) -> Result<()> {
            self.0.lock().unwrap().insert(id.into(), secret.into());
            Ok(())
        }
        fn delete(&self, id: &str) -> Result<()> {
            self.0.lock().unwrap().remove(id);
            Ok(())
        }
    }
    /// Accounts that never touch the credential store of this computer.
    pub fn accounts(folder: &Path) -> Accounts {
        Accounts {
            folder: folder.into(),
            vault: Box::new(Memory::default()),
        }
    }

    #[test]
    fn references_choose_their_registry() {
        for (reference, host) in [
            ("nginx", "docker.io"),
            ("team/app:1", "docker.io"),
            ("docker.io/library/nginx:alpine", "docker.io"),
            ("index.docker.io/team/app", "docker.io"),
            ("ghcr.io/team/app:1", "ghcr.io"),
            ("localhost:5000/app", "localhost:5000"),
            ("Registry.Example.com:8443/a/b", "registry.example.com:8443"),
        ] {
            assert_eq!(host_of(reference), host, "{reference}");
        }
        assert_eq!(clean_host("https://ghcr.io/").unwrap(), "ghcr.io");
        for bad in [
            "",
            "team",
            "-x.io",
            "a..b",
            "ghcr.io/team",
            "x.io:0",
            "x.io:99999",
            "http://x.io",
            "a b.io",
            "x@y.io",
        ] {
            assert!(clean_host(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn passwords_stay_in_the_store() {
        let dir = tempfile::tempdir().unwrap();
        let store = accounts(dir.path());
        assert!(store.sign_in(&["ghcr.io".into()]).unwrap().is_none());
        store.keep("ghcr.io", "ana", "first-DUMMY").unwrap();
        store.keep("ghcr.io", "bo", "token-DUMMY").unwrap();
        store.keep("docker.io", "cy", "other-DUMMY").unwrap();
        assert_eq!(store.list().len(), 2);
        assert_eq!(store.user("ghcr.io").as_deref(), Some("bo"));
        let saved = std::fs::read_to_string(dir.path().join(FILE)).unwrap();
        assert!(!saved.contains("DUMMY"));
        let sign_in = store.sign_in(&["ghcr.io".into()]).unwrap().unwrap();
        let path = sign_in.0.path().to_owned();
        let config: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path.join("config.json")).unwrap()).unwrap();
        assert_eq!(config["auths"].as_object().unwrap().len(), 1);
        assert_eq!(config["auths"]["ghcr.io"]["auth"], "Ym86dG9rZW4tRFVNTVk=");
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            for item in [path.clone(), path.join("config.json")] {
                assert_eq!(item.metadata().unwrap().mode() & 0o077, 0);
            }
        }
        drop(sign_in);
        assert!(!path.exists());
        std::fs::create_dir(&path).unwrap();
        Accounts::tidy(dir.path());
        assert!(!path.exists() && dir.path().join(FILE).exists());
        store.remove("ghcr.io").unwrap();
        assert!(store.sign_in(&["ghcr.io".into()]).unwrap().is_none());
        assert_eq!(store.list()[0].host, "docker.io");
    }

    #[test]
    fn local_and_official_tags_are_not_pushed() {
        for tag in [
            "nginx:alpine",
            "docker.io/library/nginx:1",
            "localhost/app:1",
        ] {
            assert!(unpushable(tag, &host_of(tag)).is_some(), "{tag}");
        }
        for tag in [
            "ana/app:1",
            "docker.io/ana/app:1",
            "ghcr.io/app:1",
            "localhost:5000/app:1",
        ] {
            assert!(unpushable(tag, &host_of(tag)).is_none(), "{tag}");
        }
        assert!(refused(
            "denied: requested access to the resource is denied"
        ));
        assert!(!refused("open /x: permission denied"));
    }
    /// Needs busybox:latest and a registry with the account ana / s3cret-DUMMY at STACKLAB_REGISTRY.
    #[test]
    #[ignore = "requires a disposable StackLab Engine socket and a private registry"]
    fn live_image_tools() {
        use super::super::{build, run};
        use crate::domain::{engine::Engine, resources::ResourceAction};
        let docker = Docker::connect(Engine::Native).unwrap();
        let host = std::env::var("STACKLAB_REGISTRY").unwrap();
        let dir = tempfile::tempdir().unwrap();
        let (store, job) = (accounts(dir.path()), Job::default());
        let tag = format!("{host}/team/app:1");

        let project = tempfile::tempdir().unwrap();
        let write =
            |name: &str, text: &str| std::fs::write(project.path().join(name), text).unwrap();
        write("Dockerfile", "FROM busybox\nARG NOTE=none\nCOPY hello.txt /hello.txt\nRUN echo \"note $NOTE\" | tee /note.txt\n");
        write("hello.txt", "hello");
        write(
            "Broken.Dockerfile",
            "FROM busybox\nRUN echo reason-shown; exit 3\n",
        );
        let folder = build::Folder::default();
        let chosen = folder.choose(project.path().into()).unwrap();
        let chosen = serde_json::to_value(chosen).unwrap();
        let ask = |file: &str| -> build::Request {
            serde_json::from_value(serde_json::json!({
                "folder": chosen["id"], "file": file, "tag": tag, "target": "",
                "args": [["NOTE", "from argument"]], "fresh": false,
            }))
            .unwrap()
        };
        let mut log = vec![];
        let id = docker
            .build_image(
                &folder,
                &ask("Dockerfile"),
                &store,
                &job,
                &mut |l| log.extend(l),
                |_| true,
            )
            .unwrap();
        assert!(
            log.iter().any(|l| l.contains("note from argument")),
            "{log:?}"
        );
        log.clear();
        let failed = docker.build_image(
            &folder,
            &ask("Broken.Dockerfile"),
            &store,
            &job,
            &mut |l| log.extend(l),
            |_| true,
        );
        assert!(failed.unwrap_err().contains("build failed"));
        assert!(log.iter().any(|l| l.contains("reason-shown")), "{log:?}");

        let push =
            |store: &Accounts| docker.push_image(&id, &tag, store, &job, &mut |_| {}, |_| true);
        let pull = |store: &Accounts| {
            docker.resource_action(
                &ResourceAction::PullImage {
                    reference: tag.clone(),
                },
                store,
                |_| true,
            )
        };
        assert_eq!(push(&store).unwrap_err(), REFUSED);
        assert!(store.save(&docker, &host, "ana", "wrong-DUMMY").is_err());
        assert!(store.list().is_empty());
        store.save(&docker, &host, "ana", "s3cret-DUMMY").unwrap();
        push(&store).unwrap();
        run(&docker.socket, &["image", "rm", &tag]).unwrap();
        let other = accounts(project.path());
        assert!(refused(&pull(&other).unwrap_err()) || pull(&other).unwrap_err() == REFUSED);
        pull(&store).unwrap();
        assert!(run(&docker.socket, &["image", "inspect", &tag]).is_ok());
        assert!(std::fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .all(|e| !e.file_name().to_string_lossy().starts_with("sign-in-")));
    }

    #[test]
    #[ignore = "requires a disposable StackLab Engine socket and busybox:latest"]
    fn live_file_copies() {
        use super::super::run;
        let docker = Docker::connect(crate::domain::engine::Engine::Native).unwrap();
        let start = |more: &[&str]| {
            let args = [&["run", "-d"], more, &["busybox", "sleep", "300"]].concat();
            run(&docker.socket, &args).unwrap()
        };
        let id = start(&[]);
        let exec = |id: &str, script: &str| {
            run(&docker.socket, &["exec", id, "sh", "-c", script]).unwrap()
        };
        exec(&id, "mkdir -p /data/sub; echo one > /data/a.txt; echo two > /data/sub/b.txt; ln -s /etc/passwd /data/link");
        let (dir, job) = (tempfile::tempdir().unwrap(), Job::default());
        let at = |name: &str| dir.path().join(name);
        let save = |path: &str, folder: bool, to: &str| {
            docker
                .save_files(&id, path, folder, &at(to), dir.path(), &job)
                .unwrap()
        };
        save("/data/a.txt", false, "a.txt");
        let text = save("/data", true, "data");
        assert!(text.contains('1'), "the link is reported: {text}");
        let read = |name: &str| std::fs::read_to_string(at(name)).unwrap();
        assert_eq!(
            (read("a.txt"), read("data/a.txt"), read("data/sub/b.txt")),
            ("one\n".into(), "one\n".into(), "two\n".into())
        );
        assert!(std::fs::symlink_metadata(at("data/link")).is_err());
        std::fs::write(at("a.txt"), "changed\n").unwrap();
        let add = |id: &str, path: &str, from: &str| {
            let mut asked = vec![];
            let sources = [at(from)];
            let done =
                docker.add_files(id, &docker.server, path, &sources, dir.path(), &job, |p| {
                    asked = p.lines;
                    true
                });
            (done, asked.join(" "))
        };
        let (done, asked) = add(&id, "/data", "a.txt");
        done.unwrap();
        assert!(asked.contains("will be replaced: a.txt"), "{asked}");
        add(&id, "/tmp", "data").0.unwrap();
        assert_eq!(
            exec(&id, "cat /data/a.txt /tmp/data/sub/b.txt").trim(),
            "changed\ntwo"
        );
        // A container that runs as another user must be able to use what was copied in.
        let user = start(&["--user", "1000:1000"]);
        add(&user, "/tmp", "a.txt").0.unwrap();
        assert_eq!(
            exec(&user, "echo more >> /tmp/a.txt; cat /tmp/a.txt").trim(),
            "changed\nmore"
        );
    }
}
