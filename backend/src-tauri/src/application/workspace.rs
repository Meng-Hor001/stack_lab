use crate::domain::workspace::{Action, Snapshot, Store};
use uuid::Uuid;
pub fn apply(store: impl Store, action: Action) -> Result<Snapshot, String> {
    let snapshot = store.snapshot()?;
    let before = snapshot.items;
    let mut active = snapshot.active;
    let check = |id: &str| {
        if before.iter().any(|w| w.id == id) {
            Ok(())
        } else {
            Err("Workspace no longer exists.")
        }
    };
    let validate = |name: &str, except: &str| {
        if name.is_empty() || name.chars().count() > 64 || name.chars().any(char::is_control) {
            return Err("Enter a workspace name of 1 to 64 characters.");
        }
        if before
            .iter()
            .any(|w| w.id != except && w.name.to_lowercase() == name.to_lowercase())
        {
            return Err("A workspace with this name already exists.");
        }
        Ok(())
    };
    match action {
        Action::Backup | Action::Restore => {
            return Err("Workspace maintenance requires native confirmation.".into())
        }
        Action::List => {}
        Action::Create { name } => {
            validate(name.trim(), "")?;
            let id = Uuid::new_v4().to_string();
            store.create(&id, name.trim())?;
            store.select(&id)?;
        }
        Action::Select { id } => {
            check(&id)?;
            store.select(&id)?;
        }
        Action::Rename { id, name } => {
            check(&id)?;
            validate(name.trim(), &id)?;
            store.rename(&id, name.trim())?;
        }
        Action::Delete { id } => {
            check(&id)?;
            if id == active {
                active = before
                    .iter()
                    .find(|w| w.id != id)
                    .ok_or("Keep at least one workspace.")?
                    .id
                    .clone();
                store.select(&active)?;
            }
            store.delete(&id)?;
        }
        Action::Pin {
            id,
            scope,
            container,
            enabled,
        } => {
            if id != active
                || scope.is_empty()
                || scope.len() > 512
                || scope.chars().any(char::is_control)
                || !crate::domain::valid_id(&container)
            {
                return Err("Invalid workspace or container reference.".into());
            }
            store.pin(&id, &scope, &container, enabled)?;
        }
    }
    store.finish()
}
