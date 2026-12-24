mod error;
pub mod projects;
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
pub async fn container_usage(
    app: AppHandle,
    engine: Engine,
) -> Reply<crate::adapters::metrics::Fleet> {
    work(move || {
        let client = app.state::<Session>().reader(engine)?;
        let usage = client.usage()?;
        client.verify()?;
        Ok(usage)
    })
    .await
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

#[cfg(unix)]
#[tauri::command]
pub async fn remote_docker(
    app: AppHandle,
    action: crate::adapters::remote::Action,
) -> Reply<Option<crate::adapters::remote::Status>> {
    use crate::adapters::remote::{self, Action};
    work(move || {
        let session = app.state::<Session>();
        match action {
            Action::Status => {}
            Action::Connect { target } => {
                session.replace_remote(|| remote::connect(&target).map(Some))?
            }
            Action::Disconnect => session.replace_remote(|| {
                remote::disconnect();
                Ok(None)
            })?,
        }
        Ok(remote::status())
    })
    .await
}

#[cfg(not(unix))]
#[tauri::command]
pub async fn remote_docker(action: serde_json::Value) -> Reply<()> {
    let _ = action;
    Err("Remote Docker is available on Linux and macOS.".into())
}

#[tauri::command]
pub async fn engine_report(engine: Engine) -> Reply<crate::adapters::engine::Report> {
    work(move || engine.report()).await
}

/// None when StackLab Engine is not installed, or runs directly on Linux without limits.
#[tauri::command]
pub async fn engine_resources() -> Reply<Option<crate::adapters::desktop::resources::Resources>> {
    #[cfg(target_os = "linux")]
    return work(crate::adapters::desktop::resources::linux::resources).await;
    #[cfg(not(target_os = "linux"))]
    work(crate::adapters::desktop::platform::resources).await
}

#[tauri::command]
pub async fn set_engine_resources(
    app: AppHandle,
    limits: crate::adapters::desktop::resources::Limits,
) -> Reply<()> {
    #[cfg(target_os = "linux")]
    {
        let _ = app;
        work(move || crate::adapters::desktop::resources::linux::configure(limits)).await
    }
    #[cfg(not(target_os = "linux"))]
    work(move || {
        app.state::<Session>()
            .reconfigure_native(|| crate::adapters::desktop::platform::configure(limits))
    })
    .await
}

#[tauri::command]
pub async fn install_runtime(app: AppHandle) -> Reply<()> {
    work(move || crate::adapters::engine::install(|_| {
        #[cfg(windows)]
        let message = "Set up StackLab Engine? StackLab downloads a small Linux system and Docker (about 150 MB) into a private WSL 2 environment. If WSL 2 is missing, Windows asks for administrator approval to install it and may need a restart. Docker runs as root inside that environment and can access your local drives.";
        #[cfg(target_os = "macos")]
        let message = "Set up StackLab Engine? StackLab downloads Lima, Docker tools and Ubuntu Linux (about 1 GB) and creates a private virtual machine that starts when you choose. Containers can access folders in your home directory only when you mount them.";
        #[cfg(target_os = "linux")]
        let message = "Install StackLab's missing runtime requirements and dependencies system-wide using pacman? This requires administrator authentication. StackLab will not change your Docker context.";
        confirm(&app, "Install StackLab prerequisites", message)
    })).await
}

#[tauri::command]
pub async fn host_metrics() -> Reply<crate::adapters::host::Metrics> {
    work(|| Ok(crate::adapters::host::sample())).await
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Reply<Option<crate::adapters::updates::Offer>> {
    crate::adapters::updates::check(&app)
        .await
        .map_err(Failure::from)
}

/// The answer that a verified update is waiting for.
static UPDATE_ANSWER: std::sync::Mutex<Option<tokio::sync::oneshot::Sender<bool>>> =
    std::sync::Mutex::new(None);

/// Installs or discards the update that `install_update` downloaded and verified.
#[tauri::command]
pub async fn answer_update(install: bool) -> Reply<()> {
    let waiting = UPDATE_ANSWER.lock().ok().and_then(|mut slot| slot.take());
    waiting
        .and_then(|answer| answer.send(install).ok())
        .ok_or_else(|| "No update is waiting. Check for updates again.".into())
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    version: String,
    output: tauri::ipc::Channel<(u64, Option<u64>)>,
) -> Reply<()> {
    static INSTALLING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _lock = INSTALLING
        .try_lock()
        .map_err(|_| Failure::new(Code::Busy, "An update is already running."))?;
    let mut update = crate::adapters::updates::candidate(&app)
        .await?
        .filter(|update| update.version == version)
        .ok_or("The release changed. Check for updates again.")?;
    update.timeout = Some(std::time::Duration::from_secs(300));
    let mut received = 0;
    let mut reported = 0;
    let bytes = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                if received - reported >= 256 * 1024 || total == Some(received) {
                    reported = received;
                    let _ = output.send((received, total));
                }
            },
            || {},
        )
        .await
        .map_err(|_| "Download or signature verification failed. Nothing was installed.")?;
    let (answer, waiting) = tokio::sync::oneshot::channel();
    *UPDATE_ANSWER
        .lock()
        .map_err(|_| "Update confirmation unavailable.")? = Some(answer);
    // Total 0 asks the window to show its confirmation.
    let _ = output.send((0, Some(0)));
    let answer = tokio::time::timeout(std::time::Duration::from_secs(600), waiting).await;
    if !matches!(answer, Ok(Ok(true))) {
        return Err(Failure::from(CANCELLED.to_owned()));
    }
    work(move || {
        crate::adapters::updates::install(&app, &update, bytes)?;
        app.request_restart();
        Ok(())
    })
    .await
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

/// Opens one address in the default browser. Callers pass fixed or checked addresses only.
fn browse(url: &str) -> crate::domain::Result<()> {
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
}

#[tauri::command]
pub async fn open_stacklab_project(releases: bool) -> Reply<()> {
    work(move || {
        browse(if releases {
            "https://github.com/Meng-Hor001/stack_lab/releases/latest"
        } else {
            "https://github.com/Meng-Hor001/stack_lab"
        })
    })
    .await
}

/// Reads the startup setting, or changes it first when `enabled` has a value.
#[tauri::command]
pub async fn start_with_computer(enabled: Option<bool>) -> Reply<bool> {
    work(move || {
        if let Some(on) = enabled {
            crate::adapters::autostart::set(on)?;
        }
        crate::adapters::autostart::enabled()
    })
    .await
}

/// Opens a published port. Only this computer's loopback address can be opened.
#[tauri::command]
pub async fn open_local_port(port: std::num::NonZeroU16) -> Reply<()> {
    work(move || browse(&format!("http://127.0.0.1:{port}"))).await
}

#[tauri::command]
pub async fn image_review(
    app: AppHandle,
    engine: Engine,
    server: String,
    generation: String,
    request: crate::adapters::image_review::Request,
) -> Reply<serde_json::Value> {
    work(move || {
        let client = app.state::<Session>().reader(engine)?;
        if client.server != server || client.connection.generation != generation {
            return Err("Engine changed. Refresh and select the image again.".into());
        }
        client.review_image(request)
    })
    .await
}

#[tauri::command]
pub async fn delete_resources(
    app: AppHandle,
    engine: Engine,
    server: String,
    actions: Vec<resources::ResourceAction>,
) -> Reply<()> {
    work(move || {
        app.state::<Session>().access(engine, |client| {
            if client.server != server {
                return Err("Runtime changed. Refresh before continuing.".into());
            }
            client.delete_resources(&actions, |msg| confirm(&app, "StackLab", msg))
        })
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
            _ if action.starts_with("container:")=>proxy.for_container(&action[10..]),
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

#[tauri::command]
pub async fn container_archive(
    app: AppHandle,
    engine: Engine,
    server: String,
    generation: String,
    container: Option<String>,
    name: String,
) -> Reply<String> {
    work(move||{
        if !crate::adapters::backup::valid_name(&name) ||
            container.as_deref().is_some_and(|id| !valid_id(id)) {
            return Err("Invalid container name or ID.".into());
        }
        let backup=container.is_some();
        let picker=app.dialog().file().add_filter("StackLab backup",&["slbackup"]);
        let file=if backup {
            picker.set_file_name(format!("{name}.slbackup")).blocking_save_file()
        }else{picker.blocking_pick_file()}.ok_or(CANCELLED)?.into_path().map_err(|_|"Choose a local file.")?;
        let message=if let Some(id)=&container {
            format!("Back up {name} ({}) from {} to {}? This unencrypted archive can contain secrets. Mounted data and host settings are excluded.",&id[..12],engine.label(),file.display())
        }else{
            format!("Load {} into {} and create {name} with networking disabled? Only restore trusted backups. Loading an image may affect local image tags. The container will stay stopped.",file.display(),engine.label())
        };
        if !confirm(&app,"Container backup and restore",message){return Err(CANCELLED.into());}
        app.state::<Session>().access(engine,|docker|{
            if docker.server!=server || docker.connection.generation!=generation{return Err(CONTAINER_GONE.into());}
            if let Some(id)=container{
                if !docker.inspect(&[&id])?.iter().any(|row|row.name==name){return Err(CONTAINER_GONE.into());}
                docker.backup(&id,&file)
            }else{docker.restore(&name,&file)}
        })
    }).await
}

use crate::adapters::volume::Job;
use std::sync::{atomic::Ordering, Arc, Mutex};
static VOLUME_JOB: Mutex<Option<(String, Arc<Job>)>> = Mutex::new(None);

#[tauri::command]
pub fn volume_control(job: String, cancel: bool) -> Reply<(u8, u64, u64)> {
    let guard = VOLUME_JOB.lock().map_err(|_| Failure::from(BUSY))?;
    if let Some((_, entry)) = guard.as_ref().filter(|(key, _)| key == &job) {
        if cancel {
            entry.cancelled.store(true, Ordering::Relaxed);
        }
        return Ok((
            entry.stage.load(Ordering::Relaxed),
            entry.transferred.load(Ordering::Relaxed),
            entry.total.load(Ordering::Relaxed),
        ));
    }
    Ok((0, 0, 0))
}

#[tauri::command]
pub async fn volume_archive(
    app: AppHandle,
    engine: Engine,
    server: String,
    generation: String,
    name: String,
    created: Option<String>,
    job: String,
) -> Reply<String> {
    work(move || {
        let task = Arc::new(Job::default());
        {
            let mut guard = VOLUME_JOB.lock().map_err(|_| BUSY)?;
            if guard.is_some() {
                return Err(BUSY.into());
            }
            *guard = Some((job, task.clone()));
        }
        let result = (|| {
            let picker = app
                .dialog()
                .file()
                .add_filter("StackLab volume", &["slvolume"]);
            let path = if created.is_some() {
                picker
                    .set_file_name(format!(
                        "{name}-{}.slvolume",
                        std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_secs()
                    ))
                    .blocking_save_file()
            } else {
                picker.blocking_pick_file()
            }
            .ok_or(CANCELLED)?
            .into_path()
            .map_err(|_| "Choose a local file.")?;
            app.state::<Session>().access(engine, |docker| {
                if docker.server != server || docker.connection.generation != generation {
                    return Err(CONTAINER_GONE.into());
                }
                if let Some(stamp) = created {
                    if !confirm(
                        &app,
                        "Back up volume",
                        format!(
                            "Save {name} from {} to {}? This unencrypted file may contain secrets.",
                            crate::domain::engine::Identity::place(docker),
                            path.display()
                        ),
                    ) {
                        return Err(CANCELLED.into());
                    }
                    docker.save_volume(&name, &stamp, &path, &task)
                } else {
                    docker.load_volume(&name, &path, &task, |message| {
                        confirm(&app, "Restore volume", message)
                    })
                }
            })
        })();
        *VOLUME_JOB.lock().map_err(|_| BUSY)? = None;
        result
    })
    .await
}

#[tauri::command]
pub async fn compose_workspace(
    app: AppHandle,
    engine: Engine,
    server: String,
    generation: String,
    request: crate::adapters::compose::workspace::Request,
) -> Reply<serde_json::Value> {
    use crate::adapters::compose::workspace::{Projects, Selection};
    work(move || {
        let selected = app.state::<Projects>();
        let mut guard = selected.0.try_lock().map_err(|_| BUSY)?;
        let file = if request.operation == "open" {
            let path = app
                .dialog()
                .file()
                .add_filter("Compose YAML", &["yaml", "yml"])
                .blocking_pick_file()
                .ok_or(CANCELLED)?
                .into_path()
                .map_err(|_| "Select a local YAML file.")?;
            if !confirm(
                &app,
                "Review Compose project",
                format!(
                    "Open {}? Compose reads .env and referenced files. Open only trusted projects.",
                    path.display()
                ),
            ) {
                return Err(CANCELLED.into());
            }
            Some(path)
        } else {
            None
        };
        app.state::<Session>().access(engine, |d| {
            if d.server != server || d.connection.generation != generation {
                return Err(CONTAINER_GONE.into());
            }
            if let Some(path) = file {
                *guard = Some(Selection::open(d, path)?);
            }
            guard
                .as_mut()
                .ok_or("Open a Compose project first.")?
                .handle(d, request, |message| {
                    confirm(&app, "Docker Compose", message)
                })
        })
    })
    .await
}
