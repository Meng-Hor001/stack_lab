mod fleet;
use super::Docker;
use crate::domain::{valid_id, Result};
pub use fleet::Fleet;
use serde_json::Value;

#[derive(serde::Serialize, Debug)]
pub struct Sample {
    read: String,
    started: String,
    cpu: Option<f64>,
    memory: Option<u64>,
    limit: Option<u64>,
    rx: Option<u64>,
    tx: Option<u64>,
    disk_read: Option<u64>,
    disk_write: Option<u64>,
}

fn cpu_percent(data: &Value) -> Option<f64> {
    let delta = |key: &str| {
        let before = data["precpu_stats"].pointer(key)?.as_u64()?;
        data["cpu_stats"]
            .pointer(key)?
            .as_u64()?
            .checked_sub(before)
    };
    let system = delta("/system_cpu_usage")?;
    let used = delta("/cpu_usage/total_usage")?;
    let cores = data["cpu_stats"]["online_cpus"]
        .as_u64()
        .filter(|n| *n > 0)
        .or_else(|| {
            Some(
                data["cpu_stats"]["cpu_usage"]["percpu_usage"]
                    .as_array()?
                    .len() as u64,
            )
        })?;
    if system == 0 || cores == 0 || data["precpu_stats"]["system_cpu_usage"].as_u64()? == 0 {
        return None;
    }
    Some(100.0 * cores as f64 * used as f64 / system as f64)
}

fn parse(data: &Value, started: String) -> Result<Sample> {
    let read = data["read"]
        .as_str()
        .filter(|v| !v.starts_with("0001"))
        .ok_or("Waiting for engine sample.")?
        .to_string();
    let mem = &data["memory_stats"];
    let memory = mem["usage"].as_u64().map(|used| {
        let cache = mem["stats"]["total_inactive_file"]
            .as_u64()
            .or_else(|| mem["stats"]["inactive_file"].as_u64())
            .unwrap_or(0);
        used.checked_sub(cache).unwrap_or(used)
    });
    let net = |key: &str| {
        let links = data["networks"].as_object()?;
        if links.is_empty() {
            return None;
        }
        links
            .values()
            .try_fold(0u64, |sum, v| sum.checked_add(v[key].as_u64()?))
    };
    let io = |op: &str| {
        let mut items = data["blkio_stats"]["io_service_bytes_recursive"]
            .as_array()?
            .iter()
            .filter(|v| v["op"].as_str().is_some_and(|s| s.eq_ignore_ascii_case(op)))
            .peekable();
        items.peek()?;
        items.try_fold(0u64, |sum, v| sum.checked_add(v["value"].as_u64()?))
    };
    Ok(Sample {
        read,
        started,
        cpu: cpu_percent(data),
        memory,
        limit: mem["limit"].as_u64().filter(|v| *v > 0),
        rx: net("rx_bytes"),
        tx: net("tx_bytes"),
        disk_read: io("read"),
        disk_write: io("write"),
    })
}

impl Docker {
    pub fn sample(&self, id: &str) -> Result<Sample> {
        if !valid_id(id) {
            return Err("Invalid container ID.".into());
        }
        let row = self
            .inspect(&[id])?
            .pop()
            .filter(|r| r.id == id && r.state == "running")
            .ok_or("Container is not running. Refresh inventory.")?;
        let sample = match self.stats_json(id) {
            Ok(raw) => {
                let data: Value =
                    serde_json::from_str(&raw).map_err(|_| "Invalid Docker statistics.")?;
                if data["id"].as_str() != Some(id) {
                    return Err("Unexpected stats identity.".into());
                }
                parse(&data, row.started.clone())?
            }
            #[cfg(target_os = "linux")]
            Err(reason) if self.engine.is_podman() && reason.contains("returned HTTP 500.") => {
                self.verify()?;
                self.podman_counters(id, &row.started).ok_or(reason)?
            }
            Err(reason) => return Err(reason),
        };
        let current = self
            .inspect(&[id])?
            .pop()
            .ok_or("Container disappeared during sampling.")?;
        if current.state != "running"
            || current.started != row.started
            || current.restarts != row.restarts
        {
            return Err("Container restarted during sampling. Waiting for a fresh reading.".into());
        }
        Ok(sample)
    }
}

#[test]
fn counters() {
    let mut data = serde_json::json!({"read":"2026-01-01T00:00:00Z","precpu_stats":{"system_cpu_usage":100,"cpu_usage":{"total_usage":10}},"cpu_stats":{"system_cpu_usage":200,"online_cpus":4,"cpu_usage":{"total_usage":40}},"memory_stats":{"usage":1024,"stats":{"inactive_file":24}},"networks":{"a":{"rx_bytes":25},"b":{"rx_bytes":15}},"blkio_stats":{"io_service_bytes_recursive":[{"op":"Read","value":14},{"op":"read","value":1}]}});
    let s = parse(&data, String::new()).unwrap();
    assert_eq!(s.cpu, Some(120.));
    assert_eq!(s.memory, Some(1000));
    assert_eq!(s.limit, None);
    assert_eq!(s.rx, Some(40));
    assert_eq!(s.tx, None);
    assert_eq!(s.disk_read, Some(15));
    assert_eq!(s.disk_write, None);
    data["cpu_stats"]["system_cpu_usage"] = 100.into();
    assert_eq!(cpu_percent(&data), None);
    data["cpu_stats"]["system_cpu_usage"] = 200.into();
    data["cpu_stats"]["cpu_usage"]["total_usage"] = 1.into();
    assert_eq!(cpu_percent(&data), None);
}

// Some rootless Podman versions fail the whole stats request if network
// accounting is unavailable. Only use counters from the exact container cgroup.
#[cfg(target_os = "linux")]
fn container_group(id: &str, membership: &str) -> Option<std::path::PathBuf> {
    use std::path::{Component, Path};
    let group = membership
        .lines()
        .find_map(|line| line.strip_prefix("0::/"))?;
    let relative = Path::new(group);
    if !valid_id(id)
        || !relative
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
    {
        return None;
    }
    let unit = format!("libpod-{id}.scope");
    let plain = format!("libpod-{id}");
    if !relative
        .iter()
        .any(|p| p == unit.as_str() || p == plain.as_str() || p == id)
    {
        return None;
    }
    Some(Path::new("/sys/fs/cgroup").join(relative))
}

#[cfg(target_os = "linux")]
impl Docker {
    fn podman_counters(&self, id: &str, started: &str) -> Option<Sample> {
        use std::{
            fs::read_to_string,
            time::{Duration, Instant},
        };
        let pid = super::run(
            &self.socket,
            &[
                "container",
                "inspect",
                "--format",
                "{{.State.Pid}}",
                "--",
                id,
            ],
        )
        .ok()?
        .parse::<u32>()
        .ok()?;
        let file = format!("/proc/{pid}/cgroup");
        let group = || container_group(id, &read_to_string(&file).ok()?);
        let path = group()?;
        let count = |key: &str| {
            read_to_string(path.join(key))
                .ok()?
                .trim()
                .parse::<u64>()
                .ok()
        };
        let usage = || {
            read_to_string(path.join("cpu.stat"))
                .ok()?
                .lines()
                .find_map(|line| line.strip_prefix("usage_usec ")?.parse::<u64>().ok())
        };
        let start = Instant::now();
        let before = usage();
        if before.is_some() {
            std::thread::sleep(Duration::from_millis(100));
        }
        let cpu = before
            .and_then(|n| usage()?.checked_sub(n))
            .map(|d| d as f64 / 10000.0 / start.elapsed().as_secs_f64());
        let memory = count("memory.current");
        let limit = count("memory.max");
        if (cpu.is_none() && memory.is_none()) || group()? != path {
            return None;
        }
        let mut date = std::process::Command::new("/usr/bin/date");
        date.env_clear().args(["-u", "+%Y-%m-%dT%H:%M:%S.%3NZ"]);
        let read = super::execute(date, false, Duration::from_secs(1)).ok()?;
        Some(Sample {
            started: started.into(),
            read,
            cpu,
            memory,
            limit,
            rx: None,
            tx: None,
            disk_read: None,
            disk_write: None,
        })
    }
}

#[cfg(all(test, target_os = "linux"))]
#[test]
fn podman_metrics_require_matching_cgroup() {
    let id = "a".repeat(64);
    assert!(container_group(&id, &format!("0::/user.slice/libpod-{id}.scope/container")).is_some());
    for path in [
        "0::/".to_string(),
        format!("0::/libpod-{id}.scope/../other"),
        format!("0::/libpod-{id}0.scope"),
        format!("0:://{id}"),
        format!("1:cpu:/{id}"),
    ] {
        assert!(container_group(&id, &path).is_none());
    }
}
