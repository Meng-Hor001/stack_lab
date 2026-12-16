use crate::{
    application::{self, Session},
    domain::*,
};
use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
#[derive(Serialize)]
pub struct Snapshot {
    rows: Vec<Container>,
    images: Vec<String>,
    server: String,
}
async fn work<T: Send + 'static>(job: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| "Docker task interrupted.")?
}
#[tauri::command]
pub async fn list_containers(app: AppHandle) -> Result<Snapshot> {
    work(move || {
        app.state::<Session>().access(|d| {
            Ok(Snapshot {
                rows: d.list()?,
                images: d.images()?,
                server: d.server.clone(),
            })
        })
    })
    .await
}
#[tauri::command]
pub async fn create_container(app: AppHandle, draft: Draft) -> Result<String> {
    work(move || app.state::<Session>().access(|d| d.create(&draft))).await
}
#[tauri::command]
pub async fn change_container(
    app: AppHandle,
    id: String,
    name: String,
    action: Action,
) -> Result<String> {
    work(move || {
        app.state::<Session>().access(|d| {
            application::change(d, &id, &name, action, |msg| {
                app.dialog()
                    .message(msg)
                    .title("StackLab")
                    .buttons(MessageDialogButtons::OkCancel)
                    .blocking_show()
            })
        })
    })
    .await
}

#[tauri::command]
pub async fn recent_logs(app: AppHandle, id: String) -> Result<Vec<String>> {
    work(move || {
        app.state::<Session>()
            .access(|d| Ok(d.clone()))?
            .recent(&id)
    })
    .await
}
#[tauri::command]
pub async fn health(app: AppHandle, id: String, url: String) -> Result<crate::adapters::Response> {
    work(move || {
        app.state::<Session>().access(|d| {
            let row = d.inspect(&[&id])?.pop().ok_or("Container missing.")?;
            if row.id != id
                || row.state != "running"
                || !row.ports.iter().any(|p| p.allows_health(&url))
            {
                return Err(
                    "Select a running container’s IPv4 published TCP port and use GET /health."
                        .into(),
                );
            }
            crate::adapters::probe(&url)
        })
    })
    .await
}

#[tauri::command]
pub async fn container_stats(
    app: AppHandle,
    id: String,
) -> Result<crate::adapters::metrics::Sample> {
    work(move || {
        let engine = app.state::<Session>().access(|d| Ok(d.clone()))?;
        engine.sample(&id)
    })
    .await
}
