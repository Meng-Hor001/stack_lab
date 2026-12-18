use super::{work, AppHandle, Engine, Manager, Reply, Session};
use crate::adapters::terminal::{Control, Open, Terminals};
use tauri::ipc::Channel;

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
