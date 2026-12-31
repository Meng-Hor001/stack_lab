use super::*;
use std::cell::Cell;
use std::rc::Rc;
#[derive(Clone, Default)]
struct Fake {
    stopped: Rc<Cell<bool>>,
    restart_succeeds: Rc<Cell<bool>>,
    restarted: Rc<Cell<bool>>,
    replaced: Rc<Cell<bool>>,
    remapped: Rc<Cell<bool>>,
    renamed: Rc<Cell<bool>>,
    images_failed: Rc<Cell<bool>>,
    disconnect_on_read: Rc<Cell<bool>>,
    changed: Rc<Cell<bool>>,
    disconnected: Rc<Cell<bool>>,
}
impl Identity for Fake {
    fn profile(&self) -> Engine {
        Engine::Local
    }
    fn server(&self) -> &str {
        "test-engine"
    }
    fn verify(&self) -> Result<()> {
        if self.disconnected.get() {
            Err("Engine changed".into())
        } else {
            Ok(())
        }
    }
}
impl Provider for Fake {
    fn connect(_: Engine) -> Result<Self> {
        Ok(Self::default())
    }
    fn manage(target: Engine, start: bool) -> Result<Option<Self>> {
        assert!(
            target == Engine::Native && !start,
            "external service control"
        );
        Ok(None)
    }
}
impl Lifecycle for Fake {
    fn create(&self, _: &Draft) -> Result<String> {
        unreachable!()
    }
    fn inspect_one(&self, id: &str) -> Result<Option<Container>> {
        Ok(Some(Container {
            id: if self.replaced.get() {
                "b".repeat(64)
            } else {
                id.into()
            },
            name: if self.renamed.get() { "another" } else { "web" }.into(),
            image: "web:local".into(),
            startup_issue: None,
            diagnosis: None,
            compose_project: None,
            compose_service: None,
            state: if self.stopped.get() {
                "exited"
            } else {
                "running"
            }
            .into(),
            created: String::new(),
            health: String::new(),
            networks: vec![],
            mounts: vec![],
            ports: vec![Port {
                host: if self.remapped.get() { "9090" } else { "8080" }.into(),
                target: "80/tcp".into(),
                ip: "127.0.0.1".into(),
            }],
            started: if self.restarted.get() {
                "second"
            } else {
                "first"
            }
            .into(),
            finished: String::new(),
            limits: Default::default(),
            restarts: u64::from(self.restarted.get()),
        }))
    }
    fn change(&self, action: Action, row: &Container) -> Result<String> {
        if action == Action::Restart && self.restart_succeeds.get() {
            self.restarted.set(true);
        }
        self.changed.set(true);
        Ok(row.id.clone())
    }
}
#[test]
fn managed_service_controls_reject_external_engines() {
    let session = Session::<Fake>::default();
    for engine in [Engine::Local, Engine::Rootless, Engine::Podman] {
        for start in [true, false] {
            assert!(session.manage_stacklab(engine, start).is_err());
        }
    }
}
#[test]
fn only_a_quiet_engine_rests() {
    let session = Session::<Fake>::default();
    let kept = || session.native.lock().unwrap().is_some();
    assert!(!session.rest(|_| Ok(false)).unwrap() && kept());
    assert!(session.rest(|_| Err("unreadable".into())).is_err() && kept());
    let gone = Fake::default();
    gone.disconnected.set(true);
    *session.native.lock().unwrap() = Some(gone);
    assert!(!session.rest(|_| panic!()).unwrap() && kept());
    *session.native.lock().unwrap() = None;
    assert!(session.rest(|_| Ok(true)).unwrap() && !kept());
    let _used = session.native.lock().unwrap();
    assert!(session.rest(|_| panic!()).is_err());
}
#[test]
fn reject_invalid_identity_before_effects() {
    let session = Session::<Fake>::default();
    assert!(session.reader(Engine::Native).is_err());
    assert!(session
        .change(Engine::Local, "bad", "web", Action::Stop, |_| panic!())
        .is_err());
}
#[test]
fn stop_and_restart_do_not_ask() {
    let session = Session::<Fake>::default();
    let fake = session.reader(Engine::Local).unwrap();
    fake.restart_succeeds.set(true);
    let id = "a".repeat(64);
    for action in [Action::Stop, Action::Restart] {
        fake.changed.set(false);
        assert!(session
            .change(Engine::Local, &id, "web", action, |_| panic!())
            .is_ok());
        assert!(fake.changed.get());
    }
    let items = [(id, String::from("web"))];
    assert_eq!(
        session
            .change_many(Engine::Local, &items, Action::Stop, |_| panic!())
            .unwrap(),
        [None]
    );
}
#[test]
fn deleting_several_containers_needs_one_confirmation() {
    let session = Session::<Fake>::default();
    let fake = session.reader(Engine::Local).unwrap();
    let items = ["a", "b"].map(|id| (id.repeat(64), String::from("web")));
    let asked = Cell::new(0);
    fake.stopped.set(true);
    let delete = |accept: bool, rename: bool| {
        let result = session.change_many(Engine::Local, &items, Action::Remove, |prompt| {
            asked.set(asked.get() + 1);
            assert_eq!(prompt.title, "Delete 2 containers?");
            assert_eq!(prompt.facts.len(), 3);
            fake.renamed.set(rename);
            accept
        });
        fake.renamed.set(false);
        result
    };
    assert_eq!(delete(false, false).unwrap_err(), CANCELLED);
    let failed = delete(true, true).unwrap();
    assert!(failed.iter().all(Option::is_some) && !fake.changed.get());
    assert_eq!(delete(true, false).unwrap(), [None, None]);
    assert!(fake.changed.get());
    assert_eq!(asked.get(), 3);
    fake.stopped.set(false);
    // These containers are running, and a restart needs its own check.
    for action in [Action::Remove, Action::Start, Action::Restart] {
        assert!(session
            .change_many(Engine::Local, &items, action, |_| panic!())
            .is_err());
    }
    assert!(session
        .change_many(Engine::Local, &[], Action::Stop, |_| panic!())
        .is_err());
}
#[test]
fn confirm_rechecks_target_and_server() {
    let session = Session::<Fake>::default();
    let fake = session.reader(Engine::Local).unwrap();
    fake.stopped.set(true);
    let id = "a".repeat(64);
    for reason in ["cancel", "renamed", "disconnected", "accepted"] {
        let result = session.change(Engine::Local, &id, "web", Action::Remove, |message| {
            assert!(message.plain().contains("test-engine"));
            assert_eq!(message.title, "Delete web?");
            fake.renamed.set(reason == "renamed");
            fake.disconnected.set(reason == "disconnected");
            reason != "cancel"
        });
        assert_eq!(result.is_ok(), reason == "accepted");
        assert_eq!(fake.changed.get(), reason == "accepted");
        fake.renamed.set(false);
        fake.disconnected.set(false);
    }
}
#[test]
fn health_probe_is_bound_to_published_port() {
    let session = Session::<Fake>::default();
    let id = "a".repeat(64);
    assert!(session
        .health(
            Engine::Local,
            &id,
            "http://127.0.0.1:8081/health",
            |_| -> Result<()> { panic!() }
        )
        .is_err());
    let url = "http://127.0.0.1:8080/health";
    assert_eq!(
        session
            .health(Engine::Local, &id, url, |u| Ok(u.to_owned()))
            .unwrap(),
        url
    );
}

impl InventoryReader for Fake {
    fn connection(&self) -> Connection {
        Connection {
            host: None,
            generation: "session".into(),
            affinity_unavailable: false,
            socket: "test".into(),
            version: "1".into(),
        }
    }
    fn list(&self) -> Result<Vec<Container>> {
        if self.disconnect_on_read.get() {
            self.disconnected.set(true);
        }
        Ok(vec![])
    }
    fn network_names(&self) -> Result<Vec<String>> {
        if self.images_failed.get() {
            return Err("Unavailable".into());
        }
        Ok(vec!["dev-net".into()])
    }
    fn images(&self) -> Result<Vec<String>> {
        if self.images_failed.get() {
            return Err("Images unavailable".into());
        }
        Ok(vec![])
    }
}

#[test]
fn empty_inventory_is_valid_but_a_disconnected_read_is_discarded() {
    let session = Session::<Fake>::default();
    assert_eq!(
        session
            .snapshot(Engine::Local)
            .unwrap()
            .network_names
            .unwrap(),
        ["dev-net"]
    );
    assert!(session.snapshot(Engine::Local).unwrap().rows.is_empty());
    let client = session.reader(Engine::Local).unwrap();
    client.disconnect_on_read.set(true);
    assert!(session.snapshot(Engine::Local).is_err());
}

#[test]
fn discard_health_response_after_target_change() {
    for change in ["restart", "remap", "disconnect"] {
        let session = Session::<Fake>::default();
        let fake = session.reader(Engine::Local).unwrap();
        let result = session.health(
            Engine::Local,
            &"a".repeat(64),
            "http://127.0.0.1:8080/health",
            |_| {
                match change {
                    "restart" => fake.restarted.set(true),
                    "remap" => fake.remapped.set(true),
                    _ => fake.disconnected.set(true),
                }
                Ok("stale response")
            },
        );
        assert!(result.is_err(), "{change}");
    }
}

#[test]
fn restart_requires_a_new_running_instance() {
    let session = Session::<Fake>::default();
    let fake = session.reader(Engine::Local).unwrap();
    let restart = || {
        session.change(
            Engine::Local,
            &"a".repeat(64),
            "web",
            Action::Restart,
            |_| true,
        )
    };
    assert_eq!(restart().unwrap_err(), RESTART_UNVERIFIED);
    assert!(fake.changed.get());
    fake.restart_succeeds.set(true);
    assert!(restart().is_ok());
}

#[test]
fn image_failure_does_not_disconnect_container_list() {
    let session = Session::<Fake>::default();
    let fake = session.reader(Engine::Local).unwrap();
    fake.images_failed.set(true);
    let snapshot = session.snapshot(Engine::Local).unwrap();
    assert!(snapshot.images_unavailable);
    assert!(snapshot.network_names.is_none());
    assert!(snapshot.images.is_empty());
    assert_eq!(snapshot.server, "test-engine");
}

#[test]
fn linked_requests_require_the_reviewed_session_container_and_binding() {
    let session = Session::<Fake>::default();
    let fake = session.reader(Engine::Local).unwrap();
    let mut link = crate::domain::requests::Link {
        engine: Engine::Local,
        server: "test-engine".into(),
        generation: "session".into(),
        container: "a".repeat(64),
        port: Port {
            host: "8080".into(),
            ip: "127.0.0.1".into(),
            target: "80/tcp".into(),
        },
    };
    let url = "http://127.0.0.1:8080/orders/1?detail=true";
    session.verify_link(&link, url).unwrap();
    for other in [
        "https://127.0.0.1:8080/orders/1",
        "http://localhost:8080/",
        "http://127.0.0.1:8081/",
    ] {
        assert!(session.verify_link(&link, other).is_err());
    }
    for flag in [&fake.remapped, &fake.replaced, &fake.disconnected] {
        flag.set(true);
        assert!(session.verify_link(&link, url).is_err());
        flag.set(false);
    }
    link.generation.push('x');
    assert!(session.verify_link(&link, url).is_err());
    link.generation.pop();
    link.server.push('x');
    assert!(session.verify_link(&link, url).is_err());
    link.server.pop();
    link.port.target = "81/tcp".into();
    assert!(session.verify_link(&link, url).is_err());
    link.port.target = "80/tcp".into();
    link.port.ip = "0.0.0.0".into();
    assert!(session.verify_link(&link, url).is_err());
}

#[test]
fn independent_runtime_slots_include_external_podman() {
    let session = Session::<Fake>::default();
    let engines = [
        Engine::Local,
        Engine::Rootless,
        Engine::Stacklab,
        Engine::Native,
        Engine::Podman,
    ];
    let guards = engines.map(|engine| session.slot(engine).try_lock().unwrap());
    assert!(session.slot(Engine::Podman).try_lock().is_err());
    drop(guards);
    assert!(session.reader(Engine::Podman).is_err()); // Fake reports Local, never accept a fallback.
    assert!(session.reader(Engine::Local).is_ok());
}

#[test]
fn reads_wait_for_a_short_operation_and_give_up_after_a_long_one() {
    let slot = Mutex::new(1);
    std::thread::scope(|scope| {
        let (held, ready) = std::sync::mpsc::channel();
        let slot = &slot;
        scope.spawn(move || {
            let _guard = slot.lock().unwrap();
            held.send(()).unwrap();
            std::thread::sleep(Duration::from_millis(120));
        });
        ready.recv().unwrap();
        assert_eq!(wait_for(slot, Duration::ZERO).unwrap_err(), BUSY);
        assert_eq!(*wait_for(slot, Duration::from_secs(5)).unwrap(), 1);
    });
    let _guard = slot.lock().unwrap();
    assert_eq!(
        wait_for(&slot, Duration::from_millis(40)).unwrap_err(),
        BUSY
    );
}
