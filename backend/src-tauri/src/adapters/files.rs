//! Copies files between this computer and a running container. The user picks every location on
//! this computer in a system dialog, so the page never names one.
use super::{run, tools::valid_path, volume::Job, Docker};
use crate::domain::{prompt::Prompt, valid_id, Result, CANCELLED};
use serde::Deserialize;
use std::{
    fs::{self, File},
    io::{self, Read, Seek},
    path::{Component, Path, PathBuf},
    time::SystemTime,
};

const IO: &str = "Cannot write the files. Check free disk space and folder permissions.";
const READ: &str = "Cannot read the chosen files. Check their permissions.";
const CHANGED: &str = "The container changed. Reload the file browser.";
const MOST: usize = 100_000;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    /// Copies a file or folder of the container to this computer.
    Save { path: String, folder: bool },
    /// Copies files, or one folder, of this computer into the folder `path`.
    Add { path: String, folder: bool },
}
impl Action {
    pub fn valid(&self) -> bool {
        match self {
            Self::Save { path, .. } => path != "/" && valid_path(path),
            Self::Add { path, .. } => valid_path(path),
        }
    }
}

/// The last part of a container path, changed where this system does not allow it.
pub fn local_name(path: &str) -> String {
    let name: String = path
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .chars()
        .map(|c| if r#"<>:"\|?*"#.contains(c) { '_' } else { c })
        .collect();
    if name.is_empty() {
        "file".into()
    } else {
        name
    }
}

/// The place of an archive entry below its top folder. None when it could leave that folder.
fn inside(path: &Path) -> Option<PathBuf> {
    let mut parts = path.components().filter(|c| *c != Component::CurDir);
    parts.next().filter(|c| matches!(c, Component::Normal(_)))?;
    let mut place = PathBuf::new();
    for part in parts {
        match part {
            Component::Normal(name)
                if !cfg!(windows)
                    || name.to_str().is_some_and(|n| {
                        !n.contains(['<', '>', ':', '"', '|', '?', '*']) && !n.ends_with(['.', ' '])
                    }) =>
            {
                place.push(name)
            }
            _ => return None,
        }
    }
    Some(place)
}

fn write_file(from: &mut impl Read, to: &Path, mode: u32) -> Result<()> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(to)
        .map_err(|_| IO)?;
    io::copy(from, &mut file).map_err(|_| IO)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // Keep it readable for the user, and never keep set-user-ID bits from a container.
        let _ = file.set_permissions(fs::Permissions::from_mode(mode & 0o755 | 0o600));
    }
    #[cfg(not(unix))]
    let _ = mode;
    Ok(())
}

/// Writes the single file in `archive` to `to`, replacing it only once all data is there.
fn unpack_file(archive: &File, to: &Path) -> Result<()> {
    let mut source = archive;
    source.rewind().map_err(|_| IO)?;
    let mut tar = tar::Archive::new(source);
    let mut entry = tar
        .entries()
        .ok()
        .and_then(|mut all| all.next())
        .and_then(|e| e.ok())
        .filter(|e| e.header().entry_type().is_file() || e.header().entry_type().is_gnu_sparse())
        .ok_or("Only ordinary files can be saved.")?;
    let mode = entry.header().mode().unwrap_or(0o644);
    let part = tempfile::Builder::new()
        .prefix(".stacklab-")
        .tempdir_in(to.parent().ok_or(IO)?)
        .map_err(|_| IO)?;
    let ready = part.path().join("file");
    write_file(&mut entry, &ready, mode)?;
    fs::rename(&ready, to).map_err(|_| IO.into())
}

/// Unpacks a folder into the new folder `to`. Returns how many links and devices were left out.
fn unpack_folder(archive: &File, to: &Path) -> Result<usize> {
    if to.symlink_metadata().is_ok() {
        return Err(format!(
            "{} already exists there. Choose another folder.",
            to.file_name().unwrap_or_default().to_string_lossy()
        ));
    }
    let mut source = archive;
    source.rewind().map_err(|_| IO)?;
    let part = tempfile::Builder::new()
        .prefix(".stacklab-")
        .tempdir_in(to.parent().ok_or(IO)?)
        .map_err(|_| IO)?;
    // This folder is new and links are never created in it, so nothing can lead out of it.
    let root = part.path().join("files");
    fs::create_dir(&root).map_err(|_| IO)?;
    let mut left = 0;
    for entry in tar::Archive::new(source).entries().map_err(|_| IO)? {
        let mut entry = entry.map_err(|_| IO)?;
        let place = entry.path().ok().and_then(|p| inside(&p));
        let kind = entry.header().entry_type();
        let Some(place) = place else {
            left += 1;
            continue;
        };
        let target = root.join(&place);
        if kind.is_dir() {
            fs::create_dir_all(&target).map_err(|_| IO)?;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|_| IO)?;
        }
        if kind.is_file() || kind.is_gnu_sparse() {
            let mode = entry.header().mode().unwrap_or(0o644);
            write_file(&mut entry, &target, mode)?;
        } else if let Some(original) = kind
            .is_hard_link()
            .then(|| entry.link_name().ok().flatten())
            .flatten()
            .and_then(|name| inside(&name))
            .map(|name| root.join(name))
            .filter(|file| file.is_file())
        {
            // Two names of one file become two files.
            fs::copy(original, &target).map_err(|_| IO)?;
        } else {
            left += 1;
        }
    }
    fs::rename(&root, to).map_err(|_| IO)?;
    Ok(left)
}

#[derive(Debug, Default)]
struct Load {
    items: Vec<(PathBuf, String, bool)>,
    names: Vec<String>,
    bytes: u64,
    files: usize,
    left: usize,
}
impl Load {
    fn read(sources: &[PathBuf]) -> Result<Self> {
        let mut load = Self::default();
        for source in sources {
            let name = Self::name(source).ok_or("Rename files with unusual names first.")?;
            load.names.push(name.clone());
            // The user picked this one, so a link stands for the file behind it.
            let kind = fs::metadata(source).map_err(|_| READ)?;
            load.add(source, name, &kind)?;
        }
        Ok(load)
    }
    fn name(path: &Path) -> Option<String> {
        path.file_name()?
            .to_str()
            .filter(|n| !n.chars().any(char::is_control))
            .map(String::from)
    }
    fn add(&mut self, path: &Path, place: String, kind: &fs::Metadata) -> Result<()> {
        if self.items.len() >= MOST {
            return Err("Choose a folder with fewer files.".into());
        }
        if kind.is_file() {
            self.bytes += kind.len();
            self.files += 1;
            self.items.push((path.into(), place, false));
        } else if kind.is_dir() {
            self.items.push((path.into(), place.clone(), true));
            for entry in fs::read_dir(path).map_err(|_| READ)? {
                let path = entry.map_err(|_| READ)?.path();
                let kind = path.symlink_metadata().map_err(|_| READ)?;
                match Self::name(&path) {
                    Some(name) => self.add(&path, format!("{place}/{name}"), &kind)?,
                    None => self.left += 1,
                }
            }
        } else {
            self.left += 1;
        }
        Ok(())
    }
    fn pack(&self, archive: &File, owner: (u64, u64), job: &Job) -> Result<()> {
        let mut tar = tar::Builder::new(archive);
        for (path, place, folder) in &self.items {
            job.check()?;
            let mut file = (!folder)
                .then(|| File::open(path))
                .transpose()
                .map_err(|_| READ)?;
            let info = match &file {
                Some(file) => file.metadata(),
                None => fs::metadata(path),
            }
            .map_err(|_| READ)?;
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(if *folder {
                tar::EntryType::Directory
            } else {
                tar::EntryType::Regular
            });
            #[cfg(unix)]
            let mode = std::os::unix::fs::PermissionsExt::mode(&info.permissions()) & 0o777;
            #[cfg(not(unix))]
            let mode = if *folder { 0o755 } else { 0o644 };
            header.set_mode(mode);
            header.set_uid(owner.0);
            header.set_gid(owner.1);
            header.set_mtime(
                info.modified()
                    .ok()
                    .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_secs()),
            );
            let size = if *folder { 0 } else { info.len() };
            header.set_size(size);
            match &mut file {
                Some(file) => {
                    tar.append_data(&mut header, place, file.by_ref().take(size))
                        .map_err(|_| IO)?;
                    if file.stream_position().ok() != Some(size) {
                        return Err("A file changed while it was copied. Try again.".into());
                    }
                }
                None => tar
                    .append_data(&mut header, place, io::empty())
                    .map_err(|_| IO)?,
            }
        }
        tar.finish().map_err(|_| IO.into())
    }
}

fn size(bytes: u64) -> String {
    match bytes {
        0..1024 => format!("{bytes} B"),
        1024..1_048_576 => format!("{:.1} KB", bytes as f64 / 1024.0),
        1_048_576..1_073_741_824 => format!("{:.1} MB", bytes as f64 / 1_048_576.0),
        _ => format!("{:.1} GB", bytes as f64 / 1_073_741_824.0),
    }
}

fn left_out(count: usize) -> String {
    match count {
        0 => String::new(),
        1 => ". 1 link or special file was left out".into(),
        n => format!(". {n} links or special files were left out"),
    }
}

impl Docker {
    fn started(&self, id: &str) -> Result<(String, Option<String>)> {
        if !valid_id(id) {
            return Err(CHANGED.into());
        }
        let row = self
            .inspect(&[id])?
            .pop()
            .filter(|r| r.id == id && r.state == "running")
            .ok_or("Select a running container and refresh.")?;
        Ok((row.name, Some(row.started)))
    }

    pub fn save_files(
        &self,
        id: &str,
        path: &str,
        folder: bool,
        to: &Path,
        scratch: &Path,
        job: &Job,
    ) -> Result<String> {
        let before = self.started(id)?;
        self.verify()?;
        let archive = tempfile::tempfile_in(scratch).map_err(|_| IO)?;
        self.stream(
            &["cp", "--", &format!("{id}:{path}"), "-"],
            &archive,
            true,
            job,
            "Cannot read this path. It may be gone, or free disk space may be low.",
        )?;
        if self.started(id)? != before {
            return Err(CHANGED.into());
        }
        let left = if folder {
            unpack_folder(&archive, to)?
        } else {
            unpack_file(&archive, to)?;
            0
        };
        Ok(format!(
            "Saved {}{}",
            to.file_name().unwrap_or_default().to_string_lossy(),
            left_out(left)
        ))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn add_files(
        &self,
        id: &str,
        server: &str,
        path: &str,
        sources: &[PathBuf],
        scratch: &Path,
        job: &Job,
        confirm: impl FnOnce(Prompt) -> bool,
    ) -> Result<String> {
        let before = self.started(id)?;
        let load = Load::read(sources)?;
        if load.items.is_empty() {
            return Err("Choose ordinary files or a folder.".into());
        }
        let present = self.tool(id, server, "list", path)?;
        let replaced: Vec<_> = load
            .names
            .iter()
            .filter(|name| {
                present["entries"]
                    .as_array()
                    .is_some_and(|all| all.iter().any(|e| e["name"] == name.as_str()))
            })
            .map(String::as_str)
            .collect();
        let what = match load.names.as_slice() {
            [one] => one.clone(),
            all => format!("{} files", all.len()),
        };
        let mut lines = vec![format!("Copy {what} into {}?", before.0)];
        if !replaced.is_empty() {
            let more = replaced.len().saturating_sub(5);
            let mut names = replaced[..replaced.len() - more].join(", ");
            if more > 0 {
                names.push_str(&format!(" and {more} more"));
            }
            lines.push(format!(
                "Already in the container and will be replaced: {names}."
            ));
        }
        if !confirm(Prompt {
            title: "Copy into container".into(),
            lines,
            facts: vec![
                ("Folder".into(), path.into()),
                (
                    "Files".into(),
                    format!("{} · {}", load.files, size(load.bytes)),
                ),
                (
                    "Engine".into(),
                    crate::domain::engine::Identity::place(self),
                ),
            ],
            action: "Copy".into(),
            danger: !replaced.is_empty(),
        }) {
            return Err(CANCELLED.into());
        }
        // An app without root must be able to use the files, so they belong to its user. For root
        // they take the owner of their new folder.
        let number = |args: &[&str]| -> Option<u64> {
            run(&self.socket, &[&["exec", id], args].concat())
                .ok()?
                .trim()
                .parse()
                .ok()
        };
        let user = number(&["id", "-u"]).filter(|user| *user > 0);
        let owner = if let Some(user) = user {
            (user, number(&["id", "-g"]).unwrap_or(user))
        } else {
            let of = |field| number(&["stat", "-c", field, "--", path]).unwrap_or(0);
            (of("%u"), of("%g"))
        };
        let archive = tempfile::tempfile_in(scratch).map_err(|_| IO)?;
        load.pack(&archive, owner, job)?;
        self.verify()?;
        if self.started(id)? != before {
            return Err(CHANGED.into());
        }
        self.stream(
            &["cp", "--", "-", &format!("{id}:{path}")],
            &archive,
            false,
            job,
            "Could not copy into this folder. It may be read-only or full.",
        )?;
        Ok(format!("Copied {what} to {path}{}", left_out(load.left)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn archive(entries: &[(&str, tar::EntryType, &str)]) -> File {
        let file = tempfile::tempfile().unwrap();
        let mut tar = tar::Builder::new(&file);
        for (name, kind, data) in entries {
            let mut header = tar::Header::new_gnu();
            // Written directly, because the builder refuses names that leave the folder.
            header.as_old_mut().name[..name.len()].copy_from_slice(name.as_bytes());
            header.set_entry_type(*kind);
            header.set_mode(0o4777);
            let linked = kind.is_hard_link() || kind.is_symlink();
            if linked {
                header.as_old_mut().linkname[..data.len()].copy_from_slice(data.as_bytes());
            }
            header.set_size(if linked { 0 } else { data.len() as u64 });
            header.set_cksum();
            tar.append(&header, if linked { &b""[..] } else { data.as_bytes() })
                .unwrap();
        }
        tar.finish().unwrap();
        drop(tar);
        file
    }

    #[test]
    fn an_archive_cannot_leave_the_chosen_folder() {
        use tar::EntryType as T;
        let dir = tempfile::tempdir().unwrap();
        let to = dir.path().join("logs");
        let source = archive(&[
            ("logs/", T::Directory, ""),
            ("logs/a.txt", T::Regular, "one"),
            ("logs/sub/b.txt", T::Regular, "two"),
            ("logs/same.txt", T::Link, "logs/a.txt"),
            ("logs/away", T::Symlink, "/etc"),
            ("logs/away/evil", T::Regular, "kept inside"),
            ("logs/../../evil", T::Regular, "x"),
            ("/abs/evil", T::Regular, "x"),
            ("logs/host", T::Link, "../../secret"),
            ("logs/pipe", T::Fifo, ""),
        ]);
        assert_eq!(unpack_folder(&source, &to).unwrap(), 5);
        assert_eq!(fs::read_to_string(to.join("same.txt")).unwrap(), "one");
        assert_eq!(fs::read_to_string(to.join("sub/b.txt")).unwrap(), "two");
        assert!(to.join("away").symlink_metadata().unwrap().is_dir());
        // Only the new folder is there. No other file and no leftover part.
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            assert_eq!(to.join("a.txt").metadata().unwrap().mode() & 0o7777, 0o755);
        }
        assert!(unpack_folder(&source, &to)
            .unwrap_err()
            .contains("already exists"));
    }

    #[test]
    fn one_file_replaces_its_target_only_when_complete() {
        use tar::EntryType as T;
        let dir = tempfile::tempdir().unwrap();
        let to = dir.path().join("a.txt");
        fs::write(&to, "old").unwrap();
        for bad in [archive(&[("a", T::Symlink, "/etc/passwd")]), archive(&[])] {
            assert!(unpack_file(&bad, &to).is_err());
            assert_eq!(fs::read_to_string(&to).unwrap(), "old");
        }
        unpack_file(&archive(&[("a", T::Regular, "new")]), &to).unwrap();
        assert_eq!(fs::read_to_string(&to).unwrap(), "new");
        assert_eq!(local_name("/var/log/a:b?.txt"), "a_b_.txt");
    }

    #[cfg(unix)]
    #[test]
    fn chosen_folders_are_packed_without_links() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("site");
        fs::create_dir_all(root.join("css")).unwrap();
        fs::write(root.join("index.html"), "hello").unwrap();
        fs::write(root.join("css/a.css"), "b{}").unwrap();
        std::os::unix::fs::symlink("/etc/passwd", root.join("secret")).unwrap();
        let load = Load::read(&[root]).unwrap();
        assert_eq!((load.files, load.bytes, load.left), (2, 8, 1));
        let file = tempfile::tempfile().unwrap();
        load.pack(&file, (101, 102), &Job::default()).unwrap();
        (&file).rewind().unwrap();
        let mut names: Vec<_> = tar::Archive::new(&file)
            .entries()
            .unwrap()
            .map(|e| {
                let e = e.unwrap();
                assert_eq!(e.header().uid().unwrap(), 101);
                e.path().unwrap().display().to_string()
            })
            .collect();
        names.sort();
        assert_eq!(
            names,
            ["site", "site/css", "site/css/a.css", "site/index.html"]
        );
    }
}
