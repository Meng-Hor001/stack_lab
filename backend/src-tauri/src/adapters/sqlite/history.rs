use super::Sqlite;
use crate::domain::Result;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Action {
    List,
    Events {
        container: String,
        engine: crate::domain::engine::Engine,
        events: Vec<Event>,
    },
    Clear,
    Enable {
        enabled: bool,
    },
    Append {
        entry: Entry,
    },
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
    #[serde(default)]
    timelines: Vec<Timeline>,
    #[serde(default)]
    workflows: Vec<Run>,
    enabled: bool,
    entries: Vec<Entry>,
}

#[derive(Serialize, Deserialize)]
struct Timeline {
    container: String,
    engine: crate::domain::engine::Engine,
    events: Vec<Event>,
}
#[derive(Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Event {
    time: u64,
    action: String,
}

#[derive(Serialize, Deserialize)]
struct Run {
    at: u64,
    container: String,
    engine: crate::domain::engine::Engine,
    report: crate::application::workflow::Report,
}

impl Sqlite {
    pub fn save_run(
        self,
        workspace: &str,
        container: &str,
        engine: crate::domain::engine::Engine,
        report: &crate::application::workflow::Report,
    ) -> Result<bool> {
        let run = Run {
            at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
            container: container.into(),
            engine,
            report: report.clone(),
        };
        self.update_history(workspace, Action::List, Some(run))
            .map(|h| h.enabled)
    }
}

impl Sqlite {
    pub fn history(self, workspace: &str, action: Action) -> Result<History> {
        self.update_history(workspace, action, None)
    }

    fn update_history(self, workspace: &str, action: Action, run: Option<Run>) -> Result<History> {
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
                workflows: vec![],
                timelines: vec![],
                entries: vec![],
            },
        };
        match action {
            Action::List => {
                if let Some(run) = run.filter(|_| history.enabled) {
                    history.workflows.insert(0, run);
                    history.workflows.truncate(50);
                } else {
                    return Ok(history);
                }
            }
            Action::Clear => {
                history.entries.clear();
                history.workflows.clear();
                history.timelines.clear();
            }
            Action::Events {
                engine,
                container,
                mut events,
            } => {
                if !history.enabled {
                    return Err("History is disabled.".into());
                }
                if !crate::domain::valid_id(&container)
                    || events.is_empty()
                    || events.len() > 100
                    || events.iter().any(|e| {
                        !(1..=8640000000000).contains(&e.time)
                            || !crate::adapters::controls::allowed_event(&e.action)
                    })
                {
                    return Err("Invalid lifecycle events.".into());
                }
                if let Some(i) = history
                    .timelines
                    .iter()
                    .position(|t| t.container == container && t.engine == engine)
                {
                    events.extend(history.timelines.remove(i).events);
                }
                events.sort_by(|a, b| b.time.cmp(&a.time).then(a.action.cmp(&b.action)));
                events.dedup();
                events.truncate(100);
                history.timelines.insert(
                    0,
                    Timeline {
                        container,
                        engine,
                        events,
                    },
                );
                history.timelines.truncate(20);
            }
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

#[test]
fn workflow_reports_follow_workspace_history_policy() {
    use crate::domain::{engine::Engine, workspace::Store};
    let path = std::env::temp_dir().join(format!("stacklab-{}.sqlite", uuid::Uuid::new_v4()));
    let open = || Sqlite::begin(&path).unwrap();
    let id = open().finish().unwrap().active;
    let report = serde_json::from_str(r#"{"passed":false,"started":false,"steps":[{"index":1,"expected":200,"actual":404,"ms":5,"passed":false}]}"#).unwrap();
    let save =
        |workspace: &str| open().save_run(workspace, &"a".repeat(64), Engine::Local, &report);
    assert!(save("other").is_err());
    for _ in 0..51 {
        assert!(save(&id).unwrap());
    }
    let history = open().history(&id, Action::List).unwrap();
    assert_eq!(history.workflows.len(), 50);
    assert!(!history.workflows[0].report.passed);
    open()
        .history(&id, Action::Enable { enabled: false })
        .unwrap();
    assert!(!save(&id).unwrap());
    open().history(&id, Action::Clear).unwrap();
    assert!(open()
        .history(&id, Action::List)
        .unwrap()
        .workflows
        .is_empty());
    std::fs::remove_file(path).unwrap();
}

#[test]
fn lifecycle_history_deduplicates_and_excludes_untrusted_fields() {
    use crate::domain::{engine::Engine, workspace::Store};
    let path = std::env::temp_dir().join(format!("stacklab-{}.sqlite", uuid::Uuid::new_v4()));
    let open = || Sqlite::begin(&path).unwrap();
    let id = open().finish().unwrap().active;
    let save = |action: &str| {
        open().history(
            &id,
            Action::Events {
                engine: Engine::Local,
                container: "b".repeat(64),
                events: vec![Event {
                    time: 42,
                    action: action.into(),
                }],
            },
        )
    };
    assert!(save("exec: secret").is_err());
    save("start").unwrap();
    assert_eq!(save("start").unwrap().timelines[0].events.len(), 1);
    open()
        .history(&id, Action::Enable { enabled: false })
        .unwrap();
    assert!(save("die").is_err());
    assert!(open()
        .history(&id, Action::Clear)
        .unwrap()
        .timelines
        .is_empty());
    std::fs::remove_file(path).unwrap();
}
