use super::*;

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Mapping {
    pub host: u16,
    pub target: u16,
    pub protocol: String,
}

#[derive(Default, Debug, PartialEq, Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Limits {
    /// Thousandths of a CPU core.
    pub cpu: Option<u32>,
    pub affinity: Option<String>,
    pub swap: Option<u64>,
    pub pids: Option<u32>,
    /// Memory limit in MiB.
    pub memory: Option<u64>,
    pub restart: Option<String>,
}
// Engines may coalesce or reorder CPU lists in inspection results.
// Merge intervals without allocating one entry per CPU.
fn cpu_ranges(value: &str) -> Option<Vec<(u16, u16)>> {
    if value.len() > 256 {
        return None;
    }
    let index = |s: &str| {
        if !s.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        s.parse::<u16>().ok()
    };
    let mut ranges = Vec::new();
    for part in value.split(',') {
        let (lo, hi) = part.split_once('-').unwrap_or((part, part));
        let (start, end) = (index(lo)?, index(hi)?);
        if start > end {
            return None;
        }
        ranges.push((start, end));
    }
    ranges.sort_unstable();
    let mut merged: Vec<(u16, u16)> = Vec::new();
    for (start, end) in ranges {
        if let Some(last) = merged.last_mut() {
            if start <= last.1.saturating_add(1) {
                last.1 = last.1.max(end);
                continue;
            }
        }
        merged.push((start, end));
    }
    Some(merged)
}

impl Limits {
    pub fn valid_memory_update(&self, previous: &Self) -> bool {
        (self.memory.is_none() && self.swap.is_none())
            || self.swap.or(previous.swap).is_none_or(|total| {
                self.memory
                    .or(previous.memory)
                    .is_some_and(|memory| memory <= total)
            })
    }

    pub fn observed(host: &serde_json::Value) -> Self {
        let nano = host["NanoCpus"]
            .as_u64()
            .or_else(|| host["NanoCPUs"].as_u64())
            .unwrap_or_default();
        let period = host["CpuPeriod"]
            .as_u64()
            .filter(|p| *p > 0)
            .unwrap_or(100000);
        let quota = host["CpuQuota"].as_u64().unwrap_or_default();
        let millis = if nano > 0 {
            nano / 1000000
        } else {
            quota.saturating_mul(1000) / period
        };
        let policy = &host["RestartPolicy"];
        let retries = policy["MaximumRetryCount"].as_u64().unwrap_or_default();
        let restart = match policy["Name"].as_str().unwrap_or_default() {
            "" => "no".into(),
            "on-failure" if retries > 0 => format!("on-failure:{retries}"),
            s => s.into(),
        };
        Self {
            cpu: u32::try_from(millis).ok().filter(|v| *v > 0),
            memory: host["Memory"]
                .as_u64()
                .filter(|v| *v > 0)
                .map(|v| v.div_ceil(1048576)),
            restart: Some(restart),
            affinity: host["CpusetCpus"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(String::from),
            swap: host["MemorySwap"]
                .as_u64()
                .filter(|n| *n > 0)
                .map(|n| n.div_ceil(1048576)),
            pids: host["PidsLimit"]
                .as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .filter(|n| *n > 0),
        }
    }
    pub fn flags(&self, explicit_quota: bool) -> Result<Vec<String>> {
        let mut flags = vec![];
        if let Some(cpu) = self.cpu {
            if !(10..=1024000).contains(&cpu) {
                return Err("Use 0.01–1024 CPUs.".into());
            }
            if explicit_quota {
                // StackLab Engine accepts --cpus on create but ignores it on update.
                flags.extend([
                    "--cpu-period".into(),
                    "100000".into(),
                    "--cpu-quota".into(),
                    (cpu * 100).to_string(),
                ]);
            } else {
                flags.extend(["--cpus".into(), format!("{}.{:03}", cpu / 1000, cpu % 1000)]);
            }
        }
        if let Some(memory) = self.memory {
            if !(6..=16777216).contains(&memory) {
                return Err("Use 6–16777216 MiB of memory.".into());
            }
            flags.extend(["--memory".into(), format!("{memory}m")]);
        }
        if let Some(cpus) = &self.affinity {
            if cpu_ranges(cpus).is_none() {
                return Err("Use CPU indices or ranges such as 0,2-3.".into());
            }
            flags.extend(["--cpuset-cpus".into(), cpus.clone()]);
        }
        if let Some(n) = self.pids {
            if !(1..=4194304).contains(&n) {
                return Err("Use a PID limit of 1–4194304.".into());
            }
            flags.extend(["--pids-limit".into(), n.to_string()]);
        }
        if let Some(n) = self.swap {
            if !(6..=33554432).contains(&n) || self.memory.is_some_and(|m| m > n) {
                return Err("The combined memory and swap limit must cover memory.".into());
            }
            flags.extend(["--memory-swap".into(), format!("{n}m")]);
        }
        if let Some(p) = &self.restart {
            if !matches!(
                p.as_str(),
                "no" | "always" | "unless-stopped" | "on-failure"
            ) && !p
                .strip_prefix("on-failure:")
                .and_then(|s| s.parse::<u16>().ok())
                .is_some_and(|n| n > 0 && *p == format!("on-failure:{n}"))
            {
                return Err("Invalid restart policy or retry count.".into());
            }
            flags.extend(["--restart".into(), p.clone()]);
        }
        Ok(flags)
    }
    pub fn matches(&self, actual: &Self) -> bool {
        (self.cpu.is_none() || self.cpu == actual.cpu)
            && (self.swap.is_none() || self.swap == actual.swap)
            && (self.pids.is_none() || self.pids == actual.pids)
            && self.affinity.as_deref().is_none_or(|requested| {
                cpu_ranges(requested).is_some_and(|expected| {
                    actual.affinity.as_deref().and_then(cpu_ranges).as_ref() == Some(&expected)
                })
            })
            && (self.memory.is_none() || self.memory == actual.memory)
            && (self.restart.is_none() || self.restart == actual.restart)
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Edit {
    #[serde(default)]
    pub operation: Operation,
    pub new_name: Option<String>,
    pub source: CopySource,
    pub name: String,
    pub started: String,
    pub state: String,
    pub previous: Limits,
    pub changes: Limits,
}
impl Draft {
    pub fn mappings(&self) -> Result<Vec<Mapping>> {
        let mut ports = self.ports.clone();
        match (self.host, self.target) {
            (None, None) => {}
            (Some(host), Some(target)) => ports.push(Mapping {
                host,
                target,
                protocol: "tcp".into(),
            }),
            _ => return Err("Enter both ports.".into()),
        }
        let mut seen = std::collections::HashSet::new();
        if ports.len() > 32
            || ports.iter().any(|p| {
                p.host == 0
                    || p.target == 0
                    || !matches!(p.protocol.as_str(), "tcp" | "udp")
                    || !seen.insert((p.host, &p.protocol))
            })
        {
            return Err("Use up to 32 unique TCP or UDP host bindings with ports 1–65535.".into());
        }
        Ok(ports)
    }
    pub(super) fn configuration(&self, args: &mut Vec<String>) -> Result<()> {
        for p in self.mappings()? {
            args.extend([
                "--publish".into(),
                format!("127.0.0.1:{}:{}/{}", p.host, p.target, p.protocol),
            ])
        }
        if self.limits.swap.is_some() && self.limits.memory.is_none() {
            return Err("Set memory before setting memory + swap.".into());
        }
        self.extra_flags(args)?;
        args.extend(self.limits.flags(false)?);
        if self.command.len() > 128
            || self
                .command
                .iter()
                .chain(self.entrypoint.iter())
                .chain(self.workdir.iter())
                .any(|s| s.len() > 4096 || s.chars().any(char::is_control))
        {
            return Err(
                "Invalid startup options. Use up to 128 arguments without control characters."
                    .into(),
            );
        }
        if let Some(path) = &self.workdir {
            if !path.starts_with('/') {
                return Err("Use an absolute container working directory.".into());
            }
            args.extend(["--workdir".into(), path.clone()]);
        }
        if let Some(entry) = &self.entrypoint {
            if entry.trim().is_empty() {
                return Err("Enter an executable.".into());
            }
            args.push(format!("--entrypoint={entry}"));
        }
        Ok(())
    }
}

#[test]
fn limits_and_restart_validation() {
    let limits = Limits::observed(
        &serde_json::json!({"CpuQuota":25000,"CpuPeriod":100000,"Memory":67108864,"RestartPolicy":{"Name":"on-failure","MaximumRetryCount":4}}),
    );
    assert_eq!(
        limits.flags(false).unwrap(),
        [
            "--cpus",
            "0.250",
            "--memory",
            "64m",
            "--restart",
            "on-failure:4"
        ]
    );
    assert_eq!(
        limits.flags(true).unwrap()[..4],
        ["--cpu-period", "100000", "--cpu-quota", "25000"]
    );
    for policy in ["on-failure:0", "always:2", "--privileged", "on-failure:-1"] {
        assert!(Limits {
            restart: Some(policy.into()),
            ..Default::default()
        }
        .flags(false)
        .is_err());
    }
    assert!(Limits {
        cpu: Some(9),
        ..Default::default()
    }
    .flags(false)
    .is_err());
    assert!(Limits {
        memory: Some(5),
        ..Default::default()
    }
    .flags(false)
    .is_err());
}

#[test]
fn bindings_and_startup_validation() {
    let mut d = Draft {
        name: "api".into(),
        image: "api:local".into(),
        host: Some(18080),
        target: Some(80),
        ports: vec![Mapping {
            host: 18080,
            target: 53,
            protocol: "udp".into(),
        }],
        entrypoint: Some("/bin/app".into()),
        command: vec!["--privileged".into()],
        ..Default::default()
    };
    let args = d.arguments().unwrap();
    assert!(args.contains(&"127.0.0.1:18080:53/udp".into()));
    assert!(args.contains(&"--entrypoint=/bin/app".into()));
    assert!(!args.contains(&"--privileged".into()));
    d.ports[0].protocol = "tcp".into();
    assert!(d.arguments().is_err());
    d.ports.clear();
    d.workdir = Some("relative".into());
    assert!(d.arguments().is_err());
    d.workdir = None;
    d.command = vec!["bad\narg".into()];
    assert!(d.arguments().is_err());
}

#[derive(Default, Deserialize, PartialEq, Copy, Clone)]
#[serde(rename_all = "lowercase")]
pub enum Operation {
    #[default]
    Update,
    Rename,
    Pause,
    Resume,
    Events,
    Settings,
}

#[derive(Deserialize, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Probe {
    pub command: String,
    pub interval: u32,
    pub timeout: u32,
    pub retries: u16,
    pub grace: u32,
}

#[cfg(any(windows, test))]
fn windows_directory_matches(source: &str, resolved: &str) -> bool {
    // canonicalize adds the extended-length prefix on Windows. Accept local
    // drive paths only, and retain the full path comparison after resolution.
    let normalized = source.replace('/', "\\");
    let bytes = normalized.as_bytes();
    bytes.len() > 3
        && bytes[0].is_ascii_alphabetic()
        && &bytes[1..3] == b":\\"
        && !normalized[3..].contains(':')
        && normalized[3..]
            .split('\\')
            .all(|part| !matches!(part, "" | "." | ".."))
        && normalized == resolved.strip_prefix(r"\\?\").unwrap_or(resolved)
}

fn direct_directory(path: &std::path::Path) -> bool {
    #[cfg(windows)]
    if !matches!(path.components().next(), Some(std::path::Component::Prefix(drive))
        if matches!(drive.kind(), std::path::Prefix::Disk(_)))
    {
        return false;
    }
    if !path.is_absolute() || path.parent().is_none() || !path.is_dir() {
        return false;
    }
    let Ok(resolved) = path.canonicalize() else {
        return false;
    };
    #[cfg(windows)]
    {
        path.to_str()
            .zip(resolved.to_str())
            .is_some_and(|(a, b)| windows_directory_matches(a, b))
    }
    #[cfg(not(windows))]
    {
        path == resolved
    }
}

#[test]
fn windows_mounts_accept_drive_paths_but_reject_redirects() {
    assert!(windows_directory_matches(
        r"C:\Projects\app",
        r"\\?\C:\Projects\app"
    ));
    assert!(windows_directory_matches("D:/my files", r"\\?\D:\my files"));
    assert!(!windows_directory_matches(r"C:\app", r"\\?\C:\other"));
    for path in [
        r"C:\",
        r"\\server\share",
        r"\\?\C:\app",
        r"C:\..\app",
        r"C:\file:stream",
    ] {
        assert!(!windows_directory_matches(path, path));
    }
}

impl Draft {
    fn extra_flags(&self, args: &mut Vec<String>) -> Result<()> {
        if self.labels.len() > 64 || self.binds.len() > 16 {
            return Err("Use at most 64 labels and 16 directory mounts.".into());
        }
        let mut keys = std::collections::HashSet::new();
        for pair in &self.labels {
            let (key, _) = pair.split_once('=').ok_or("Use key=value labels.")?;
            if key.is_empty()
                || key.starts_with("com.docker.")
                || key.starts_with("io.podman.")
                || !key
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                || pair.len() > 1024
                || pair.chars().any(char::is_control)
                || !keys.insert(key)
            {
                return Err("Use unique, non-reserved label keys and single-line values.".into());
            }
            args.extend(["--label".into(), pair.clone()]);
        }
        if let Some(h) = &self.probe {
            if h.command.trim().is_empty()
                || h.command.len() > 1024
                || h.command.chars().any(char::is_control)
                || !(1..=86400).contains(&h.interval)
                || !(1..=86400).contains(&h.timeout)
                || h.grace > 86400
                || h.retries == 0
            {
                return Err("Check the health command, interval, timeout and retry count.".into());
            }
            args.extend([
                format!("--health-cmd={}", h.command),
                format!("--health-interval={}s", h.interval),
                format!("--health-timeout={}s", h.timeout),
                format!("--health-retries={}", h.retries),
                format!("--health-start-period={}s", h.grace),
            ]);
        }
        let mut used = self
            .volumes
            .iter()
            .map(|v| &v.destination)
            .collect::<std::collections::HashSet<_>>();
        for b in &self.binds {
            let path = std::path::Path::new(&b.name);
            if !direct_directory(path)
                || !b.destination.starts_with('/')
                || b.destination
                    .split('/')
                    .skip(1)
                    .any(|s| matches!(s, "" | "." | ".."))
                || [&b.name, &b.destination]
                    .iter()
                    .any(|s| s.contains([',', '"']) || s.chars().any(char::is_control))
                || !used.insert(&b.destination)
            {
                return Err("Use an existing absolute directory without symlinks, commas or quotes and a unique container path.".into());
            }
            args.extend([
                "--mount".into(),
                format!(
                    "type=bind,source={},target={}{}",
                    b.name,
                    b.destination,
                    if b.readonly { ",readonly" } else { "" }
                ),
            ]);
        }
        Ok(())
    }
}

#[test]
fn advanced_flags_reject_invalid_configuration() {
    let mut d = Draft {
        name: "test".into(),
        image: "app:dev".into(),
        labels: vec!["team=qa".into()],
        limits: Limits {
            memory: Some(64),
            swap: Some(128),
            pids: Some(32),
            affinity: Some("0,2-3".into()),
            ..Default::default()
        },
        ..Default::default()
    };
    let args = d.arguments().unwrap();
    for arg in ["--cpuset-cpus", "--pids-limit", "--memory-swap", "team=qa"] {
        assert!(args.iter().any(|v| v == arg))
    }
    d.limits.swap = Some(32);
    assert!(d.arguments().is_err());
    d.limits.swap = None;
    for bad in ["3-2", "1,,2", "-1", "0-2-3"] {
        d.limits.affinity = Some(bad.into());
        assert!(d.arguments().is_err());
    }
    d.limits.affinity = None;
    d.labels.push("com.docker.compose.project=test".into());
    assert!(d.arguments().is_err());
    d.labels.clear();
    d.binds.push(Mount {
        name: "/".into(),
        destination: "/data".into(),
        readonly: false,
    });
    assert!(d.arguments().is_err());
}

#[test]
fn partial_memory_updates_respect_retained_limits() {
    let previous = Limits {
        memory: Some(96),
        swap: Some(128),
        ..Default::default()
    };
    let mut changes = Limits {
        swap: Some(64),
        ..Default::default()
    };
    assert!(!changes.valid_memory_update(&previous));
    changes.swap = Some(160);
    assert!(changes.valid_memory_update(&previous));
    changes.swap = None;
    changes.memory = Some(160);
    assert!(!changes.valid_memory_update(&previous));
    changes.swap = Some(160);
    assert!(changes.valid_memory_update(&previous));
}

#[test]
fn affinity_readback_compares_cpu_membership() {
    let pinned = |value: &str| Limits {
        affinity: Some(value.to_owned()),
        ..Default::default()
    };
    let requested = pinned("5,1-2,2-3,0,65535");
    assert!(requested.matches(&pinned("0-3,5,65535")));
    assert!(!requested.matches(&pinned("0-5,65535")));
    assert!(!requested.matches(&pinned("0-3,5")));
    assert!(!requested.matches(&Limits::default()));
    assert!(Limits::default().matches(&requested));
    for invalid in [
        "", "1--3", "1-", "-2", "4-2", "1,,3", "65536", "+1", "1-2-3",
    ] {
        assert!(pinned(invalid).flags(false).is_err());
        assert!(!pinned(invalid).matches(&pinned(invalid)));
    }
}
