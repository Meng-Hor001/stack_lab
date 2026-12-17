pub mod workspace;
use crate::adapters::engine::{self, Engine};
use crate::{adapters::Docker, domain::*};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
#[derive(Default)]
pub struct Session([Mutex<Option<Docker>>; 5]);
impl Session {
    pub fn manage_stacklab(&self, target: Engine, start: bool) -> Result<()> {
        let mut guard = self.0[target as usize]
            .try_lock()
            .map_err(|_| "Engine is busy.")?;
        target.socket()?;
        match (target, start) {
            #[cfg(target_os = "linux")]
            (Engine::Native, true) => {
                stacklab_engine::Runtime::current()?.start()?;
                *guard = Some(Docker::connect(target)?);
            }
            #[cfg(target_os = "linux")]
            (Engine::Native, false) => {
                stacklab_engine::Runtime::current()?.stop()?;
                *guard = None;
            }
            (Engine::Stacklab, true) => *guard = Some(engine::start()?),
            (Engine::Stacklab, false) => {
                engine::stop()?;
                *guard = None;
            }
            _ => return Err("External services cannot be managed.".into()),
        }
        Ok(())
    }
    pub fn access<T>(&self, engine: Engine, f: impl FnOnce(&Docker) -> Result<T>) -> Result<T> {
        let mut guard = self.0[engine as usize]
            .try_lock()
            .map_err(|_| "Docker is busy. Retry shortly.")?;
        if guard.is_none() {
            *guard = Some(Docker::connect(engine)?)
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
            "{action:?} {} ({}) on {} {}?\n{}",
            before.name,
            &id[..12],
            docker.engine.label(),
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

#[test]
fn managed_service_controls_reject_external_engines() {
    let session = Session::default();
    for engine in [Engine::Local, Engine::Kiri, Engine::Rootless] {
        for start in [true, false] {
            assert!(session.manage_stacklab(engine, start).is_err());
        }
    }
}
