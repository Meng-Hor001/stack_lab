use super::{execute, Docker};
use crate::domain::{valid_id, Result};
use serde_json::Value;
use std::{process::Command, time::Duration};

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
        let path = self
            .socket
            .strip_prefix("unix://")
            .ok_or("Local Docker required.")?;
        let mut command = Command::new("/usr/bin/curl");
        command.env_clear().args([
            "-q",
            "--silent",
            "--fail",
            "--noproxy",
            "*",
            "--unix-socket",
            path,
            "--max-time",
            "4",
            "--max-filesize",
            "1048576",
            &format!("http://localhost/containers/{id}/stats?stream=false"),
        ]);
        let raw = execute(command, false, Duration::from_secs(5))
            .map_err(|_| "Stats unavailable. Check Docker and curl.")?;
        let data: Value = serde_json::from_str(&raw).map_err(|_| "Invalid Docker statistics.")?;
        if data["id"].as_str() != Some(id) {
            return Err("Unexpected stats identity.".into());
        }
        parse(&data, row.started)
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
