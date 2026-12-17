use super::error::{Code, Failure, Reply};
use crate::{
    adapters::sqlite::Sqlite,
    application::workspace::apply,
    domain::workspace::{Action, Snapshot},
};
use tauri::Manager;
#[tauri::command]
pub async fn workspace(app: tauri::AppHandle, action: Action) -> Reply<Snapshot> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "App data folder unavailable.")?;
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&dir).map_err(|_| "Cannot create workspace folder.")?;
        let store = Sqlite::begin(&dir.join("workspaces.sqlite3"))?;
        apply(store, action)
    })
    .await
    .map_err(|_| Failure::new(Code::Interrupted, "Workspace operation interrupted."))?
    .map_err(|msg| Failure::new(Code::Storage, msg))
}
