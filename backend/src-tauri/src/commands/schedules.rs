//! Repeating volume backups.
use super::*;
use crate::adapters::{
    volume::Lock,
    volume_schedule::{self as schedule, Plan, Plans},
};
use serde::{Deserialize, Serialize};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    List,
    Add {
        engine: Engine,
        server: String,
        name: String,
        created: String,
        hours: u64,
        keep: usize,
        password: Option<String>,
        job: String,
    },
    Remove {
        id: String,
    },
}

/// Long enough that a stolen file cannot be opened by guessing.
pub fn strong(password: &str) -> bool {
    password.len() <= 1024 && password.chars().count() >= 12
}
fn is_uuid(text: &str) -> bool {
    text.len() == 36 && uuid::Uuid::parse_str(text).is_ok()
}

impl Request {
    pub fn valid(&self) -> bool {
        match self {
            Self::List => true,
            Self::Remove { id } => is_uuid(id),
            Self::Add {
                engine,
                server,
                name,
                created,
                hours,
                keep,
                password,
                job,
            } => {
                // A schedule never opens an SSH connection by itself.
                *engine != Engine::Remote
                    && (1..=1024).contains(&server.len())
                    && crate::adapters::backup::valid_name(name)
                    && (1..=128).contains(&created.len())
                    && matches!(hours, 1 | 24 | 168)
                    && (1..=30).contains(keep)
                    && password.as_deref().is_none_or(strong)
                    && is_uuid(job)
            }
        }
    }
}

/// What the page may know. Paths of single files stay here.
#[derive(Serialize)]
pub struct View {
    id: String,
    place: &'static str,
    server: String,
    name: String,
    created: String,
    hours: u64,
    keep: usize,
    folder: String,
    locked: bool,
    saved: u64,
    message: String,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs())
}
fn plans(app: &AppHandle) -> Result<Plans> {
    app.path()
        .app_local_data_dir()
        .map(Plans)
        .map_err(|_| "Local storage unavailable.".into())
}

/// Runs one backup and stores how it went.
fn run(app: &AppHandle, plans: &Plans, plan: &mut Plan, task: &Job) -> Result<()> {
    let result = (|| {
        let docker = app.state::<Session>().reader(plan.engine)?;
        docker.run_schedule(plan, now(), task, |plan| plans.update(plan))
    })();
    plan.tried = now();
    plan.message = result.as_ref().err().cloned().unwrap_or_default();
    plans.update(plan)?;
    result
}

fn list(plans: &Plans) -> Result<Vec<View>> {
    Ok(plans
        .list()?
        .into_iter()
        .map(|plan| View {
            place: plan.engine.label(),
            folder: plan.folder.display().to_string(),
            id: plan.id,
            server: plan.server,
            name: plan.name,
            created: plan.created,
            hours: plan.hours,
            keep: plan.keep,
            locked: plan.lock.is_some(),
            saved: plan.saved,
            message: plan.message,
        })
        .collect())
}

#[tauri::command]
pub async fn volume_schedule(app: AppHandle, request: Request) -> Reply<Vec<View>> {
    work(move || {
        let plans = plans(&app)?;
        match request {
            Request::List => {}
            Request::Remove { id } => {
                let plan = plans.list()?.into_iter().find(|p| p.id == id);
                if let Some(plan) = plan {
                    if !confirm(
                        &app,
                        "Stop schedule",
                        format!(
                            "Stop the backups of {}? The files that were already saved stay in {}.",
                            plan.name,
                            plan.folder.display()
                        ),
                    ) {
                        return Err(CANCELLED.into());
                    }
                    plans.remove(&id)?;
                }
            }
            Request::Add {
                engine,
                server,
                name,
                created,
                hours,
                keep,
                password,
                job,
            } => transfer(job, |task| {
                let folder = app
                    .dialog()
                    .file()
                    .set_title("Choose where to keep the backups")
                    .blocking_pick_folder()
                    .ok_or(CANCELLED)?
                    .into_path()
                    .map_err(|_| "Choose a folder on this computer.")?;
                if !schedule::usable(&folder) {
                    return Err("Choose a folder on this computer.".into());
                }
                let often = match hours {
                    1 => "every hour",
                    24 => "every day",
                    _ => "every week",
                };
                if !confirm(
                    &app,
                    "Schedule backup",
                    format!(
                        "Back up {name} on {} now, and then {often} while StackLab is open?\nContainers that use it stop during each backup and start again after it.\nStackLab keeps the newest {keep} in {} and deletes older ones it made.\n{}",
                        engine.label(),
                        folder.display(),
                        if password.is_some() {
                            "StackLab does not save the password. Without it, nobody can open these backups, not even StackLab."
                        } else {
                            "The files have no password and may contain secrets."
                        }
                    ),
                ) {
                    return Err(CANCELLED.into());
                }
                let lock = password
                    .map(|text| Lock::new(text.into()))
                    .transpose()?;
                let mut plan = Plan {
                    id: uuid::Uuid::new_v4().to_string(),
                    engine,
                    server,
                    name,
                    created,
                    hours,
                    keep,
                    folder,
                    lock,
                    saved: 0,
                    tried: now(),
                    message: String::new(),
                    files: vec![],
                    stopped: vec![],
                };
                plans.add(&plan)?;
                let result = run(&app, &plans, &mut plan, task);
                // Keep the schedule only when its first backup worked.
                if plan.saved == 0 {
                    plans.remove(&plan.id)?;
                }
                result
            })?,
        }
        list(&plans)
    })
    .await
}

/// Checks every minute for backups that are due. It waits while another transfer runs.
pub fn watch(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("volume-schedules".into())
        .spawn(move || {
            // Containers that a closed StackLab left stopped do not wait for the next try.
            let mut opened = true;
            loop {
                std::thread::sleep(Duration::from_secs(if opened { 10 } else { 60 }));
                let first = std::mem::take(&mut opened);
                let Ok(plans) = plans(&app) else { continue };
                for plan in plans.list().unwrap_or_default() {
                    if !(plan.due(now()) || first && !plan.stopped.is_empty()) {
                        continue;
                    }
                    let _ = transfer(uuid::Uuid::new_v4().to_string(), |task| {
                        // The user may have stopped it while an earlier backup ran.
                        match plans.list()?.into_iter().find(|p| p.id == plan.id) {
                            Some(mut current) => run(&app, &plans, &mut current, task),
                            None => Ok(()),
                        }
                    });
                }
            }
        });
}

#[cfg(test)]
#[test]
fn schedule_requests_are_checked() {
    use serde_json::json;
    let valid = |v| serde_json::from_value::<Request>(v).is_ok_and(|r| r.valid());
    let id = uuid::Uuid::new_v4().to_string();
    let add = |key: &str, value: serde_json::Value| {
        let mut request = json!({"kind":"add","engine":"local","server":"s","name":"orders","created":"now",
            "hours":24,"keep":7,"password":"example password","job":id});
        request[key] = value;
        valid(request)
    };
    assert!(valid(json!({"kind":"list"})) && valid(json!({"kind":"remove","id":id})));
    assert!(!valid(json!({"kind":"remove","id":"../x"})));
    assert!(add("hours", json!(1)) && add("password", json!(null)));
    for (key, value) in [
        ("engine", json!("remote")),
        ("hours", json!(0)),
        ("keep", json!(0)),
        ("keep", json!(31)),
        ("password", json!("short")),
        ("name", json!("--all")),
        ("folder", json!("/etc")),
    ] {
        assert!(!add(key, value), "{key}");
    }
}
