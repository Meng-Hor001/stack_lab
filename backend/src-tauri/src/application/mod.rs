pub mod requests;
pub mod workflow;
pub mod workspace;
use crate::domain::prompt::Prompt;
use crate::domain::{engine::*, *};
use std::{
    sync::{Mutex, MutexGuard, TryLockError},
    time::{Duration, Instant},
};

/// How long a read waits for another short operation on the same engine.
const READ_WAIT: Duration = Duration::from_secs(3);

fn wait_for<T>(slot: &Mutex<T>, limit: Duration) -> Result<MutexGuard<'_, T>> {
    let start = Instant::now();
    loop {
        match slot.try_lock() {
            Ok(guard) => return Ok(guard),
            Err(TryLockError::WouldBlock) if start.elapsed() < limit => {
                std::thread::sleep(Duration::from_millis(15))
            }
            Err(_) => return Err(BUSY.into()),
        }
    }
}

pub struct Session<C> {
    local: Mutex<Option<C>>,
    desktop: Mutex<Option<C>>,
    rootless: Mutex<Option<C>>,
    stacklab: Mutex<Option<C>>,
    native: Mutex<Option<C>>,
    podman: Mutex<Option<C>>,
    remote: Mutex<Option<C>>,
}
impl<C> Session<C> {
    fn slot(&self, engine: Engine) -> &Mutex<Option<C>> {
        match engine {
            Engine::Local => &self.local,
            Engine::Desktop => &self.desktop,
            Engine::Rootless => &self.rootless,
            Engine::Stacklab => &self.stacklab,
            Engine::Native => &self.native,
            Engine::Podman => &self.podman,
            Engine::Remote => &self.remote,
        }
    }
}
impl<C> Default for Session<C> {
    fn default() -> Self {
        Self {
            local: Mutex::new(None),
            desktop: Mutex::new(None),
            rootless: Mutex::new(None),
            stacklab: Mutex::new(None),
            native: Mutex::new(None),
            podman: Mutex::new(None),
            remote: Mutex::new(None),
        }
    }
}
impl<C: Provider> Session<C> {
    pub fn manage_stacklab(&self, target: Engine, start: bool) -> Result<()> {
        if !matches!(target, Engine::Native | Engine::Stacklab) {
            return Err("External services cannot be managed.".into());
        }
        let mut guard = self.slot(target).try_lock().map_err(|_| ENGINE_BUSY)?;
        *guard = C::manage(target, start)?;
        Ok(())
    }
    /// Stops StackLab Engine when `quiet` agrees. Holding the lock keeps StackLab from using it
    /// in between. An engine that cannot be reached is left alone.
    pub fn rest(&self, quiet: impl FnOnce(&C) -> Result<bool>) -> Result<bool> {
        let mut guard = self.native.try_lock().map_err(|_| BUSY)?;
        if guard.is_none() {
            match C::connect(Engine::Native) {
                Ok(client) => *guard = Some(client),
                Err(_) => return Ok(false),
            }
        }
        let idle = match guard.as_ref() {
            Some(client) => client.verify().is_ok() && quiet(client)?,
            None => false,
        };
        if idle {
            *guard = C::manage(Engine::Native, false)?;
        }
        Ok(idle)
    }
    /// Changes the engine while no other operation can start or stop it.
    #[cfg_attr(target_os = "linux", allow(dead_code))]
    pub fn reconfigure_native(&self, f: impl FnOnce() -> Result<()>) -> Result<()> {
        let mut guard = self.native.try_lock().map_err(|_| ENGINE_BUSY)?;
        *guard = None;
        f()
    }
    /// Swaps the remote client while no other remote operation holds it.
    pub fn replace_remote(&self, f: impl FnOnce() -> Result<Option<C>>) -> Result<()> {
        let mut guard = self.remote.try_lock().map_err(|_| BUSY)?;
        *guard = None;
        *guard = f()?;
        Ok(())
    }
    pub(crate) fn access<T>(&self, engine: Engine, f: impl FnOnce(&C) -> Result<T>) -> Result<T> {
        self.access_within(engine, Duration::ZERO, f)
    }
    fn access_within<T>(
        &self,
        engine: Engine,
        limit: Duration,
        f: impl FnOnce(&C) -> Result<T>,
    ) -> Result<T> {
        let mut guard = wait_for(self.slot(engine), limit)?;
        if guard.is_none() {
            *guard = Some(C::connect(engine)?)
        }
        let client = guard.as_ref().ok_or("Engine unavailable.")?;
        if client.profile() != engine {
            return Err("Engine profile changed. Reconnect.".into());
        }
        client.verify()?;
        f(client)
    }
    // Release the session lock before slow, read-only operations. A page starts several reads at
    // once, so each waits for its turn instead of failing.
    pub(crate) fn reader(&self, engine: Engine) -> Result<C> {
        self.access_within(engine, READ_WAIT, |client| Ok(client.clone()))
    }
}
#[derive(serde::Serialize)]
pub struct Snapshot {
    rows: Vec<Container>,
    images: Vec<String>,
    images_unavailable: bool,
    network_names: Option<Vec<String>>,
    server: String,
    connection: Connection,
}
impl<C: Provider + InventoryReader> Session<C> {
    pub fn snapshot(&self, engine: Engine) -> Result<Snapshot> {
        // Docker Desktop can be restarted, or replaced by another Docker, while StackLab is open.
        // Actions name a container ID or a server, so listing a new Docker cannot misdirect them.
        #[cfg(not(target_os = "linux"))]
        if engine == Engine::Local {
            let mut slot = wait_for(self.slot(engine), READ_WAIT)?;
            if slot.as_ref().is_some_and(|client| client.verify().is_err()) {
                *slot = None;
            }
        }
        let client = self.reader(engine)?;
        let rows = client.list()?;
        let images = client.images();
        let snapshot = Snapshot {
            network_names: if rows.is_empty() {
                client.network_names().ok()
            } else {
                None
            },
            rows,
            images_unavailable: images.is_err(),
            images: images.unwrap_or_default(),
            server: client.server().into(),
            connection: client.connection(),
        };
        client.verify()?;
        Ok(snapshot)
    }
}
impl<C: Provider + Monitoring> Session<C> {
    pub fn logs(&self, engine: Engine, id: &str) -> Result<Vec<String>> {
        check_id(id)?;
        let client = self.reader(engine)?;
        let result = client.logs(id)?;
        client.verify()?;
        Ok(result)
    }
    pub fn stats(&self, engine: Engine, id: &str) -> Result<C::Sample> {
        check_id(id)?;
        let client = self.reader(engine)?;
        let result = client.stats(id)?;
        client.verify()?;
        Ok(result)
    }
    pub fn resources(&self, engine: Engine) -> Result<C::Resources> {
        self.reader(engine)?.resources()
    }
}
impl<C: Provider + InventoryReader + Lifecycle> Session<C> {
    pub fn verify_link(&self, link: &crate::domain::requests::Link, url: &str) -> Result<()> {
        const STALE: &str = crate::domain::CONTAINER_GONE;
        check_id(&link.container)?;
        // A remote container's loopback port is a different service on this computer.
        if link.engine == Engine::Remote {
            return Err(STALE.into());
        }
        let port = &link.port;
        let address = format!("http://127.0.0.1:{}", port.host);
        if !port.local_tcp()
            || url::Url::parse(url).map(|u| u.origin()).ok()
                != url::Url::parse(&address).map(|u| u.origin()).ok()
        {
            return Err(STALE.into());
        }
        self.access(link.engine, |client| {
            if client.server() != link.server || client.connection().generation != link.generation {
                return Err(STALE.into());
            }
            let row = client.inspect_one(&link.container)?.ok_or(STALE)?;
            if row.id != link.container || row.state != "running" || !row.ports.contains(port) {
                return Err(STALE.into());
            }
            client.verify()
        })
    }
}
fn check_id(id: &str) -> Result<()> {
    if valid_id(id) {
        Ok(())
    } else {
        Err("Invalid container ID.".into())
    }
}
impl<C: Provider + Lifecycle> Session<C> {
    pub fn create(&self, engine: Engine, draft: &Draft) -> Result<String> {
        self.access(engine, |client| client.create(draft))
    }
    pub fn change(
        &self,
        engine: Engine,
        id: &str,
        name: &str,
        action: Action,
        confirm: impl FnOnce(Prompt) -> bool,
    ) -> Result<String> {
        self.access(engine, |client| change(client, id, name, action, confirm))
    }
    /// Changes several containers after one confirmation that names all of them. Returns why
    /// each one failed, or None when it was changed.
    pub fn change_many(
        &self,
        engine: Engine,
        items: &[(String, String)],
        action: Action,
        confirm: impl FnOnce(Prompt) -> bool,
    ) -> Result<Vec<Option<String>>> {
        self.access(engine, |client| change_many(client, items, action, confirm))
    }
    pub fn health<T>(
        &self,
        engine: Engine,
        id: &str,
        url: &str,
        probe: impl FnOnce(&str) -> Result<T>,
    ) -> Result<T> {
        check_id(id)?;
        self.access(engine, |client| {
            let row = client.inspect_one(id)?.ok_or("Container missing.")?;
            if row.id != id
                || row.state != "running"
                || !row.ports.iter().any(|p| p.allows_health(url))
            {
                return Err(
                    "Select a running container’s IPv4 published TCP port and use GET /health."
                        .into(),
                );
            }
            client.verify()?;
            let response = probe(url)?;
            client.verify()?;
            let current = client.inspect_one(id)?.ok_or("Container missing.")?;
            client.verify()?;
            if current.id != row.id
                || current.state != "running"
                || current.started != row.started
                || current.restarts != row.restarts
                || !current
                    .ports
                    .iter()
                    .any(|p| p.allows_health(url) && row.ports.contains(p))
            {
                return Err("Health target changed. Refresh and check again.".into());
            }
            Ok(response)
        })
    }
}
fn change_many(
    client: &impl Lifecycle,
    items: &[(String, String)],
    action: Action,
    confirm: impl FnOnce(Prompt) -> bool,
) -> Result<Vec<Option<String>>> {
    if items.is_empty() || action == Action::Restart {
        return Err("Select containers to start, stop or delete.".into());
    }
    let inspect = |(id, name): &(String, String)| {
        client
            .inspect_one(id)?
            .filter(|row| row.id == *id && row.name == *name)
            .ok_or_else(|| String::from("Target changed. Refresh."))
    };
    let mut before = Vec::with_capacity(items.len());
    for item in items {
        check_id(&item.0)?;
        let row = inspect(item)?;
        if !action.allowed(&row.state) {
            return Err("State changed. Refresh before retrying.".into());
        }
        before.push(row);
    }
    let time = Instant::now();
    let count = items.len();
    // Only deleting loses something. A stopped container keeps its files and can start again.
    if action == Action::Remove
        && !confirm(Prompt {
            title: format!(
                "{} {count} {}?",
                action.label(),
                if count == 1 {
                    "container"
                } else {
                    "containers"
                }
            ),
            lines: vec![
                "Files saved inside these containers are deleted. Volumes are kept.".into(),
            ],
            facts: std::iter::once(("Runs on".into(), client.place()))
                .chain(
                    items
                        .iter()
                        .map(|(id, name)| (name.clone(), id[..12].into())),
                )
                .collect(),
            action: action.label().into(),
            danger: true,
        })
    {
        return Err(CANCELLED.into());
    }
    if time.elapsed() > Duration::from_secs(60) {
        return Err("Confirmation expired. Try again.".into());
    }
    // One failure does not hide what happened to the others.
    Ok(items
        .iter()
        .zip(&before)
        .map(|(item, row)| {
            let changed = || {
                if inspect(item)? != *row {
                    return Err("Container changed. Refresh.".into());
                }
                client.verify()?;
                client.change(action, row)
            };
            changed().err()
        })
        .collect())
}
fn change(
    client: &impl Lifecycle,
    id: &str,
    name: &str,
    action: Action,
    confirm: impl FnOnce(Prompt) -> bool,
) -> Result<String> {
    check_id(id)?;
    let inspect = || {
        client
            .inspect_one(id)?
            .filter(|row| row.id == id && row.name == name)
            .ok_or_else(|| String::from("Target changed. Refresh."))
    };
    let before = inspect()?;
    if !action.allowed(&before.state) {
        return Err("State changed. Refresh before retrying.".into());
    }
    let time = Instant::now();
    // Only deleting loses something. A stopped container keeps its files and can start again.
    if action == Action::Remove
        && !confirm(Prompt {
            title: format!("{} {}?", action.label(), before.name),
            lines: vec!["Files saved inside the container are deleted. Volumes are kept.".into()],
            facts: vec![
                ("Container ID".into(), id[..12].into()),
                ("Runs on".into(), client.place()),
                ("Engine ID".into(), client.server().into()),
            ],
            action: action.label().into(),
            danger: true,
        })
    {
        return Err(CANCELLED.into());
    }
    if inspect()? != before || time.elapsed() > Duration::from_secs(60) {
        return Err("Confirmation expired or container changed. Refresh.".into());
    }
    client.verify()?;
    let result = client.change(action, &before)?;
    if action == Action::Restart {
        // A successful CLI exit and an unchanged running state do not prove a restart.
        let after = inspect().map_err(|_| RESTART_UNVERIFIED)?;
        client.verify().map_err(|_| RESTART_UNVERIFIED)?;
        if after.state != "running"
            || before.started.is_empty()
            || after.started.is_empty()
            || before.started == after.started
        {
            return Err(RESTART_UNVERIFIED.into());
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests;
