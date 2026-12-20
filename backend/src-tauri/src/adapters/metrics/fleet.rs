//! One light pass over every running container. Counters stay cumulative, so the
//! caller derives rates from two passes instead of waiting for each container.
use super::{parse, Sample};
use crate::{
    adapters::{api::get, Docker},
    domain::{valid_id, Result},
};
use serde_json::Value;
use std::{
    sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};

const CONTAINERS: usize = 100;
const WORKERS: usize = 8;

#[derive(serde::Serialize, Debug)]
pub struct Reading {
    id: String,
    name: String,
    /// CPU time used since the container started, in nanoseconds.
    cpu_ns: Option<u64>,
    #[serde(flatten)]
    sample: Sample,
}

#[derive(serde::Serialize, Debug)]
pub struct Fleet {
    server: String,
    running: usize,
    readings: Vec<Reading>,
}

fn running(raw: &str) -> Result<Vec<(String, String)>> {
    let rows: Vec<Value> =
        serde_json::from_str(raw).map_err(|_| "Invalid Docker container list.")?;
    rows.iter()
        .filter(|row| row["State"] == "running")
        .map(|row| {
            let id = row["Id"].as_str().filter(|id| valid_id(id));
            let name = row["Names"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(|name| name.trim_start_matches('/'))
                // Legacy links add names such as /other/alias.
                .find(|name| !name.is_empty() && !name.contains('/'));
            id.zip(name)
                .map(|(id, name)| (id.to_owned(), name.to_owned()))
                .ok_or_else(|| "Invalid Docker container list.".into())
        })
        .collect()
}

fn reading(id: &str, name: &str, raw: &str) -> Option<Reading> {
    let data: Value = serde_json::from_str(raw).ok()?;
    if data["id"].as_str().is_some_and(|found| found != id) {
        return None;
    }
    Some(Reading {
        id: id.into(),
        name: name.into(),
        cpu_ns: data["cpu_stats"]["cpu_usage"]["total_usage"]
            .as_u64()
            .filter(|n| *n > 0),
        sample: parse(&data, String::new()).ok()?,
    })
}

impl Docker {
    fn read_usage(&self, id: &str, name: &str) -> Option<Reading> {
        match get(
            &self.socket,
            &format!("/containers/{id}/stats?stream=false&one-shot=true"),
        ) {
            Ok(raw) => reading(id, name, &raw),
            #[cfg(target_os = "linux")]
            Err(reason) if self.engine.is_podman() && reason.contains("returned HTTP 500.") => {
                Some(Reading {
                    id: id.into(),
                    name: name.into(),
                    cpu_ns: None,
                    sample: self.podman_counters(id, "")?,
                })
            }
            Err(_) => None,
        }
    }

    /// Containers that stop or fail during the pass are left out, not guessed.
    pub fn usage(&self) -> Result<Fleet> {
        let mut rows = running(&get(&self.socket, "/containers/json")?)?;
        let running = rows.len();
        rows.truncate(CONTAINERS);
        let next = AtomicUsize::new(0);
        let found = Mutex::new(Vec::with_capacity(rows.len()));
        let started = Instant::now();
        std::thread::scope(|scope| {
            for _ in 0..WORKERS.min(rows.len()) {
                scope.spawn(|| {
                    while started.elapsed() < Duration::from_secs(10) {
                        let Some((id, name)) = rows.get(next.fetch_add(1, Ordering::Relaxed))
                        else {
                            break;
                        };
                        if let Some(reading) = self.read_usage(id, name) {
                            if let Ok(mut found) = found.lock() {
                                found.push(reading);
                            }
                        }
                    }
                });
            }
        });
        let mut readings = found.into_inner().map_err(|_| "Reading metrics failed.")?;
        readings.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(Fleet {
            server: self.server.clone(),
            running,
            readings,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn lists_only_running_containers_with_their_own_name() {
        let id = "a".repeat(64);
        let raw = json!([
            {"Id":id,"Names":["/web/db","/db"],"State":"running"},
            {"Id":"b".repeat(64),"Names":["/old"],"State":"paused"},
        ]);
        assert_eq!(running(&raw.to_string()).unwrap(), [(id, "db".to_string())]);
        assert!(running(r#"[{"Id":"../x","Names":["/a"],"State":"running"}]"#).is_err());
        assert!(running("{}").is_err());
    }

    #[test]
    fn readings_keep_cumulative_cpu_and_reject_another_container() {
        let id = "a".repeat(64);
        let raw = json!({"id":id,"read":"2026-01-01T00:00:00Z","cpu_stats":{"cpu_usage":{"total_usage":5000}},"precpu_stats":{},"memory_stats":{"usage":10}}).to_string();
        let found = reading(&id, "db", &raw).unwrap();
        assert_eq!(found.cpu_ns, Some(5000));
        assert_eq!(found.sample.cpu, None);
        assert_eq!(found.sample.memory, Some(10));
        assert!(reading(&"b".repeat(64), "db", &raw).is_none());
        let wire = serde_json::to_value(found).unwrap();
        assert_eq!(wire["memory"], 10);
    }

    #[test]
    #[ignore = "Requires a disposable engine with a busy container named sl-busy"]
    fn live_fleet_usage() -> Result<()> {
        use crate::{adapters::engine::Engine, domain::engine::Connection};
        let socket = std::env::var("STACKLAB_TEST_SOCKET").map_err(|_| "Set the socket.")?;
        let podman = std::env::var("STACKLAB_TEST_ENGINE").as_deref() == Ok("podman");
        let docker = Docker {
            engine: if podman {
                Engine::Podman
            } else {
                Engine::Local
            },
            server: "test".into(),
            connection: Connection {
                host: None,
                affinity_unavailable: false,
                generation: "test".into(),
                socket: socket.clone(),
                version: String::new(),
            },
            socket,
        };
        let begin = Instant::now();
        let first = docker.usage()?;
        println!("pass took {:?} for {}", begin.elapsed(), first.running);
        std::thread::sleep(Duration::from_secs(3));
        let second = docker.usage()?;
        println!("{first:#?}\n{second:#?}");
        let busy = |fleet: &Fleet| {
            fleet
                .readings
                .iter()
                .find(|r| r.name == "sl-busy")
                .map(|r| (r.cpu_ns.unwrap_or(0), r.sample.cpu))
        };
        let (a, b) = (
            busy(&first).ok_or("Missing")?,
            busy(&second).ok_or("Missing")?,
        );
        assert!(b.0 > a.0 + 1_000_000_000 || b.1.is_some_and(|cpu| cpu > 50.0));
        assert_eq!(first.readings.len(), first.running);
        Ok(())
    }
}
