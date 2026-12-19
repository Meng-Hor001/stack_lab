use super::{items, migrations, Db, Sqlite};
use crate::domain::{valid_id, workspace::Store, Result};
use std::path::Path;

fn backup_file(path: &Path, create: bool) -> Result<Db> {
    let copy = path.with_extension("manual.sqlite3");
    if !copy
        .try_exists()
        .map_err(|_| "Cannot check workspace backup.")?
    {
        if !create {
            return Err("No manual backup exists yet.".into());
        }
        Db::create_private(&copy).map_err(|_| "Cannot create workspace backup.")?;
    }
    let meta = copy.symlink_metadata().map_err(|_| "Backup unavailable.")?;
    if !meta.is_file() {
        return Err("Invalid backup file.".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.nlink() != 1 || meta.mode() & 0o077 != 0 {
            return Err("Backup must be a private file.".into());
        }
    }
    let db = Db::open_existing(&copy)?;
    db.run("PRAGMA foreign_keys=ON", &[])?;
    Ok(db)
}
impl Sqlite {
    // The live database is already under BEGIN IMMEDIATE. The online backup
    // uses another connection to copy the last committed snapshot atomically.
    pub fn backup(&self, path: &Path) -> Result<()> {
        migrations::validate(&self.0, migrations::SCHEMA.len())?;
        let dest = backup_file(path, true)?;
        Db::open_existing(path)?.backup_to(&dest)?;
        migrations::validate(&dest, migrations::SCHEMA.len())
    }
    pub fn recover_missing(&self, path: &Path) -> Result<usize> {
        let backup = backup_file(path, false)?;
        backup.run("PRAGMA query_only=ON", &[])?;
        backup.run("BEGIN", &[])?;
        migrations::validate(&backup, migrations::SCHEMA.len())?;
        let mut current = items(&self.0)?;
        let mut count = 0;
        for item in items(&backup)? {
            if current
                .iter()
                .any(|w| w.id == item.id || w.name.to_lowercase() == item.name.to_lowercase())
            {
                continue;
            }
            if uuid::Uuid::parse_str(&item.id).is_err()
                || item.name.trim().is_empty()
                || item.name.chars().count() > 64
                || item.name.chars().any(char::is_control)
            {
                return Err("Invalid workspace in backup.".into());
            }
            self.create(&item.id, &item.name)?;
            self.restore_library(&backup, &item.id)?;
            self.restore_identities(&backup, &item.id)?;
            for pin in backup.run(
                "SELECT scope,container FROM pins WHERE workspace_id=?",
                &[&item.id],
            )? {
                if pin[0].is_empty()
                    || pin[0].len() > 512
                    || pin[0].chars().any(char::is_control)
                    || !valid_id(&pin[1])
                {
                    return Err("Invalid reference in backup.".into());
                }
                self.pin(&item.id, &pin[0], &pin[1], true)?;
            }
            current.push(item);
            count += 1;
        }
        migrations::validate(&self.0, migrations::SCHEMA.len())?;
        Ok(count)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;
    #[test]
    fn manual_backup_only_restores_missing_records() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("workspaces.sqlite3");
        let saved = Uuid::new_v4().to_string();
        let db = Sqlite::begin(&path).unwrap();
        assert!(db.recover_missing(&path).is_err());
        db.create(&saved, "QA").unwrap();
        db.pin(&saved, "test", &"f".repeat(64), true).unwrap();
        let active = db.finish().unwrap().active;
        let db = Sqlite::begin(&path).unwrap();
        db.select(&saved).unwrap();
        db.finish().unwrap();
        let library = Some(r#"{"groups":[]}"#.to_string());
        Sqlite::begin(&path)
            .unwrap()
            .library(&saved, 0, library.clone())
            .unwrap();
        let db = Sqlite::begin(&path).unwrap();
        db.select(&active).unwrap();
        db.finish().unwrap();
        let db = Sqlite::begin(&path).unwrap();
        db.backup(&path).unwrap();
        db.rename(&active, "New name").unwrap();
        db.delete(&saved).unwrap();
        db.finish().unwrap();
        let db = Sqlite::begin(&path).unwrap();
        assert_eq!(db.recover_missing(&path).unwrap(), 1);
        assert_eq!(db.recover_missing(&path).unwrap(), 0);
        let snapshot = db.snapshot().unwrap();
        assert_eq!(snapshot.active, active);
        assert_eq!(snapshot.items[0].name, "New name");
        db.select(&saved).unwrap();
        assert_eq!(db.finish().unwrap().pins.len(), 1);
        assert_eq!(
            Sqlite::begin(&path)
                .unwrap()
                .library(&saved, 0, None)
                .unwrap()
                .1,
            library
        );
        std::fs::remove_dir_all(dir).unwrap();
    }
}
