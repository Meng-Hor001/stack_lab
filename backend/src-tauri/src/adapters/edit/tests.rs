use super::*;

fn container() -> Value {
    json!({
        "Id": "a".repeat(64), "Name": "/db", "Image": format!("sha256:{}", "b".repeat(64)),
        "Config": {
            "Hostname": "a".repeat(12), "Image": "postgres:17", "User": "70",
            "Env": ["MODE=old", "TABS=one\ttwo", "KEEP=yes"],
            "Labels": {"com.docker.compose.project": "shop", "stage": "qa", "note": "two\nlines"},
            "Entrypoint": ["docker-entrypoint.sh"], "Cmd": ["postgres"], "WorkingDir": "/",
            "ExposedPorts": {"5432/tcp": {}},
            "Healthcheck": {"Test": ["CMD", "pg_isready"]},
        },
        "HostConfig": {
            "Binds": ["shop_data:/var/lib/data:rw", "C:\\shop:/shop"], "NetworkMode": "shop_default",
            "PortBindings": {
                "5432/tcp": [{"HostIp": "0.0.0.0", "HostPort": "5433"}, {"HostIp": "::", "HostPort": "5433"}],
                "9000/tcp": [{"HostIp": "", "HostPort": ""}],
            },
            "RestartPolicy": {"Name": "always", "MaximumRetryCount": 0}, "CapAdd": ["CAP_NET_ADMIN"],
            "Memory": 134217728, "MemorySwap": 268435456, "Links": ["/cache:/db/fast"],
        },
        "Mounts": [
            {"Type": "volume", "Name": "shop_data", "Destination": "/var/lib/data", "RW": true},
            {"Type": "bind", "Source": "C:\\shop", "Destination": "/shop", "RW": true},
            {"Type": "volume", "Name": "c".repeat(64), "Destination": "/cache", "RW": true},
        ],
        "NetworkSettings": {"Networks": {
            "extra": {"NetworkID": "d".repeat(64), "Aliases": null},
            "shop_default": {"NetworkID": "e".repeat(64), "Aliases": ["db", "database", "a".repeat(12)],
                "IPAMConfig": {"IPv4Address": "172.30.0.9"}, "MacAddress": "02:42:ac:11:00:02"},
        }},
    })
}

/// What the form sends when nothing was touched.
fn untouched(data: &Value) -> Draft {
    let shown = Shown::read(data);
    Draft {
        name: "db".into(),
        environment: shown.environment,
        labels: shown.labels,
        entrypoint: shown.entrypoint,
        command: shown.command,
        workdir: Some(shown.workdir),
        probe: shown.probe,
        limits: shown.limits,
        ports: shown
            .ports
            .into_iter()
            .map(|(host, target, protocol)| Mapping {
                host,
                target,
                protocol,
            })
            .collect(),
        ..Default::default()
    }
}

fn plan(change: impl FnOnce(&mut Draft)) -> Result<Plan> {
    let data = container();
    let mut draft = untouched(&data);
    change(&mut draft);
    Plan::read(&data, &draft, "db", "postgres:17")
}

#[test]
fn an_edit_changes_only_what_was_edited() {
    assert!(plan(|_| ()).is_err_and(|e| e.contains("Nothing changed")));
    let plan = plan(|d| d.environment[0] = "MODE=new".into()).unwrap();
    let env: BTreeSet<_> = items(&plan.body["Env"]).map(text).collect();
    assert_eq!(env, ["MODE=new", "TABS=one\ttwo", "KEEP=yes"].into());
    assert_eq!(plan.facts, [("Variables".into(), "MODE".into())]);
    let old = container();
    let (host, before) = (&plan.body["HostConfig"], &old["HostConfig"]);
    for key in [
        "PortBindings",
        "RestartPolicy",
        "CapAdd",
        "Memory",
        "MemorySwap",
        "NetworkMode",
    ] {
        assert_eq!(host[key], before[key], "{key}");
    }
    for key in ["User", "Labels", "Entrypoint", "Cmd", "Healthcheck"] {
        assert_eq!(plan.body[key], old["Config"][key], "{key}");
    }
    assert_eq!(host["Links"], json!(["cache:fast"]));
    // The unnamed volume would start empty if it were not named here.
    let unnamed = format!("{}:/cache", "c".repeat(64));
    assert_eq!(
        host["Binds"],
        json!(["shop_data:/var/lib/data:rw", "C:\\shop:/shop", unnamed])
    );
    assert!(plan.body["Hostname"].is_null());
    let endpoint = &plan.body["NetworkingConfig"]["EndpointsConfig"]["shop_default"];
    assert_eq!(
        *endpoint,
        json!({"Aliases": ["db", "database"], "IPAMConfig": {"IPv4Address": "172.30.0.9"}})
    );
    assert_eq!(plan.networks, [("d".repeat(64), json!({}))]);
}

#[test]
fn ports_keep_their_address_and_automatic_ports_stay() {
    let moved = plan(|d| {
        d.ports[0].host = 6000;
        d.ports.push(Mapping {
            host: 7000,
            target: 80,
            protocol: "tcp".into(),
        });
    })
    .unwrap();
    assert_eq!(
        moved.body["HostConfig"]["PortBindings"],
        json!({
            "5432/tcp": [{"HostIp": "0.0.0.0", "HostPort": "6000"}],
            "80/tcp": [{"HostIp": "127.0.0.1", "HostPort": "7000"}],
            "9000/tcp": [{"HostIp": "", "HostPort": ""}],
        })
    );
    assert_eq!(
        moved.body["ExposedPorts"],
        json!({"5432/tcp": {}, "80/tcp": {}})
    );
    assert_eq!(moved.opened, [(6000, "tcp".into()), (7000, "tcp".into())]);
    assert_eq!(moved.facts[0].1, "6000 → 5432, 7000 → 80, was 5433 → 5432");
    let closed = plan(|d| d.ports.clear()).unwrap();
    assert!(closed.opened.is_empty() && closed.facts[0].1.starts_with("None, was"));
}

#[test]
fn limits_follow_the_automatic_swap_and_can_be_removed() {
    let more = plan(|d| d.limits.memory = Some(512)).unwrap();
    assert_eq!(more.body["HostConfig"]["Memory"], 536870912);
    assert_eq!(more.body["HostConfig"]["MemorySwap"], 0);
    let none = plan(|d| {
        d.limits.memory = None;
        d.limits.restart = Some("on-failure:4".into());
    })
    .unwrap();
    assert_eq!(none.body["HostConfig"]["Memory"], 0);
    assert_eq!(
        none.body["HostConfig"]["RestartPolicy"],
        json!({"Name": "on-failure", "MaximumRetryCount": 4})
    );
    assert!(plan(|d| d.limits.memory = Some(1)).is_err());
}

#[test]
fn unsafe_or_conflicting_changes_are_refused() {
    let mount = |path: &str| Mount {
        name: "more".into(),
        destination: path.into(),
        readonly: false,
    };
    let swapped = plan(|d| d.volumes.push(mount("/cache"))).unwrap();
    assert_eq!(swapped.replaced, ["/cache"]);
    assert_eq!(swapped.facts[0].1, "more, was Unnamed volume");
    let binds = swapped.body["HostConfig"]["Binds"].clone();
    assert_eq!(
        items(&binds)
            .filter(|b| text(b).contains(":/cache"))
            .count(),
        1
    );
    assert_eq!(items(&binds).count(), 3);
    let mut scratch = container();
    scratch["HostConfig"]["Tmpfs"] = json!({"/scratch": ""});
    let mut draft = untouched(&scratch);
    draft.volumes.push(mount("/scratch"));
    assert!(Plan::read(&scratch, &draft, "db", "x").is_err_and(|e| e.contains("/scratch")));
    assert!(plan(|d| d.volumes.push(mount("/more"))).is_ok());
    assert!(plan(|d| d.name = "bad name&x=1".into()).is_err());
    assert!(plan(|d| d.environment.push("BAD\nLINE=1".into())).is_err());
    assert!(plan(|d| d.environment.push("MODE=twice".into())).is_err());
    assert!(plan(|d| d.labels.push("com.docker.compose.project=x".into())).is_err());
    let mut shared = container();
    shared["HostConfig"]["NetworkMode"] = json!("host");
    let mut draft = untouched(&shared);
    draft.ports[0].host = 6000;
    assert!(Plan::read(&shared, &draft, "db", "x").is_err());
}

#[test]
fn values_that_do_not_fit_a_form_are_named_not_lost() {
    let data = container();
    let kept = &Shown::read(&data).json(&data)["kept"];
    assert_eq!(kept["hidden"], json!(["TABS", "note"]));
    assert_eq!(kept["probe"], true);
    assert_eq!(kept["mounts"][2], "Unnamed volume → /cache");
    let labels = plan(|d| d.labels[0] = "stage=live".into()).unwrap().body["Labels"].clone();
    assert_eq!(labels["note"], "two\nlines");
    assert_eq!(labels["com.docker.compose.project"], "shop");
    let mut script = container();
    script["Config"]["Cmd"] = json!(["-c", "one\ntwo"]);
    let mut draft = untouched(&script);
    assert!(draft.command.is_empty());
    draft.environment.pop();
    let plan = Plan::read(&script, &draft, "db", "x").unwrap();
    assert_eq!(plan.body["Cmd"], script["Config"]["Cmd"]);
}

#[test]
fn a_lost_setting_is_noticed() {
    let before = container();
    let plan = plan(|d| d.environment[0] = "MODE=new".into()).unwrap();
    let mut after = before.clone();
    after["Config"]["Env"] = json!(["KEEP=yes", "MODE=new", "TABS=one\ttwo", "PATH=/bin"]);
    after["HostConfig"]["Dns"] = json!([]);
    assert!(lost(&plan.body, &[], &before, &after).is_empty());
    after["HostConfig"]["CapAdd"] = Value::Null;
    after["Mounts"].as_array_mut().unwrap().pop();
    after["NetworkSettings"]["Networks"]["extra"] = Value::Null;
    after["NetworkSettings"]["Networks"]
        .as_object_mut()
        .unwrap()
        .remove("extra");
    assert_eq!(
        lost(&plan.body, &[], &before, &after),
        ["Linux capabilities", "networks", "volumes"]
    );
}

#[test]
fn only_files_outside_volumes_keep_the_old_container() {
    let data = container();
    let changed = |diff: &str| files_changed(diff, &data);
    assert!(!changed(""));
    assert!(!changed(
        "C /run\nA /run/app.pid\nC /tmp\nC /var\nC /var/lib\nA /cache"
    ));
    assert!(!changed(
        "C /etc\nC /etc/hosts\nC /sbin\nA /sbin/docker-init"
    ));
    assert!(changed("C /etc\nA /etc/app.conf"));
    assert!(changed("C /srv\nD /srv/index.html"));
    assert_eq!(spare_name("db", &["db-old".into()]), "db-old-2");
}

/// Uses only containers, volumes and networks that it makes.
#[test]
#[ignore = "requires a running engine, STACKLAB_TEST_ENGINE and a local image with sh"]
fn live_edit() -> Result<()> {
    use crate::domain::engine::Engine;
    let engine = match std::env::var("STACKLAB_TEST_ENGINE").as_deref() {
        Ok("local") => Engine::Local,
        Ok("podman") => Engine::Podman,
        Ok("native") => Engine::Native,
        _ => return Err("Set STACKLAB_TEST_ENGINE to local, podman or native.".into()),
    };
    let image = std::env::var("STACKLAB_TEST_IMAGE").unwrap_or_else(|_| "alpine:3.21".into());
    let docker = Docker::connect(engine)?;
    let run = |args: &[&str]| run(&docker.socket, args);
    let tag = uuid::Uuid::new_v4().simple().to_string()[..8].to_string();
    let name = format!("slt-{tag}");
    let (main, extra) = (format!("{name}-main"), format!("{name}-extra"));
    let volume = format!("{name}-data");
    let folder = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let free =
        || std::net::TcpListener::bind("127.0.0.1:0").map(|l| l.local_addr().unwrap().port());
    let (port, next) = (free().unwrap(), free().unwrap());
    let target = |data: &Value| -> Edit {
        let row = docker.inspect(&[text(&data["Id"])]).unwrap().pop().unwrap();
        Edit {
            operation: Operation::Update,
            new_name: None,
            source: CopySource {
                id: row.id,
                server: docker.server.clone(),
                generation: docker.connection.generation.clone(),
            },
            name: row.name,
            started: row.started,
            state: row.state,
            previous: row.limits,
            changes: Limits::default(),
        }
    };
    let steps = || -> Result<()> {
        run(&["network", "create", &main])?;
        run(&["network", "create", &extra])?;
        let script = "trap 'exit 0' TERM\nwhile :; do sleep 1 & wait $!; done";
        let publish = format!("127.0.0.1:{port}:80");
        let mount = format!("{volume}:/data");
        let mut id = run(&[
            "create",
            "--pull=never",
            "--name",
            &name,
            "--network",
            &main,
            "--network-alias=shop",
            "-v",
            "/unnamed",
            "-v",
            &mount,
            "--tmpfs",
            "/scratch",
            "--cap-add=NET_ADMIN",
            "--dns=1.1.1.1",
            "--ulimit=nofile=2048",
            "--add-host=other:10.0.0.9",
            "--memory=96m",
            "--shm-size=32m",
            "--restart=always",
            "--init",
            "--label=note=two\nlines",
            "--env=TABS=a\tb",
            "--env=MODE=old",
            "--publish",
            &publish,
            "--publish=81",
            "--entrypoint=/bin/sh",
            &image,
            "-c",
            script,
        ])?;
        run(&["network", "connect", "--alias=second", &extra, &id])?;
        run(&["start", &id])?;
        run(&[
            "exec",
            &id,
            "sh",
            "-c",
            "echo one > /unnamed/a; echo two > /data/b",
        ])?;

        // Ports and variables change. Volumes, networks and every other setting stay.
        let before = docker.inspection(&id)?;
        let mut draft = untouched(&before);
        draft.name = name.clone();
        draft.ports[0].host = next;
        *draft
            .environment
            .iter_mut()
            .find(|e| *e == "MODE=old")
            .ok_or("MODE")? = "MODE=new".into();
        let answer = docker.edit(&target(&before), &draft, |_| true)?;
        assert_eq!(answer["kept"], Value::Null);
        assert!(docker.inspection(&id).is_err());
        id = text(&answer["id"]).into();
        let after = docker.inspection(&id)?;
        assert_eq!(text(&after["Name"]).trim_start_matches('/'), name);
        let read = run(&[
            "exec",
            &id,
            "sh",
            "-c",
            "cat /unnamed/a /data/b; echo $MODE; echo \"$TABS\"; ulimit -n",
        ])?;
        assert_eq!(read, "one\ntwo\nnew\na\tb\n2048");
        let networks = &after["NetworkSettings"]["Networks"];
        assert!(items(&networks[&main]["Aliases"]).any(|a| a == "shop"));
        assert!(items(&networks[&extra]["Aliases"]).any(|a| a == "second"));
        let rows = docker.inspect(&[&id])?;
        assert!(rows[0].ports.iter().any(|p| p.host == next.to_string()));
        assert!(!rows[0].ports.iter().any(|p| p.host == port.to_string()));

        // Settings that stop the app bring the old container back, running.
        let mut broken = untouched(&after);
        broken.name = name.clone();
        broken.ports[0].host = port;
        // An empty folder hides every program of the image.
        broken.binds = vec![Mount {
            name: folder.path().to_string_lossy().into_owned(),
            destination: "/bin".into(),
            readonly: true,
        }];
        let refused = docker.edit(&target(&after), &broken, |_| true);
        let back = docker.inspection(&id)?;
        assert_eq!(text(&back["Name"]).trim_start_matches('/'), name);
        assert_eq!(back["State"]["Running"], true);
        if let Ok(answer) = refused {
            return Err(format!("Expected a failure: {answer}"));
        }

        // Files in no volume keep the old container. It does not start by itself.
        run(&["exec", &id, "sh", "-c", "echo note > /srv/note"])?;
        let before = docker.inspection(&id)?;
        let mut draft = untouched(&before);
        draft.name = name.clone();
        draft.limits.memory = Some(128);
        let answer = docker.edit(&target(&before), &draft, |_| true)?;
        assert_eq!(answer["kept"], format!("{name}-old"));
        let old = docker.inspection(&id)?;
        assert_eq!(old["State"]["Running"], false);
        assert!(matches!(
            text(&old["HostConfig"]["RestartPolicy"]["Name"]),
            "" | "no"
        ));
        id = text(&answer["id"]).into();
        assert_eq!(docker.inspect(&[&id])?[0].limits.memory, Some(128));

        // Another volume takes the place of the first one, which keeps its files.
        let before = docker.inspection(&id)?;
        let mut draft = untouched(&before);
        draft.name = name.clone();
        draft.volumes = vec![Mount {
            name: format!("{volume}-two"),
            destination: "/data".into(),
            readonly: false,
        }];
        id = text(&docker.edit(&target(&before), &draft, |_| true)?["id"]).into();
        let swapped = run(&["exec", &id, "sh", "-c", "ls /data; cat /unnamed/a"])?;
        assert_eq!(swapped, "one");
        run(&["volume", "inspect", &volume])?;

        // A stopped container stays stopped.
        run(&["stop", "-t", "2", &id])?;
        let before = docker.inspection(&id)?;
        let mut draft = untouched(&before);
        draft.name = format!("{name}-renamed");
        let answer = docker.edit(&target(&before), &draft, |_| true)?;
        assert_eq!(docker.inspect(&[text(&answer["id"])])?[0].state, "created");
        Ok(())
    };
    // Clean up after a failed check as well.
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(steps));
    // An edited container names its unnamed volumes, so the engine keeps them.
    let mut unnamed = std::collections::BTreeSet::new();
    for made in run(&[
        "ps",
        "-aq",
        "--no-trunc",
        "--filter",
        &format!("name={name}"),
    ])?
    .lines()
    {
        let data = docker.inspection(made)?;
        unnamed.extend(
            items(&data["Mounts"])
                .map(|m| text(&m["Name"]).to_string())
                .filter(|v| v.len() == 64),
        );
        run(&["rm", "--force", "--volumes", made])?;
    }
    let left = run(&["volume", "ls", "-q"])?;
    for made in left.lines().filter(|v| unnamed.contains(*v)) {
        run(&["volume", "rm", made])?;
    }
    for made in run(&["volume", "ls", "-q", "--filter", &format!("name={volume}")])?.lines() {
        run(&["volume", "rm", made])?;
    }
    for network in [&main, &extra] {
        run(&["network", "rm", network])?;
    }
    result.unwrap_or_else(|_| Err("A check failed.".into()))
}
