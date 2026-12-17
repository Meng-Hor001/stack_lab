mod error;
pub mod requests;
use error::{Code, Failure, Reply};
pub mod workspace;
use crate::{
    application::Snapshot,
    domain::{engine::Engine, *},
};
type Session = crate::application::Session<crate::adapters::Docker>;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
async fn work<T: Send + 'static>(job: impl FnOnce() -> Result<T> + Send + 'static) -> Reply<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| Failure::new(Code::Interrupted, "Docker task interrupted."))?
        .map_err(Failure::from)
}
fn confirm(app: &AppHandle, title: &str, message: impl Into<String>) -> bool {
    let started = std::time::Instant::now();
    app.dialog()
        .message(message.into())
        .title(title)
        .buttons(MessageDialogButtons::OkCancel)
        .blocking_show()
        && started.elapsed() <= std::time::Duration::from_secs(60)
}

#[tauri::command]
pub async fn list_containers(app: AppHandle, engine: Engine) -> Reply<Snapshot> {
    work(move || app.state::<Session>().snapshot(engine)).await
}
#[tauri::command]
pub async fn create_container(app: AppHandle, engine: Engine, draft: Draft) -> Reply<String> {
    work(move || app.state::<Session>().create(engine, &draft)).await
}
#[tauri::command]
pub async fn change_container(
    app: AppHandle,
    engine: Engine,
    id: String,
    name: String,
    action: Action,
) -> Reply<String> {
    work(move || {
        app.state::<Session>()
            .change(engine, &id, &name, action, |msg| {
                confirm(&app, "StackLab", msg)
            })
    })
    .await
}

#[tauri::command]
pub async fn recent_logs(app: AppHandle, engine: Engine, id: String) -> Reply<Vec<String>> {
    work(move || app.state::<Session>().logs(engine, &id)).await
}
#[tauri::command]
pub async fn health(
    app: AppHandle,
    engine: Engine,
    id: String,
    url: String,
) -> Reply<crate::adapters::Response> {
    work(move || {
        app.state::<Session>()
            .health(engine, &id, &url, crate::adapters::probe)
    })
    .await
}

#[tauri::command]
pub async fn container_stats(
    app: AppHandle,
    engine: Engine,
    id: String,
) -> Reply<crate::adapters::metrics::Sample> {
    work(move || app.state::<Session>().stats(engine, &id)).await
}

#[tauri::command]
pub async fn resource_inventory(
    app: AppHandle,
    engine: Engine,
) -> Reply<crate::adapters::inventory::Inventory> {
    work(move || app.state::<Session>().resources(engine)).await
}

#[tauri::command]
pub async fn manage_stacklab(app: AppHandle, engine: Engine, start: bool) -> Reply<()> {
    work(move || {
        let message = match (engine, start) {
            (Engine::Native, true) => "Start StackLab Engine with rootless Podman? It uses separate storage and stays available after this window closes.",
            (Engine::Native, false) => "Stop the StackLab API service? Containers may continue running. Stop them individually first if needed.",
            (Engine::Stacklab, true) => "Start the private rootless Docker daemon? It keeps running after the window closes.",
            (Engine::Stacklab, false) => "Stop the private Docker daemon? This interrupts its running containers. Stored data is retained.",
            _ => return Err("Cannot control an external engine.".into()),
        };
        if !confirm(&app, engine.label(),message) {
            return Err(CANCELLED.into());
        }
        app.state::<Session>().manage_stacklab(engine, start)
    }).await
}

#[tauri::command]
pub async fn engine_doctor() -> Reply<Vec<String>> {
    work(crate::adapters::engine::doctor).await
}

#[tauri::command]
pub async fn engine_report(engine: Engine) -> Reply<crate::adapters::engine::Report> {
    work(move || engine.report()).await
}

#[tauri::command]
pub async fn install_runtime(app: AppHandle) -> Reply<()> {
    work(move || crate::adapters::engine::install(|packages| {
        let message = format!(
            "Install {} and their dependencies system-wide using pacman? This requires administrator authentication. StackLab will not start Docker or change your Docker context.",
            packages.join(", ")
        );
        confirm(&app, "Install StackLab prerequisites", message)
    })).await
}

#[tauri::command]
pub async fn host_metrics() -> Reply<crate::adapters::host::Metrics> {
    work(|| Ok(crate::adapters::host::sample())).await
}

#[tauri::command]
pub async fn check_update() -> Reply<Option<String>> {
    work(crate::adapters::updates::latest).await
}

#[tauri::command]
pub async fn container_tool(
    app: AppHandle,
    engine: Engine,
    id: String,
    server: String,
    operation: String,
    path: String,
) -> Reply<serde_json::Value> {
    work(move || {
        let client = app.state::<Session>().reader(engine)?;
        client.tool(&id, &server, &operation, &path)
    })
    .await
}
