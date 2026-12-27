//! Builds an image from a folder the user picked. The page only knows the folder by an ID.
use super::{
    lines::follow,
    registry::{host_of, refused, signed, Accounts},
    volume::Job,
    Docker,
};
use crate::domain::{prompt::Prompt, resources::tag_ok, Result, CANCELLED};
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

#[derive(Default)]
pub struct Folder(Mutex<Option<(String, PathBuf)>>);

#[derive(Debug, Serialize)]
pub struct Chosen {
    id: String,
    name: String,
    files: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    folder: String,
    file: String,
    tag: String,
    /// Stage of a multi-stage Dockerfile, or empty.
    target: String,
    args: Vec<(String, String)>,
    fresh: bool,
}
impl Request {
    pub fn valid(&self) -> bool {
        let word = |s: &str, extra: &[u8]| {
            s.len() <= 128
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || extra.contains(&b))
        };
        tag_ok(&self.tag)
            && self.file.len() <= 1024
            && word(&self.target, b"_.-")
            && !self.target.starts_with('-')
            && self.args.len() <= 40
            && self.args.iter().all(|(name, value)| {
                !name.is_empty()
                    && word(name, b"_")
                    && value.len() <= 4096
                    && !value.contains(['\0', '\n', '\r'])
            })
    }
}

fn dockerfile(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower == "dockerfile"
        || lower == "containerfile"
        || lower.starts_with("dockerfile.") && !lower.ends_with(".dockerignore")
        || lower.ends_with(".dockerfile")
}

/// Dockerfiles in the folder and two levels below it, nearest first.
fn dockerfiles(folder: &Path) -> Vec<String> {
    let mut found = Vec::new();
    let mut level = vec![(folder.to_owned(), String::new())];
    let mut seen = 0;
    for _ in 0..3 {
        let mut next = Vec::new();
        for (dir, prefix) in level {
            let mut names = Vec::new();
            for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                seen += 1;
                if seen > 20000 {
                    return found;
                }
                let (Ok(kind), Some(name)) = (
                    entry.file_type(),
                    entry.file_name().to_str().map(String::from),
                ) else {
                    continue;
                };
                if name.chars().any(char::is_control) {
                    continue;
                }
                if kind.is_file() && dockerfile(&name) {
                    names.push(format!("{prefix}{name}"));
                } else if kind.is_dir() && !name.starts_with('.') && name != "node_modules" {
                    next.push((entry.path(), format!("{prefix}{name}/")));
                }
            }
            names.sort();
            found.extend(names);
        }
        next.sort();
        level = next;
    }
    found.truncate(50);
    found
}

/// Registries of the base images, so only their passwords are read.
fn bases(text: &str) -> Vec<String> {
    let mut hosts: Vec<_> = text
        .lines()
        .filter_map(|line| {
            let mut words = line.split_whitespace();
            words
                .next()
                .filter(|w| w.eq_ignore_ascii_case("from") || w.eq_ignore_ascii_case("copy"))
                .and_then(|first| {
                    if first.eq_ignore_ascii_case("from") {
                        words.find(|w| !w.starts_with("--"))
                    } else {
                        words.find_map(|w| w.strip_prefix("--from="))
                    }
                })
                .filter(|image| *image != "scratch" && !image.contains('$'))
                .map(host_of)
        })
        .collect();
    hosts.sort();
    hosts.dedup();
    hosts
}

impl Folder {
    pub fn choose(&self, path: PathBuf) -> Result<Chosen> {
        let path = path
            .canonicalize()
            .ok()
            .filter(|p| p.is_dir() && p.to_str().is_some() && p.parent().is_some())
            .ok_or("Choose a folder on this computer.")?;
        let files = dockerfiles(&path);
        if files.is_empty() {
            return Err("This folder has no Dockerfile. Choose the folder of your project.".into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        let name = path.display().to_string();
        *self.0.lock().map_err(|_| crate::domain::BUSY)? = Some((id.clone(), path));
        Ok(Chosen { id, name, files })
    }

    fn open(&self, request: &Request) -> Result<(PathBuf, PathBuf)> {
        let folder = self
            .0
            .lock()
            .map_err(|_| crate::domain::BUSY)?
            .as_ref()
            .filter(|(id, _)| *id == request.folder)
            .map(|(_, path)| path.clone())
            .ok_or("Choose the folder again.")?;
        // Only a file from the list is accepted, so the page cannot name another one.
        if !dockerfiles(&folder).contains(&request.file) {
            return Err("The Dockerfile is gone. Choose the folder again.".into());
        }
        let file = folder.join(&request.file);
        Ok((folder, file))
    }
}

impl Docker {
    pub fn build_image(
        &self,
        folder: &Folder,
        request: &Request,
        accounts: &Accounts,
        job: &Job,
        emit: &mut dyn FnMut(Vec<String>),
        confirm: impl FnOnce(Prompt) -> bool,
    ) -> Result<String> {
        if !request.valid() {
            return Err("Enter an image name such as my-app:1.0.".into());
        }
        let (context, file) = folder.open(request)?;
        let text = std::fs::read(&file).map_err(|_| "Cannot read the Dockerfile.")?;
        let inspect = || {
            super::run(
                &self.socket,
                &[
                    "image",
                    "inspect",
                    "--format",
                    "{{.Id}}",
                    "--",
                    &request.tag,
                ],
            )
            .ok()
            .filter(|id| crate::domain::valid_id(id.trim_start_matches("sha256:")))
        };
        let mut lines = vec!["Run the Dockerfile and create the image? Its commands can use the network and read the files in this folder. Build only projects you trust.".to_owned()];
        if inspect().is_some() {
            lines.push(format!(
                "{} already exists. The name moves to the new image.",
                request.tag
            ));
        }
        if !confirm(Prompt {
            title: "Build image".into(),
            lines,
            facts: vec![
                ("Image".into(), request.tag.clone()),
                ("Folder".into(), context.display().to_string()),
                ("Dockerfile".into(), request.file.clone()),
                (
                    "Engine".into(),
                    crate::domain::engine::Identity::place(self),
                ),
            ],
            action: "Build".into(),
            danger: false,
        }) {
            return Err(CANCELLED.into());
        }
        self.verify()?;
        let sign_in = accounts.sign_in(&bases(&String::from_utf8_lossy(&text)))?;
        let mut command = signed(&self.socket, sign_in.as_ref())?;
        let location = |path: &Path| -> Result<String> {
            let text = path.to_str().ok_or("Unsupported folder name.")?;
            #[cfg(windows)]
            {
                // Docker does not accept the \\?\ form that canonicalize returns.
                let text = text.strip_prefix(r"\\?\").unwrap_or(text);
                if self.socket == super::desktop::wsl::SOCKET {
                    return super::desktop::wsl::guest_path(text);
                }
                Ok(text.to_owned())
            }
            #[cfg(not(windows))]
            Ok(text.to_owned())
        };
        command.env("BUILDKIT_PROGRESS", "plain").args([
            "build",
            "--file",
            &location(&file)?,
            "--tag",
            &request.tag,
        ]);
        // Podman's Docker API implements classic builds, not the BuildKit session API.
        if self.engine.is_podman() {
            command.env("DOCKER_BUILDKIT", "0");
        }
        if !request.target.is_empty() {
            command.args(["--target", &request.target]);
        }
        for (name, value) in &request.args {
            command.args(["--build-arg", &format!("{name}={value}")]);
        }
        if request.fresh {
            command.arg("--no-cache");
        }
        command.args(["--", &location(&context)?]);
        let (done, tail) = follow(command, job, Duration::from_secs(3600), emit)?;
        if !done {
            return Err(if refused(&tail.join("\n")) {
                "A base image needs a sign-in, or its name is wrong. Check FROM in the Dockerfile and Images → Registries.".into()
            } else {
                "The build failed. The last lines of the output say why.".into()
            });
        }
        inspect().ok_or_else(|| {
            "The build ended, but the image could not be verified. Refresh Images.".into()
        })
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    pub fn request(folder: &str, file: &str, tag: &str) -> Request {
        Request {
            folder: folder.into(),
            file: file.into(),
            tag: tag.into(),
            target: String::new(),
            args: vec![],
            fresh: false,
        }
    }

    #[test]
    fn only_listed_dockerfiles_of_the_chosen_folder_are_built() {
        let dir = tempfile::tempdir().unwrap();
        let make = |path: &str| {
            let path = dir.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "FROM scratch").unwrap();
        };
        let state = Folder::default();
        assert!(state.choose(dir.path().into()).is_err());
        for path in [
            "api/Dockerfile",
            "Dockerfile.dev",
            "Dockerfile",
            "a/b/web.Dockerfile",
            "a/b/c/Dockerfile",
            "node_modules/x/Dockerfile",
            ".git/Dockerfile",
            "Dockerfile.dockerignore",
            "readme",
        ] {
            make(path);
        }
        let chosen = state.choose(dir.path().into()).unwrap();
        assert_eq!(
            chosen.files,
            [
                "Dockerfile",
                "Dockerfile.dev",
                "api/Dockerfile",
                "a/b/web.Dockerfile"
            ]
        );
        let open = |id: &str, file: &str| state.open(&request(id, file, "app:1"));
        assert!(open(&chosen.id, "api/Dockerfile").is_ok());
        for file in ["../Dockerfile", "/etc/passwd", "readme", "a/b/c/Dockerfile"] {
            assert!(open(&chosen.id, file).is_err(), "{file}");
        }
        assert!(open("other", "Dockerfile").is_err());
    }

    #[test]
    fn build_options_are_data() {
        let mut ask = request("x", "Dockerfile", "team/app:1.0");
        ask.args = vec![("VERSION".into(), "1 --privileged".into())];
        assert!(ask.valid());
        for tag in ["app", "--app:1", "app:", "a b:1", ""] {
            assert!(!request("x", "Dockerfile", tag).valid(), "{tag}");
        }
        for (name, value) in [("", "x"), ("A=B", "x"), ("--x", "y"), ("A", "x\ny")] {
            ask.args = vec![(name.into(), value.into())];
            assert!(!ask.valid());
        }
        assert_eq!(
            bases("FROM --platform=linux/amd64 ghcr.io/a/b AS x\nfrom scratch\nFROM $BASE\nCOPY --from=quay.io/t/i:1 /a /b\nFROM alpine"),
            ["docker.io", "ghcr.io", "quay.io"]
        );
    }
}
