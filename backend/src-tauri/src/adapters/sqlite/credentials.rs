use super::Sqlite;
use crate::domain::{
    requests::{Auth, Link},
    Result,
};
use serde::{Deserialize, Serialize};

const TABLE: &str = "CREATE TABLE IF NOT EXISTS credential_refs (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    origin TEXT NOT NULL, binding TEXT NOT NULL)";
const LOCKED: &str = "OS credential store unavailable. Unlock it or use session authentication.";
const MISMATCH: &str = "Credential belongs to a different workspace, origin or service.";

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Action {
    List,
    Save { auth: Auth, link: Option<Box<Link>> },
    Remove { id: String },
}

#[derive(Serialize)]
pub struct Reference {
    id: String,
    origin: String,
    binding: serde_json::Value,
}

fn binding(link: Option<&Link>) -> serde_json::Value {
    link.map_or(serde_json::Value::Null, |l| {
        serde_json::json!({
            "engine":l.engine,"server":l.server,"container":l.container,"port":l.port
        })
    })
}

fn entry(id: &str) -> Result<keyring::Entry> {
    uuid::Uuid::parse_str(id).map_err(|_| MISMATCH)?;
    keyring::Entry::new("StackLab API", id).map_err(|_| LOCKED.into())
}

#[derive(Serialize, Deserialize)]
struct Secret {
    workspace: String,
    binding: serde_json::Value,
    auth: Auth,
}
impl Secret {
    fn checked(self, workspace: &str, origin: &str, link: Option<&Link>) -> Result<Auth> {
        if self.workspace != workspace
            || self.auth.origin != origin
            || self.binding != binding(link)
        {
            return Err(MISMATCH.into());
        }
        Ok(self.auth)
    }
}

impl Sqlite {
    fn references(&self, workspace: &str) -> Result<Vec<Reference>> {
        if self
            .0
            .run("SELECT workspace_id FROM selection WHERE slot=1", &[])?
            != [[workspace]]
        {
            return Err(MISMATCH.into());
        }
        self.0.run(TABLE, &[])?;
        self.0.run("SELECT id,origin,binding FROM credential_refs WHERE workspace_id=? ORDER BY rowid DESC",&[workspace])?
            .into_iter().map(|row| Ok(Reference{id:row[0].clone(),origin:row[1].clone(),binding:serde_json::from_str(&row[2]).map_err(|_|MISMATCH)?})).collect()
    }
    pub fn credential_ids(&self, workspace: &str) -> Result<Vec<Vec<String>>> {
        self.0.run(TABLE, &[])?;
        self.0.run(
            "SELECT id FROM credential_refs WHERE workspace_id=? ORDER BY id",
            &[workspace],
        )
    }
    pub(super) fn queue_credentials(&self, workspace: &str) -> Result<()> {
        if self.credential_ids(workspace)?.is_empty() {
            return Ok(());
        }
        self.0.run(
            "CREATE TABLE IF NOT EXISTS pending_key_deletions (id TEXT PRIMARY KEY)",
            &[],
        )?;
        self.0.run(
            "INSERT INTO pending_key_deletions SELECT id FROM credential_refs WHERE workspace_id=?",
            &[workspace],
        )?;
        self.0.run(
            "DELETE FROM credential_refs WHERE workspace_id=?",
            &[workspace],
        )?;
        Ok(())
    }
    // Only drain committed deletions. A locked store leaves the UUID queued for next launch.
    pub fn retry_key_deletions(self) -> Result<()> {
        if self
            .0
            .run(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='pending_key_deletions'",
                &[],
            )?
            .is_empty()
        {
            return Ok(());
        }
        for row in self.0.run(
            "SELECT id FROM pending_key_deletions WHERE id NOT IN (SELECT id FROM credential_refs)",
            &[],
        )? {
            match entry(&row[0])?.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => {
                    self.0
                        .run("DELETE FROM pending_key_deletions WHERE id=?", &[&row[0]])?;
                }
                Err(_) => break,
            }
        }
        self.0.run("COMMIT", &[])?;
        Ok(())
    }
    pub fn credentials(self, workspace: &str, action: Action) -> Result<Vec<Reference>> {
        let refs = self.references(workspace)?;
        match action {
            Action::List => return Ok(refs),
            Action::Save { auth, link } => {
                let id = uuid::Uuid::new_v4().to_string();
                let binding = binding(link.as_deref());
                self.0.run(
                    "INSERT INTO credential_refs VALUES(?,?,?,?)",
                    &[&id, workspace, &auth.origin, &binding.to_string()],
                )?;
                let value = serde_json::to_string(&Secret {
                    workspace: workspace.into(),
                    binding,
                    auth,
                })
                .map_err(|_| LOCKED)?;
                let key = entry(&id)?;
                key.set_password(&value).map_err(|_| LOCKED)?;
                if let Err(e) = self.0.run("COMMIT", &[]) {
                    let _ = key.delete_credential();
                    return Err(e);
                }
                return self.references(workspace);
            }
            Action::Remove { id } => {
                if !refs.iter().any(|r| r.id == id) {
                    return Err(MISMATCH.into());
                }
                match entry(&id)?.delete_credential() {
                    Ok(()) | Err(keyring::Error::NoEntry) => {}
                    Err(_) => return Err(LOCKED.into()),
                }
                self.0.run(
                    "DELETE FROM credential_refs WHERE id=? AND workspace_id=?",
                    &[&id, workspace],
                )?;
            }
        }
        let refs = self.references(workspace)?;
        self.0.run("COMMIT", &[])?;
        Ok(refs)
    }
    pub fn resolve(
        self,
        workspace: &str,
        id: &str,
        origin: &str,
        link: Option<&Link>,
    ) -> Result<Auth> {
        if !self
            .references(workspace)?
            .iter()
            .any(|r| r.id == id && r.origin == origin && r.binding == binding(link))
        {
            return Err(MISMATCH.into());
        }
        let data = entry(id)?.get_password().map_err(|_| LOCKED)?;
        serde_json::from_str::<Secret>(&data)
            .map_err(|_| LOCKED)?
            .checked(workspace, origin, link)
    }
}

#[test]
fn stored_credential_requires_exact_scope_even_if_database_changes() {
    let mut link:Link=serde_json::from_value(serde_json::json!({"container":"a".repeat(64),"engine":"local","generation":"one","server":"docker","port":{"host":"80","ip":"127.0.0.1","target":"8000/tcp"}})).unwrap();
    let origin = "http://127.0.0.1";
    let scope = binding(Some(&link));
    let stored = || Secret {
        workspace: "dev".into(),
        binding: scope.clone(),
        auth: serde_json::from_value(
            serde_json::json!({"origin":origin,"kind":"bearer","name":"","secret":"synthetic"}),
        )
        .unwrap(),
    };
    assert!(stored().checked("dev", origin, Some(&link)).is_ok());
    assert!(stored().checked("other", origin, Some(&link)).is_err());
    assert!(stored()
        .checked("dev", "http://127.0.0.1:8080", Some(&link))
        .is_err());
    assert!(stored().checked("dev", origin, None).is_err());
    link.container = "b".repeat(64);
    assert!(stored().checked("dev", origin, Some(&link)).is_err());
}

#[test]
#[ignore = "creates and removes one synthetic credential in the current OS keyring"]
fn native_credential_round_trip() -> Result<()> {
    use crate::domain::workspace::Store;
    let path = std::env::temp_dir().join(format!("stacklab-{}.sqlite", uuid::Uuid::new_v4()));
    let open = || Sqlite::begin(&path);
    let workspace = open()?.finish()?.active;
    let origin = "https://orders.invalid";
    let secret = uuid::Uuid::new_v4().to_string();
    let auth = serde_json::from_value(
        serde_json::json!({"origin":origin,"kind":"bearer","name":"","secret":secret}),
    )
    .unwrap();
    let exercise = || -> Result<()> {
        let refs = open()?.credentials(&workspace, Action::Save { auth, link: None })?;
        let id = refs[0].id.clone();
        let resolved = open()?.resolve(&workspace, &id, origin, None);
        let other = open()?.resolve(&workspace, &id, "https://other.invalid", None);
        let bytes = std::fs::read(&path).unwrap();
        open()?.credentials(&workspace, Action::Remove { id })?;
        let data = serde_json::to_value(resolved?).unwrap();
        assert!(data["secret"] == secret);
        assert!(other.is_err());
        assert!(!bytes.windows(secret.len()).any(|w| w == secret.as_bytes()));
        Ok(())
    };
    let result = exercise();
    if result.is_ok() || open()?.credentials(&workspace, Action::List)?.is_empty() {
        std::fs::remove_file(path).unwrap();
    }
    result
}

#[test]
fn workspace_key_cleanup_waits_for_committed_deletion() {
    use crate::domain::workspace::Store;
    let path = std::env::temp_dir().join(format!("stacklab-{}.sqlite", uuid::Uuid::new_v4()));
    let open = || Sqlite::begin(&path).unwrap();
    let db = open();
    db.create("other", "other").unwrap();
    db.0.run(TABLE, &[]).unwrap();
    db.0.run(
        "INSERT INTO credential_refs VALUES('mock','other','https://orders.invalid','null')",
        &[],
    )
    .unwrap();
    db.finish().unwrap();
    open().delete("other").unwrap(); // transaction dropped before finish
    let db = open();
    assert_eq!(db.credential_ids("other").unwrap().len(), 1);
    db.delete("other").unwrap();
    db.finish().unwrap();
    let db = open();
    assert!(db.credential_ids("other").unwrap().is_empty());
    assert_eq!(
        db.0.run("SELECT id FROM pending_key_deletions", &[])
            .unwrap(),
        [["mock"]]
    );
    drop(db);
    std::fs::remove_file(path).unwrap();
}
