//! Files chosen in the system file picker for form uploads. The page only gets an ID, a name and
//! a size. Locations stay in a private file, so saved requests still work after a restart.
use crate::domain::{Result, BUSY};
use serde::{Deserialize, Serialize};
use std::{
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};

/// The oldest choices are forgotten first.
const MOST: usize = 500;
const FILE: &str = "uploads.json";

#[derive(Clone, Deserialize, Serialize)]
struct Entry {
    id: String,
    path: PathBuf,
}
#[derive(Debug, Serialize)]
pub struct Picked {
    pub id: String,
    pub name: String,
    pub size: u64,
}

static LOCK: Mutex<()> = Mutex::new(());

fn read(folder: &Path) -> Vec<Entry> {
    std::fs::read(folder.join(FILE))
        .ok()
        .and_then(|data| serde_json::from_slice(&data).ok())
        .unwrap_or_default()
}

/// curl reads the location from a quoted option, so it has to be plain text.
fn usable(path: &Path) -> bool {
    path.is_absolute()
        && path.is_file()
        && path
            .to_str()
            .is_some_and(|text| !text.chars().any(char::is_control))
}

pub fn remember(folder: &Path, paths: Vec<PathBuf>) -> Result<Vec<Picked>> {
    let _guard = LOCK.lock().map_err(|_| BUSY)?;
    let mut entries = read(folder);
    let mut picked = Vec::new();
    for path in paths {
        if !usable(&path) {
            return Err("Choose an ordinary file with a plain name.".into());
        }
        let size = path
            .metadata()
            .map_err(|_| "Cannot read the chosen file.")?
            .len();
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("file")
            .to_owned();
        let id = match entries.iter().position(|entry| entry.path == path) {
            Some(i) => {
                let entry = entries.remove(i);
                let id = entry.id.clone();
                entries.push(entry);
                id
            }
            None => {
                let id = uuid::Uuid::new_v4().to_string();
                entries.push(Entry {
                    id: id.clone(),
                    path,
                });
                id
            }
        };
        picked.push(Picked { id, name, size });
    }
    let extra = entries.len().saturating_sub(MOST);
    entries.drain(..extra);
    const FAILED: &str = "Cannot remember the chosen files. Check free disk space.";
    let data = serde_json::to_vec(&entries).map_err(|_| FAILED)?;
    // A temporary file is private to the user, and replacing keeps the old list if this fails.
    let mut file = tempfile::NamedTempFile::new_in(folder).map_err(|_| FAILED)?;
    file.write_all(&data).map_err(|_| FAILED)?;
    file.persist(folder.join(FILE)).map_err(|_| FAILED)?;
    Ok(picked)
}

/// Turns the IDs of a request into locations. Only files the user picked have one.
pub fn locate(folder: &Path, files: &[(String, String)]) -> Result<Vec<(String, PathBuf)>> {
    let entries = {
        let _guard = LOCK.lock().map_err(|_| BUSY)?;
        read(folder)
    };
    files
        .iter()
        .map(|(field, id)| {
            entries
                .iter()
                .find(|entry| &entry.id == id && usable(&entry.path))
                .map(|entry| (field.clone(), entry.path.clone()))
                .ok_or_else(|| {
                    format!("Choose the file for {field} again. It was moved or deleted.")
                })
        })
        .collect()
}

#[test]
fn only_chosen_files_can_be_sent() {
    let dir = tempfile::tempdir().unwrap();
    // Windows does not allow quotes in file names.
    let name = if cfg!(windows) {
        "my photo, 1.png"
    } else {
        "my \"photo\", 1.png"
    };
    let photo = dir.path().join(name);
    std::fs::write(&photo, "pixels").unwrap();
    let first = remember(dir.path(), vec![photo.clone()]).unwrap();
    assert_eq!((first[0].name.as_str(), first[0].size), (name, 6));
    let again = remember(dir.path(), vec![photo.clone()]).unwrap();
    assert_eq!(first[0].id, again[0].id);
    let ask = |id: &str| locate(dir.path(), &[("photo".into(), id.into())]);
    assert_eq!(ask(&first[0].id).unwrap()[0].1, photo);
    for id in ["", "/etc/passwd", "6f9619ff-8b86-d011-b42d-00cf4fc964ff"] {
        assert!(ask(id).unwrap_err().contains("photo"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let mode = dir.path().join(FILE).metadata().unwrap().mode();
        assert_eq!(mode & 0o077, 0);
    }
    std::fs::remove_file(&photo).unwrap();
    assert!(ask(&first[0].id).is_err());
    assert!(remember(dir.path(), vec![dir.path().into()]).is_err());
    std::fs::write(dir.path().join(FILE), "damaged").unwrap();
    assert!(ask(&first[0].id).is_err());
}
