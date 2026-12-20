use super::*;
use crate::adapters::compose::{project, workspace::Projects};
use age::secrecy::SecretString;
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::mpsc,
    time::{Duration, UNIX_EPOCH},
};

const IO: &str = "Cannot access project backup storage.";
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    operation: String,
    #[serde(default)]
    password: String,
    #[serde(default)]
    token: String,
    #[serde(default)]
    profiles: Vec<String>,
    #[serde(default)]
    hours: u64,
    #[serde(default)]
    keep: usize,
    #[serde(default)]
    file: String,
}
fn archive_name(s: &str) -> bool {
    s.strip_suffix(".slproject")
        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok() && id.len() == 36)
}
impl Request {
    pub fn valid(&self) -> bool {
        if self.password.len() > 1024
            || self.profiles.len() > 64
            || self.profiles.iter().any(|p| {
                p.is_empty()
                    || p.len() > 128
                    || !p
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
            })
        {
            return false;
        }
        match self.operation.as_str() {
            "status" | "cancel" => true,
            "save" | "schedule" => {
                self.password.chars().count() >= 12
                    && uuid::Uuid::parse_str(&self.token).is_ok()
                    && (self.operation == "save"
                        || matches!(self.hours, 1 | 24 | 168) && (1..=30).contains(&self.keep))
            }
            "verify" | "restore" => {
                !self.password.is_empty() && (self.file.is_empty() || archive_name(&self.file))
            }
            "export" => archive_name(&self.file),
            _ => false,
        }
    }
}
struct Schedule {
    _cancel: mpsc::Sender<()>,
    label: String,
    last: Arc<Mutex<String>>,
}
static SCHEDULE: Mutex<Option<Schedule>> = Mutex::new(None);

fn history(root: &Path) -> Result<Vec<Value>> {
    let mut rows = vec![];
    for item in fs::read_dir(root).map_err(|_| IO)?.flatten() {
        let id = item.file_name().to_string_lossy().into_owned();
        if !archive_name(&id) || !item.file_type().is_ok_and(|t| t.is_file()) {
            continue;
        }
        let meta = item.metadata().map_err(|_| IO)?;
        let time = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .unwrap_or_default()
            .as_secs();
        rows.push(json!({"file":id,"time":time,"size":meta.len()}));
    }
    rows.sort_by_key(|r| std::cmp::Reverse(r["time"].as_u64()));
    Ok(rows)
}
fn next(root: &Path) -> PathBuf {
    root.join(format!("{}.slproject", uuid::Uuid::new_v4()))
}

fn status(root: &Path, message: String) -> Result<Value> {
    let jobs = SCHEDULE.lock().map_err(|_| BUSY)?;
    let schedule = jobs.as_ref().map(|job| {
        format!(
            "{} · {}",
            job.label,
            job.last.lock().map(|s| s.clone()).unwrap_or_default()
        )
    });
    Ok(json!({"message":message,"schedule":schedule,"history":history(root)?}))
}

#[tauri::command]
pub async fn project_archive(
    app: AppHandle,
    engine: Engine,
    server: String,
    generation: String,
    request: Request,
) -> Reply<Value> {
    work(move || handle(app, engine, server, generation, request)).await
}

fn handle(
    app: AppHandle,
    engine: Engine,
    server: String,
    generation: String,
    request: Request,
) -> Result<Value> {
    if !request.valid() {
        return Err("Invalid backup settings.".into());
    }
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|_| IO)?
        .join("project-backups");
    fs::create_dir_all(&root).map_err(|_| IO)?;
    let op = request.operation.as_str();
    if op == "status" {
        return status(&root, String::new());
    }
    if op == "cancel" {
        if !confirm(
            &app,
            "Stop schedule",
            "Stop future backups? Any backup already in progress will finish.",
        ) {
            return Err(CANCELLED.into());
        }
        SCHEDULE.lock().map_err(|_| BUSY)?.take();
        return status(&root, "Schedule stopped.".into());
    }
    let picker = app
        .dialog()
        .file()
        .add_filter("StackLab project", &["slproject"]);
    let stored = root.join(&request.file);
    if !request.file.is_empty() && !fs::symlink_metadata(&stored).is_ok_and(|m| m.is_file()) {
        return Err(IO.into());
    }
    if op == "export" {
        let path = picker
            .set_file_name(&request.file)
            .blocking_save_file()
            .ok_or(CANCELLED)?
            .into_path()
            .map_err(|_| IO)?;
        let mut tmp = tempfile::NamedTempFile::new_in(path.parent().ok_or(IO)?).map_err(|_| IO)?;
        std::io::copy(&mut fs::File::open(stored).map_err(|_| IO)?, &mut tmp).map_err(|_| IO)?;
        tmp.persist_noclobber(path)
            .map_err(|_| "Choose a new backup filename.")?;
        return status(&root, "Encrypted project exported.".into());
    }
    let secret = SecretString::from(request.password);
    let session = app.state::<Session>();
    let check = |d: &crate::adapters::Docker| -> Result<()> {
        if d.server != server || d.connection.generation != generation {
            return Err(CONTAINER_GONE.into());
        }
        Ok(())
    };
    if matches!(op, "restore" | "verify") {
        let file = if request.file.is_empty() {
            picker
                .blocking_pick_file()
                .ok_or(CANCELLED)?
                .into_path()
                .map_err(|_| IO)?
        } else {
            stored
        };
        let archive = project::open(&file, secret)?;
        let summary = archive.summary();
        if op == "verify" {
            return status(&root, format!("Verified {summary}"));
        }
        let folder = app
            .dialog()
            .file()
            .blocking_pick_folder()
            .ok_or(CANCELLED)?
            .into_path()
            .map_err(|_| IO)?;
        let name = format!("recovery_{}", uuid::Uuid::new_v4().simple());
        if !confirm(&app,"Restore a trusted project",format!("{summary}\nCreate {name} on {} in {}? Images may affect local tags. The new Compose file contains resolved secrets in plain text. External networks become private project networks. Services stay stopped.",engine.label(),folder.display())){return Err(CANCELLED.into());}
        let message = session.access(engine, |d| {
            check(d)?;
            archive
                .restore(d, &folder, &name)
                .map_err(|e| format!("{e} Check {name} for partial recovery."))
        })?;
        return status(&root, message);
    }
    let selection = app
        .state::<Projects>()
        .0
        .try_lock()
        .map_err(|_| BUSY)?
        .clone()
        .ok_or("Open a project first.")?;
    let token = request.token;
    let profiles = request.profiles;
    let model = session.access(engine, |d| {
        check(d)?;
        selection.backup_model(d, &token, &profiles)
    })?;
    let summary = crate::adapters::compose::review(&model)?.2;
    let hours = request.hours;
    let keep = request.keep;
    let label = format!(
        "{} on {} every {hours}h, keep {keep}",
        model["name"],
        engine.label()
    );
    let action = if op == "save" {
        "Save one encrypted copy?".to_string()
    } else {
        format!("Back up now and schedule {label} while StackLab is open? Older copies from this schedule will be deleted. Replaces the current schedule.")
    };
    if !confirm(&app,"Project backup",format!("{action}\n{} on {}\n{summary}\nIncludes resolved secrets, stopped container files and named volumes. Keep the password safe.",model["name"],engine.label())){return Err(CANCELLED.into());}
    let save = move |app: &AppHandle, path: &Path| {
        app.state::<Session>().access(engine, |d| {
            let current = selection.backup_model(d, &token, &profiles)?;
            if current != model {
                return Err("Project changed. Renew the schedule.".into());
            }
            project::save(d, &current, path, secret.clone())
        })
    };
    let first = next(&root);
    save(&app, &first)?;
    if op == "save" {
        return status(&root, "Encrypted backup saved to history.".into());
    }
    let (tx, rx) = mpsc::channel();
    let last = Arc::new(Mutex::new("Initial backup saved".into()));
    let state = last.clone();

    std::thread::Builder::new()
        .name("project-backups".into())
        .spawn(move || {
            recurring(
                rx,
                Duration::from_secs(hours * 3600),
                first,
                keep,
                state,
                |path| save(&app, path),
            );
        })
        .map_err(|_| "Initial copy saved. Could not start schedule.")?;
    *SCHEDULE.lock().map_err(|_| BUSY)? = Some(Schedule {
        _cancel: tx,
        label,
        last,
    });
    status(&root, "Schedule started.".into())
}

fn recurring(
    rx: mpsc::Receiver<()>,
    interval: Duration,
    first: PathBuf,
    keep: usize,
    state: Arc<Mutex<String>>,
    mut save: impl FnMut(&Path) -> Result<()>,
) {
    let Some(root) = first.parent().map(Path::to_owned) else {
        return;
    };
    let mut copies = std::collections::VecDeque::from([first]);
    while let Err(mpsc::RecvTimeoutError::Timeout) = rx.recv_timeout(interval) {
        let path = next(&root);
        let message = match save(&path) {
            Err(e) => format!("Skipped · {e}"),
            Ok(()) => {
                copies.push_back(path);
                let mut message = "Backup saved";
                while copies.len() > keep {
                    match fs::remove_file(&copies[0]) {
                        Ok(()) => (),
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                        Err(_) => {
                            message = "Saved, retention cleanup failed";
                            break;
                        }
                    }
                    copies.pop_front();
                }
                message.into()
            }
        };
        if let Ok(mut s) = state.lock() {
            *s = message;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retention_only_prunes_successful_schedule_copies() {
        let dir = tempfile::tempdir().unwrap();
        let manual = next(dir.path());
        let first = next(dir.path());
        for file in [&manual, &first] {
            fs::write(file, "fixture").unwrap();
        }
        let (tx, rx) = mpsc::channel();
        let state = Arc::new(Mutex::new(String::new()));
        let mut calls = 0;
        recurring(
            rx,
            Duration::ZERO,
            first.clone(),
            1,
            state.clone(),
            |path| {
                calls += 1;
                if calls == 1 {
                    return Err("Busy".into());
                }
                assert!(first.is_file());
                fs::write(path, "second").unwrap();
                tx.send(()).unwrap();
                Ok(())
            },
        );
        assert_eq!(calls, 2);
        assert_eq!(history(dir.path()).unwrap().len(), 2);
        assert!(manual.is_file() && !first.exists());
        assert_eq!(*state.lock().unwrap(), "Backup saved");
    }
    #[test]
    fn validate_schedule_and_file_scope() {
        let valid = |v| serde_json::from_value::<Request>(v).is_ok_and(|r| r.valid());
        let mut request = json!({"operation":"schedule","hours":24,"keep":3,"password":"example password","token":uuid::Uuid::new_v4().to_string()});
        assert!(valid(request.clone()));
        request["keep"] = json!(0);
        assert!(!valid(request));
        assert!(!valid(
            json!({"operation":"export","file":"../backup.slproject"})
        ));
        assert!(!valid(
            json!({"operation":"restore","password":"secret","path":"/tmp/a"})
        ));
    }
}
