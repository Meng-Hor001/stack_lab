//! One way to restore any backup file. The person picks a file, or the newest copy of a schedule,
//! and the page only learns what is in it. It never gets or sends a path.
use super::*;
use crate::adapters::{
    opened::{peek, Kind, Opened},
    volume_schedule::Plans,
};
use serde::Serialize;
use std::path::PathBuf;

/// The file that was opened last. Only this one can be restored.
static OPENED: Mutex<Option<(String, PathBuf)>> = Mutex::new(None);

#[derive(Serialize)]
pub struct Chosen {
    id: String,
    #[serde(flatten)]
    backup: Opened,
}

#[tauri::command]
pub async fn open_backup(app: AppHandle, schedule: Option<String>) -> Reply<Chosen> {
    work(move || {
        let path = if let Some(id) = schedule {
            let folder = app
                .path()
                .app_local_data_dir()
                .map_err(|_| "Local storage unavailable.")?;
            Plans(folder)
                .list()?
                .into_iter()
                .find(|plan| plan.id == id)
                .and_then(|plan| plan.files.into_iter().rev().find(|file| file.is_file()))
                .ok_or("No saved copy was found. If you moved the files, choose Restore a backup and pick one.")?
        } else {
            app.dialog()
                .file()
                .set_title("Choose a backup to restore")
                .add_filter("StackLab backups", &["slvolume", "slbackup"])
                .blocking_pick_file()
                .ok_or(CANCELLED)?
                .into_path()
                .map_err(|_| "Choose a file on this computer.")?
        };
        let backup = peek(&path)?;
        let id = uuid::Uuid::new_v4().to_string();
        *OPENED.lock().map_err(|_| BUSY)? = Some((id.clone(), path));
        Ok(Chosen { id, backup })
    })
    .await
}

/// Creates a new volume, or a new stopped container, from the opened file. It never replaces one.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn restore_backup(
    app: AppHandle,
    engine: Engine,
    server: String,
    generation: String,
    backup: String,
    name: String,
    password: Option<String>,
    job: String,
) -> Reply<String> {
    work(move || {
        let path = OPENED
            .lock()
            .map_err(|_| BUSY)?
            .as_ref()
            .filter(|(id, _)| *id == backup)
            .map(|(_, path)| path.clone())
            .ok_or("Choose the backup file again.")?;
        let kind = peek(&path)?.kind;
        if kind == Kind::Container && engine == Engine::Remote {
            return Err("Container backups can only be restored on this computer.".into());
        }
        transfer(job, |task| {
            let docker = app.state::<Session>().reader(engine)?;
            if docker.server != server || docker.connection.generation != generation {
                return Err(CONTAINER_GONE.into());
            }
            match kind {
                Kind::Volume => {
                    docker
                        .load_volume_locked(&name, &path, task, password.map(Into::into), |_| true)
                }
                Kind::Container => docker.restore(&name, &path, task),
            }
        })
    })
    .await
}
