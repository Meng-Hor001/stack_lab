use super::{Db, Sqlite};
use crate::{adapters::keychain::filename, domain::Result};
use serde::{Deserialize, Serialize};

const TABLE: &str = "CREATE TABLE IF NOT EXISTS ssh_identities (
workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
id TEXT NOT NULL, name TEXT NOT NULL, username TEXT NOT NULL, keyfile TEXT NOT NULL,
fingerprint TEXT NOT NULL, PRIMARY KEY(workspace,id), UNIQUE(workspace,name))";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Identity {
    id: String,
    name: String,
    user: String,
    key: String,
    fingerprint: String,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum IdentityAction {
    List,
    Add { identity: Identity },
    Remove { id: String },
}

impl IdentityAction {
    pub fn valid(&self) -> bool {
        match self {
            Self::List => true,
            Self::Remove { id } => uuid::Uuid::parse_str(id).is_ok(),
            Self::Add { identity: i } => {
                uuid::Uuid::parse_str(&i.id).is_ok()
                    && !i.name.trim().is_empty()
                    && i.name.len() <= 128
                    && !i.name.chars().any(char::is_control)
                    && !i.user.is_empty()
                    && i.user.len() <= 128
                    && !i.user.starts_with('-')
                    && i.user
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                    && filename(&i.key)
                    && i.fingerprint.starts_with("SHA256:")
                    && i.fingerprint.len() < 100
            }
        }
    }
}
impl Sqlite {
    pub fn identities(self, workspace: &str, action: IdentityAction) -> Result<Vec<Identity>> {
        let db = &self.0;
        if !action.valid()
            || db.run("SELECT workspace_id FROM selection WHERE slot=1", &[])? != [[workspace]]
        {
            return Err("Check your workspace and identity details.".into());
        }
        db.run(TABLE, &[])?;
        match action {
            IdentityAction::List => {}
            IdentityAction::Add { identity: i } => {
                db.run(
                    "INSERT INTO ssh_identities VALUES(?,?,?,?,?,?)",
                    &[workspace, &i.id, &i.name, &i.user, &i.key, &i.fingerprint],
                )
                .map_err(|_| "Cannot save identity. Use a unique name.")?;
            }
            IdentityAction::Remove { id } => {
                db.run(
                    "DELETE FROM ssh_identities WHERE workspace=? AND id=?",
                    &[workspace, &id],
                )?;
            }
        }
        let rows=db.run("SELECT id,name,username,keyfile,fingerprint FROM ssh_identities WHERE workspace=? ORDER BY name",&[workspace])?;
        db.run("COMMIT", &[])?;
        Ok(rows
            .into_iter()
            .map(|r| Identity {
                id: r[0].clone(),
                name: r[1].clone(),
                user: r[2].clone(),
                key: r[3].clone(),
                fingerprint: r[4].clone(),
            })
            .collect())
    }

    pub(super) fn restore_identities(&self, backup: &Db, workspace: &str) -> Result<()> {
        if !backup
            .run(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='ssh_identities'",
                &[],
            )?
            .is_empty()
        {
            self.0.run(TABLE, &[])?;
            for row in backup.run(
                "SELECT id,name,username,keyfile,fingerprint FROM ssh_identities WHERE workspace=?",
                &[workspace],
            )? {
                self.0.run(
                    "INSERT INTO ssh_identities VALUES(?,?,?,?,?,?)",
                    &[workspace, &row[0], &row[1], &row[2], &row[3], &row[4]],
                )?;
            }
        }
        Ok(())
    }
}

#[test]
fn identity_metadata_stays_in_workspace() {
    use crate::domain::workspace::Store;
    let path = std::env::temp_dir().join(format!("{}.sqlite", uuid::Uuid::new_v4()));
    let open = || Sqlite::begin(&path).unwrap();
    let workspace = open().finish().unwrap().active;
    let id = uuid::Uuid::new_v4().to_string();
    let action = IdentityAction::Add {
        identity: Identity {
            id: id.clone(),
            name: "Dev".into(),
            user: "dev".into(),
            key: "id_ed25519".into(),
            fingerprint: "SHA256:fixture".into(),
        },
    };
    assert_eq!(open().identities(&workspace, action).unwrap().len(), 1);
    let db = open();
    db.create("other", "Other").unwrap();
    db.select("other").unwrap();
    db.finish().unwrap();
    assert!(open()
        .identities("other", IdentityAction::List)
        .unwrap()
        .is_empty());
    assert!(open()
        .identities(&workspace, IdentityAction::Remove { id: id.clone() })
        .is_err());
    let db = open();
    db.select(&workspace).unwrap();
    db.finish().unwrap();
    assert!(open()
        .identities(&workspace, IdentityAction::Remove { id })
        .unwrap()
        .is_empty());
    std::fs::remove_file(path).unwrap();
}
