use super::{activate, Db};
use std::path::Path;
use uuid::Uuid;

pub(super) const SCHEMA: &[&str] = &[include_str!("../../../migrations/001_workspaces.sql")];

fn version(db: &Db) -> Result<usize, String> {
    db.run("PRAGMA user_version", &[])?
        .first()
        .and_then(|r| r.first())
        .and_then(|v| v.parse().ok())
        .ok_or_else(|| "Invalid workspace schema version.".into())
}
pub(super) fn validate(db: &Db, expected: usize) -> Result<(), String> {
    let selected = db.run(
        "SELECT w.id, w.name FROM selection s JOIN workspaces w ON w.id=s.workspace_id WHERE s.slot=1",
        &[],
    )?;
    if version(db)? != expected
        || selected.len() != 1
        || db.run("PRAGMA quick_check", &[])? != [["ok"]]
        || !db.run("PRAGMA foreign_key_check", &[])?.is_empty()
    {
        return Err("Workspace integrity check failed.".into());
    }
    db.run("SELECT workspace_id,scope,container FROM pins LIMIT 0", &[])?;
    Ok(())
}
fn backup(path: &Path, current: usize) -> Result<(), String> {
    let file = path.with_extension(format!("v{current}-{}.backup.sqlite3", Uuid::new_v4()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options
        .open(&file)
        .map_err(|_| "Cannot create workspace backup.")?;
    let result = (|| {
        // BEGIN IMMEDIATE already excludes other writers. A separate source
        // connection lets the online backup API read the last committed version.
        let dest = Db::open(&file)?;
        Db::open(path)?.backup_to(&dest)?;
        validate(&dest, current)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(file);
    }
    result
}
// All upgrades and postconditions run inside the caller's write transaction.
// Closing without COMMIT rolls back to the exact pre-upgrade state.
pub(super) fn upgrade(db: &Db, path: &Path, scripts: &[&'static str]) -> Result<(), String> {
    let current = version(db)?;
    if current > scripts.len() {
        return Err("Workspace database requires a newer StackLab version.".into());
    }
    if current == scripts.len() {
        return Ok(());
    }
    if current == 0 {
        if !db
            .run(
                "SELECT name FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' LIMIT 1",
                &[],
            )?
            .is_empty()
        {
            return Err("Unrecognized workspace database. No changes made.".into());
        }
    } else {
        backup(path, current)?;
    }
    for (index, script) in scripts.iter().enumerate().skip(current) {
        db.migration(script)?;
        if index == 0 {
            let id = Uuid::new_v4().to_string();
            db.run(
                "INSERT INTO workspaces(id,name) VALUES(?,'Development')",
                &[&id],
            )?;
            activate(db, &id)?;
        }
        validate(db, index + 1)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::adapters::sqlite::Sqlite;
    use crate::domain::workspace::Store;
    #[test]
    fn upgrade_backup_and_failed_migration_preserve_active_workspace() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("data.sqlite3");
        let initial = Sqlite::begin(&path).unwrap().finish().unwrap();
        let migrate = |script: &'static str| -> Result<(), String> {
            let db = Db::open(&path)?;
            db.run("PRAGMA foreign_keys=ON", &[])?;
            db.run("BEGIN IMMEDIATE", &[])?;
            upgrade(&db, &path, &[SCHEMA[0], script])?;
            db.run("COMMIT", &[])?;
            Ok(())
        };
        assert!(migrate("DELETE FROM selection; PRAGMA user_version=2;").is_err());
        assert_eq!(
            Sqlite::begin(&path).unwrap().finish().unwrap().active,
            initial.active
        );
        assert!(migrate("UPDATE workspaces SET name='changed'; INVALID SQL;").is_err());
        assert_eq!(
            Sqlite::begin(&path).unwrap().finish().unwrap().items[0].name,
            "Development"
        );
        migrate("UPDATE workspaces SET name='after; upgrade'; PRAGMA user_version=2;").unwrap();
        assert_eq!(version(&Db::open(&path).unwrap()).unwrap(), 2);
        let mut count = 0;
        for entry in std::fs::read_dir(&dir).unwrap() {
            let backup = entry.unwrap().path();
            if backup == path {
                continue;
            }
            let snapshot = Sqlite::begin(&backup).unwrap().finish().unwrap();
            assert_eq!(snapshot.active, initial.active);
            assert_eq!(snapshot.items[0].name, "Development");
            count += 1;
        }
        assert_eq!(count, 3);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
