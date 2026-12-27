use super::*;
use serde_json::json;

fn sample() -> Value {
    json!({
        "Id": "a".repeat(64), "Name": "/shop-db",
        "State": {"Status": "exited", "StartedAt": "x"},
        "Config": {"Hostname": "aaaaaaaaaaaa", "Tty": false, "OpenStdin": true},
        "HostConfig": {
            "NetworkMode": "shop_default", "Memory": 536870912, "MemorySwap": 1073741824, "NanoCpus": 1500000000,
            "ShmSize": 134217728, "RestartPolicy": {"Name": "on-failure", "MaximumRetryCount": 3},
            "PortBindings": {"5432/tcp": [{"HostIp": "", "HostPort": "5433"}],
                "80/tcp": [{"HostIp": "127.0.0.1", "HostPort": "0"}], "53/udp": [{"HostIp": "::1", "HostPort": "53"}]},
            "Tmpfs": {"/run": "size=1m"}, "ExtraHosts": ["db:10.0.0.1"], "CapDrop": ["ALL"],
            "Privileged": true, "CapAdd": ["NET_ADMIN"], "Devices": [], "SecurityOpt": null, "PidMode": "host"
        },
        "Mounts": [
            {"Type": "volume", "Name": "pgdata", "Driver": "local", "Destination": "/var/lib/data", "RW": true},
            {"Type": "volume", "Name": "pgdata", "Driver": "local", "Destination": "/again", "RW": false},
            {"Type": "volume", "Name": "b".repeat(64), "Driver": "local", "Destination": "/cache", "RW": true},
            {"Type": "volume", "Name": "cloud", "Driver": "nfs", "Destination": "/nfs", "RW": true},
            {"Type": "bind", "Source": "/host_mnt/home/me/conf", "Destination": "/conf", "RW": false},
            {"Type": "bind", "Source": "/var/run/docker.sock", "Destination": "/docker", "RW": true}
        ],
        "NetworkSettings": {"Networks": {
            "shop_default": {"Aliases": ["shop-db", "db", "aaaaaaaaaaaa"]}, "bridge": {"Aliases": null}, "web": {"Aliases": null}}}
    })
}
fn folder(path: &str) -> Option<String> {
    (!path.ends_with(".sock")).then(|| path.into())
}

#[test]
fn plans_keep_settings_and_name_what_is_left_out() {
    let plan = Plan::read(
        &sample(),
        "shop-db",
        "t0k3n",
        &["pgdata".into()],
        &[],
        folder,
    )
    .unwrap();
    for option in [
        "--publish=5433:5432/tcp",
        "--publish=127.0.0.1::80/tcp",
        "--publish=[::1]:53:53/udp",
        "--restart=on-failure:3",
        "--memory=536870912",
        "--memory-swap=1073741824",
        "--cpus=1.5",
        "--shm-size=134217728",
        "--interactive",
        "--tmpfs=/run:size=1m",
        "--add-host=db:10.0.0.1",
        "--cap-drop=ALL",
        "--network=shop_default",
        "--network-alias=db",
        "--mount=type=volume,source=pgdata-t0k3n,destination=/var/lib/data,volume-nocopy",
        "--mount=type=volume,source=pgdata-t0k3n,destination=/again,volume-nocopy,readonly",
        "--mount=type=volume,source=shop-db-data,destination=/cache,volume-nocopy",
        "--mount=type=bind,source=/home/me/conf,destination=/conf,readonly",
    ] {
        assert!(
            plan.options.iter().any(|o| o == option),
            "{option}\n{:#?}",
            plan.options
        );
    }
    let all = plan.options.join(" ");
    for absent in [
        "privileged",
        "cap-add",
        "docker.sock",
        "hostname",
        "aaaaaaaaaaaa",
        "--tty",
        "pid",
    ] {
        assert!(!all.contains(absent), "{absent}");
    }
    assert_eq!(
        plan.volumes.len(),
        2,
        "a volume mounted twice is copied once"
    );
    assert_eq!(plan.networks.len(), 2);
    let left = plan.left.join(" ");
    for named in [
        "cloud",
        "docker.sock",
        "privileged",
        "capabilities",
        "process or memory",
    ] {
        assert!(left.contains(named), "{named}: {left}");
    }
    let prompt = prompt(
        &[Item {
            id: "a".repeat(64),
            title: "shop-db".into(),
            name: "shop-db".into(),
            before: sample(),
            plan,
        }],
        "Docker Desktop",
    );
    assert_eq!((prompt.action.as_str(), prompt.danger), ("Copy", false));
    assert!(
        prompt.plain().contains("pgdata as pgdata-t0k3n") && prompt.plain().contains("Not copied")
    );
}

#[test]
fn unusual_names_never_become_options() {
    let mut data = sample();
    data["Mounts"][0]["Destination"] = json!("/data,readonly=false");
    assert!(Plan::read(&data, "a1", "t", &[], &[], folder).is_err());
    data["Mounts"] =
        json!([{"Type": "volume", "Name": "--x", "Driver": "local", "Destination": "/d"}]);
    assert!(Plan::read(&data, "a1", "t", &[], &[], folder).is_err());
    assert!(Plan::read(&json!({}), "a1", "t", &[], &[], folder).is_err());
    data["Mounts"] = json!([1, 2, 3].map(|n| json!({"Type": "volume", "Name": n.to_string().repeat(64), "Driver": "local", "Destination": format!("/{n}")})));
    let plan = Plan::read(
        &data,
        "db",
        "t",
        &["db-data".into(), "db-data-t".into()],
        &[],
        folder,
    )
    .unwrap();
    let names: std::collections::BTreeSet<_> = plan.volumes.iter().map(|v| &v.name).collect();
    assert!(
        names.len() == 3
            && !names.contains(&"db-data".to_string())
            && !names.contains(&"db-data-t".to_string())
    );
    data["HostConfig"]["NetworkMode"] = json!("host");
    let plan = Plan::read(&data, "db", "t", &[], &[], folder).unwrap();
    assert!(plan.networks.is_empty() && plan.options.contains(&"--network=host".into()));
    assert_eq!(
        image_name("Shop__DB.1", "t", 0),
        "localhost/stacklab/shop-db-1:t"
    );
    assert_eq!(
        host_folder("/run/desktop/mnt/host/c/Users/me"),
        r"C:\Users\me"
    );
    assert_eq!(host_folder("/host_mntx/a"), "/host_mntx/a");
}

#[test]
fn a_project_shares_its_volumes_and_names_who_loses_a_setting() {
    let mut known = Vec::new();
    let items: Vec<_> = ["web", "db"]
        .into_iter()
        .enumerate()
        .map(|(n, name)| {
            let mut before = sample();
            before["Config"]["Labels"] = json!({PROJECT: "shop"});
            let plan = Plan::read(&before, name, "t", &["pgdata".into()], &known, folder).unwrap();
            known.extend(plan.volumes.iter().cloned());
            Item {
                id: n.to_string().repeat(64),
                title: name.into(),
                name: name.into(),
                before,
                plan,
            }
        })
        .collect();
    assert_eq!(
        (items[0].plan.volumes.len(), items[1].plan.volumes.len()),
        (2, 0)
    );
    for item in &items {
        for volume in ["source=pgdata-t,", "source=web-data,"] {
            assert!(
                item.plan.options.iter().any(|o| o.contains(volume)),
                "{volume}"
            );
        }
    }
    assert_eq!(project(&items), Some("shop"));
    let shown = prompt(&items, "Local Docker");
    assert_eq!(shown.title, "Copy project shop to StackLab Engine?");
    let text = shown.plain();
    assert!(text.contains("web, db") && !text.contains("db: Devices"));
    assert!(
        text.contains("web: Extra Linux capabilities")
            && text.contains("db: Extra Linux capabilities")
    );
    assert_eq!(text.matches("5433 → 5432/tcp").count(), 1);
    assert_ne!(image_name("a.b", "t", 0), image_name("a-b", "t", 1));
    let id = "a".repeat(64);
    assert!(!valid_copies(&[]) && valid_copies(&[(id.clone(), "web".into())]));
    assert!(!valid_copies(&[
        (id.clone(), "web".into()),
        ("b".repeat(64), "web".into())
    ]));
}

#[test]
fn the_top_folder_keeps_its_owner() {
    let mut header = tar::Header::new_gnu();
    header.set_entry_type(tar::EntryType::Directory);
    header.set_size(0);
    header.set_mode(0o700);
    header.set_uid(70);
    header.set_gid(71);
    let mut file = tempfile::tempfile().unwrap();
    let mut builder = tar::Builder::new(&mut file);
    builder
        .append_data(&mut header, "./", std::io::empty())
        .unwrap();
    builder.finish().unwrap();
    drop(builder);
    let made = top_folder(&file).unwrap();
    let mut archive = tar::Archive::new(made.as_slice());
    let entry = archive.entries().unwrap().next().unwrap().unwrap();
    let found = entry.header();
    assert_eq!(
        entry
            .path()
            .unwrap()
            .to_str()
            .unwrap()
            .trim_end_matches('/'),
        INSIDE
    );
    assert_eq!(
        (
            found.uid().unwrap(),
            found.gid().unwrap(),
            found.mode().unwrap()
        ),
        (70, 71, 0o700)
    );
    assert!(top_folder(&tempfile::tempfile().unwrap()).is_err());
}

/// Run only against disposable engines: set HOME and XDG_RUNTIME_DIR to theirs.
#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires disposable Docker Desktop and StackLab Engine sockets"]
fn live_copy() {
    let source = Docker::connect(Engine::Desktop).unwrap();
    let engine = Docker::connect(Engine::Native).unwrap();
    // One container, or every container of a project separated by commas.
    let wanted: Vec<_> = std::env::var("STACKLAB_COPY")
        .unwrap()
        .split(',')
        .map(|name| {
            let args = ["container", "inspect", "--format", "{{.Id}}", name];
            (run(&source.socket, &args).unwrap(), name.to_string())
        })
        .collect();
    let state = |d: &Docker| {
        [
            ["ps", "-aq"],
            ["volume", "ls"],
            ["network", "ls"],
            ["images", "-a"],
        ]
        .map(|args| run(&d.socket, &args).unwrap())
    };
    let (outside, inside) = (state(&source), state(&engine));
    let dir = tempfile::tempdir().unwrap();
    let copy = |job: &Job, accept: bool| {
        engine.copy_from(&source, &wanted, dir.path(), job, |prompt| {
            println!("{}\n{}", prompt.title, prompt.plain());
            accept
        })
    };
    assert_eq!(copy(&Job::default(), false).unwrap_err(), CANCELLED);
    assert_eq!(inside, state(&engine), "a declined copy changes nothing");
    // Cancel at every stage, then check that nothing stays behind.
    let last = 10 * (wanted.len() as u16 - 1);
    for stage in (1..=5)
        .chain((last > 0).then_some(last + 1))
        .chain((last > 0).then_some(last + 5))
    {
        let job = std::sync::Arc::new(Job::default());
        let watch = job.clone();
        let cancel = std::thread::spawn(move || {
            while watch.stage.load(Ordering::Relaxed) < stage
                && !watch.cancelled.load(Ordering::Relaxed)
            {
                std::thread::sleep(Duration::from_millis(1));
            }
            watch.cancelled.store(true, Ordering::Relaxed);
        });
        let result = copy(&job, true);
        job.cancelled.store(true, Ordering::Relaxed);
        cancel.join().unwrap();
        println!("cancelled at {stage}: {result:?}");
        assert_eq!(result.unwrap_err(), CANCELLED);
        assert_eq!(
            inside,
            state(&engine),
            "stage {stage} left something behind"
        );
    }
    println!("{}", copy(&Job::default(), true).unwrap());
    assert_eq!(outside, state(&source), "the source engine is unchanged");
    assert!(copy(&Job::default(), true)
        .unwrap_err()
        .contains("already exists"));
    assert_eq!(dir.path().read_dir().unwrap().count(), 0);
}

/// Run only against a disposable engine whose containers are all stopped.
#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires a disposable StackLab Engine socket"]
fn live_idle() {
    let engine = Docker::connect(Engine::Native).unwrap();
    let id = run(&engine.socket, &["ps", "-aq", "--no-trunc", "-n", "1"]).unwrap();
    let settle = || std::thread::sleep(Duration::from_secs(2));
    run(&engine.socket, &["start", &id]).unwrap();
    settle();
    assert!(!engine.idle(0).unwrap(), "running container");
    run(&engine.socket, &["stop", "-t", "1", &id]).unwrap();
    settle();
    assert!(!engine.idle(5).unwrap(), "recent activity");
    assert!(engine.idle(0).unwrap());
}
