//! Changes a container that already exists. Engines cannot change ports or variables in place, so
//! this makes a new container from every setting of the old one, checks that nothing was lost, and
//! then lets it take the old one's place. Until that worked, the old container can come back.
use super::{api, docker_cli, execute, run, Docker};
use crate::domain::{prompt::Prompt, *};
use serde_json::{json, Map, Value};
use std::{
    collections::BTreeSet,
    thread::sleep,
    time::{Duration, Instant},
};

const UNREADABLE: &str = "Cannot read the container settings. Refresh and try again.";
const PROJECT: &str = "com.docker.compose.project";

fn items(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}
fn entries(value: &Value) -> impl Iterator<Item = (&String, &Value)> {
    value.as_object().into_iter().flatten()
}
fn text(value: &Value) -> &str {
    value.as_str().unwrap_or("")
}
fn single_line(text: &str) -> bool {
    !text.chars().any(char::is_control)
}
fn key(pair: &str) -> &str {
    pair.split_once('=').map_or(pair, |(key, _)| key)
}
fn reserved(label: &str) -> bool {
    label.starts_with("com.docker.") || label.starts_with("io.podman.")
}

/// The settings a form can show. Everything else stays as it is.
pub(super) struct Shown {
    environment: Vec<String>,
    labels: Vec<String>,
    entrypoint: Option<String>,
    command: Vec<String>,
    workdir: String,
    probe: Option<Probe>,
    ports: Vec<(u16, u16, String)>,
    limits: Limits,
    /// Names of variables and labels with values that do not fit on one line.
    hidden: Vec<String>,
    /// Whether the startup command or health check cannot be shown.
    command_hidden: bool,
    probe_hidden: bool,
}

fn port(target: &str, binding: &Value) -> Option<(u16, u16, String)> {
    let (inside, protocol) = target.split_once('/').unwrap_or((target, "tcp"));
    let host = text(&binding["HostPort"]).parse().ok().filter(|n| *n > 0)?;
    ["tcp", "udp"]
        .contains(&protocol)
        .then_some((host, inside.parse().ok()?, protocol.into()))
}

fn health(check: &Value) -> Option<Probe> {
    let command = text(&check["Test"][1]);
    if check["Test"][0] != "CMD-SHELL" || !single_line(command) || command.len() > 1024 {
        return None;
    }
    let seconds = |key: &str, default: u32| {
        check[key]
            .as_u64()
            .filter(|n| *n > 0)
            .map_or(default, |n| n.div_ceil(1_000_000_000) as u32)
    };
    Some(Probe {
        command: command.into(),
        interval: seconds("Interval", 30),
        timeout: seconds("Timeout", 30),
        grace: seconds("StartPeriod", 0),
        retries: check["Retries"]
            .as_u64()
            .and_then(|n| u16::try_from(n).ok())
            .filter(|n| *n > 0)
            .unwrap_or(3),
    })
}

impl Shown {
    pub(super) fn read(data: &Value) -> Self {
        let config = &data["Config"];
        let mut hidden = Vec::new();
        let mut environment = Vec::new();
        for pair in items(&config["Env"]).filter_map(Value::as_str) {
            if single_line(pair) && pair.contains('=') {
                environment.push(pair.into());
            } else {
                hidden.push(key(pair).into());
            }
        }
        let mut labels = Vec::new();
        for (name, value) in entries(&config["Labels"]).filter(|(name, _)| !reserved(name)) {
            if single_line(text(value)) {
                labels.push(format!("{name}={}", text(value)));
            } else {
                hidden.push(name.clone());
            }
        }
        let entry: Vec<_> = items(&config["Entrypoint"]).collect();
        let command: Vec<String> = entry
            .iter()
            .skip(1)
            .copied()
            .chain(items(&config["Cmd"]))
            .map(|part| text(part).into())
            .collect();
        let entrypoint = entry.first().map(|part| text(part).to_string());
        let command_hidden = command
            .iter()
            .chain(&entrypoint)
            .any(|part| !single_line(part));
        let probe = health(&config["Healthcheck"]);
        let mut ports = Vec::new();
        for (target, bindings) in entries(&data["HostConfig"]["PortBindings"]) {
            for found in items(bindings).filter_map(|binding| port(target, binding)) {
                if !ports.contains(&found) {
                    ports.push(found);
                }
            }
        }
        Self {
            environment,
            labels,
            entrypoint: entrypoint.filter(|_| !command_hidden),
            command: if command_hidden { vec![] } else { command },
            workdir: text(&config["WorkingDir"]).into(),
            probe_hidden: probe.is_none() && !empty(&config["Healthcheck"]["Test"]),
            probe,
            ports,
            limits: Limits::observed(&data["HostConfig"]),
            hidden,
            command_hidden,
        }
    }

    pub(super) fn json(&self, data: &Value) -> Value {
        let mounts: Vec<_> = items(&data["Mounts"])
            .map(|mount| {
                format!(
                    "{} → {}{}",
                    source(mount),
                    text(&mount["Destination"]),
                    if mount["RW"] == false {
                        " (read-only)"
                    } else {
                        ""
                    }
                )
            })
            .collect();
        let networks: Vec<_> = entries(&data["NetworkSettings"]["Networks"])
            .map(|(name, _)| name)
            .collect();
        let ports: Vec<_> = self
            .ports
            .iter()
            .map(
                |(host, target, protocol)| json!({"host":host,"target":target,"protocol":protocol}),
            )
            .collect();
        json!({
            "environment": self.environment, "labels": self.labels, "entrypoint": self.entrypoint,
            "command": self.command, "workdir": self.workdir, "ports": ports,
            "probe": self.probe.as_ref().map(|p| json!({"command":p.command,"interval":p.interval,
                "timeout":p.timeout,"grace":p.grace,"retries":p.retries})),
            "kept": {"mounts": mounts, "networks": networks, "hidden": self.hidden,
                "command": self.command_hidden, "probe": self.probe_hidden},
        })
    }
}

/// What is mounted, as people know it.
fn source(mount: &Value) -> &str {
    match text(&mount["Name"]) {
        "" => text(&mount["Source"]),
        name if valid_id(name) => "Unnamed volume",
        name => name,
    }
}

/// Engines write "not set" in several ways.
fn empty(value: &Value) -> bool {
    match value {
        Value::Null => true,
        Value::Bool(on) => !on,
        Value::Number(n) => n.as_f64() == Some(0.0),
        Value::String(text) => text.is_empty(),
        Value::Array(items) => items.is_empty(),
        Value::Object(items) => items.is_empty(),
    }
}

/// Modes without networks of their own.
fn shares_network(mode: &str) -> bool {
    matches!(mode, "host" | "none" | "private" | "pasta" | "slirp4netns")
        || ["container:", "ns:", "pasta:", "slirp4netns:"]
            .iter()
            .any(|start| mode.starts_with(start))
}
fn builtin(network: &str) -> bool {
    matches!(network, "bridge" | "podman" | "default")
}

struct Plan {
    /// What to send to the engine.
    body: Value,
    /// Networks to connect after creation, by ID.
    networks: Vec<(String, Value)>,
    /// Published ports that the old container does not have.
    opened: Vec<(u16, String)>,
    /// Paths that get another volume or folder than before.
    replaced: Vec<String>,
    /// What changes, in words. Values can be secret, so only names appear.
    facts: Vec<(String, String)>,
}

fn joined(names: impl IntoIterator<Item = String>) -> String {
    names.into_iter().collect::<Vec<_>>().join(", ")
}

/// Names of the pairs that were added, changed or removed.
fn differing(old: &[String], new: &[String]) -> Vec<String> {
    let (before, after): (BTreeSet<_>, BTreeSet<_>) = (old.iter().collect(), new.iter().collect());
    before
        .symmetric_difference(&after)
        .map(|pair| key(pair).to_string())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

impl Plan {
    fn read(data: &Value, wanted: &Draft, old_name: &str, image: &str) -> Result<Self> {
        let id = data["Id"].as_str().ok_or(UNREADABLE)?;
        let shown = Shown::read(data);
        let mut config = data["Config"].as_object().cloned().ok_or(UNREADABLE)?;
        let mut host = data["HostConfig"].as_object().cloned().ok_or(UNREADABLE)?;
        let mut facts: Vec<(String, String)> = Vec::new();
        // Only what changed has to follow StackLab's rules for new containers.
        let mut check = Draft {
            name: wanted.name.clone(),
            image: "checked:local".into(),
            ..Default::default()
        };
        if wanted.name != old_name {
            facts.push(("Name".into(), format!("{old_name} → {}", wanted.name)));
        }

        let environment = differing(&shown.environment, &wanted.environment);
        if !environment.is_empty() {
            check.environment = wanted
                .environment
                .iter()
                .filter(|pair| !shown.environment.contains(pair))
                .cloned()
                .collect();
            let names: BTreeSet<_> = wanted.environment.iter().map(|pair| key(pair)).collect();
            if names.len() != wanted.environment.len() {
                return Err("Use each environment name once.".into());
            }
            let kept = items(&config["Env"])
                .filter_map(Value::as_str)
                .filter(|pair| shown.hidden.iter().any(|name| name == key(pair)))
                .filter(|pair| !names.contains(key(pair)))
                .map(String::from);
            let all: Vec<_> = kept.chain(wanted.environment.iter().cloned()).collect();
            config.insert("Env".into(), json!(all));
            facts.push(("Variables".into(), joined(environment)));
        }

        let labels = differing(&shown.labels, &wanted.labels);
        if !labels.is_empty() {
            check.labels = wanted
                .labels
                .iter()
                .filter(|pair| !shown.labels.contains(pair))
                .cloned()
                .collect();
            let mut all: Map<String, Value> = entries(&data["Config"]["Labels"])
                .filter(|(name, _)| reserved(name) || shown.hidden.contains(name))
                .map(|(name, value)| (name.clone(), value.clone()))
                .collect();
            for pair in &wanted.labels {
                let (name, value) = pair.split_once('=').ok_or("Use key=value labels.")?;
                if all.insert(name.into(), json!(value)).is_some() {
                    return Err("Use each label once.".into());
                }
            }
            config.insert("Labels".into(), Value::Object(all));
            facts.push(("Labels".into(), joined(labels)));
        }

        if !shown.command_hidden
            && (wanted.command != shown.command || wanted.entrypoint != shown.entrypoint)
        {
            check.command = wanted.command.clone();
            check.entrypoint = wanted.entrypoint.clone();
            // An empty field goes back to what the image does.
            let entry = wanted.entrypoint.as_ref().map(|entry| [entry]);
            let command = Some(&wanted.command).filter(|c| !c.is_empty());
            config.insert("Entrypoint".into(), json!(entry));
            config.insert("Cmd".into(), json!(command));
            facts.push(("Startup command".into(), "Changed".into()));
        }
        let workdir = wanted.workdir.clone().unwrap_or_default();
        if workdir != shown.workdir {
            check.workdir = wanted.workdir.clone();
            facts.push((
                "Working directory".into(),
                if workdir.is_empty() {
                    "Image default".into()
                } else {
                    workdir.clone()
                },
            ));
            config.insert("WorkingDir".into(), json!(workdir));
        }
        if wanted.probe != shown.probe {
            let nanos = |seconds: u32| u64::from(seconds) * 1_000_000_000;
            config.insert(
                "Healthcheck".into(),
                match &wanted.probe {
                    None => Value::Null,
                    Some(p) => json!({"Test":["CMD-SHELL",p.command],"Interval":nanos(p.interval),
                        "Timeout":nanos(p.timeout),"StartPeriod":nanos(p.grace),"Retries":p.retries}),
                },
            );
            check.probe = wanted.probe.clone();
            facts.push(("Health check".into(), "Changed".into()));
        }

        let mode = text(&data["HostConfig"]["NetworkMode"]).to_string();
        let mappings = wanted.mappings()?;
        let same = |p: &Mapping, q: &(u16, u16, String)| {
            p.host == q.0 && p.target == q.1 && p.protocol == q.2
        };
        let mut opened = Vec::new();
        if mappings.len() != shown.ports.len()
            || mappings
                .iter()
                .any(|p| !shown.ports.iter().any(|q| same(p, q)))
        {
            if shares_network(&mode) && !mode.starts_with("pasta") && !mode.starts_with("slirp") {
                return Err(
                    "This container has no network of its own, so it cannot open ports.".into(),
                );
            }
            let old = &data["HostConfig"]["PortBindings"];
            let mut bindings: Map<String, Value> = Map::new();
            let mut add = |target: &str, binding: Value| {
                if let Some(list) = bindings
                    .entry(target)
                    .or_insert_with(|| json!([]))
                    .as_array_mut()
                {
                    list.push(binding);
                }
            };
            // Ports the form cannot show, such as automatic ones, stay.
            for (target, list) in entries(old) {
                for binding in items(list).filter(|b| port(target, b).is_none()) {
                    add(target, binding.clone());
                }
            }
            for p in &mappings {
                let target = format!("{}/{}", p.target, p.protocol);
                let before: Vec<_> = items(&old[&target]).collect();
                let kept: Vec<_> = before
                    .iter()
                    .filter(|b| port(&target, b).is_some_and(|q| same(p, &q)))
                    .collect();
                if kept.is_empty() {
                    // A moved port stays as reachable as it was. A new one is for this computer only.
                    let ip = before.first().map_or("127.0.0.1", |b| text(&b["HostIp"]));
                    add(&target, json!({"HostIp":ip,"HostPort":p.host.to_string()}));
                } else {
                    kept.iter().for_each(|b| add(&target, (**b).clone()));
                }
                if !shown
                    .ports
                    .iter()
                    .any(|q| q.0 == p.host && q.2 == p.protocol)
                {
                    opened.push((p.host, p.protocol.clone()));
                }
                let exposed = config.entry("ExposedPorts").or_insert(Value::Null);
                if !exposed.is_object() {
                    *exposed = json!({});
                }
                exposed[&target] = json!({});
            }
            host.insert("PortBindings".into(), Value::Object(bindings));
            let name = |host: u16, target: u16, protocol: &str| {
                format!(
                    "{host} → {target}{}",
                    if protocol == "udp" { " UDP" } else { "" }
                )
            };
            let list = joined(mappings.iter().map(|p| name(p.host, p.target, &p.protocol)));
            let was = joined(shown.ports.iter().map(|p| name(p.0, p.1, &p.2)));
            let or_none = |text: String| if text.is_empty() { "None".into() } else { text };
            facts.push((
                "Ports".into(),
                format!("{}, was {}", or_none(list), or_none(was)),
            ));
        }

        limits(&shown.limits, wanted, &mut host, &mut check, &mut facts)?;
        let replaced = mounts(data, wanted, &mut host, &mut check, &mut facts)?;
        check.arguments()?;
        if facts.is_empty() {
            return Err("Nothing changed yet. Change a setting first.".into());
        }

        // An engine names a container after its ID unless a name was chosen.
        if id.starts_with(text(&config["Hostname"])) || shares_network(&mode) {
            config.remove("Hostname");
        }
        if mode.starts_with("container:") {
            config.remove("ExposedPorts");
        }
        config.insert("Image".into(), json!(image));
        // Docker reports links as /source:/container/alias but reads source:alias.
        if let Some(links) = host.get("Links").and_then(Value::as_array) {
            let links: Vec<_> = links
                .iter()
                .filter_map(|link| text(link).split_once(':'))
                .map(|(from, alias)| {
                    let alias = alias.rsplit('/').next().unwrap_or(alias);
                    format!("{}:{alias}", from.trim_start_matches('/'))
                })
                .collect();
            host.insert("Links".into(), json!(links));
        }
        let (first, networks) = networks(data, id, &mode, old_name, &wanted.name)?;
        if let Some((name, endpoint)) = first {
            if name != mode && !(builtin(&name) && builtin(&mode)) {
                host.insert("NetworkMode".into(), json!(name));
            }
            if !builtin(&name) {
                config.insert(
                    "NetworkingConfig".into(),
                    json!({"EndpointsConfig":{name:endpoint}}),
                );
            }
        }
        config.insert("HostConfig".into(), Value::Object(host));
        Ok(Self {
            body: Value::Object(config),
            networks,
            opened,
            replaced,
            facts,
        })
    }
}

type Endpoint = (String, Value);

/// The network to create the container in, then the others by ID.
fn networks(
    data: &Value,
    id: &str,
    mode: &str,
    old_name: &str,
    new_name: &str,
) -> Result<(Option<Endpoint>, Vec<Endpoint>)> {
    if shares_network(mode) {
        return Ok((None, vec![]));
    }
    let all = &data["NetworkSettings"]["Networks"];
    let attached: Vec<_> = entries(all).collect();
    let first = attached
        .iter()
        .find(|(name, details)| {
            *name == mode || details["NetworkID"] == mode || (builtin(name) && builtin(mode))
        })
        .or_else(|| attached.first());
    let clean = |details: &Value| {
        let aliases: Vec<_> = items(&details["Aliases"])
            .map(text)
            // The engine adds the ID and the name itself.
            .filter(|a| !(a.len() >= 12 && id.starts_with(a)))
            .filter(|a| *a != old_name || old_name == new_name)
            .collect();
        let mut endpoint = Map::new();
        if !aliases.is_empty() {
            endpoint.insert("Aliases".into(), json!(aliases));
        }
        for key in ["IPAMConfig", "Links", "DriverOpts", "GwPriority"] {
            if !empty(&details[key]) {
                endpoint.insert(key.into(), details[key].clone());
            }
        }
        Value::Object(endpoint)
    };
    let Some((name, details)) = first else {
        // Someone disconnected every network. Keep it that way.
        return Ok((Some(("none".into(), json!({}))), vec![]));
    };
    let mut others = Vec::new();
    for (other, details) in attached.iter().filter(|(other, _)| other != name) {
        let network = Some(text(&details["NetworkID"]))
            .filter(|n| valid_id(n))
            .or(Some(other.as_str()).filter(|n| super::backup::valid_name(n)))
            .ok_or(UNREADABLE)?;
        others.push((network.into(), clean(details)));
    }
    Ok((Some(((*name).clone(), clean(details))), others))
}

fn limits(
    old: &Limits,
    wanted: &Draft,
    host: &mut Map<String, Value>,
    check: &mut Draft,
    facts: &mut Vec<(String, String)>,
) -> Result<()> {
    let new = &wanted.limits;
    let number = |host: &Map<String, Value>, key: &str| host.get(key).and_then(Value::as_i64);
    let set = |host: &mut Map<String, Value>, key: &str, value: Value| {
        host.insert(key.into(), value);
    };
    let show = |value: Option<String>| value.unwrap_or_else(|| "No limit".into());
    if new.cpu != old.cpu {
        check.limits.cpu = new.cpu;
        set(
            host,
            "NanoCpus",
            json!(u64::from(new.cpu.unwrap_or(0)) * 1_000_000),
        );
        set(host, "CpuQuota", json!(0));
        set(host, "CpuPeriod", json!(0));
        facts.push((
            "CPU".into(),
            show(new.cpu.map(|n| format!("{} cores", f64::from(n) / 1000.0))),
        ));
    }
    if new.memory != old.memory || new.swap != old.swap {
        // Engines fill in twice the memory when nobody chose a swap limit.
        let automatic = number(host, "Memory")
            .is_some_and(|m| m > 0 && number(host, "MemorySwap") == Some(m * 2));
        let swap = new.swap.filter(|_| new.swap != old.swap || !automatic);
        check.limits.memory = new.memory;
        check.limits.swap = swap;
        let bytes = |n: Option<u64>| json!(n.unwrap_or(0).saturating_mul(1_048_576));
        if new.memory != old.memory {
            set(host, "Memory", bytes(new.memory));
            facts.push((
                "Memory".into(),
                show(new.memory.map(|n| format!("{n} MiB"))),
            ));
        }
        if new.swap != old.swap || automatic {
            set(host, "MemorySwap", bytes(swap));
        }
        if new.swap != old.swap {
            facts.push((
                "Memory + swap".into(),
                show(new.swap.map(|n| format!("{n} MiB"))),
            ));
        }
    }
    if new.pids != old.pids {
        check.limits.pids = new.pids;
        set(
            host,
            "PidsLimit",
            new.pids.map_or(Value::Null, |n| json!(n)),
        );
        facts.push(("Processes".into(), show(new.pids.map(|n| n.to_string()))));
    }
    if new.affinity != old.affinity {
        check.limits.affinity = new.affinity.clone();
        set(
            host,
            "CpusetCpus",
            json!(new.affinity.clone().unwrap_or_default()),
        );
        facts.push(("CPU affinity".into(), show(new.affinity.clone())));
    }
    let policy = new.restart.clone().unwrap_or_else(|| "no".into());
    if Some(&policy) != old.restart.as_ref() {
        check.limits.restart = Some(policy.clone());
        let (name, retries) = policy.split_once(':').unwrap_or((&policy, "0"));
        let retries = retries.parse::<u16>().unwrap_or(0);
        set(
            host,
            "RestartPolicy",
            json!({"Name":name,"MaximumRetryCount":retries}),
        );
        facts.push(("Restart".into(), policy.clone()));
    }
    Ok(())
}

/// Adds volumes and folders. One for a path that is in use takes the place of what is there.
fn mounts(
    data: &Value,
    wanted: &Draft,
    host: &mut Map<String, Value>,
    check: &mut Draft,
    facts: &mut Vec<(String, String)>,
) -> Result<Vec<String>> {
    let path = |mount: &Value| {
        text(&mount["Destination"])
            .trim_end_matches('/')
            .to_string()
    };
    let wanted_paths: BTreeSet<_> = wanted
        .volumes
        .iter()
        .chain(&wanted.binds)
        .map(|m| m.destination.trim_end_matches('/').to_string())
        .collect();
    let old: Vec<_> = items(&data["Mounts"]).collect();
    if let Some((path, _)) = entries(&data["HostConfig"]["Tmpfs"])
        .find(|(path, _)| wanted_paths.contains(path.trim_end_matches('/')))
    {
        return Err(format!(
            "{path} is a temporary folder of this container. Choose another path."
        ));
    }
    let at = |bind: &str, path: &str| {
        bind.ends_with(&format!(":{path}")) || bind.contains(&format!(":{path}:"))
    };
    let mut binds: Vec<String> = host
        .get("Binds")
        .map(|b| items(b).map(|b| text(b).into()).collect())
        .unwrap_or_default();
    binds.retain(|bind| !wanted_paths.iter().any(|path| at(bind, path)));
    let mut specs: Vec<Value> = host
        .get("Mounts")
        .map(|m| items(m).cloned().collect())
        .unwrap_or_default();
    specs.retain(|m| {
        (m["Type"] != "volume" || !empty(&m["Source"]))
            && !wanted_paths.contains(text(&m["Target"]).trim_end_matches('/'))
    });
    // Volumes without a chosen name are only in the list of mounts. Name them, or the new
    // container would start with empty ones.
    for mount in &old {
        let (name, path) = (text(&mount["Name"]), path(mount));
        if mount["Type"] != "volume"
            || wanted_paths.contains(&path)
            || binds.iter().any(|bind| at(bind, &path))
            || specs.iter().any(|m| m["Target"] == *path)
        {
            continue;
        }
        if !super::backup::valid_name(name) || path.contains(':') {
            return Err(UNREADABLE.into());
        }
        let access = if mount["RW"] == false { ":ro" } else { "" };
        binds.push(format!("{name}:{path}{access}"));
    }
    let (mut added, mut replaced) = (Vec::new(), Vec::new());
    for mount in wanted.volumes.iter().chain(&wanted.binds) {
        let target = mount.destination.trim_end_matches('/');
        match old.iter().find(|m| path(m) == target) {
            Some(before) => {
                facts.push((
                    format!("Data in {target}"),
                    format!("{}, was {}", mount.name, source(before)),
                ));
                replaced.push(target.to_string());
            }
            None => added.push(format!("{} → {target}", mount.name)),
        }
    }
    for volume in &wanted.volumes {
        let access = if volume.readonly { ":ro" } else { "" };
        binds.push(format!("{}:{}{access}", volume.name, volume.destination));
    }
    for folder in &wanted.binds {
        specs.push(json!({"Type":"bind","Source":folder.name,"Target":folder.destination,"ReadOnly":folder.readonly}));
    }
    check.volumes = wanted.volumes.clone();
    check.binds = wanted.binds.clone();
    if !added.is_empty() {
        facts.push(("New mounts".into(), joined(added)));
    }
    host.insert("Binds".into(), json!(binds));
    host.insert("Mounts".into(), json!(specs));
    Ok(replaced)
}

/// Settings of the plan that the engine did not take over, in words.
fn lost(plan: &Value, replaced: &[String], before: &Value, after: &Value) -> Vec<&'static str> {
    // Order does not matter, and "not set" has several forms.
    fn plain(value: &Value) -> Value {
        match value {
            Value::Array(items) => {
                let mut items: Vec<_> = items.iter().map(plain).collect();
                items.sort_by_key(Value::to_string);
                Value::Array(items)
            }
            Value::Object(fields) => fields
                .iter()
                .map(|(k, v)| (k.clone(), plain(v)))
                .filter(|(_, v)| !empty(v))
                .collect::<Map<_, _>>()
                .into(),
            other => other.clone(),
        }
    }
    let same = |a: &Value, b: &Value| (empty(a) && empty(b)) || plain(a) == plain(b);
    let mut missing = BTreeSet::new();
    for (key, label) in [
        ("Privileged", "full access (privileged)"),
        ("CapAdd", "Linux capabilities"),
        ("CapDrop", "Linux capabilities"),
        ("Devices", "devices"),
        ("DeviceRequests", "GPU access"),
        ("DeviceCgroupRules", "devices"),
        ("SecurityOpt", "security options"),
        ("ReadonlyRootfs", "read-only files"),
        ("Dns", "DNS servers"),
        ("DnsSearch", "DNS servers"),
        ("DnsOptions", "DNS servers"),
        ("ExtraHosts", "extra hosts"),
        ("GroupAdd", "extra groups"),
        ("Ulimits", "process limits"),
        ("Sysctls", "kernel settings"),
        ("Tmpfs", "temporary folders"),
        ("ShmSize", "shared memory size"),
        ("PidMode", "shared process space"),
        ("IpcMode", "shared memory space"),
        ("UTSMode", "host name space"),
        ("UsernsMode", "user space"),
        ("PortBindings", "ports"),
        ("PublishAllPorts", "ports"),
        ("RestartPolicy", "restart policy"),
        ("Memory", "memory limit"),
        ("NanoCpus", "CPU limit"),
        ("CpuQuota", "CPU limit"),
        ("CpuShares", "CPU limit"),
        ("CpusetCpus", "CPU limit"),
        ("PidsLimit", "process limits"),
        ("Init", "init process"),
        ("Runtime", "runtime"),
        ("VolumesFrom", "volumes"),
    ] {
        if !same(&plan["HostConfig"][key], &after["HostConfig"][key]) {
            missing.insert(label);
        }
    }
    let config = &after["Config"];
    for (key, label) in [
        ("User", "user"),
        ("Tty", "terminal"),
        ("OpenStdin", "terminal"),
        ("StopSignal", "stop signal"),
        ("StopTimeout", "stop timeout"),
        ("Domainname", "host name"),
        ("Hostname", "host name"),
        // These can go back to the image default, which the plan does not know.
        ("WorkingDir", "working directory"),
        ("Entrypoint", "startup command"),
        ("Cmd", "startup command"),
        ("Healthcheck", "health check"),
    ] {
        if !empty(&plan[key]) && !same(&plan[key], &config[key]) {
            missing.insert(label);
        }
    }
    let env: BTreeSet<_> = items(&config["Env"]).map(text).collect();
    if items(&plan["Env"]).any(|pair| !env.contains(text(pair))) {
        missing.insert("environment variables");
    }
    if entries(&plan["Labels"]).any(|(name, value)| config["Labels"][name] != *value) {
        missing.insert("labels");
    }
    let mounted = |data: &Value| -> BTreeSet<String> {
        items(&data["Mounts"])
            .filter(|m| {
                !replaced
                    .iter()
                    .any(|path| *path == text(&m["Destination"]).trim_end_matches('/'))
            })
            .map(|m| {
                let source = if empty(&m["Name"]) {
                    &m["Source"]
                } else {
                    &m["Name"]
                };
                json!([m["Type"], source, m["Destination"], m["RW"]]).to_string()
            })
            .collect()
    };
    if !mounted(before).is_subset(&mounted(after)) {
        missing.insert("volumes");
    }
    let connected = |data: &Value| -> BTreeSet<String> {
        entries(&data["NetworkSettings"]["Networks"])
            .map(|(name, _)| name.clone())
            .collect()
    };
    if !shares_network(text(&before["HostConfig"]["NetworkMode"]))
        && !connected(before).is_subset(&connected(after))
    {
        missing.insert("networks");
    }
    missing.into_iter().collect()
}

/// Files that were changed inside the container and are in none of its volumes.
/// `diff` holds lines such as `C /etc/hosts`.
fn files_changed(diff: &str, data: &Value) -> bool {
    let paths: Vec<&str> = diff.lines().filter_map(|l| l.get(2..)).collect();
    let inside = |path: &str, folder: &str| {
        path == folder
            || path
                .strip_prefix(folder)
                .is_some_and(|rest| rest.starts_with('/'))
    };
    let mounted: Vec<_> = items(&data["Mounts"])
        .map(|m| text(&m["Destination"]))
        .chain(entries(&data["HostConfig"]["Tmpfs"]).map(|(path, _)| path.as_str()))
        .collect();
    paths.iter().any(|path| {
        // Empty again after every start, or made by the engine.
        let passing = [
            "/run", "/var/run", "/tmp", "/var/tmp", "/dev", "/proc", "/sys",
        ]
        .iter()
        .any(|folder| inside(path, folder))
            || [
                "/etc",
                "/etc/hosts",
                "/etc/hostname",
                "/etc/resolv.conf",
                "/etc/mtab",
                "/sbin/docker-init",
            ]
            .contains(path);
        // A folder is listed when something in it changed.
        let parent = paths
            .iter()
            .chain(&mounted)
            .any(|other| other != path && inside(other, path));
        !passing && !parent && !mounted.iter().any(|folder| inside(path, folder))
    })
}

fn spare_name(name: &str, taken: &[String]) -> String {
    let base = format!("{}-old", &name[..name.len().min(110)]);
    std::iter::once(base.clone())
        .chain((2..).map(|n| format!("{base}-{n}")))
        .find(|n| !taken.contains(n))
        .unwrap_or(base)
}

impl Docker {
    pub(super) fn inspection(&self, id: &str) -> Result<Value> {
        let raw = api::get(&self.socket, &format!("/containers/{id}/json"))?;
        let data: Value = serde_json::from_str(&raw).map_err(|_| UNREADABLE)?;
        if data["Id"] != id {
            return Err(CONTAINER_GONE.into());
        }
        Ok(data)
    }

    /// The image under its usual name, unless that name now belongs to another image.
    fn image_of(&self, data: &Value) -> Result<String> {
        let id = text(&data["Image"]);
        let bare = |id: &str| id.trim().trim_start_matches("sha256:").to_string();
        if !valid_id(&bare(id)) {
            return Err(UNREADABLE.into());
        }
        let name = text(&data["Config"]["Image"]);
        let current = run(
            &self.socket,
            &["image", "inspect", "--format", "{{.Id}}", "--", name],
        );
        Ok(
            if !name.is_empty() && current.is_ok_and(|c| bare(&c) == bare(id)) {
                name.into()
            } else {
                id.into()
            },
        )
    }

    fn halt(&self, id: &str) -> Result<()> {
        let mut command = docker_cli(&self.socket);
        command.args(["stop", "--", id]);
        // A database can need a while to save its data.
        execute(command, false, Duration::from_secs(150)).map(|_| ())
    }

    /// Whether files outside the volumes would be lost. When in doubt, yes.
    fn holds_files(&self, data: &Value) -> bool {
        let id = text(&data["Id"]);
        run(&self.socket, &["diff", id]).map_or(true, |diff| files_changed(&diff, data))
    }

    /// Gives a container new settings and keeps everything else.
    pub fn edit(
        &self,
        edit: &Edit,
        draft: &Draft,
        confirm: impl FnOnce(Prompt) -> bool,
    ) -> Result<Value> {
        self.unchanged(edit)?;
        self.check_affinity(&draft.limits)?;
        let id = edit.source.id.as_str();
        let name = &edit.name;
        let before = self.inspection(id)?;
        if !matches!(
            edit.state.as_str(),
            "running" | "restarting" | "exited" | "created"
        ) {
            return Err("Resume or stop the container before editing it.".into());
        }
        if before["HostConfig"]["AutoRemove"] == true {
            return Err("This container deletes itself when it stops, so it cannot be edited. Use Duplicate instead.".into());
        }
        let image = self.image_of(&before)?;
        let mut plan = Plan::read(&before, draft, name, &image)?;
        self.reach_folders(&mut plan.body, &draft.binds)?;
        let rows = self.list()?;
        let taken: Vec<_> = rows.iter().map(|r| r.name.clone()).collect();
        if draft.name != *name && taken.contains(&draft.name) {
            return Err("That name is already in use.".into());
        }
        for (port, protocol) in &plan.opened {
            self.port_free(*port, protocol, rows.iter().filter(|r| r.id != id))?;
        }
        // Another container can live in this one's network and would lose it.
        let shared = format!("container:{id}");
        let others: Value =
            serde_json::from_str(&api::get(&self.socket, "/containers/json?all=1")?)
                .map_err(|_| UNREADABLE)?;
        if let Some(other) = items(&others).find(|c| c["HostConfig"]["NetworkMode"] == *shared) {
            return Err(format!(
                "{} uses the network of this container, so replacing it would cut that off.",
                text(&other["Names"][0]).trim_start_matches('/')
            ));
        }

        let running = matches!(edit.state.as_str(), "running" | "restarting");
        let compose = !empty(&before["Config"]["Labels"][PROJECT]);
        let files = self.holds_files(&before);
        let mut prompt = Prompt::text(
            &format!("Save changes to {name}?"),
            if running {
                "Save the new settings and restart the container. It is offline for a moment."
            } else {
                "Save the new settings. The container stays stopped."
            },
        );
        prompt.facts = plan.facts.clone();
        let kept_mounts = joined(
            items(&before["Mounts"])
                .filter(|m| {
                    let path = text(&m["Destination"]).trim_end_matches('/');
                    !plan.replaced.iter().any(|replaced| replaced == path)
                })
                .map(|m| format!("{} → {}", source(m), text(&m["Destination"]))),
        );
        let networks =
            joined(entries(&before["NetworkSettings"]["Networks"]).map(|(n, _)| n.clone()));
        for (label, list) in [
            ("Volumes and folders kept", kept_mounts),
            ("Networks kept", networks),
        ] {
            if !list.is_empty() {
                prompt.facts.push((label.into(), list));
            }
        }
        if !plan.replaced.is_empty() {
            prompt.lines.push("The app will see other data in the folder you changed. The old volume is not deleted.".into());
        }
        if files {
            prompt.lines.push(if compose {
                "Files saved inside the container but outside its volumes are deleted, as when Compose replaces it.".into()
            } else {
                "Files saved inside the container but outside its volumes are not moved. The old container is kept, stopped, so you can still get them.".into()
            });
            prompt.danger = compose;
        }
        if compose {
            prompt.lines.push("Change the Compose file too. Otherwise the next docker compose up brings the old settings back.".into());
        }
        if !draft.binds.is_empty() {
            prompt.lines.push("The container can read every file in a shared folder, and change them if you allowed writing.".into());
        }
        if !confirm(prompt) {
            return Err(CANCELLED.into());
        }
        self.unchanged(edit)?;

        let spare = spare_name(name, &taken);
        run(&self.socket, &["rename", id, &spare])?;
        let mut made = None;
        let mut stopped = false;
        let swapped = self.replace(&before, &plan, draft, edit, &mut made, &mut stopped);
        let new = match swapped {
            Ok(new) => new,
            Err(problem) => {
                let gone = made.is_none_or(|new: String| {
                    // Without -v, so the volumes stay.
                    run(&self.socket, &["rm", "--force", "--", &new]).is_ok()
                });
                let named = gone && run(&self.socket, &["rename", id, name]).is_ok();
                let started = !stopped || run(&self.socket, &["start", "--", id]).is_ok();
                return Err(match (named, started) {
                    (true, true) => format!("{problem} Your container is back as it was."),
                    (true, false) => {
                        format!("{problem} Your container has its old settings. Start it again.")
                    }
                    _ => format!("{problem} Your old container is still there as {spare}."),
                });
            }
        };
        // Compose counts the containers of a service, so an extra one would confuse it.
        let keep = if compose {
            false
        } else {
            files || self.holds_files(&before)
        };
        let deleted = !keep && run(&self.socket, &["rm", "--", id]).is_ok();
        if !deleted {
            // It would otherwise start with the computer and take the ports.
            let _ = run(&self.socket, &["update", "--restart=no", "--", id]);
        }
        Ok(json!({"id": new, "kept": (!deleted).then_some(spare)}))
    }

    /// Makes the new container and starts it when the old one was running.
    fn replace(
        &self,
        before: &Value,
        plan: &Plan,
        draft: &Draft,
        edit: &Edit,
        made: &mut Option<String>,
        stopped: &mut bool,
    ) -> Result<String> {
        let raw = api::post(
            &self.socket,
            &format!("/containers/create?name={}", draft.name),
            &plan.body,
        )?;
        let answer: Value = serde_json::from_str(&raw).map_err(|_| UNCERTAIN)?;
        let new = answer["Id"]
            .as_str()
            .filter(|id| valid_id(id))
            .ok_or(UNCERTAIN)?;
        *made = Some(new.into());
        for (network, endpoint) in &plan.networks {
            api::post(
                &self.socket,
                &format!("/networks/{network}/connect"),
                &json!({"Container": new, "EndpointConfig": endpoint}),
            )?;
        }
        let missing = lost(&plan.body, &plan.replaced, before, &self.inspection(new)?);
        if !missing.is_empty() {
            return Err(format!(
                "The engine did not keep these settings: {}.",
                missing.join(", ")
            ));
        }
        if !matches!(edit.state.as_str(), "running" | "restarting") {
            return Ok(new.into());
        }
        *stopped = true;
        self.halt(&edit.source.id)?;
        run(&self.socket, &["start", "--", new])?;
        // Bad settings usually show within a moment. One that already failed may keep failing.
        let since = Instant::now();
        while edit.state == "running" && since.elapsed() < Duration::from_secs(4) {
            sleep(Duration::from_millis(400));
            let now = self.inspection(new)?;
            let state = &now["State"];
            let failed = state["Status"] != "running" && state["ExitCode"] != 0;
            if failed || !empty(&now["RestartCount"]) {
                let row = self.inspect(&[new])?.pop();
                let why = row
                    .and_then(|r| r.startup_issue.or(r.diagnosis.map(|d| d.title.to_string())))
                    .map(|why| format!(" {}.", why.trim_end_matches('.')))
                    .unwrap_or_default();
                return Err(format!(
                    "The container stopped right after it started with the new settings.{why}"
                ));
            }
        }
        Ok(new.into())
    }
}

#[cfg(test)]
mod tests;
