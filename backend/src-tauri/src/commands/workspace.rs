use super::error::{Code, Failure, Reply};
use crate::{
    adapters::sqlite::Sqlite,
    application::workspace::apply,
    domain::{
        workspace::{Action, Snapshot, Store},
        CANCELLED,
    },
};

use tauri::Manager;

#[tauri::command]
pub async fn workspace(app: tauri::AppHandle, action: Action) -> Reply<Snapshot> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "App data folder unavailable.")?;
    tauri::async_runtime::spawn_blocking(move || execute(&app, &dir, action))
        .await
        .map_err(|_| Failure::new(Code::Interrupted, "Workspace operation interrupted."))?
}

fn execute(app: &tauri::AppHandle, dir: &std::path::Path, action: Action) -> Reply<Snapshot> {
    std::fs::create_dir_all(dir).map_err(|_| "Cannot create workspace folder.")?;
    let path = dir.join("workspaces.sqlite3");
    let open = || Sqlite::begin(&path).map_err(|msg| Failure::new(Code::Storage, msg));
    let mut target = None;
    let message = match &action {
        Action::Backup => Some(
            "Replace the manual backup with the current workspace names and container references?".to_owned(),
        ),
        Action::Restore => Some(
            "Recover missing workspaces and references? Existing names, IDs and Docker data will stay unchanged.".to_owned(),
        ),
        Action::Delete { id } => {
            let before = open()?.finish()?;
            if before.active != *id || before.items.len() < 2 {
                return Err("Select a deletable workspace first.".into());
            }
            let item = before.items.into_iter().find(|w| w.id == *id).ok_or("Workspace missing.")?;
            let msg = format!(
                "Delete workspace “{}” ({}) and all its references? Docker resources stay unchanged.",
                item.name, item.id
            );
            target = Some((item, before.pins));
            Some(msg)
        }
        _ => None,
    };
    if let Some(message) = message {
        if !super::confirm(app, "Workspace data", message) {
            return Err(CANCELLED.into());
        }
    }
    let store = open()?;
    if let Some((item, pins)) = target {
        let snap = store.snapshot()?;
        if snap.active != item.id
            || snap.pins != pins
            || !snap
                .items
                .iter()
                .any(|w| w.id == item.id && w.name == item.name)
        {
            return Err("Workspace changed. Refresh before deleting.".into());
        }
    }
    let result = match action {
        Action::Backup => store.backup(&path).and_then(|_| store.finish()),
        Action::Restore => store.recover_missing(&path).and_then(|_| store.finish()),
        _ => apply(store, action),
    };
    result.map_err(|msg| Failure::new(Code::Storage, msg))
}
