//! Copies stopped containers, their settings and their volume data into StackLab Engine.
//! The source engine only gains a temporary image, which is removed again.
use super::{backup::valid_name, docker_cli, execute, relay::Relay, run, volume::Job, Docker};
use crate::domain::{engine::Engine, prompt::Prompt, valid_id, Result, CANCELLED, UNCERTAIN};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::File,
    io::{Seek, Write},
    path::Path,
    process::Stdio,
    sync::atomic::Ordering,
    time::{Duration, Instant},
};

const IO: &str = "Cannot write temporary copy files. Check free disk space.";
const CHANGED: &str =
    "An original container changed or started during the copy. Stop it, then try again.";
const UNREADABLE: &str = "Cannot read the container settings. Refresh and try again.";
/// Where a volume is mounted while its files are copied. Nothing runs in that container.
const INSIDE: &str = "stacklab-copy";
const PROJECT: &str = "com.docker.compose.project";
/// The most containers one copy accepts.
pub const MOST: usize = 50;
const HOUR: Duration = Duration::from_secs(3600);

#[derive(Clone, Debug, PartialEq)]
struct Volume {
    /// Name in the source engine, then in StackLab Engine.
    source: String,
    name: String,
    path: String,
}

/// What a copy contains, read from `docker container inspect`.
#[derive(Debug, Default, PartialEq)]
struct Plan {
    options: Vec<String>,
    volumes: Vec<Volume>,
    networks: Vec<(String, Vec<String>)>,
    ports: Vec<String>,
    folders: Vec<String>,
    /// Settings that are not copied, in words.
    left: Vec<String>,
}

fn texts(value: &Value) -> Vec<String> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(String::from)
        .collect()
}

/// `--mount` options are separated by commas and cannot escape every character.
fn plain(path: &str) -> bool {
    path.starts_with('/') && !path.contains([',', '"', '\n', '\r', ':'])
}

/// The folder on this computer behind a bind mount. Docker Desktop reports some through its
/// virtual machine.
fn host_folder(source: &str) -> String {
    if let Some(rest) = source.strip_prefix("/run/desktop/mnt/host/") {
        if let Some((drive, rest)) = rest.split_once('/') {
            if drive.len() == 1 {
                return format!(
                    "{}:\\{}",
                    drive.to_ascii_uppercase(),
                    rest.replace('/', "\\")
                );
            }
        }
    }
    match source.strip_prefix("/host_mnt") {
        Some(rest) if rest.starts_with('/') => rest.into(),
        _ => source.into(),
    }
}

/// The path StackLab Engine uses for a folder on this computer, or None when it cannot reach it.
fn engine_folder(folder: &str) -> Option<String> {
    if folder.ends_with(".sock") || !Path::new(folder).exists() {
        return None;
    }
    #[cfg(windows)]
    return super::desktop::wsl::guest_path(folder).ok();
    #[cfg(target_os = "macos")]
    return super::desktop::lima::check_mounts([folder])
        .ok()
        .map(|_| folder.into());
    #[cfg(all(unix, not(target_os = "macos")))]
    Some(folder.into())
}

impl Plan {
    fn read(
        data: &Value,
        name: &str,
        token: &str,
        taken: &[String],
        known: &[Volume],
        folder: impl Fn(&str) -> Option<String>,
    ) -> Result<Self> {
        let host = &data["HostConfig"];
        let config = &data["Config"];
        let id = data["Id"].as_str().ok_or(UNREADABLE)?;
        if !host.is_object() || !config.is_object() {
            return Err(UNREADABLE.into());
        }
        let mut plan = Plan::default();
        plan.read_ports(host)?;
        plan.read_mounts(data, name, token, taken, known, folder)?;
        plan.read_networks(data, id, name);
        let mut option = |text: String| plan.options.push(text);

        let policy = host["RestartPolicy"]["Name"].as_str().unwrap_or("");
        let retries = host["RestartPolicy"]["MaximumRetryCount"]
            .as_u64()
            .unwrap_or(0);
        match policy {
            "always" | "unless-stopped" => option(format!("--restart={policy}")),
            "on-failure" if retries > 0 => option(format!("--restart=on-failure:{retries}")),
            "on-failure" => option("--restart=on-failure".into()),
            _ => {}
        }
        if let Some(memory) = host["Memory"].as_i64().filter(|n| *n > 0) {
            option(format!("--memory={memory}"));
            if let Some(swap) = host["MemorySwap"].as_i64().filter(|n| *n != 0) {
                option(format!("--memory-swap={swap}"));
            }
        }
        if let Some(cpus) = host["NanoCpus"].as_u64().filter(|n| *n > 0) {
            option(format!("--cpus={}", cpus as f64 / 1e9));
        }
        if let Some(size) = host["ShmSize"]
            .as_u64()
            .filter(|n| *n > 0 && *n != 67_108_864)
        {
            option(format!("--shm-size={size}"));
        }
        if host["ReadonlyRootfs"] == true {
            option("--read-only".into());
        }
        for (key, flag) in [("Tty", "--tty"), ("OpenStdin", "--interactive")] {
            if config[key] == true {
                option(flag.into());
            }
        }
        for dropped in texts(&host["CapDrop"]) {
            option(format!("--cap-drop={dropped}"));
        }
        let shared = ["host", "none"].contains(&host["NetworkMode"].as_str().unwrap_or(""));
        if !shared {
            for entry in texts(&host["ExtraHosts"]) {
                option(format!("--add-host={entry}"));
            }
            if let Some(hostname) = config["Hostname"]
                .as_str()
                .filter(|h| !h.is_empty() && !id.starts_with(*h))
            {
                option(format!("--hostname={hostname}"));
            }
        }
        plan.read_left(host);
        Ok(plan)
    }

    fn read_ports(&mut self, host: &Value) -> Result<()> {
        if host["PublishAllPorts"] == true {
            self.options.push("--publish-all".into());
        }
        for (target, bindings) in host["PortBindings"].as_object().into_iter().flatten() {
            let (port, protocol) = target.split_once('/').unwrap_or((target, "tcp"));
            if port.parse::<u16>().is_err() || !["tcp", "udp", "sctp"].contains(&protocol) {
                return Err(UNREADABLE.into());
            }
            for binding in bindings.as_array().into_iter().flatten() {
                let number = binding["HostPort"].as_str().unwrap_or("");
                let number = if number == "0" { "" } else { number };
                let ip = binding["HostIp"].as_str().unwrap_or("");
                let publish = match ip {
                    "" if number.is_empty() => target.clone(),
                    "" => format!("{number}:{target}"),
                    _ if ip.contains(':') && !ip.starts_with('[') => {
                        format!("[{ip}]:{number}:{target}")
                    }
                    _ => format!("{ip}:{number}:{target}"),
                };
                self.options.push(format!("--publish={publish}"));
                self.ports.push(if number.is_empty() {
                    format!("any free port → {target}")
                } else {
                    format!("{number} → {target}")
                });
            }
        }
        // Docker reports one entry for IPv4 and one for IPv6.
        self.ports.dedup();
        Ok(())
    }

    fn read_mounts(
        &mut self,
        data: &Value,
        name: &str,
        token: &str,
        taken: &[String],
        // Volumes another container of the same copy already brings along.
        known: &[Volume],
        folder: impl Fn(&str) -> Option<String>,
    ) -> Result<()> {
        for (path, options) in data["HostConfig"]["Tmpfs"]
            .as_object()
            .into_iter()
            .flatten()
        {
            let options = options.as_str().unwrap_or("");
            self.options.push(if options.is_empty() {
                format!("--tmpfs={path}")
            } else {
                format!("--tmpfs={path}:{options}")
            });
        }
        for mount in data["Mounts"].as_array().into_iter().flatten() {
            let path = mount["Destination"].as_str().ok_or(UNREADABLE)?;
            if !plain(path) {
                return Err(format!(
                    "The folder {path} inside the container has an unsupported name."
                ));
            }
            let readonly = if mount["RW"] == false {
                ",readonly"
            } else {
                ""
            };
            match mount["Type"].as_str().unwrap_or("") {
                "volume" => {
                    let source = mount["Name"].as_str().unwrap_or("");
                    if !valid_name(source) {
                        return Err(UNREADABLE.into());
                    }
                    if mount["Driver"].as_str().unwrap_or("local") != "local" {
                        self.left.push(format!("Volume {source} (needs a plugin)"));
                        continue;
                    }
                    let target = match known
                        .iter()
                        .chain(&self.volumes)
                        .find(|v| v.source == source)
                    {
                        Some(volume) => volume.name.clone(),
                        None => {
                            // Volumes without a name of their own have a long random one.
                            let base = if valid_id(source) {
                                format!("{name}-data")
                            } else {
                                source.into()
                            };
                            let free = |n: &String| {
                                !taken.contains(n)
                                    && !known.iter().chain(&self.volumes).any(|v| &v.name == n)
                            };
                            let target = [base.clone(), format!("{base}-{token}")]
                                .into_iter()
                                .chain((2..).map(|n| format!("{base}-{token}-{n}")))
                                .find(free)
                                .ok_or(UNREADABLE)?;
                            self.volumes.push(Volume {
                                source: source.into(),
                                name: target.clone(),
                                path: path.into(),
                            });
                            target
                        }
                    };
                    self.options.push(format!(
                        "--mount=type=volume,source={target},destination={path},volume-nocopy{readonly}"
                    ));
                }
                "bind" => {
                    let source = host_folder(mount["Source"].as_str().unwrap_or(""));
                    match folder(&source).filter(|f| plain(f)) {
                        Some(inside) => {
                            self.options.push(format!(
                                "--mount=type=bind,source={inside},destination={path}{readonly}"
                            ));
                            self.folders.push(source);
                        }
                        None => self.left.push(format!("Folder {source} (not available)")),
                    }
                }
                "tmpfs" if data["HostConfig"]["Tmpfs"].get(path).is_none() => {
                    self.options.push(format!("--tmpfs={path}"));
                }
                "tmpfs" => {}
                other => self.left.push(format!("Mount {path} ({other})")),
            }
        }
        Ok(())
    }

    fn read_networks(&mut self, data: &Value, id: &str, name: &str) {
        let mode = data["HostConfig"]["NetworkMode"].as_str().unwrap_or("");
        if mode == "host" || mode == "none" {
            self.options.push(format!("--network={mode}"));
            return;
        }
        if mode.starts_with("container:") {
            self.left
                .push("Network shared with another container".into());
            return;
        }
        for (network, details) in data["NetworkSettings"]["Networks"]
            .as_object()
            .into_iter()
            .flatten()
        {
            if ["bridge", "podman", "host", "none", "default"].contains(&network.as_str())
                || !valid_name(network)
            {
                continue;
            }
            let aliases = texts(&details["Aliases"])
                .into_iter()
                .filter(|a| valid_name(a) && a != name && !(a.len() >= 12 && id.starts_with(a)))
                .collect();
            self.networks.push((network.clone(), aliases));
        }
        if let Some((first, aliases)) = self.networks.first() {
            self.options.push(format!("--network={first}"));
            for alias in aliases {
                self.options.push(format!("--network-alias={alias}"));
            }
        }
    }

    fn read_left(&mut self, host: &Value) {
        let filled = |key: &str| match &host[key] {
            Value::Array(items) => !items.is_empty(),
            Value::Object(items) => !items.is_empty(),
            Value::String(text) => !text.is_empty(),
            value => value == true,
        };
        for (key, label) in [
            ("Privileged", "Full access to the computer (privileged)"),
            ("CapAdd", "Extra Linux capabilities"),
            ("Devices", "Devices"),
            ("DeviceRequests", "GPU access"),
            ("SecurityOpt", "Security options"),
            ("Dns", "Custom DNS servers"),
            ("Ulimits", "Process limits (ulimits)"),
            ("Sysctls", "Kernel settings"),
            ("GroupAdd", "Extra groups"),
            ("CpusetCpus", "Pinned CPUs"),
        ] {
            if filled(key) {
                self.left.push(label.into());
            }
        }
        for key in ["PidMode", "IpcMode"] {
            let mode = host[key].as_str().unwrap_or("");
            if mode == "host" || mode.starts_with("container:") {
                self.left.push("Shared process or memory space".into());
                break;
            }
        }
    }
}

/// One container of a copy.
struct Item {
    id: String,
    /// Name in the source engine, then in StackLab Engine.
    title: String,
    name: String,
    before: Value,
    plan: Plan,
}

/// The Compose project that every container belongs to.
fn project(items: &[Item]) -> Option<&str> {
    fn label(item: &Item) -> Option<&str> {
        item.before["Config"]["Labels"][PROJECT].as_str()
    }
    let first = label(items.first()?)?;
    items
        .iter()
        .all(|i| label(i) == Some(first))
        .then_some(first)
}

fn prompt(items: &[Item], source: &str) -> Prompt {
    let list = |entries: Vec<String>| {
        let mut seen = BTreeSet::new();
        let entries: Vec<_> = entries
            .into_iter()
            .filter(|e| seen.insert(e.clone()))
            .collect();
        if entries.is_empty() {
            "None".to_string()
        } else {
            entries.join(", ")
        }
    };
    let several = items.len() > 1;
    let all = |part: fn(&Plan) -> &Vec<String>| -> Vec<String> {
        items.iter().flat_map(|i| part(&i.plan).clone()).collect()
    };
    let volumes = items
        .iter()
        .flat_map(|i| &i.plan.volumes)
        .map(|v| {
            if v.source == v.name || valid_id(&v.source) {
                v.name.clone()
            } else {
                format!("{} as {}", v.source, v.name)
            }
        })
        .collect();
    let left: Vec<_> = items
        .iter()
        .flat_map(|i| {
            i.plan.left.iter().map(move |setting| {
                if several {
                    format!("{}: {setting}", i.name)
                } else {
                    setting.clone()
                }
            })
        })
        .collect();
    let mut facts = vec![
        ("From".into(), source.into()),
        (
            if several {
                "New containers"
            } else {
                "New container"
            }
            .into(),
            list(items.iter().map(|i| i.name.clone()).collect()),
        ),
        ("Volume data".into(), list(volumes)),
        ("Ports".into(), list(all(|p| &p.ports))),
    ];
    let folders = all(|p| &p.folders);
    let shares = !folders.is_empty();
    if shares {
        facts.push(("Shared folders".into(), list(folders)));
    }
    if !left.is_empty() {
        facts.push(("Not copied".into(), list(left)));
    }
    let mut prompt = if several {
        Prompt::text(
            &match project(items) {
                Some(name) => format!("Copy project {name} to StackLab Engine?"),
                None => format!("Copy {} containers to StackLab Engine?", items.len()),
            },
            "Copy their files, settings and volume data into new stopped containers. The originals are not changed.",
        )
    } else {
        Prompt::text(
            &format!("Copy {} to StackLab Engine?", items[0].title),
            "Copy its files, settings and volume data into a new stopped container. The original is not changed.",
        )
    };
    if shares {
        prompt.lines.push(
            "Shared folders are not copied. The original and the copy use the same files.".into(),
        );
    }
    prompt.facts = facts;
    prompt
}

/// An image name accepts fewer characters than a container name.
/// Two names can become the same words, so later images are numbered.
fn image_name(name: &str, token: &str, number: usize) -> String {
    let words: Vec<_> = name
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_ascii_lowercase)
        .collect();
    let number = if number == 0 {
        String::new()
    } else {
        format!("-{number}")
    };
    format!("localhost/stacklab/{}:{token}{number}", words.join("-"))
}

/// Everything a copy adds to StackLab Engine, so a failed copy can be removed again.
#[derive(Default)]
struct Made {
    containers: Vec<String>,
    networks: Vec<String>,
    volumes: Vec<String>,
    images: Vec<String>,
}

impl Made {
    /// Returns what could not be removed.
    fn undo(self, socket: &str) -> Vec<String> {
        let mut kept = Vec::new();
        let mut remove = |args: &[&str], what: String| {
            // A cancelled step may have added nothing. Report only what is still there.
            let (kind, name) = (what.split(' ').next().unwrap_or(""), args[args.len() - 1]);
            if run(socket, args).is_err() && run(socket, &[kind, "inspect", name]).is_ok() {
                kept.push(what);
            }
        };
        for id in &self.containers {
            remove(&["rm", "-v", id], format!("container {}", &id[..12]));
        }
        for name in &self.volumes {
            remove(&["volume", "rm", name], format!("volume {name}"));
        }
        for name in &self.networks {
            remove(&["network", "rm", name], format!("network {name}"));
        }
        for image in &self.images {
            remove(&["image", "rm", image], format!("image {image}"));
        }
        kept
    }
}

impl Docker {
    /// Streams a Docker command into or out of a file. The data never crosses to the page.
    pub(super) fn stream(
        &self,
        args: &[&str],
        file: &File,
        save: bool,
        job: &Job,
        error: &str,
    ) -> Result<()> {
        job.check()?;
        job.transferred.store(0, Ordering::Relaxed);
        let size = || file.metadata().map(|m| m.len()).unwrap_or(0);
        job.total
            .store(if save { 0 } else { size() }, Ordering::Relaxed);
        let mut position = file;
        position.rewind().map_err(|_| IO)?;
        let mut command = docker_cli(&self.socket);
        command.args(args);
        let shared = file.try_clone().map_err(|_| IO)?;
        let mut relay = Relay::attach(&mut command, &self.socket, shared, save);
        let mut child = super::quiet(&mut command)
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Docker CLI unavailable.")?;
        relay.start(&mut child);
        let started = Instant::now();
        loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => {
                    relay.finish()?;
                    return job.check();
                }
                Ok(Some(_)) => return Err(error.into()),
                Ok(None) if started.elapsed() < HOUR && job.check().is_ok() => {
                    let moved = if save {
                        size()
                    } else {
                        position.stream_position().unwrap_or(0)
                    };
                    job.transferred.store(moved, Ordering::Relaxed);
                    std::thread::sleep(Duration::from_millis(50));
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    job.check()?;
                    return Err(UNCERTAIN.into());
                }
            }
        }
    }

    fn settings(&self, id: &str) -> Result<Value> {
        let text = run(&self.socket, &["container", "inspect", id])?;
        let mut rows: Vec<Value> = serde_json::from_str(&text).map_err(|_| UNREADABLE)?;
        rows.pop()
            .filter(|r| r["Id"] == id)
            .ok_or_else(|| UNREADABLE.into())
    }

    fn names(&self, args: &[&str]) -> Result<Vec<String>> {
        Ok(run(&self.socket, args)?.lines().map(String::from).collect())
    }

    /// Labels let Compose recognise its own volumes and networks after the copy.
    fn labels(&self, kind: &str, name: &str) -> Result<Vec<String>> {
        let text = run(
            &self.socket,
            &[kind, "inspect", "--format", "{{json .Labels}}", name],
        )?;
        let labels: Option<BTreeMap<String, String>> =
            serde_json::from_str(&text).map_err(|_| UNREADABLE)?;
        Ok(labels
            .unwrap_or_default()
            .into_iter()
            .filter(|(key, _)| key != "com.docker.volume.anonymous")
            .map(|(key, value)| format!("--label={key}={value}"))
            .collect())
    }

    /// Creates `volume` here with the files, owners and permissions in `archive`.
    fn fill_volume(
        &self,
        volume: &str,
        archive: &File,
        folder: &Path,
        token: &str,
        job: &Job,
    ) -> Result<()> {
        const FAILED: &str = "Could not copy the volume data. Check free disk space.";
        // Engines skip the owner of the top folder when they unpack files. A new volume takes it
        // from the image instead, so import an image that holds only that folder.
        let mut root = tempfile::tempfile_in(folder).map_err(|_| IO)?;
        root.write_all(&top_folder(archive)?).map_err(|_| IO)?;
        let image = format!("localhost/stacklab/volume-helper:{token}");
        let imported = self.stream(&["import", "-", &image], &root, false, job, FAILED);
        let filled = imported.and_then(|_| {
            let mount = format!("type=volume,source={volume},destination=/{INSIDE}");
            let helper = run(
                &self.socket,
                &[
                    "create",
                    "--pull=never",
                    "--network=none",
                    "--mount",
                    &mount,
                    &image,
                    "/none",
                ],
            )?;
            if !valid_id(&helper) {
                return Err(UNCERTAIN.into());
            }
            let target = format!("{helper}:/{INSIDE}");
            let copied = self.stream(&["cp", "-", &target], archive, false, job, FAILED);
            let removed = run(&self.socket, &["rm", &helper]);
            copied.and(removed.map(|_| ()))
        });
        let _ = run(&self.socket, &["image", "rm", &image]);
        filled
    }

    /// Copies stopped containers of another engine on this computer into this one. `wanted` pairs
    /// each ID with its new name. Either all of them are copied or none.
    pub fn copy_from(
        &self,
        source: &Docker,
        wanted: &[(String, String)],
        folder: &Path,
        job: &Job,
        confirm: impl FnOnce(Prompt) -> bool,
    ) -> Result<String> {
        if self.engine != Engine::Native
            || matches!(source.engine, Engine::Native | Engine::Remote)
            || self.server == source.server
        {
            return Err("Choose a container from another engine on this computer.".into());
        }
        if !valid_copies(wanted) {
            return Err("Enter a new name for each container.".into());
        }
        let ready = || -> Result<()> {
            let used = self.names(&["ps", "-a", "--format", "{{.Names}}"])?;
            match wanted.iter().find(|(_, name)| used.contains(name)) {
                Some((_, name)) => Err(format!(
                    "{name} already exists in StackLab Engine. {}",
                    if wanted.len() > 1 {
                        "Rename or remove it there first."
                    } else {
                        "Enter another name."
                    }
                )),
                None => Ok(()),
            }
        };
        ready()?;
        let token = uuid::Uuid::new_v4().simple().to_string()[..8].to_owned();
        let taken = self.names(&["volume", "ls", "-q"])?;
        let mut known: Vec<Volume> = Vec::new();
        let mut items = Vec::new();
        for (id, name) in wanted {
            let before = source.settings(id)?;
            let title = before["Name"]
                .as_str()
                .unwrap_or(name)
                .trim_start_matches('/')
                .to_owned();
            if !stopped(&before) {
                return Err(if wanted.len() > 1 {
                    format!("Stop {title} before copying the project.")
                } else {
                    "Stop the container before copying it.".into()
                });
            }
            let plan = Plan::read(&before, name, &token, &taken, &known, engine_folder)?;
            for volume in &plan.volumes {
                source.check_volume_idle(&volume.source)?;
            }
            known.extend(plan.volumes.iter().cloned());
            items.push(Item {
                id: id.clone(),
                title,
                name: name.clone(),
                before,
                plan,
            });
        }
        if !confirm(prompt(&items, source.engine.label())) {
            return Err(CANCELLED.into());
        }
        source.verify()?;
        self.verify()?;
        ready()?;

        let mut made = Made::default();
        let result = (|| {
            let mut images = Vec::new();
            for (n, item) in items.iter().enumerate() {
                job.check()?;
                let step = |step| stage(job, n, step);
                step(1);
                images.push(self.copy_image(source, item, &token, folder, job, &mut made, &step)?);
                for volume in &item.plan.volumes {
                    step(3);
                    self.copy_volume(source, item, volume, &token, folder, job, &mut made, &step)?;
                }
            }
            // Nothing may have used the originals while they were read.
            for item in &items {
                let after = source.settings(&item.id)?;
                if !stopped(&after)
                    || after["State"]["StartedAt"] != item.before["State"]["StartedAt"]
                {
                    return Err(CHANGED.into());
                }
                for volume in &item.plan.volumes {
                    source.check_volume_idle(&volume.source)?;
                }
            }
            for (n, (item, image)) in items.iter().zip(&images).enumerate() {
                job.check()?;
                stage(job, n, 5);
                self.copy_settings(source, item, image, &mut made)?;
            }
            job.check()
        })();
        if let Err(error) = result {
            let kept = made.undo(&self.socket);
            return Err(if kept.is_empty() {
                error
            } else {
                format!(
                    "{error} Remove what is left in StackLab Engine: {}.",
                    kept.join(", ")
                )
            });
        }
        Ok(match (project(&items), items.as_slice()) {
            (_, [item]) => format!(
                "Copied {} to StackLab Engine. Start it there and check your data before you delete the original",
                item.name
            ),
            (Some(name), _) => format!(
                "Copied project {name} to StackLab Engine. Start its containers there and check your data before you delete the originals"
            ),
            _ => format!(
                "Copied {} containers to StackLab Engine. Start them there and check your data before you delete the originals",
                items.len()
            ),
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn copy_image(
        &self,
        source: &Docker,
        item: &Item,
        token: &str,
        folder: &Path,
        job: &Job,
        made: &mut Made,
        step: &dyn Fn(u8),
    ) -> Result<String> {
        let image = image_name(&item.name, token, made.images.len());
        let archive = tempfile::tempfile_in(folder).map_err(|_| IO)?;
        let mut commit = docker_cli(&source.socket);
        commit.args(["commit", &item.id, &image]);
        execute(commit, false, HOUR)?;
        let saved = source.stream(
            &["image", "save", &image],
            &archive,
            true,
            job,
            "Could not save the container files. Check free disk space.",
        );
        let removed = run(&source.socket, &["image", "rm", &image]);
        saved?;
        removed.map_err(|_| {
            format!(
                "Could not remove the temporary image {image} from {}.",
                source.engine.label()
            )
        })?;
        step(2);
        made.images.push(image.clone());
        self.stream(
            &["image", "load"],
            &archive,
            false,
            job,
            "StackLab Engine could not load the container files. Check free disk space.",
        )?;
        Ok(image)
    }

    #[allow(clippy::too_many_arguments)]
    fn copy_volume(
        &self,
        source: &Docker,
        item: &Item,
        volume: &Volume,
        token: &str,
        folder: &Path,
        job: &Job,
        made: &mut Made,
        step: &dyn Fn(u8),
    ) -> Result<()> {
        let archive = tempfile::tempfile_in(folder).map_err(|_| IO)?;
        // The trailing dot copies what is inside the folder.
        let from = format!("{}:{}/.", item.id, volume.path.trim_end_matches('/'));
        source.stream(
            &["cp", &from, "-"],
            &archive,
            true,
            job,
            "Could not read the volume data. Check free disk space.",
        )?;
        step(4);
        let owner = format!("--label=stacklab.copy={token}");
        let labels = source.labels("volume", &volume.source)?;
        let mut args = vec!["volume", "create", "--driver=local", &owner];
        args.extend(labels.iter().map(String::as_str));
        args.push(&volume.name);
        run(&self.socket, &args)?;
        // Creating a volume that exists succeeds silently. Never write into that one.
        let found = run(
            &self.socket,
            &[
                "volume",
                "inspect",
                "--format",
                "{{json .Labels}}",
                &volume.name,
            ],
        )?;
        if !serde_json::from_str::<Value>(&found).is_ok_and(|l| l["stacklab.copy"] == token) {
            return Err(format!(
                "Volume {} already exists in StackLab Engine.",
                volume.name
            ));
        }
        made.volumes.push(volume.name.clone());
        self.fill_volume(&volume.name, &archive, folder, token, job)
    }

    fn copy_settings(
        &self,
        source: &Docker,
        item: &Item,
        image: &str,
        made: &mut Made,
    ) -> Result<()> {
        let networks = self.names(&["network", "ls", "--format", "{{.Name}}"])?;
        for (network, _) in &item.plan.networks {
            if networks.contains(network) {
                continue;
            }
            let labels = source.labels("network", network)?;
            let mut args = vec!["network", "create"];
            args.extend(labels.iter().map(String::as_str));
            args.push(network);
            run(&self.socket, &args)?;
            made.networks.push(network.clone());
        }
        let mut args = vec!["create", "--pull=never", "--name", &item.name];
        args.extend(item.plan.options.iter().map(String::as_str));
        args.push(image);
        let created = run(&self.socket, &args).map_err(|error| {
            if error == UNCERTAIN {
                error
            } else {
                format!("StackLab Engine did not accept the settings of {}. Create the container there by hand.", item.name)
            }
        })?;
        if !valid_id(&created) {
            return Err(UNCERTAIN.into());
        }
        made.containers.push(created.clone());
        for (network, aliases) in item.plan.networks.iter().skip(1) {
            let aliases: Vec<_> = aliases.iter().map(|a| format!("--alias={a}")).collect();
            let mut args = vec!["network", "connect"];
            args.extend(aliases.iter().map(String::as_str));
            args.extend([network.as_str(), created.as_str()]);
            run(&self.socket, &args)?;
        }
        Ok(())
    }
}

fn stopped(data: &Value) -> bool {
    matches!(data["State"]["Status"].as_str(), Some("exited" | "created"))
}

/// The page reads one number: ten for each finished container plus the step of the current one.
fn stage(job: &Job, container: usize, step: u8) {
    job.stage
        .store((container * 10) as u16 + u16::from(step), Ordering::Relaxed);
}

/// IDs and new names are valid, and none is repeated.
pub fn valid_copies(items: &[(String, String)]) -> bool {
    let ids: BTreeSet<_> = items.iter().map(|(id, _)| id).collect();
    let names: BTreeSet<_> = items.iter().map(|(_, name)| name).collect();
    (1..=MOST).contains(&items.len())
        && ids.len() == items.len()
        && names.len() == items.len()
        && items
            .iter()
            .all(|(id, name)| valid_id(id) && valid_name(name))
}

/// An archive with one empty folder that has the owner and permissions of the archive's top folder.
fn top_folder(archive: &File) -> Result<Vec<u8>> {
    const BAD: &str = "Could not read the volume data.";
    let mut file = archive;
    file.rewind().map_err(|_| IO)?;
    let mut entries = tar::Archive::new(file);
    let first = entries
        .entries()
        .map_err(|_| BAD)?
        .next()
        .ok_or(BAD)?
        .map_err(|_| BAD)?;
    let old = first.header();
    if !old.entry_type().is_dir() {
        return Err(BAD.into());
    }
    let mut header = tar::Header::new_gnu();
    header.set_entry_type(tar::EntryType::Directory);
    header.set_size(0);
    header.set_mode(old.mode().map_err(|_| BAD)?);
    header.set_uid(old.uid().map_err(|_| BAD)?);
    header.set_gid(old.gid().map_err(|_| BAD)?);
    let mut builder = tar::Builder::new(Vec::new());
    builder
        .append_data(&mut header, format!("{INSIDE}/"), std::io::empty())
        .map_err(|_| BAD)?;
    builder.into_inner().map_err(|_| BAD.into())
}

#[cfg(test)]
mod tests;
