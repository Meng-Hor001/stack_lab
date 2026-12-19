use super::{Db, Sqlite};
use crate::domain::Result;

const TABLE: &str = "CREATE TABLE IF NOT EXISTS api_library (
    workspace_id TEXT PRIMARY KEY NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, document TEXT NOT NULL)";

impl Sqlite {
    // An optional table keeps older workspace files and manual backups readable.
    pub fn library(
        self,
        workspace: &str,
        revision: u32,
        data: Option<String>,
    ) -> Result<(u32, Option<String>)> {
        let db = &self.0;
        if db.run("SELECT workspace_id FROM selection WHERE slot=1", &[])? != [[workspace]] {
            return Err("The active workspace changed. Reopen the API client.".into());
        }
        db.run(TABLE, &[])?;
        let found = db.run(
            "SELECT revision,document FROM api_library WHERE workspace_id=?",
            &[workspace],
        )?;
        let version = match found.first() {
            Some(row) => row[0]
                .parse::<u32>()
                .map_err(|_| "Invalid API library revision.")?,
            None => 0,
        };
        let result = if let Some(document) = data {
            crate::domain::library::validate_storage(&document)?;
            if version != revision {
                return Err("The API library changed. Reopen the API client before saving.".into());
            }
            let next = version
                .checked_add(1)
                .ok_or("Invalid API library revision.")?;
            db.run(
                "INSERT OR REPLACE INTO api_library VALUES(?,?,?)",
                &[workspace, &next.to_string(), &document],
            )?;
            (next, None)
        } else {
            (
                version,
                found.into_iter().next().map(|mut row| row.remove(1)),
            )
        };
        db.run("COMMIT", &[])?;
        Ok(result)
    }

    pub(super) fn restore_library(&self, backup: &Db, workspace: &str) -> Result<()> {
        if !backup
            .run(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='api_library'",
                &[],
            )?
            .is_empty()
        {
            self.0.run(TABLE, &[])?;
            for row in backup.run(
                "SELECT document FROM api_library WHERE workspace_id=?",
                &[workspace],
            )? {
                if row[0].len() > 4_194_304 {
                    return Err("API library in backup is too large.".into());
                }
                crate::domain::library::validate_storage(&row[0])?;
                self.0.run(
                    "INSERT INTO api_library VALUES(?,1,?)",
                    &[workspace, &row[0]],
                )?;
            }
        }
        Ok(())
    }
}

#[test]
fn libraries_are_scoped_and_stale_writes_fail() {
    use crate::domain::workspace::Store;
    let path = std::env::temp_dir().join(format!("stacklab-{}.sqlite", uuid::Uuid::new_v4()));
    let open = || Sqlite::begin(&path).unwrap();
    let id = open().finish().unwrap().active;
    let data = Some(r#"{"name":"QA's services"}"#.to_owned());
    assert_eq!(open().library(&id, 0, data.clone()).unwrap().0, 1);
    assert!(open().library(&id, 0, data.clone()).is_err());
    let unsafe_data = r#"{"requests":[{"url":"http://localhost/?token=synthetic-leak"}]}"#;
    assert!(open().library(&id, 1, Some(unsafe_data.into())).is_err());
    assert_eq!(open().library(&id, 0, None).unwrap(), (1, data));
    assert!(!std::fs::read(&path)
        .unwrap()
        .windows(b"synthetic-leak".len())
        .any(|w| w == b"synthetic-leak"));
    let db = open();
    db.create("other", "Other").unwrap();
    db.select("other").unwrap();
    db.finish().unwrap();
    assert!(open().library(&id, 0, None).is_err());
    assert_eq!(open().library("other", 0, None).unwrap(), (0, None));
    let db = open();
    db.delete(&id).unwrap();
    assert!(db
        .0
        .run("SELECT * FROM api_library", &[])
        .unwrap()
        .is_empty());
    db.finish().unwrap();
    std::fs::remove_file(path).unwrap();
}
