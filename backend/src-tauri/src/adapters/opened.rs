//! Tells what a chosen backup file is before anything is restored. Only the start of the file is
//! read here. The restore itself checks all of it.
use super::{backup, volume};
use crate::domain::Result;
use serde::Serialize;
use std::{fs::File, io::Read, path::Path};

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Volume,
    Container,
}
#[derive(Debug, Serialize)]
pub struct Opened {
    pub kind: Kind,
    /// The file name without its folder.
    pub file: String,
    pub size: u64,
    pub locked: bool,
    /// The volume that was saved, and when. Unknown while the file is locked.
    pub source: Option<String>,
    pub saved: Option<u64>,
}

pub fn peek(path: &Path) -> Result<Opened> {
    const UNREADABLE: &str = "Cannot read this file. Check that it still exists.";
    let file = File::open(path).map_err(|_| UNREADABLE)?;
    let data = file.metadata().map_err(|_| UNREADABLE)?;
    let mut head = vec![];
    if data.is_file() {
        file.take(512)
            .read_to_end(&mut head)
            .map_err(|_| UNREADABLE)?;
    }
    let (kind, locked, label) = if backup::recognizes(&head) {
        (Kind::Container, false, None)
    } else if let Some((locked, label)) = volume::recognize(&head) {
        (Kind::Volume, locked, label)
    } else {
        return Err(
            "This is not a StackLab backup. Choose a file that ends in .slvolume or .slbackup."
                .into(),
        );
    };
    let (source, saved) = label.unzip();
    Ok(Opened {
        kind,
        file: path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
        size: data.len(),
        locked,
        source,
        saved,
    })
}

#[cfg(test)]
#[test]
fn a_file_is_recognized_by_its_content() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("orders-1.slvolume");
    let read = |bytes: &[u8]| {
        std::fs::write(&path, bytes).unwrap();
        peek(&path)
    };
    let mut plain = vec![7; 32];
    plain.extend(b"StackLab volume v1\n");
    plain.extend(1_700_000_000u64.to_le_bytes());
    plain.push(6);
    plain.extend(b"orders");
    let found = read(&plain).unwrap();
    assert_eq!(
        (found.kind, found.locked, found.file.as_str()),
        (Kind::Volume, false, "orders-1.slvolume")
    );
    assert_eq!(
        (found.source.as_deref(), found.saved, found.size),
        (Some("orders"), Some(1_700_000_000), plain.len() as u64)
    );
    // A cut or odd name is not a backup.
    assert!(read(&plain[..plain.len() - 1]).is_err());
    let end = plain.len() - 6;
    plain[end..].copy_from_slice(b"--all!");
    assert!(read(&plain).is_err());
    let locked = read(b"StackLab locked volume v1\nrest").unwrap();
    assert!(locked.locked && locked.source.is_none() && locked.saved.is_none());
    let container = read(b"StackLab backup v1\nrest").unwrap();
    assert!(container.kind == Kind::Container && !container.locked);
    assert!(read(b"").is_err() && read(b"PK zip").is_err());
    assert!(peek(dir.path()).is_err() && peek(&dir.path().join("gone")).is_err());
}
