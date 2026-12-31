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
            "Replace the manual backup with the current workspaces, API libraries and container references?".to_owned(),
        ),
        Action::Restore => Some(
            "Recover missing workspaces, their API libraries and references? Existing names, IDs and Docker data will stay unchanged.".to_owned(),
        ),
        Action::Delete { id } => {
            let preview = open()?;
            let credentials = preview.credential_ids(id)?;
            let before = preview.finish()?;
            if before.active != *id || before.items.len() < 2 {
                return Err("Select a deletable workspace first.".into());
            }
            let item = before.items.into_iter().find(|w| w.id == *id).ok_or("Workspace missing.")?;
            let msg = format!(
                "Delete workspace “{}” ({}) including its API library, history, {} saved API credentials and references? Docker resources stay unchanged.",
                item.name, item.id, credentials.len()
            );
            target = Some((item, before.pins,credentials));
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
    if let Some((item, pins, credentials)) = target {
        let snap = store.snapshot()?;
        if store.credential_ids(&item.id)? != credentials
            || snap.active != item.id
            || snap.pins != pins
            || !snap
                .items
                .iter()
                .any(|w| w.id == item.id && w.name == item.name)
        {
            return Err("Workspace changed. Refresh before deleting.".into());
        }
    }
    let switch = matches!(
        action,
        Action::Select { .. } | Action::Create { .. } | Action::Delete { .. }
    );
    let cleanup = matches!(action, Action::List | Action::Delete { .. });
    let result = match action {
        Action::Backup => store.backup(&path).and_then(|_| store.finish()),
        Action::Restore => store.recover_missing(&path).and_then(|_| store.finish()),
        _ => apply(store, action),
    };
    if switch && result.is_ok() {
        app.state::<crate::adapters::https::Proxy>().stop();
    }
    if cleanup && result.is_ok() {
        if let Ok(db) = open() {
            let _ = db.retry_key_deletions();
        }
    }
    result.map_err(|msg| Failure::new(Code::Storage, msg))
}

#[tauri::command]
pub async fn api_library(
    app: tauri::AppHandle,
    workspace: String,
    revision: u32,
    document: Option<String>,
) -> Reply<(u32, Option<String>)> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "App data folder unavailable.")?;
    super::work(move || {
        Sqlite::begin(&dir.join("workspaces.sqlite3"))?.library(&workspace, revision, document)
    })
    .await
}

fn log_export(
    json: &serde_json::Value,
    document: &str,
) -> crate::domain::Result<(&'static str, String)> {
    let lines = json["lines"]
        .as_array()
        .filter(|lines| !lines.is_empty() && lines.len() <= 5000)
        .ok_or("Expected 1 to 5000 log lines.")?;
    let rows = lines
        .iter()
        .map(|line| line.as_str().ok_or("Invalid log line."))
        .collect::<Result<Vec<_>, _>>()?;
    match json["type"].as_str() {
        Some("txt") => Ok(("stacklab-logs.txt", rows.join("\n"))),
        Some("json") => Ok(("stacklab-logs.json", document.to_owned())),
        _ => Err("Invalid log format.".into()),
    }
}

fn response_export(json: &serde_json::Value) -> crate::domain::Result<(&'static str, String)> {
    let body = json["body"].as_str().ok_or("Invalid response.")?;
    let name = match json["type"].as_str() {
        Some("json") => "response.json",
        Some("csv") => "response.csv",
        Some("txt") => "response.txt",
        _ => return Err("Invalid response format.".into()),
    };
    Ok((name, body.to_owned()))
}

#[test]
fn response_exports_use_known_types() {
    let mut data = serde_json::json!({"type":"csv","body":"id\r\n1\r\n"});
    assert_eq!(
        response_export(&data).unwrap(),
        ("response.csv", "id\r\n1\r\n".into())
    );
    data["type"] = "sh".into();
    assert!(response_export(&data).is_err());
    data["type"] = "txt".into();
    data["body"] = 1.into();
    assert!(response_export(&data).is_err());
}

fn compose_export(json: &serde_json::Value) -> crate::domain::Result<String> {
    json["document"]
        .as_str()
        .filter(|text| text.starts_with("services:\n") && text.len() <= 65536)
        .map(str::to_owned)
        .ok_or("Expected a Compose file up to 64 KiB.".into())
}

#[test]
fn compose_export_accepts_only_services() {
    let good = "services:\n  \"api\":\n    image: \"api:1\"\n";
    assert_eq!(
        compose_export(&serde_json::json!({"document":good})).unwrap(),
        good
    );
    for bad in [
        serde_json::json!({}),
        serde_json::json!({"document":"#!/bin/sh"}),
        serde_json::json!({"document":1}),
    ] {
        assert!(compose_export(&bad).is_err());
    }
}

#[test]
fn log_exports_match_preview() {
    let mut data = serde_json::json!({"type":"txt","lines":["first","second"]});
    assert_eq!(
        log_export(&data, "").unwrap(),
        ("stacklab-logs.txt", "first\nsecond".into())
    );
    data["type"] = "json".into();
    let doc = data.to_string();
    assert_eq!(
        log_export(&data, &doc).unwrap(),
        ("stacklab-logs.json", doc)
    );
    data["type"] = "exe".into();
    assert!(log_export(&data, "").is_err());
    data["type"] = "txt".into();
    data["lines"] = serde_json::json!([1]);
    assert!(log_export(&data, "").is_err());
}

#[tauri::command]
pub async fn export_collection(app: tauri::AppHandle, document: String) -> Reply<()> {
    use std::io::Write;
    use tauri_plugin_dialog::DialogExt;
    super::work(move || {
        let json: serde_json::Value =
            serde_json::from_str(&document).map_err(|_| "Invalid export data.")?;
        let filename = if json.get("_postman_variable_scope").and_then(|v| v.as_str())
            == Some("environment")
        {
            "environment.postman_environment.json"
        } else if json["checks"].is_array() && json["container"].is_string() {
            "stacklab-workflow.json"
        } else if json["format"] == "stacklab-run-v1" {
            "stacklab-run.json"
        } else if json["format"] == "stacklab-diagnostics-v1" {
            "stacklab-diagnostics.json"
        } else if json["version"] == "1" && json["items"].is_array() {
            "collection.bruno.json"
        } else if json.pointer("/info/schema").is_some() {
            "collection.postman_collection.json"
        } else {
            "collection.json"
        };
        let (filename, document) = if json["format"] == "stacklab-logs-v1" {
            log_export(&json, &document)?
        } else if json["format"] == "stacklab-response-v1" {
            response_export(&json)?
        } else if json["format"] == "stacklab-compose-v1" {
            ("compose.yaml", compose_export(&json)?)
        } else {
            (filename, document)
        };
        let (label, ext) = if filename.ends_with(".txt") {
            ("Text", "txt")
        } else if filename.ends_with(".csv") {
            ("CSV", "csv")
        } else if filename.ends_with(".yaml") {
            ("Compose file", "yaml")
        } else {
            ("JSON", "json")
        };
        let file = app
            .dialog()
            .file()
            .add_filter(label, &[ext])
            .set_file_name(filename)
            .blocking_save_file()
            .ok_or(CANCELLED)?
            .into_path()
            .map_err(|_| "Select a local file.")?;
        if file.extension().and_then(|s| s.to_str()) != Some(ext) {
            return Err(format!("Choose a file ending in .{ext}."));
        }
        let mut options = std::fs::OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut out = options
            .open(file)
            .map_err(|_| "Choose a new filename in a writable folder.")?;
        out.write_all(document.as_bytes())
            .map_err(|_| "Could not write the export file.".into())
    })
    .await
}

#[tauri::command]
pub async fn request_history(
    app: tauri::AppHandle,
    workspace: String,
    action: crate::adapters::sqlite::history::Action,
) -> Reply<crate::adapters::sqlite::history::History> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "App data folder unavailable.")?;
    super::work(move || Sqlite::begin(&dir.join("workspaces.sqlite3"))?.history(&workspace, action))
        .await
}
