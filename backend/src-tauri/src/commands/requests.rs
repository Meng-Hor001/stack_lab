use super::error::Reply;
use crate::adapters::sqlite::{
    credentials::{Action, Reference},
    Sqlite,
};

fn database(app: &AppHandle) -> crate::domain::Result<Sqlite> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "App data folder unavailable.")?;
    Sqlite::begin(&dir.join("workspaces.sqlite3"))
}

#[tauri::command]
pub async fn api_credentials(
    app: AppHandle,
    workspace: String,
    action: Action,
) -> Reply<Vec<Reference>> {
    super::work(move || {
        match &action {
            Action::Save { auth, link } => {
                Draft {
                    auth: Some(auth.clone()),
                    url: auth.origin.clone(),
                    method: "GET".into(),
                    id: String::new(),
                    params: vec![],
                    headers: vec![],
                    body: String::new(),
                    format: "none".into(),
                    link: None,
                    credential: None,
                    form: vec![],
                    files: vec![],
                    redirects: false,
                }
                .validate()?;
                if !super::confirm(
                    &app,
                    "Save API credential",
                    format!(
                        "Save credentials for {} in your OS credential store?",
                        auth.origin
                    ),
                ) {
                    return Err(crate::domain::CANCELLED.into());
                }
                if let Some(target) = link {
                    app.state::<super::Session>()
                        .verify_link(target, &auth.origin)?;
                }
            }
            Action::Remove { .. } => {
                if !super::confirm(
                    &app,
                    "Remove API credential",
                    "Delete this credential from your OS credential store?",
                ) {
                    return Err(crate::domain::CANCELLED.into());
                }
            }
            Action::List => {}
        }
        database(&app)?.credentials(&workspace, action)
    })
    .await
}
use crate::{
    application::requests::Pending,
    domain::requests::{Draft, Response},
};
use tauri::{AppHandle, Manager};

pub(super) fn uploads(app: &AppHandle) -> crate::domain::Result<std::path::PathBuf> {
    const UNAVAILABLE: &str = "Local storage unavailable.";
    let folder = app.path().app_local_data_dir().map_err(|_| UNAVAILABLE)?;
    std::fs::create_dir_all(&folder).map_err(|_| UNAVAILABLE)?;
    Ok(folder)
}

/// Opens the system file picker. The page never learns where a file is.
#[tauri::command]
pub async fn pick_files(app: AppHandle) -> Reply<Vec<crate::adapters::uploads::Picked>> {
    use tauri_plugin_dialog::DialogExt;
    super::work(move || {
        let paths = app
            .dialog()
            .file()
            .blocking_pick_files()
            .ok_or(crate::domain::CANCELLED)?
            .into_iter()
            .map(|file| file.into_path().map_err(|_| "Choose a local file.".into()))
            .collect::<crate::domain::Result<Vec<_>>>()?;
        if paths.len() > crate::domain::requests::FILES {
            return Err("Choose up to 20 files.".into());
        }
        crate::adapters::uploads::remember(&uploads(&app)?, paths)
    })
    .await
}

#[tauri::command]
pub async fn send_request(app: AppHandle, mut draft: Draft) -> Reply<Response> {
    // Register before scheduling work so an immediate cancel can find this ID.
    let pending = app.state::<std::sync::Arc<Pending>>().inner().clone();
    let ticket = pending.start(&draft.id)?;
    let dialog = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Credentials and linked services are checked against the address that is sent.
        draft.url = crate::domain::requests::web_address(&draft.url);
        let link = draft.link.take();
        if let Some(reference) = draft.credential.take() {
            if draft.auth.is_some() {
                return Err("Choose one authentication method.".into());
            }
            let origin = url::Url::parse(&draft.url)
                .map_err(|_| "Invalid URL.")?
                .origin()
                .ascii_serialization();
            if let Some(target) = &link {
                app.state::<super::Session>()
                    .verify_link(target, &draft.url)?;
            }
            draft.auth = Some(database(&app)?.resolve(
                &reference.workspace,
                &reference.id,
                &origin,
                link.as_ref(),
            )?);
        }
        // Find the files before asking to send credentials.
        let files = if draft.files.is_empty() {
            vec![]
        } else {
            crate::adapters::uploads::locate(&uploads(&app)?, &draft.files)?
        };
        ticket.send(
            draft,
            |origin| {
                super::confirm(
                    &dialog,
                    "Review origin",
                    if crate::domain::requests::exposed(origin) {
                        format!("Send credentials to {origin}? This connection is NOT ENCRYPTED. Others on the network can read them. A redirect never takes them to another server.")
                    } else {
                        format!("Send credentials to {origin}? A redirect never takes them to another server.")
                    },
                )
            },
            |mut request, cancelled| {
                request.files = files;
                let origin = |address: &str| url::Url::parse(address).ok().map(|url| url.origin());
                let linked = origin(&request.url);
                let verify = |address: &str| match &link {
                    // The port may belong to another container by now.
                    Some(link) if origin(address) == linked => {
                        app.state::<super::Session>().verify_link(link, address)
                    }
                    _ => Ok(()),
                };
                verify(&request.url)?;
                crate::adapters::requests::follow(request, cancelled, 120, |next| {
                    verify(next).is_ok()
                })
            },
        )
    })
    .await
    .map_err(|_| "HTTP task interrupted.")?
    .map_err(Into::into)
}

#[tauri::command]
pub fn cancel_request(app: AppHandle, id: String) -> bool {
    app.state::<std::sync::Arc<Pending>>().cancel(&id)
}

fn bounds(start: u64, end: u64, margin: u64) -> crate::domain::Result<(String, String)> {
    if !(1..=9_999_999_999_999).contains(&start)
        || end < start
        || end - start > 60_000
        || !matches!(margin, 1 | 5 | 30)
    {
        return Err("Invalid request time window.".into());
    }
    let stamp = |ms: u64| format!("{}.{:03}", ms / 1000, ms % 1000);
    Ok((
        stamp(start.saturating_sub(margin * 1000)),
        stamp(end + margin * 1000),
    ))
}

#[tauri::command]
pub async fn request_logs(
    app: AppHandle,
    link: crate::domain::requests::Link,
    start: u64,
    end: u64,
    margin: u64,
) -> Reply<Vec<String>> {
    let (since, until) = bounds(start, end, margin)?;
    super::work(move || {
        let session = app.state::<super::Session>();
        let url = format!("http://127.0.0.1:{}/", link.port.host);
        session.verify_link(&link, &url)?;
        let client = session.reader(link.engine)?;
        if client.connection.generation != link.generation || client.server != link.server {
            return Err(crate::domain::CONTAINER_GONE.into());
        }
        let lines = client.window(&link.container, &since, &until)?;
        session.verify_link(&link, &url)?;
        Ok(lines)
    })
    .await
}

#[test]
fn request_windows_are_bounded_and_keep_milliseconds() {
    assert_eq!(
        bounds(1700000000010, 1700000002012, 1).unwrap(),
        ("1699999999.010".into(), "1700000003.012".into())
    );
    assert!(bounds(1, 61000, 1).is_err());
    assert!(bounds(2, 1, 1).is_err());
    assert!(bounds(1, 2, 2).is_err());
}

#[cfg(test)]
#[test]
#[ignore = "requires the labeled FastAPI fixture from scripts/check-orders.sh"]
fn orders_service() -> crate::domain::Result<()> {
    use crate::{
        adapters::Docker,
        application::Session,
        domain::{engine::Engine, requests::Link, Port},
    };
    use std::sync::atomic::AtomicBool;
    let id = std::env::var("STACKLAB_ORDERS_ID").map_err(|_| "Missing fixture ID")?;
    let host = std::env::var("STACKLAB_ORDERS_PORT").map_err(|_| "Missing port")?;
    let engine = match std::env::var("STACKLAB_TEST_ENGINE").as_deref() {
        Ok("podman") => Engine::Podman,
        Ok("native") => Engine::Native,
        Ok("local") => Engine::Local,
        _ => return Err("Select an engine.".into()),
    };
    let session = Session::<Docker>::default();
    let client = session.reader(engine)?;
    let mut link = Link {
        engine,
        container: id,
        server: client.server.clone(),
        generation: client.connection.generation.clone(),
        port: Port {
            host: host.clone(),
            ip: "127.0.0.1".into(),
            target: "8000/tcp".into(),
        },
    };
    let row = client
        .inspect(&[&link.container])?
        .pop()
        .ok_or("Fixture missing")?;
    let document=serde_json::json!({"engine":engine,"server":client.server,"name":row.name,"container":link.container,
        "port":link.port,"start":false,"checks":[{"path":"/orders/1","expect":200},{"path":"/orders/2","expect":404}]}).to_string();
    let pin = Some((engine, link.container.as_str(), link.generation.as_str()));
    let report = crate::application::workflow::run(&session, &document, pin, |_| true)?;
    assert!(report.passed);
    let redacted = serde_json::to_string(&report).unwrap();
    assert!(!redacted.contains("/orders") && !redacted.contains(&link.container));
    let origin = format!("http://127.0.0.1:{host}");
    for (path, status) in [
        ("/openapi.json", 200),
        ("/orders/1", 200),
        ("/orders/2", 404),
    ] {
        let draft:Draft=serde_json::from_value(serde_json::json!({"id":uuid::Uuid::new_v4().to_string(),
            "url":format!("{origin}{path}"),"method":"GET","format":"none","headers":[],"params":[],"body":""})).unwrap();
        let request = draft.validate()?;
        session.verify_link(&link, &request.url)?;
        let reply = crate::adapters::requests::send(request, &AtomicBool::new(false))?;
        assert_eq!(reply.status, status);
        if path == "/openapi.json" {
            assert!(reply.body.contains("/orders/{id}"));
        }
        let (since, until) = bounds(reply.start, reply.end, 1)?;
        let mut found = false;
        for _ in 0..10 {
            let lines = client.window(&link.container, &since, &until)?;
            if lines
                .iter()
                .any(|l| l.contains(&format!("GET {path} {status}")))
            {
                found = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        assert!(found, "Missing correlated log for {path}");
    }
    if let Ok(previous) = std::env::var("STACKLAB_PREVIOUS_ID") {
        assert_ne!(previous, link.container);
        link.container = previous;
        assert!(session.verify_link(&link, &origin).is_err());
        link.port.host = "18080".into();
        assert!(session
            .verify_link(&link, "http://127.0.0.1:18080")
            .is_err());
    }
    Ok(())
}

#[tauri::command]
pub async fn grpc_call(
    app: AppHandle,
    address: String,
    method: String,
    plaintext: bool,
    message: String,
    source: Option<String>,
) -> Reply<String> {
    crate::adapters::grpc::validate(&address, &method, plaintext)?;
    let action = if method.is_empty() {
        "List services"
    } else {
        &method
    };
    let prompt = format!("{action} on {address}?");
    super::work(move || {
        if super::confirm(&app, "Review gRPC destination", prompt) {
            Ok(())
        } else {
            Err(crate::domain::CANCELLED.into())
        }
    })
    .await?;
    if let Some(source) = source {
        return crate::adapters::proto::invoke(address, method, plaintext, message, source)
            .await
            .map_err(Into::into);
    }
    super::work(move || crate::adapters::grpc::call(address, method, plaintext, message)).await
}

#[tauri::command]
pub async fn proto_methods(source: String) -> Reply<Vec<String>> {
    super::work(move || crate::adapters::proto::methods(&source)).await
}

use crate::adapters::streams::Streams;
#[tauri::command]
pub async fn stream_open(
    app: AppHandle,
    session: String,
    address: String,
    output: tauri::ipc::Channel<(String, String)>,
) -> Reply<()> {
    let url = crate::adapters::streams::destination(&address)?;
    let streams = app.state::<Streams>();
    let input = streams.start(&session)?;
    let destination = url.origin().ascii_serialization();
    let dialog = app.clone();
    let result = async {
        super::work(move || {
            if super::confirm(
                &dialog,
                "Review stream destination",
                format!("Connect to {destination}?"),
            ) {
                Ok(())
            } else {
                Err(crate::domain::CANCELLED.into())
            }
        })
        .await?;
        if input.is_closed() {
            return Ok(());
        }
        crate::adapters::streams::run(url, input, |name, data| {
            output
                .send((name.to_owned(), data))
                .map_err(|_| "Stream viewer closed.".to_owned())
        })
        .await
        .map_err(super::Failure::from)
    }
    .await;
    streams.control(&session, None)?;
    result
}
#[tauri::command]
pub fn stream_control(app: AppHandle, session: String, text: Option<String>) -> Reply<()> {
    app.state::<Streams>()
        .control(&session, text)
        .map_err(Into::into)
}
