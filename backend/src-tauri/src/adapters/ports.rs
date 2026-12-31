use super::{engine, Docker};
use crate::domain::{engine::*, *};

impl Provider for Docker {
    fn connect(target: Engine) -> Result<Self> {
        Docker::connect(target)
    }
    fn manage(target: Engine, start: bool) -> Result<Option<Self>> {
        target.socket()?;
        Ok(match (target, start) {
            #[cfg(target_os = "linux")]
            (Engine::Native, true) => {
                stacklab_engine::Runtime::current()?.start()?;
                let client = Docker::connect(target)?;
                // The engine works without this, so a failure only leaves the terminal as it was.
                let _ = super::cli::Cli::current()
                    .and_then(|cli| cli.link(super::cli::docker_available()));
                Some(client)
            }
            #[cfg(target_os = "linux")]
            (Engine::Native, false) => {
                stacklab_engine::Runtime::current()?.stop()?;
                None
            }
            #[cfg(not(target_os = "linux"))]
            (Engine::Native, true) => {
                super::desktop::platform::start()?;
                Some(Docker::connect(target)?)
            }
            #[cfg(not(target_os = "linux"))]
            (Engine::Native, false) => {
                super::desktop::platform::stop()?;
                None
            }
            (Engine::Stacklab, true) => Some(engine::start()?),
            (Engine::Stacklab, false) => {
                engine::stop()?;
                None
            }
            _ => return Err("External services cannot be managed.".into()),
        })
    }
}
impl Identity for Docker {
    fn profile(&self) -> Engine {
        self.engine
    }
    fn server(&self) -> &str {
        &self.server
    }
    fn verify(&self) -> Result<()> {
        Docker::verify(self)
    }
    fn place(&self) -> String {
        let label = self.engine.label();
        match &self.connection.host {
            Some(host) => format!("{label} ({host})"),
            None => label.into(),
        }
    }
}
impl InventoryReader for Docker {
    fn connection(&self) -> Connection {
        Connection {
            affinity_unavailable: self.affinity_unavailable(),
            ..self.connection.clone()
        }
    }
    fn list(&self) -> Result<Vec<Container>> {
        Docker::list(self)
    }
    fn network_names(&self) -> Result<Vec<String>> {
        Docker::network_names(self)
    }
    fn images(&self) -> Result<Vec<String>> {
        Docker::images(self)
    }
}
impl Lifecycle for Docker {
    fn inspect_one(&self, id: &str) -> Result<Option<Container>> {
        Ok(self.inspect(&[id])?.pop())
    }
    fn create(&self, draft: &Draft) -> Result<String> {
        Docker::create(self, draft)
    }
    fn change(&self, action: Action, row: &Container) -> Result<String> {
        if !action.allowed(&row.state) {
            return Err("Action unavailable in this state.".into());
        }
        super::run(&self.socket, &[action.verb(), &row.id])
    }
}
impl Monitoring for Docker {
    type Sample = super::metrics::Sample;
    type Resources = super::inventory::Inventory;
    fn logs(&self, id: &str) -> Result<Vec<String>> {
        self.recent(id)
    }
    fn stats(&self, id: &str) -> Result<Self::Sample> {
        self.sample(id)
    }
    fn resources(&self) -> Result<Self::Resources> {
        self.inventory()
    }
}
