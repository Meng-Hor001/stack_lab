//! Containers that stopped by themselves or became unhealthy, read from engine events.
use super::{run, Docker};
use crate::domain::{diagnosis::End, valid_id, Result};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

/// Events this new wait for the next check, so related ones are read together.
const SETTLE: u64 = 3;
/// A stop request can come this long before the container ends.
const BEFORE: u64 = 20;
/// After a longer pause, such as sleep, old events are not news.
const LATE: u64 = 300;
const MOST: usize = 20;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Stopped,
    Restarting,
    Unhealthy,
    Healthy,
}
#[derive(Debug, PartialEq, Serialize)]
pub struct Problem {
    pub id: String,
    pub name: String,
    pub kind: Kind,
    /// Missing when it ran out of memory.
    pub code: Option<i64>,
    #[serde(skip)]
    time: u64,
}

/// Every container, for work on a whole project.
pub const ALL: &str = "*";
/// Until when an end of a container is the user's own doing. Podman does not report who stopped one.
static ASKED: Mutex<Option<HashMap<String, u64>>> = Mutex::new(None);

fn seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs())
}
fn ask(id: &str, until: u64) {
    if let Ok(mut asked) = ASKED.lock() {
        let asked = asked.get_or_insert_default();
        let old = seconds().saturating_sub(LATE);
        asked.retain(|_, until| *until > old);
        asked.insert(id.into(), until);
    }
}
fn expected(id: &str, time: u64) -> bool {
    ASKED.lock().is_ok_and(|asked| {
        asked.as_ref().is_some_and(|asked| {
            [id, ALL]
                .iter()
                .any(|id| asked.get(*id).is_some_and(|until| time <= *until))
        })
    })
}
/// While this exists, the container may stop without an alert. A crash after that is reported.
pub struct Quiet(String);
impl Quiet {
    pub fn new(id: &str) -> Self {
        ask(id, u64::MAX);
        Self(id.into())
    }
}
impl Drop for Quiet {
    fn drop(&mut self) {
        ask(&self.0, seconds());
    }
}

/// Whether the last end of a container was requested, from all its events that are left.
/// None when they no longer say.
fn requested(body: &str, id: &str) -> Option<bool> {
    let (mut asked, mut ended) = (false, None);
    for line in body.lines() {
        let Ok(event) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if event["Type"] != "container" || event["Actor"]["ID"] != id {
            continue;
        }
        let signal = event["Actor"]["Attributes"]["signal"].as_str();
        match event["Action"].as_str() {
            Some("start") => (asked, ended) = (false, None),
            Some("stop") => asked = true,
            Some("kill") => asked |= stops(signal),
            Some("die" | "died") => ended = Some(event["time"].as_u64().unwrap_or_default()),
            _ => {}
        }
    }
    if asked {
        return Some(true);
    }
    ended.map(|time| expected(id, time))
}

/// How a stopped container ended. Engines forget their events, so the answer is kept
/// for as long as StackLab is open.
pub(super) fn end(socket: &str, id: &str, finished: &str) -> End {
    static KNOWN: Mutex<Option<HashMap<(String, String), End>>> = Mutex::new(None);
    let key = (id.to_owned(), finished.to_owned());
    if let Ok(known) = KNOWN.lock() {
        if let Some(end) = known.as_ref().and_then(|known| known.get(&key)) {
            return *end;
        }
    }
    let path = format!(
        "/events?since=1&until={}&filters=%7B%22container%22%3A%5B%22{id}%22%5D%7D",
        seconds()
    );
    let Ok(body) = super::api::get(socket, &path) else {
        return End::Unknown;
    };
    let end = match requested(&body, id) {
        Some(true) => End::Asked,
        Some(false) => End::ByItself,
        None => End::Unknown,
    };
    if let Ok(mut known) = KNOWN.lock() {
        let known = known.get_or_insert_default();
        if known.len() > 2000 {
            known.clear();
        }
        known.insert(key, end);
    }
    end
}

/// Other signals, such as a reload, do not stop a container.
fn stops(signal: Option<&str>) -> bool {
    matches!(signal, None | Some("2" | "3" | "9" | "15"))
}

/// Reads the events from `BEFORE` seconds earlier, but reports only those from `since` until `until`.
fn problems(body: &str, since: u64, until: u64) -> Vec<Problem> {
    let mut found: Vec<Problem> = Vec::new();
    let mut stopped = Vec::new();
    let mut memory = Vec::new();
    for line in body.lines() {
        let Ok(event) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let (Some(id), Some(action), Some(time)) = (
            event["Actor"]["ID"].as_str(),
            event["Action"].as_str(),
            event["time"].as_u64(),
        ) else {
            continue;
        };
        if event["Type"] != "container" || !valid_id(id) {
            continue;
        }
        let details = &event["Actor"]["Attributes"];
        let health = action
            .strip_prefix("health_status: ")
            .or_else(|| (action == "health_status").then(|| event["HealthStatus"].as_str())?);
        let mut add = |kind, code| {
            if (since..until).contains(&time) {
                found.retain(|old| {
                    old.id != id || (old.kind == Kind::Stopped) != (kind == Kind::Stopped)
                });
                found.push(Problem {
                    id: id.into(),
                    name: details["name"]
                        .as_str()
                        .unwrap_or("Container")
                        .chars()
                        .take(80)
                        .collect(),
                    kind,
                    code,
                    time,
                });
            }
        };
        match (action, health) {
            (_, Some("unhealthy")) => add(Kind::Unhealthy, None),
            (_, Some("healthy")) => add(Kind::Healthy, None),
            ("die", _) => {
                let code = details["exitCode"]
                    .as_str()
                    .and_then(|code| code.parse().ok());
                add(Kind::Stopped, code);
            }
            ("oom", _) => memory.push(id.to_owned()),
            ("kill", _) => {
                if stops(details["signal"].as_str()) {
                    stopped.push(id.to_owned());
                }
            }
            ("stop" | "destroy" | "remove", _) => stopped.push(id.to_owned()),
            _ => {}
        }
    }
    found.retain(|problem| !stopped.contains(&problem.id));
    for problem in &mut found {
        if problem.kind == Kind::Stopped && memory.contains(&problem.id) {
            problem.code = None;
        }
    }
    found
}

/// Decides with the container's present state: status, out of memory, restart policy.
fn confirmed(mut problem: Problem, state: &str) -> Option<Problem> {
    let mut parts = state.trim().split('|');
    let (status, oom, policy) = (parts.next()?, parts.next()?, parts.next()?);
    if problem.kind == Kind::Unhealthy {
        return (status == "running").then_some(problem);
    }
    if oom == "true" {
        problem.code = None;
    }
    // 0 is a normal end. 130, 137 and 143 also follow a stop by the user.
    if matches!(problem.code, Some(0 | 130 | 137 | 143)) {
        return None;
    }
    if !matches!(status, "exited" | "stopped" | "dead") {
        // Running again without a policy means that somebody started it.
        if matches!(policy, "" | "no") {
            return None;
        }
        problem.kind = Kind::Restarting;
    }
    Some(problem)
}

impl Docker {
    /// Problems since the cursor of the last check, and the next cursor.
    pub fn problems(&self, since: u64) -> Result<(u64, Vec<Problem>)> {
        let now = seconds();
        let until = now.saturating_sub(SETTLE);
        if since >= until {
            return Ok((since.min(now), vec![]));
        }
        if until - since > LATE {
            return Ok((until, vec![]));
        }
        let body = super::api::get(
            &self.socket,
            &format!("/events?since={}&until={now}", since.saturating_sub(BEFORE)),
        )?;
        self.verify()?;
        let found = problems(&body, since, until)
            .into_iter()
            .take(MOST)
            .filter_map(|problem| {
                if problem.kind == Kind::Healthy {
                    return Some(problem);
                }
                if problem.kind == Kind::Stopped && expected(&problem.id, problem.time) {
                    return None;
                }
                // Podman engines share one event log. Another engine's container is unknown here.
                let state = run(
                    &self.socket,
                    &[
                        "container",
                        "inspect",
                        "--format",
                        "{{.State.Status}}|{{.State.OOMKilled}}|{{.HostConfig.RestartPolicy.Name}}",
                        &problem.id,
                    ],
                )
                .ok()?;
                confirmed(problem, &state)
            })
            .collect();
        Ok((until, found))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn event(id: char, action: &str, time: u64, extra: Value) -> String {
        let mut details = serde_json::json!({"name": format!("app-{id}")});
        for (key, value) in extra.as_object().unwrap() {
            details[key] = value.clone();
        }
        serde_json::json!({"Type": "container", "Action": action, "time": time,
            "Actor": {"ID": id.to_string().repeat(64), "Attributes": details}})
        .to_string()
    }
    fn die(id: char, code: &str, time: u64) -> String {
        event(id, "die", time, serde_json::json!({"exitCode": code}))
    }
    #[test]
    fn only_containers_that_ended_by_themselves_are_reported() {
        let none = serde_json::json!({});
        let body = [
            event('a', "kill", 95, serde_json::json!({"signal": "15"})),
            die('a', "1", 104),
            die('b', "3", 104),
            event('c', "kill", 101, serde_json::json!({"signal": "1"})),
            event('c', "oom", 103, none.clone()),
            die('c', "137", 104),
            die('d', "1", 104),
            event('d', "remove", 105, none.clone()),
            die('e', "1", 90),
            die('f', "1", 111),
            "damaged".into(),
        ]
        .join("\n");
        let found = problems(&body, 100, 110);
        let seen: Vec<_> = found.iter().map(|p| (p.name.as_str(), p.code)).collect();
        assert_eq!(seen, [("app-b", Some(3)), ("app-c", None)]);
    }
    #[test]
    fn health_is_read_from_docker_and_podman_and_the_latest_wins() {
        let none = serde_json::json!({});
        let mut podman: Value =
            serde_json::from_str(&event('b', "health_status", 101, none.clone())).unwrap();
        podman["HealthStatus"] = "unhealthy".into();
        let body = [
            event('a', "health_status: unhealthy", 101, none.clone()),
            event('a', "health_status: healthy", 102, none),
            podman.to_string(),
            podman.to_string(),
        ]
        .join("\n");
        let kinds: Vec<_> = problems(&body, 100, 110).iter().map(|p| p.kind).collect();
        assert_eq!(kinds, [Kind::Healthy, Kind::Unhealthy]);
    }
    #[test]
    fn the_present_state_decides() {
        let ask = |code, state| {
            let problem = Problem {
                id: "a".into(),
                name: "app".into(),
                kind: Kind::Stopped,
                code,
                time: 0,
            };
            confirmed(problem, state).map(|p| (p.kind, p.code))
        };
        assert_eq!(
            ask(Some(1), "exited|false|no"),
            Some((Kind::Stopped, Some(1)))
        );
        assert_eq!(
            ask(Some(1), "running|false|always"),
            Some((Kind::Restarting, Some(1)))
        );
        assert_eq!(
            ask(Some(137), "exited|true|no"),
            Some((Kind::Stopped, None))
        );
        let sick = |state| {
            let problem = Problem {
                id: "a".into(),
                name: "app".into(),
                kind: Kind::Unhealthy,
                code: None,
                time: 0,
            };
            confirmed(problem, state).is_some()
        };
        assert!(sick("running|false|no") && !sick("exited|false|no") && !sick(""));
        for (code, state) in [
            (0, "exited|false|no"),
            (137, "exited|false|no"),
            (143, "exited|false|always"),
            (1, "running|false|no"),
        ] {
            assert_eq!(ask(Some(code), state), None);
        }
    }
    #[test]
    fn the_last_end_counts() {
        let id = "a".repeat(64);
        let none = || serde_json::json!({});
        let kill = |signal: &str| event('a', "kill", 10, serde_json::json!({"signal": signal}));
        let all = |lines: &[String]| requested(&lines.join("\n"), &id);
        assert_eq!(all(&[]), None);
        assert_eq!(all(&[kill("15"), die('a', "1", 11)]), Some(true));
        assert_eq!(
            all(&[event('a', "stop", 10, none()), die('a', "1", 11)]),
            Some(true)
        );
        assert_eq!(all(&[die('a', "1", 11)]), Some(false));
        // A reload, an earlier stop and another container do not explain this end.
        let start = event('a', "start", 12, none());
        assert_eq!(
            all(&[
                kill("15"),
                die('a', "1", 11),
                start,
                kill("1"),
                event('b', "stop", 13, none()),
                die('a', "1", 14)
            ]),
            Some(false)
        );
    }
    /// Uses only the two containers that it makes.
    #[test]
    #[ignore = "requires a running engine, STACKLAB_TEST_ENGINE and a local image with sh"]
    fn live_requested_stop() -> Result<()> {
        use crate::domain::engine::Engine;
        let image = std::env::var("STACKLAB_TEST_IMAGE").unwrap_or_else(|_| "alpine:3.21".into());
        let docker = Docker::connect(match std::env::var("STACKLAB_TEST_ENGINE").as_deref() {
            Ok("local") => Engine::Local,
            Ok("podman") => Engine::Podman,
            _ => return Err("Set STACKLAB_TEST_ENGINE to local or podman.".into()),
        })?;
        let start = |script: &str| {
            run(
                &docker.socket,
                &[
                    "run",
                    "-d",
                    "--pull=never",
                    "--entrypoint=/bin/sh",
                    &image,
                    "-c",
                    script,
                ],
            )
        };
        let asked = start("trap 'exit 1' TERM; while :; do sleep 1 & wait $!; done")?;
        let crashed = start("sleep 6; exit 1")?;
        std::thread::sleep(std::time::Duration::from_secs(7));
        let found = {
            let _quiet = Quiet::new(&asked);
            run(&docker.socket, &["stop", "-t", "5", &asked])
        }
        .and_then(|_| docker.inspect(&[&asked, &crashed]));
        for id in [&asked, &crashed] {
            run(&docker.socket, &["rm", "--force", "--volumes", id])?;
        }
        let found = found?;
        assert_eq!(found[0].diagnosis, None);
        assert_eq!(found[1].diagnosis.as_ref().unwrap().short, "Failed");
        Ok(())
    }
    #[test]
    fn stops_from_stacklab_are_expected() {
        let id = "quiet-test";
        assert!(!expected(id, seconds()));
        let quiet = Quiet::new(id);
        assert!(expected(id, seconds() + 60) && !expected("other-test", seconds()));
        drop(quiet);
        assert!(expected(id, seconds()));
        assert!(
            !expected(id, seconds() + 2),
            "a crash after a restart is news"
        );
    }
    /// Run only against a disposable engine with the busybox image.
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "requires a disposable StackLab Engine socket"]
    fn live_problems() {
        let engine = Docker::connect(crate::domain::engine::Engine::Native).unwrap();
        let start = |name: &str, more: &[&str], script: &str| {
            let mut args = vec!["run", "-d", "--name", name];
            args.extend(more);
            args.extend(["busybox", "sh", "-c", script]);
            run(&engine.socket, &args).unwrap()
        };
        let (mut cursor, first) = engine.problems(0).unwrap();
        assert!(first.is_empty());
        let mut ids = vec![
            start("t-crash", &[], "sleep 1; exit 3"),
            start("t-done", &[], "true"),
            start("t-loop", &["--restart", "always"], "sleep 2; exit 4"),
            start(
                "t-sick",
                &[
                    "--health-cmd",
                    "false",
                    "--health-interval",
                    "1s",
                    "--health-retries",
                    "1",
                ],
                "sleep 60",
            ),
        ];
        let stopped = start("t-stopped", &[], "sleep 60");
        run(&engine.socket, &["stop", "-t", "1", &stopped]).unwrap();
        ids.push(stopped);
        let mut seen = std::collections::BTreeSet::new();
        for _ in 0..8 {
            std::thread::sleep(std::time::Duration::from_secs(1));
            let (next, found) = engine.problems(cursor).unwrap();
            assert!(next >= cursor);
            cursor = next;
            seen.extend(
                found
                    .iter()
                    .map(|p| format!("{} {:?} {:?}", p.name, p.kind, p.code)),
            );
        }
        for id in &ids {
            let _ = run(&engine.socket, &["rm", "-f", id]);
        }
        assert_eq!(
            seen.into_iter().collect::<Vec<_>>(),
            [
                "t-crash Stopped Some(3)",
                "t-loop Restarting Some(4)",
                "t-sick Unhealthy None"
            ]
        );
    }
}
