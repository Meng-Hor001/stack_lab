//! Saves an image to a file on this computer and loads images from one.
use super::{backup::transfer_job, run, volume::Job, Docker};
use crate::domain::{resources::reference_ok, valid_id, Result, CANCELLED};
use std::{fs::File, path::Path, sync::atomic::Ordering};

const IO: &str = "Cannot read or write the image file. Check permissions and free space.";

impl Docker {
    pub fn save_image(
        &self,
        id: &str,
        reference: Option<&str>,
        path: &Path,
        job: &Job,
    ) -> Result<String> {
        if !valid_id(id) || !reference.is_none_or(reference_ok) {
            return Err("Invalid image.".into());
        }
        if path.exists() {
            return Err("Choose a new file name. Existing files are never replaced.".into());
        }
        self.verify()?;
        // Saving by name keeps the tag in the file, so check that it still means this image.
        let whole = format!("sha256:{id}");
        let name = reference.unwrap_or(&whole);
        let found = run(
            &self.socket,
            &["image", "inspect", "--format", "{{.Id}}", "--", name],
        )?;
        if found.trim_start_matches("sha256:") != id {
            return Err("The image changed. Refresh before saving it.".into());
        }
        let part = tempfile::NamedTempFile::new_in(path.parent().ok_or(IO)?).map_err(|_| IO)?;
        transfer_job(&self.socket, part.as_file(), Some(name), job)?;
        self.verify()?;
        let size = part.as_file().metadata().map_err(|_| IO)?.len();
        if size == 0 {
            return Err("The engine returned an empty image file.".into());
        }
        part.as_file().sync_all().map_err(|_| IO)?;
        part.persist_noclobber(path).map_err(|_| IO)?;
        Ok(format!(
            "Saved {} ({} MB)",
            reference.unwrap_or("the image"),
            size.div_ceil(1_000_000)
        ))
    }

    /// Returns the names that the file added.
    pub fn load_image(
        &self,
        path: &Path,
        job: &Job,
        confirm: impl FnOnce(String) -> bool,
    ) -> Result<String> {
        let file = File::open(path).map_err(|_| IO)?;
        let about = file.metadata().map_err(|_| IO)?;
        if !about.is_file() || about.len() == 0 {
            return Err("Choose an image file made by StackLab or docker save.".into());
        }
        if !confirm(format!(
            "Load images from {} into {}? An image with the same name and tag is replaced. Only load files you trust.",
            path.display(),
            crate::domain::engine::Identity::place(self)
        )) {
            return Err(CANCELLED.into());
        }
        self.verify()?;
        let before = self.images()?;
        job.total.store(about.len(), Ordering::Relaxed);
        transfer_job(&self.socket, &file, None, job)?;
        self.verify()?;
        let added: Vec<_> = self
            .images()?
            .into_iter()
            .filter(|name| !before.contains(name))
            .collect();
        Ok(if added.is_empty() {
            "Loaded. The file added no new image names".into()
        } else {
            format!("Loaded {}", added.join(", "))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{engine::Engine, resources::ResourceAction};

    /// Uses only images and volumes that it creates, on the engine of `STACKLAB_TEST_ENGINE`.
    #[test]
    #[ignore = "requires a disposable container runtime with alpine:3.21"]
    fn live_files_tags_and_volume_browsing() -> Result<()> {
        let docker = Docker::connect(match std::env::var("STACKLAB_TEST_ENGINE").as_deref() {
            Ok("native") => Engine::Native,
            Ok("podman") => Engine::Podman,
            _ => return Err("Select a disposable test runtime.".into()),
        })?;
        let cli = |args: &[&str]| run(&docker.socket, args);
        let folder = tempfile::tempdir().unwrap();
        let accounts = crate::adapters::registry::tests::accounts(folder.path());
        let name = format!("localhost/sl-check-{}", uuid::Uuid::new_v4().simple());
        let (one, two) = (format!("{name}:one"), format!("{name}:two"));
        // Its own image, so that no other tag points to it.
        let container = cli(&["create", "--pull=never", "alpine:3.21", "true"])?;
        cli(&["commit", &container, &one])?;
        cli(&["rm", &container])?;
        cli(&["image", "tag", &one, &two])?;
        let full = cli(&["image", "inspect", "--format", "{{.Id}}", &one])?;
        let id = full.trim_start_matches("sha256:").to_owned();
        let action = |reference: &str| ResourceAction::UntagImage {
            id: full.clone(),
            reference: reference.into(),
        };
        assert_eq!(
            docker
                .resource_action(&action(&two), &accounts, |_| false)
                .unwrap_err(),
            CANCELLED
        );
        docker.resource_action(&action(&two), &accounts, |_| true)?;
        assert!(cli(&["image", "inspect", &two]).is_err());
        // The last tag stays, because removing it would delete the image.
        assert!(docker
            .resource_action(&action(&one), &accounts, |_| true)
            .is_err());

        let file = folder.path().join("image.tar");
        let cancelled = Job::default();
        cancelled.cancelled.store(true, Ordering::Relaxed);
        assert!(docker
            .save_image(&id, Some(&one), &file, &cancelled)
            .is_err());
        assert!(!file.exists());
        docker.save_image(&id, Some(&one), &file, &Job::default())?;
        assert!(docker
            .save_image(&id, Some(&one), &file, &Job::default())
            .is_err());
        cli(&["image", "rm", &one])?;
        assert_eq!(
            docker
                .load_image(&file, &Job::default(), |_| false)
                .unwrap_err(),
            CANCELLED
        );
        let loaded = docker.load_image(&file, &Job::default(), |_| true)?;
        assert!(loaded.contains(&one), "{loaded}");
        cli(&["image", "rm", &one])?;

        let volume = format!("sl-check-{}", uuid::Uuid::new_v4().simple());
        assert!(docker.volume_files(&volume, "list", "/").is_err());
        assert!(
            cli(&["volume", "inspect", &volume]).is_err(),
            "Browsing must not create a volume"
        );
        cli(&["volume", "create", &volume])?;
        let result = (|| -> Result<()> {
            cli(&[
                "run", "--rm", "--network=none", "-v", &format!("{volume}:/d"), "alpine:3.21", "sh", "-ec",
                "mkdir '/d/a b'; echo hello > '/d/a b/note.txt'; chown -R 70:70 /d; chmod 700 '/d/a b'; ln -s /etc/passwd /d/link",
            ])?;
            let list = docker.volume_files(&volume, "list", "/")?.to_string();
            assert!(list.contains("a b") && list.contains("link"), "{list}");
            let text = docker.volume_files(&volume, "preview", "/a b/note.txt")?;
            assert_eq!(text["text"], "hello\n");
            assert!(docker.volume_files(&volume, "preview", "/link").is_err());
            Ok(())
        })();
        cli(&["volume", "rm", &volume])?;
        result
    }
}
