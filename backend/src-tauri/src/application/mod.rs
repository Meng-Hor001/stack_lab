use crate::{adapters::Docker, domain::*};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
#[derive(Default)]
pub struct Session(Mutex<Option<Docker>>);
impl Session {
    pub fn access<T>(&self, f: impl FnOnce(&Docker) -> Result<T>) -> Result<T> {
        let mut guard = self
            .0
            .try_lock()
            .map_err(|_| "Docker is busy. Retry shortly.")?;
        if guard.is_none() {
            *guard = Some(Docker::connect()?)
        }
        let docker = guard.as_ref().unwrap();
        docker.verify()?;
        f(docker)
    }
}
pub fn change(
    docker: &Docker,
    id: &str,
    name: &str,
    action: Action,
    confirm: impl FnOnce(String) -> bool,
) -> Result<String> {
    let inspect = || {
        docker
            .inspect(&[id])?
            .pop()
            .filter(|row| row.id == id && row.name == name)
            .ok_or_else(|| String::from("Target changed. Refresh."))
    };
    let before = inspect()?;
    if !action.allowed(&before.state) {
        return Err("State changed. Refresh before retrying.".into());
    }
    let time = Instant::now();
    if action != Action::Start
        && !confirm(format!(
            "{action:?} {} ({}) on Local Docker {}?\n{}",
            before.name,
            &id[..12],
            docker.server,
            if action == Action::Remove {
                "The writable layer will be lost. Volumes are retained."
            } else {
                "Active connections may be interrupted."
            }
        ))
    {
        return Err("Cancelled.".into());
    }
    if inspect()? != before || time.elapsed() > Duration::from_secs(60) {
        return Err("Confirmation expired or container changed. Refresh.".into());
    }
    docker.change(action, &before)
}
