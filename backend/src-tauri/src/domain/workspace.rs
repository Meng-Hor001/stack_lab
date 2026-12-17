use serde::{Deserialize, Serialize};
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Action {
    Backup,
    Restore,
    List,
    Create {
        name: String,
    },
    Rename {
        id: String,
        name: String,
    },
    Select {
        id: String,
    },
    Delete {
        id: String,
    },
    Pin {
        id: String,
        scope: String,
        container: String,
        enabled: bool,
    },
}
#[derive(Serialize)]
pub struct Snapshot {
    pub items: Vec<Item>,
    pub active: String,
    pub pins: Vec<(String, String)>,
}
#[derive(Serialize)]
pub struct Item {
    pub id: String,
    pub name: String,
}

// Dropping an unfinished transaction must roll back changes.
pub trait Store {
    fn snapshot(&self) -> Result<Snapshot, String>;
    fn create(&self, id: &str, name: &str) -> Result<(), String>;
    fn rename(&self, id: &str, name: &str) -> Result<(), String>;
    fn select(&self, id: &str) -> Result<(), String>;
    fn delete(&self, id: &str) -> Result<(), String>;
    fn pin(&self, id: &str, scope: &str, container: &str, enabled: bool) -> Result<(), String>;
    fn finish(self) -> Result<Snapshot, String>;
}
