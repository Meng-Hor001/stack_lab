pub mod workspace;
use crate::adapters::engine::Engine;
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
    connection: crate::adapters::api::Connection,
}
async fn work<T: Send + 'static>(job: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| "Docker task interrupted.")?
}
#[tauri::command]
pub async fn list_containers(app: AppHandle, engine: Engine) -> Result<Snapshot> {
    work(move || {
        let d = app.state::<Session>().access(engine, |d| Ok(d.clone()))?;
        let snapshot = Snapshot {
            rows: d.list()?,
            images: d.images()?,
            server: d.server.clone(),
            connection: d.connection.clone(),
        };
        d.verify()?;
        Ok(snapshot)
    })
    .await
}
#[tauri::command]
pub async fn create_container(app: AppHandle, engine: Engine, draft: Draft) -> Result<String> {
    work(move || app.state::<Session>().access(engine, |d| d.create(&draft))).await
}
#[tauri::command]
pub async fn change_container(
    app: AppHandle,
    engine: Engine,
    id: String,
    name: String,
    action: Action,
) -> Result<String> {
    work(move || {
        app.state::<Session>().access(engine, |d| {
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
pub async fn recent_logs(app: AppHandle, engine: Engine, id: String) -> Result<Vec<String>> {
    work(move || {
        app.state::<Session>()
            .access(engine, |d| Ok(d.clone()))?
            .recent(&id)
    })
    .await
}
#[tauri::command]
pub async fn health(
    app: AppHandle,
    engine: Engine,
    id: String,
    url: String,
) -> Result<crate::adapters::Response> {
    work(move || {
        app.state::<Session>().access(engine, |d| {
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
    engine: Engine,
    id: String,
) -> Result<crate::adapters::metrics::Sample> {
    work(move || {
        let engine = app.state::<Session>().access(engine, |d| Ok(d.clone()))?;
        engine.sample(&id)
    })
    .await
}

#[tauri::command]
pub async fn resource_inventory(
    app: AppHandle,
    engine: Engine,
) -> Result<crate::adapters::inventory::Inventory> {
    work(move || {
        let engine = app.state::<Session>().access(engine, |d| Ok(d.clone()))?;
        engine.inventory()
    })
    .await
}

#[tauri::command]
pub async fn manage_stacklab(app: AppHandle, engine: Engine, start: bool) -> Result<()> {
    work(move || {
        let message = match (engine, start) {
            (Engine::Native, true) => "Start StackLab Engine with rootless Podman? It uses separate storage and stays available after this window closes.",
            (Engine::Native, false) => "Stop the StackLab API service? Containers may continue running. Stop them individually first if needed.",
            (Engine::Stacklab, true) => "Start the private rootless Docker daemon? It keeps running after the window closes.",
            (Engine::Stacklab, false) => "Stop the private Docker daemon? This interrupts its running containers. Stored data is retained.",
            _ => return Err("Cannot control an external engine.".into()),
        };
        if !app.dialog().message(message).title(engine.label())
            .buttons(MessageDialogButtons::OkCancel).blocking_show() {
            return Err("Cancelled.".into());
        }
        app.state::<Session>().manage_stacklab(engine,start)
    }).await
}

#[tauri::command]
pub async fn engine_doctor() -> Result<Vec<String>> {
    #[cfg(not(target_os = "linux"))]
    {
        Err("Manage Docker Desktop directly.".into())
    }
    #[cfg(target_os = "linux")]
    work(|| Ok(stacklab_engine::Runtime::current()?.problems())).await
}

#[tauri::command]
pub async fn engine_report(engine: Engine) -> Result<crate::adapters::engine::Report> {
    work(move || engine.report()).await
}

#[tauri::command]
pub async fn install_runtime(app: AppHandle) -> Result<()> {
    #[cfg(target_os = "linux")]
    {
        work(move || {
            static INSTALL: std::sync::Mutex<()> = std::sync::Mutex::new(());
            let _guard = INSTALL.try_lock().map_err(|_| "Installation already in progress.")?;
            let plan = stacklab_engine::setup::InstallPlan::current()
                .ok_or("No automatic installation is available. Check again.")?;
            let message = format!(
                "Install {} and their dependencies system-wide using pacman? This requires administrator authentication. StackLab will not start Docker or change your Docker context.",
                plan.packages().join(", ")
            );
            if !app.dialog().message(message).title("Install StackLab prerequisites")
                .buttons(MessageDialogButtons::OkCancel).blocking_show() {
                return Err("Cancelled.".into());
            }
            plan.install()
        }).await
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Err("Use Docker Desktop on this platform.".into())
    }
}
