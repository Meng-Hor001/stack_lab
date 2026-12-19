use super::Sqlite;
use crate::domain::Result;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Action {
    List,
    Clear,
    Enable { enabled: bool },
    Append { entry: Entry },
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    method: String,
    origin: String,
    status: u16,
    start: u64,
    ms: u64,
    container: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub struct History {
    enabled: bool,
    entries: Vec<Entry>,
}

impl Sqlite {
    pub fn history(self, workspace: &str, action: Action) -> Result<History> {
        let db = &self.0;
        if db.run("SELECT workspace_id FROM selection WHERE slot=1", &[])? != [[workspace]] {
            return Err("Workspace changed. Reopen request history.".into());
        }
        db.run("CREATE TABLE IF NOT EXISTS request_history (workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE, document TEXT NOT NULL)",&[])?;
        let mut history: History = match db
            .run(
                "SELECT document FROM request_history WHERE workspace_id=?",
                &[workspace],
            )?
            .first()
        {
            Some(row) => serde_json::from_str(&row[0]).map_err(|_| "Unreadable history.")?,
            None => History {
                enabled: true,
                entries: vec![],
            },
        };
        match action {
            Action::List => return Ok(history),
            Action::Clear => history.entries.clear(),
            Action::Enable { enabled } => history.enabled = enabled,
            Action::Append { entry } => {
                if !history.enabled {
                    return Ok(history);
                }
                let url = url::Url::parse(&entry.origin).map_err(|_| "Invalid origin.")?;
                if !matches!(url.scheme(), "http" | "https")
                    || entry.origin.len() > 1024
                    || url.origin().ascii_serialization() != entry.origin
                    || !matches!(
                        entry.method.as_str(),
                        "GET" | "HEAD" | "OPTIONS" | "POST" | "PUT" | "DELETE" | "PATCH"
                    )
                    || !(100..=599).contains(&entry.status)
                    || entry
                        .container
                        .as_deref()
                        .is_some_and(|id| !crate::domain::valid_id(id))
                {
                    return Err("Invalid history entry.".into());
                }
                history.entries.insert(0, entry);
                history.entries.truncate(100);
            }
        }
        let data = serde_json::to_string(&history).map_err(|_| "Unable to save history.")?;
        db.run(
            "INSERT OR REPLACE INTO request_history VALUES(?,?)",
            &[workspace, &data],
        )?;
        db.run("COMMIT", &[])?;
        Ok(history)
    }
}

#[test]
fn history_is_bounded_scoped_and_rejects_urls_with_paths() {
    use crate::domain::workspace::Store;
    let path = std::env::temp_dir().join(format!("stacklab-{}.sqlite", uuid::Uuid::new_v4()));
    let open = || Sqlite::begin(&path).unwrap();
    let id = open().finish().unwrap().active;
    let append = |origin: &str, start| Action::Append {
        entry: Entry {
            origin: origin.into(),
            method: "GET".into(),
            status: 404,
            start,
            ms: 1,
            container: None,
        },
    };
    assert!(open()
        .history(&id, append("http://localhost/path?token=x", 1))
        .is_err());
    assert!(open().history("other", Action::List).is_err());
    for n in 0..101 {
        open().history(&id, append("http://localhost", n)).unwrap();
    }
    let rows = open().history(&id, Action::List).unwrap().entries;
    assert_eq!((rows.len(), rows[0].start, rows[99].start), (100, 100, 1));
    open()
        .history(&id, Action::Enable { enabled: false })
        .unwrap();
    open().history(&id, Action::Clear).unwrap();
    assert!(open()
        .history(&id, append("http://localhost", 102))
        .unwrap()
        .entries
        .is_empty());
    std::fs::remove_file(path).unwrap();
}
