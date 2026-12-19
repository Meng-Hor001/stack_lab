mod error;
pub mod requests;
pub mod terminal;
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
    work(move || {
        if !draft.binds.is_empty() {
            draft.arguments()?;
            let mounts = draft.binds.iter().map(|b| {
                let access=if b.readonly {"read-only"} else {"READ AND WRITE"};
                format!("{} → {} ({access})", b.name, b.destination)
            }).collect::<Vec<_>>().join("\n");
            let message = format!(
                "Allow {} on {} to access these directories when started?\n{}\nThe container can read all accessible files and modify writable mounts.",
                draft.name, engine.label(), mounts
            );
            if !confirm(&app, "Share host directories", message) {
                return Err(CANCELLED.into());
            }
        }
        app.state::<Session>().create(engine, &draft)
    }).await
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
    work(move || app.state::<Session>().manage_stacklab(engine, start)).await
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
    work(move || crate::adapters::engine::install(|_| {
        let message = "Install StackLab's missing runtime requirements and dependencies system-wide using pacman? This requires administrator authentication. StackLab will not change your Docker context.";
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

#[tauri::command]
pub async fn about_system() -> Reply<serde_json::Value> {
    work(|| Ok(crate::adapters::host::about_system())).await
}

#[tauri::command]
pub async fn open_stacklab_project(releases: bool) -> Reply<()> {
    work(move || {
        let url = if releases {
            "https://github.com/Meng-Hor001/stack_lab/releases/latest"
        } else {
            "https://github.com/Meng-Hor001/stack_lab"
        };
        #[cfg(target_os = "linux")]
        let mut command = std::process::Command::new("/usr/bin/xdg-open");
        #[cfg(target_os = "macos")]
        let mut command = std::process::Command::new("/usr/bin/open");
        #[cfg(windows)]
        let mut command = {
            let mut c = std::process::Command::new("rundll32.exe");
            c.arg("url.dll,FileProtocolHandler");
            c
        };
        let status = command
            .arg(url)
            .status()
            .map_err(|_| "Unable to open the browser.")?;
        if !status.success() {
            return Err("Unable to open the browser.".into());
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn resource_action(
    app: AppHandle,
    engine: Engine,
    server: String,
    action: resources::ResourceAction,
) -> Reply<()> {
    work(move || {
        app.state::<Session>().access(engine, |client| {
            if client.server != server {
                return Err("Runtime changed. Refresh before continuing.".into());
            }
            client.resource_action(&action, |msg| confirm(&app, "StackLab", msg))
        })
    })
    .await
}

#[tauri::command]
pub async fn follow_logs(
    app: AppHandle,
    engine: Engine,
    id: String,
    server: String,
    generation: String,
) -> Reply<String> {
    work(move || {
        app.state::<Session>().access(engine, |docker| {
            if !valid_id(&id)
                || docker.server != server
                || docker.connection.generation != generation
            {
                return Err(CONTAINER_GONE.into());
            }
            app.state::<crate::adapters::logs::Follow>()
                .open(docker, &id)
        })
    })
    .await
}

#[tauri::command]
pub async fn read_logs(
    app: AppHandle,
    token: String,
    close: bool,
) -> Reply<crate::adapters::logs::Batch> {
    work(move || {
        app.state::<crate::adapters::logs::Follow>()
            .read(&token, close)
    })
    .await
}

#[tauri::command]
pub async fn inventory_events(app: AppHandle, engine: Engine, since: u64) -> Reply<(u64, bool)> {
    work(move || {
        app.state::<Session>()
            .reader(engine)?
            .inventory_events(since)
    })
    .await
}

#[tauri::command]
pub async fn configure_container(
    app: AppHandle,
    engine: Engine,
    edit: Edit,
) -> Reply<serde_json::Value> {
    work(move || {
        app.state::<Session>().access(engine, |client| {
            client.configure(&edit, |msg| confirm(&app, "Update container", msg))
        })
    })
    .await
}

#[tauri::command]
pub async fn compose_project(
    app: AppHandle,
    engine: Engine,
    server: String,
    generation: String,
    up: bool,
) -> Reply<String> {
    work(move||{
        let file=app.dialog().file().add_filter("Compose YAML",&["yaml","yml"]).blocking_pick_file()
            .ok_or(CANCELLED)?.into_path().map_err(|_|"Choose a local file.")?;
        if !confirm(&app,"Read trusted Compose project",format!("Resolve {}? Compose can read environment files and referenced resources. Continue only if you trust this project.", file.display())) {return Err(CANCELLED.into());}
        app.state::<Session>().access(engine,|docker|{
            if docker.server!=server || docker.connection.generation!=generation {return Err(CONTAINER_GONE.into());}
            docker.project(&file,up,|message|confirm(&app,if up {"Compose up"} else {"Compose down"},message))
        })
    }).await
}

#[tauri::command]
pub async fn run_workflow(
    app: AppHandle,
    engine: Engine,
    id: String,
    generation: String,
    document: String,
) -> Reply<serde_json::Value> {
    work(move || {
        use crate::{adapters::sqlite::Sqlite, domain::workspace::Store};
        let path = app
            .path()
            .app_data_dir()
            .map_err(|_| "Workspace unavailable.")?
            .join("workspaces.sqlite3");
        let workspace = Sqlite::begin(&path)?.finish()?.active;
        let report = crate::application::workflow::run(
            &app.state::<Session>(),
            &document,
            Some((engine, &id, &generation)),
            |message| confirm(&app, "Run local workflow", message),
        )?;
        let saved =
            Sqlite::begin(&path).and_then(|db| db.save_run(&workspace, &id, engine, &report));
        let mut value =
            serde_json::to_value(report).map_err(|_| "Cannot serialize workflow result.")?;
        value["history"] = match saved {
            Ok(true) => "saved",
            Ok(false) => "disabled",
            Err(_) => "unavailable",
        }
        .into();
        Ok(value)
    })
    .await
}

#[tauri::command]
pub async fn local_https(
    app: AppHandle,
    action: String,
    route: Option<crate::adapters::https::Route>,
) -> Reply<Vec<String>> {
    work(move||{
        let proxy=app.state::<crate::adapters::https::Proxy>().inner().clone();
        match action.as_str(){
            "stop"=>{proxy.stop();Ok(vec![])}
            "export_ca"=>{
                let root=app.path().app_local_data_dir().map_err(|_|"Local storage unavailable.")?.join("local-https/data/pki/authorities/local/root.crt");
                let pem=std::fs::read_to_string(root).map_err(|_|"Enable HTTPS first and wait for Caddy to issue its root certificate.")?;
                let body=pem.trim().strip_prefix("-----BEGIN CERTIFICATE-----").and_then(|s| s.strip_suffix("-----END CERTIFICATE-----")).ok_or("Invalid root certificate.")?;
                if body.is_empty() || body.len()>32768 || !body.bytes().all(|c| c.is_ascii_alphanumeric() || b"+/=\r\n".contains(&c)) { return Err("Invalid certificate data.".into()); }
                let file=app.dialog().file().set_file_name("stacklab-root.crt").blocking_save_file().ok_or(CANCELLED)?.into_path().map_err(|_|"Choose a local file.")?;
                use std::io::Write;
                std::fs::OpenOptions::new().write(true).create_new(true).open(file).and_then(|mut f|f.write_all(pem.as_bytes())).map_err(|_|"Choose a new writable certificate file.")?;
                proxy.status()
            }
            _ if action.starts_with("remove:https://")=>{proxy.remove(&action[7..])?;proxy.status()}
            "status"=>proxy.status(),
            "start"=>{
                let route=route.ok_or("Choose a route.")?;
                let (host,upstream)=route.address()?;
                app.state::<Session>().verify_link(&route.link,&upstream)?;
                if !confirm(&app,"Enable local HTTPS",format!("https://{host}:{} → {upstream}\nContainer {} on {}\nRun Caddy on loopback with a local certificate authority? No trust entries will be installed. Only trust the CA manually if you understand that it can sign other domains.",route.port,route.link.container,route.link.engine.label())){return Err(CANCELLED.into());}
                let dir=app.path().app_local_data_dir().map_err(|_|"Local storage unavailable.")?.join("local-https");
                let link=crate::domain::requests::Link{engine:route.link.engine,server:route.link.server.clone(),generation:route.link.generation.clone(),container:route.link.container.clone(),port:Port{host:route.link.port.host.clone(),ip:route.link.port.ip.clone(),target:route.link.port.target.clone()}};
                proxy.start(&dir,route,move||app.state::<Session>().verify_link(&link,&upstream))?;proxy.status()
            }
            _=>Err("Invalid route action.".into())
        }
    }).await
}
