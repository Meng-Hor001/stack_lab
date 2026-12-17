mod db;
use crate::domain::workspace::{Item, Snapshot, Store};
use db::Db;
use std::path::Path;
use uuid::Uuid;
fn items(db: &Db) -> Result<Vec<Item>, String> {
    Ok(db
        .run("SELECT id,name FROM workspaces ORDER BY rowid", &[])?
        .into_iter()
        .map(|r| Item {
            id: r[0].clone(),
            name: r[1].clone(),
        })
        .collect())
}
fn activate(db: &Db, id: &str) -> Result<(), String> {
    db.run(
        "INSERT OR REPLACE INTO selection(slot,workspace_id) VALUES(1,?)",
        &[id],
    )?;
    Ok(())
}
pub struct Sqlite(Db);
impl Sqlite {
    pub fn begin(path: &Path) -> Result<Self, String> {
        let db = Db::open(path)?;
        db.run("PRAGMA foreign_keys=ON", &[])?;
        // An early return closes the connection and rolls back the entire action.
        db.run("BEGIN IMMEDIATE", &[])?;
        match db.run("PRAGMA user_version", &[])?[0][0].as_str() {
            "0" => {
                for sql in include_str!("../../../migrations/001_workspaces.sql")
                    .split(';')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    db.run(sql, &[])?;
                }
                let id = Uuid::new_v4().to_string();
                db.run(
                    "INSERT INTO workspaces(id,name) VALUES(?,'Development')",
                    &[&id],
                )?;
                activate(&db, &id)?;
            }
            "1" => {}
            _ => return Err("Workspace database requires a newer StackLab version.".into()),
        }
        Ok(Self(db))
    }
}
impl Store for Sqlite {
    fn snapshot(&self) -> Result<Snapshot, String> {
        let active = self
            .0
            .run("SELECT workspace_id FROM selection WHERE slot=1", &[])?
            .first()
            .ok_or("Missing workspace selection.")?[0]
            .clone();
        let pins = self
            .0
            .run(
                "SELECT scope,container FROM pins WHERE workspace_id=?",
                &[&active],
            )?
            .into_iter()
            .map(|r| (r[0].clone(), r[1].clone()))
            .collect();
        Ok(Snapshot {
            items: items(&self.0)?,
            active,
            pins,
        })
    }
    fn create(&self, id: &str, name: &str) -> Result<(), String> {
        self.0
            .run("INSERT INTO workspaces(id,name) VALUES(?,?)", &[id, name])?;
        Ok(())
    }
    fn select(&self, id: &str) -> Result<(), String> {
        activate(&self.0, id)
    }
    fn rename(&self, id: &str, name: &str) -> Result<(), String> {
        self.0.run("UPDATE workspaces SET name=?,updated_at=strftime('%s','now'),revision=revision+1 WHERE id=?",&[name,id])?;
        Ok(())
    }
    fn delete(&self, id: &str) -> Result<(), String> {
        self.0.run("DELETE FROM workspaces WHERE id=?", &[id])?;
        Ok(())
    }
    fn pin(&self, id: &str, scope: &str, container: &str, enabled: bool) -> Result<(), String> {
        let sql = if enabled {
            "INSERT OR IGNORE INTO pins VALUES(?,?,?)"
        } else {
            "DELETE FROM pins WHERE workspace_id=? AND scope=? AND container=?"
        };
        self.0.run(sql, &[id, scope, container])?;
        Ok(())
    }
    fn finish(self) -> Result<Snapshot, String> {
        let result = self.snapshot()?;
        self.0.run("COMMIT", &[])?;
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{application::workspace::apply, domain::workspace::Action::*};
    #[test]
    fn restart_switch_rename_and_delete() {
        let path = std::env::temp_dir().join(format!("stacklab-{}.sqlite", Uuid::new_v4()));
        let run = |action| Sqlite::begin(&path).and_then(|db| apply(db, action));
        let first = run(List).unwrap().active;
        let id = run(Create {
            name: "  QA's team  ".into(),
        })
        .unwrap()
        .active;
        assert_eq!(run(List).unwrap().active, id);
        assert_eq!(run(List).unwrap().items[1].name, "QA's team");
        let pin = || Pin {
            id: id.clone(),
            scope: "docker-a".into(),
            container: "a".repeat(64),
            enabled: true,
        };
        run(pin()).unwrap();
        assert_eq!(run(pin()).unwrap().pins.len(), 1);
        assert!(run(Select { id: first.clone() }).unwrap().pins.is_empty());
        assert!(run(pin()).is_err());
        run(Rename {
            id: id.clone(),
            name: "សាកល្បង".into(),
        })
        .unwrap();
        assert_eq!(run(Select { id: id.clone() }).unwrap().pins.len(), 1);
        assert_eq!(run(List).unwrap().items[1].name, "សាកល្បង");
        assert_eq!(run(Delete { id }).unwrap().active, first);
        assert!(Db::open(&path)
            .unwrap()
            .run("SELECT * FROM pins", &[])
            .unwrap()
            .is_empty());
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn invalid_changes_leave_workspace_intact() {
        let path = std::env::temp_dir().join(format!("stacklab-{}.sqlite", Uuid::new_v4()));
        let run = |action| Sqlite::begin(&path).and_then(|db| apply(db, action));
        let id = run(List).unwrap().active;
        for name in ["  ", "development", " DEVELOPMENT ", &"x".repeat(65)] {
            assert!(run(Create { name: name.into() }).is_err());
        }
        assert!(run(Delete { id: id.clone() }).is_err());
        assert!(run(Select {
            id: "missing".into()
        })
        .is_err());
        let db = Sqlite::begin(&path).unwrap();
        db.rename(&id, "uncommitted").unwrap();
        drop(db);
        assert_eq!(run(List).unwrap().items[0].name, "Development");
        Db::open(&path)
            .unwrap()
            .run("PRAGMA user_version=2", &[])
            .unwrap();
        assert!(run(List).is_err());
        std::fs::remove_file(path).unwrap();
    }
}
