use super::{work, AppHandle, Engine, Manager, Reply, Session};
use crate::adapters::terminal::{Control, Open, Terminals};
use tauri::ipc::Channel;

#[tauri::command]
pub async fn ssh_terminal_open(
    app: AppHandle,
    target: crate::adapters::terminal::SshTarget,
    cols: u16,
    rows: u16,
    output: Channel<Option<Vec<u8>>>,
) -> Reply<String> {
    work(move || {
        app.state::<Terminals>()
            .open_ssh(target, cols, rows, move |chunk| output.send(chunk).is_ok())
    })
    .await
}

#[tauri::command]
pub async fn local_terminal_open(
    app: AppHandle,
    cols: u16,
    rows: u16,
    output: Channel<Option<Vec<u8>>>,
) -> Reply<String> {
    work(move || {
        app.state::<Terminals>()
            .open_local(cols, rows, move |chunk| output.send(chunk).is_ok())
    })
    .await
}

#[tauri::command]
pub async fn terminal_open(
    app: AppHandle,
    engine: Engine,
    id: String,
    spec: Open,
    output: Channel<Option<Vec<u8>>>,
) -> Reply<String> {
    work(move || {
        app.state::<Session>().access(engine, |docker| {
            app.state::<Terminals>()
                .open(docker, &id, &spec, move |chunk| output.send(chunk).is_ok())
        })
    })
    .await
}

#[tauri::command]
pub fn terminal_control(app: AppHandle, session: String, action: Control) -> Reply<()> {
    app.state::<Terminals>()
        .control(&session, action)
        .map_err(Into::into)
}

use crate::adapters::{
    keychain::{self, Task},
    sqlite::{
        identities::{Identity, IdentityAction},
        Sqlite,
    },
};

#[tauri::command]
pub async fn ssh_keys() -> Reply<keychain::Inventory> {
    work(keychain::inventory).await
}

#[tauri::command]
pub async fn ssh_identities(
    app: AppHandle,
    workspace: String,
    action: IdentityAction,
) -> Reply<Vec<Identity>> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "App data folder unavailable.")?;
    work(move || Sqlite::begin(&dir.join("workspaces.sqlite3"))?.identities(&workspace, action))
        .await
}

#[tauri::command]
pub async fn ssh_key_open(
    app: AppHandle,
    task: Task,
    cols: u16,
    rows: u16,
    output: Channel<Option<Vec<u8>>>,
) -> Reply<String> {
    work(move || {
        app.state::<Terminals>().spawn(
            task.command()?,
            crate::adapters::terminal::size(cols, rows)?,
            move |chunk| output.send(chunk).is_ok(),
        )
    })
    .await
}

#[tauri::command]
pub async fn ssh_import(app: AppHandle) -> Reply<String> {
    use tauri_plugin_dialog::DialogExt;
    work(move||{
        let file=app.dialog().file().set_title("Import OpenSSH private key").blocking_pick_file()
            .ok_or(crate::domain::CANCELLED)?.into_path().map_err(|_|"Select a local file.")?;
        if !super::confirm(&app,"Import SSH key",format!("Copy {} into ~/.ssh with a new filename? The original file and its passphrase protection stay unchanged.",file.display())) {
            return Err(crate::domain::CANCELLED.into());
        }
        keychain::import(&file,&keychain::directory()?)
    }).await
}
