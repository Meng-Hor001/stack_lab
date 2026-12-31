//! Repeats volume backups while StackLab is open. The list survives a restart. It
//! never contains a password, see `volume/lock.rs`.
use super::{
    alerts::Quiet,
    run,
    volume::{Job, Lock, IMAGE},
    Docker,
};
use crate::domain::{engine::Engine, valid_id, Result, BUSY};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};

const FILE: &str = "volume-schedules.json";
const STORAGE: &str = "Cannot save the backup schedule.";
/// After a problem, such as a stopped engine, wait this long before the next try.
const RETRY: u64 = 600;
const MOST: usize = 50;
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Plan {
    pub id: String,
    pub engine: Engine,
    pub server: String,
    pub name: String,
    pub created: String,
    pub hours: u64,
    pub keep: usize,
    pub folder: PathBuf,
    /// Set when the files have a password.
    pub lock: Option<Lock>,
    /// When the last backup succeeded, and when the last one was tried.
    #[serde(default)]
    pub saved: u64,
    #[serde(default)]
    pub tried: u64,
    #[serde(default)]
    pub message: String,
    /// Only files of this schedule are ever deleted.
    #[serde(default)]
    pub files: Vec<PathBuf>,
    /// Containers this backup stopped. They start again even if StackLab was closed meanwhile.
    #[serde(default)]
    pub stopped: Vec<String>,
}
impl Plan {
    pub fn due(&self, now: u64) -> bool {
        // A clock that was set back must not block backups until it catches up.
        let passed = |since: u64, wait: u64| now < since || now - since >= wait;
        passed(self.tried, RETRY)
            && (!self.stopped.is_empty() || passed(self.saved, self.hours * 3600))
    }
    fn prune(&mut self) -> bool {
        while self.files.len() > self.keep {
            match fs::remove_file(&self.files[0]) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return false,
                _ => self.files.remove(0),
            };
        }
        true
    }
}

/// The saved schedules in `folder`.
pub struct Plans(pub PathBuf);
impl Plans {
    pub fn list(&self) -> Result<Vec<Plan>> {
        match fs::read(self.0.join(FILE)) {
            Ok(data) => serde_json::from_slice(&data).map_err(|_| STORAGE.into()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
            Err(_) => Err(STORAGE.into()),
        }
    }
    fn change<T>(&self, edit: impl FnOnce(&mut Vec<Plan>) -> Result<T>) -> Result<T> {
        let _guard = LOCK.lock().map_err(|_| BUSY)?;
        let mut plans = self.list()?;
        let result = edit(&mut plans)?;
        let data = serde_json::to_vec(&plans).map_err(|_| STORAGE)?;
        fs::create_dir_all(&self.0).map_err(|_| STORAGE)?;
        let mut file = tempfile::NamedTempFile::new_in(&self.0).map_err(|_| STORAGE)?;
        file.write_all(&data)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|_| STORAGE)?;
        file.persist(self.0.join(FILE)).map_err(|_| STORAGE)?;
        Ok(result)
    }
    pub fn add(&self, plan: &Plan) -> Result<()> {
        self.change(|plans| {
            if plans
                .iter()
                .any(|p| p.server == plan.server && p.name == plan.name)
            {
                return Err("This volume already has a schedule. Stop that one first.".into());
            }
            if plans.len() >= MOST {
                return Err("Stop another schedule first.".into());
            }
            plans.push(plan.clone());
            Ok(())
        })
    }
    /// Saves progress. A schedule that was stopped meanwhile stays stopped.
    pub fn update(&self, plan: &Plan) -> Result<()> {
        self.change(|plans| {
            if let Some(old) = plans.iter_mut().find(|p| p.id == plan.id) {
                *old = plan.clone();
            }
            Ok(())
        })
    }
    pub fn remove(&self, id: &str) -> Result<()> {
        self.change(|plans| {
            plans.retain(|p| p.id != id);
            Ok(())
        })
    }
}

impl Docker {
    /// Starts what a backup stopped. Returns the names that did not start.
    fn start_again(&self, plan: &mut Plan) -> Vec<String> {
        let mut left = vec![];
        for id in std::mem::take(&mut plan.stopped) {
            // A container that is gone cannot start and is not a problem of the backup.
            let Some(row) = self.inspect(&[&id]).ok().and_then(|mut rows| rows.pop()) else {
                continue;
            };
            if row.state != "running" && run(&self.socket, &["start", &id]).is_err() {
                left.push(row.name);
            }
        }
        left
    }

    /// Makes one backup and removes the oldest files beyond `keep`. `remember` stores the plan
    /// before containers stop, so they can start again after a crash.
    pub fn run_schedule(
        &self,
        plan: &mut Plan,
        now: u64,
        job: &Job,
        remember: impl Fn(&Plan) -> Result<()>,
    ) -> Result<()> {
        plan.tried = now;
        if self.server != plan.server {
            return Err("Another engine answered. Nothing was backed up.".into());
        }
        if !plan.stopped.is_empty() {
            let left = self.start_again(plan);
            remember(plan)?;
            if !left.is_empty() {
                return Err(format!("Could not start {} again.", left.join(", ")));
            }
        }
        self.volume_info(&plan.name, Some(&plan.created))
            .map_err(|_| "The volume was deleted or replaced.")?;
        // Check everything that can fail early, while the containers still run.
        run(
            &self.socket,
            &["image", "inspect", "--format", "{{.Id}}", IMAGE],
        )
        .map_err(|_| "Download the image alpine:3.21 first.")?;
        tempfile::tempfile_in(&plan.folder)
            .map_err(|_| "Cannot write to the backup folder. Is the disk connected?")?;
        let busy = self.volume_users(&plan.name)?;
        let ids: Vec<_> = busy.iter().map(|(id, _, _)| id.clone()).collect();
        for (id, name, state) in &busy {
            if state != "running" || !valid_id(id) {
                return Err(format!(
                    "{name} is {state}. Waiting until it runs or stops."
                ));
            }
            let gone = run(
                &self.socket,
                &["inspect", "--format", "{{.HostConfig.AutoRemove}}", id],
            )?;
            if gone != "false" {
                return Err(format!(
                    "{name} is deleted when it stops, so StackLab did not stop it."
                ));
            }
        }
        let _quiet: Vec<_> = ids.iter().map(|id| Quiet::new(id)).collect();
        plan.stopped = ids;
        remember(plan)?;
        let path = plan.folder.join(format!("{}-{now}.slvolume", plan.name));
        let result = (|| {
            for id in &plan.stopped {
                job.check()?;
                run(&self.socket, &["stop", id])
                    .map_err(|_| "Could not stop its containers. No backup was made.")?;
            }
            self.save_volume_locked(&plan.name, &plan.created, &path, job, plan.lock.as_ref())
        })();
        let left = self.start_again(plan);
        if result.is_ok() {
            plan.files.push(path);
            plan.saved = now;
        }
        remember(plan)?;
        let pruned = result.is_err() || plan.prune();
        if !left.is_empty() {
            return Err(format!(
                "Could not start {} again. Start it in Containers.",
                left.join(", ")
            ));
        }
        result?;
        if !pruned {
            return Err("Saved, but an old copy could not be deleted.".into());
        }
        Ok(())
    }
}

/// Whether `folder` can hold backups.
pub fn usable(folder: &Path) -> bool {
    folder.is_absolute() && folder.is_dir()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(folder: &Path) -> Plan {
        Plan {
            id: uuid::Uuid::new_v4().to_string(),
            engine: Engine::Native,
            server: "server".into(),
            name: "orders".into(),
            created: "today".into(),
            hours: 24,
            keep: 2,
            folder: folder.into(),
            lock: None,
            saved: 0,
            tried: 0,
            message: String::new(),
            files: vec![],
            stopped: vec![],
        }
    }

    #[test]
    fn schedules_survive_a_restart_and_run_on_time() {
        let dir = tempfile::tempdir().unwrap();
        let plans = Plans(dir.path().join("data"));
        assert!(plans.list().unwrap().is_empty());
        let mut one = plan(dir.path());
        plans.add(&one).unwrap();
        assert!(plans.add(&plan(dir.path())).is_err());
        one.saved = 1_000_000;
        one.tried = one.saved;
        plans.update(&one).unwrap();
        assert_eq!(Plans(plans.0.clone()).list().unwrap(), [one.clone()]);
        assert!(!one.due(one.saved + 86_399) && one.due(one.saved + 86_400));
        assert!(one.due(one.saved - 5));
        // A failed try waits before the next one.
        one.tried = one.saved + 86_400;
        assert!(!one.due(one.tried + 599) && one.due(one.tried + 600));
        // Containers that are still stopped do not wait for the next backup.
        one.tried = one.saved;
        one.stopped = vec!["a".into()];
        assert!(one.due(one.saved + 600));
        plans.remove(&one.id).unwrap();
        plans.update(&one).unwrap();
        assert!(plans.list().unwrap().is_empty());
        fs::write(plans.0.join(FILE), "damaged").unwrap();
        assert!(plans.list().is_err() && plans.add(&one).is_err());
    }

    #[test]
    fn only_the_oldest_files_of_the_schedule_are_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let mut one = plan(dir.path());
        let other = dir.path().join("orders-0.slvolume");
        fs::write(&other, "manual").unwrap();
        for n in 1..=4 {
            let path = dir.path().join(format!("orders-{n}.slvolume"));
            if n != 2 {
                fs::write(&path, "copy").unwrap();
            }
            one.files.push(path);
        }
        assert!(one.prune());
        assert_eq!(one.files.len(), 2);
        assert!(other.is_file() && !dir.path().join("orders-1.slvolume").exists());
        assert!(one.files.iter().all(|f| f.is_file()));
    }

    /// Uses only a container and volumes that it creates, on the engine of `STACKLAB_TEST_ENGINE`.
    #[test]
    #[ignore = "requires a disposable container runtime with alpine:3.21"]
    fn live_schedule() -> Result<()> {
        let docker = Docker::connect(match std::env::var("STACKLAB_TEST_ENGINE").as_deref() {
            Ok("native") => Engine::Native,
            Ok("podman") => Engine::Podman,
            _ => return Err("Select a disposable test runtime.".into()),
        })?;
        let cli = |args: &[&str]| run(&docker.socket, args);
        let dir = tempfile::tempdir().unwrap();
        let name = format!("sl-check-{}", uuid::Uuid::new_v4().simple());
        let copy = format!("{name}-copy");
        cli(&["volume", "create", &name])?;
        let mount = format!("{name}:/d");
        let start = |extra: &[&str]| {
            let mut args = vec![
                "run",
                "-d",
                "--network=none",
                "--stop-timeout=1",
                "-v",
                &mount,
            ];
            args.extend(extra);
            args.extend([
                "alpine:3.21",
                "sh",
                "-c",
                "echo record > /d/value; exec sleep 600",
            ]);
            cli(&args)
        };
        let id = start(&[])?;
        let state = || cli(&["inspect", "--format", "{{.State.Status}}", &id]);
        let result = (|| -> Result<()> {
            let mut one = plan(dir.path());
            one.server = docker.server.clone();
            one.name = name.clone();
            one.created = cli(&["volume", "inspect", "--format", "{{.CreatedAt}}", &name])?;
            one.keep = 1;
            let secret = |text: &str| Some(age::secrecy::SecretString::from(text.to_owned()));
            one.lock = Some(Lock::new(secret("example password").unwrap())?);
            let seen = std::cell::RefCell::new(vec![]);
            for now in [100, 200] {
                docker.run_schedule(&mut one, now, &Job::default(), |p| {
                    seen.borrow_mut().push(p.stopped.clone());
                    Ok(())
                })?;
                assert_eq!(state()?, "running");
            }
            assert_eq!(seen.borrow()[0], std::slice::from_ref(&id));
            assert!(one.stopped.is_empty() && one.saved == 200 && one.files.len() == 1);
            assert!(!dir.path().join(format!("{name}-100.slvolume")).exists());
            let bytes = fs::read(&one.files[0]).unwrap();
            assert!(!bytes.windows(6).any(|b| b == b"record"));

            // The password is needed, and the right one brings the data back.
            let load = |text: Option<age::secrecy::SecretString>| {
                docker.load_volume_locked(&copy, &one.files[0], &Job::default(), text, |_| true)
            };
            assert!(crate::adapters::opened::peek(&one.files[0])?.locked);
            assert!(load(None).unwrap_err().contains("has a password"));
            assert!(load(secret("wrong password")).is_err());
            load(secret("example password"))?;
            let text = docker.volume_files(&copy, "preview", "/value")?;
            assert_eq!(text["text"], "record\n");

            // A cancelled backup also starts the container again.
            let cancelled = Job::default();
            cancelled
                .cancelled
                .store(true, std::sync::atomic::Ordering::Relaxed);
            assert!(docker
                .run_schedule(&mut one, 300, &cancelled, |_| Ok(()))
                .is_err());
            assert!(state()? == "running" && one.saved == 200 && one.stopped.is_empty());

            // A container left stopped by a crash starts with the next run.
            cli(&["stop", &id])?;
            one.stopped = vec![id.clone(), "f".repeat(64)];
            docker.run_schedule(&mut one, 400, &Job::default(), |_| Ok(()))?;
            assert_eq!(state()?, "running");

            // Stopping this one would delete it.
            let temporary = start(&["--rm"])?;
            let error = docker
                .run_schedule(&mut one, 500, &Job::default(), |_| Ok(()))
                .unwrap_err();
            assert!(error.contains("deleted when it stops"), "{error}");
            assert_eq!(state()?, "running");
            cli(&["rm", "-f", &temporary])?;
            Ok(())
        })();
        cli(&["rm", "-f", &id])?;
        cli(&["volume", "rm", &name])?;
        let _ = cli(&["volume", "rm", &copy]);
        result
    }
}
