use super::error::Reply;
use crate::{
    application::requests::Pending,
    domain::requests::{Draft, Response},
};
use tauri::{AppHandle, Manager};

#[tauri::command]
pub async fn send_request(app: AppHandle, draft: Draft) -> Reply<Response> {
    // Register before scheduling work so an immediate cancel can find this ID.
    let pending = app.state::<std::sync::Arc<Pending>>().inner().clone();
    let ticket = pending.start(&draft.id)?;
    let dialog = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        ticket.send(
            draft,
            |origin| {
                super::confirm(
                    &dialog,
                    "Review origin",
                    format!("Send session credentials to {origin}? Redirects are disabled."),
                )
            },
            crate::adapters::requests::send,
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
