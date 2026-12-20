use super::*;
use serde_json::{json, Value};

impl Docker {
    pub(super) fn control(
        &self,
        e: &Edit,
        confirm: impl FnOnce(String) -> bool,
        check: impl Fn() -> Result<()>,
    ) -> Result<Value> {
        let id = e.source.id.as_str();
        if e.operation == Operation::Events {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|_| "Clock unavailable.")?
                .as_secs();
            let filter = format!("%7B%22container%22%3A%5B%22{id}%22%5D%7D");
            let raw = api::get(
                &self.socket,
                &format!(
                    "/events?since={}&until={now}&filters={filter}",
                    now.saturating_sub(86400)
                ),
            )?;
            self.verify()?;
            return Ok(Value::Array(history(&raw, id)));
        }
        let mut args = vec![];
        let (description, expected) = match e.operation {
            Operation::Settings => (
                format!(
                    "Show environment values, labels, startup arguments and health commands for {}? These can contain secrets. Only continue in a private workspace.",
                    e.name
                ),
                None,
            ),
            Operation::Rename => {
                let name = e.new_name.as_deref().ok_or("Enter a name.")?;
                if !(2..=128).contains(&name.len())
                    || !name.as_bytes()[0].is_ascii_alphanumeric()
                    || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
                    || name == e.name
                {
                    return Err("Enter a different valid container name.".into());
                }
                args.extend(["rename", "--", id, name]);
                (format!("Rename {} to {name}?", e.name), None)
            }
            Operation::Pause if e.state == "running" => {
                args.extend(["pause", "--", id]);
                (format!("Freeze all processes in {}? Requests may time out.", e.name), Some("paused"))
            }
            Operation::Resume if e.state == "paused" => {
                args.extend(["unpause", "--", id]);
                (format!("Resume {}?", e.name), Some("running"))
            }
            _ => return Err("Refresh the container state.".into()),
        };
        if !confirm(format!(
            "{description}\n{} · {} · {id}",
            crate::domain::engine::Identity::place(self),
            self.server
        )) {
            return Err(CANCELLED.into());
        }
        check()?;
        if e.operation == Operation::Settings {
            let raw = api::get(&self.socket, &format!("/containers/{id}/json"))?;
            let v: Value = serde_json::from_str(&raw).map_err(|_| "Invalid inspection.")?;
            if v["Id"] != id {
                return Err(CONTAINER_GONE.into());
            }
            self.verify()?;
            return settings(&v["Config"]);
        }
        run(&self.socket, &args)?;
        self.verify()?;
        let row = self.inspect(&[id])?.pop().ok_or(CONTAINER_GONE)?;
        if row.id != id
            || expected.is_some_and(|s| row.state != s)
            || (e.operation == Operation::Rename && Some(&row.name) != e.new_name.as_ref())
        {
            return Err(UPDATE_UNVERIFIED.into());
        }
        Ok(Value::Null)
    }
}

pub(crate) fn allowed_event(action: &str) -> bool {
    matches!(
        action,
        "create"
            | "start"
            | "stop"
            | "kill"
            | "die"
            | "restart"
            | "pause"
            | "unpause"
            | "rename"
            | "update"
            | "oom"
            | "health_status: healthy"
            | "health_status: unhealthy"
            | "health_status: starting"
    )
}
fn history(raw: &str, id: &str) -> Vec<Value> {
    raw.lines()
        .rev()
        .filter_map(|line| {
            let v: Value = serde_json::from_str(line).ok()?;
            if v["Actor"]["ID"] != id && v["id"] != id {
                return None;
            }
            let action = v["Action"].as_str().or_else(|| v["status"].as_str())?;
            if !allowed_event(action) {
                return None;
            }
            Some(json!({"time":v["time"].as_u64()?,"action":action}))
        })
        .take(100)
        .collect()
}
fn settings(c: &Value) -> Result<Value> {
    let labels = c["Labels"]
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(k, _)| !k.starts_with("com.docker.") && !k.starts_with("io.podman."))
        .filter_map(|(k, v)| Some(format!("{k}={}", v.as_str()?)))
        .collect::<Vec<_>>();
    let entry = c["Entrypoint"].as_array().cloned().unwrap_or_default();
    let command = entry
        .iter()
        .skip(1)
        .chain(c["Cmd"].as_array().into_iter().flatten())
        .collect::<Vec<_>>();
    let h = &c["Healthcheck"];
    let seconds = |key: &str, default: u64| {
        h[key]
            .as_u64()
            .filter(|n| *n > 0)
            .map_or(default, |n| n.div_ceil(1000000000))
    };
    let probe=(h["Test"][0]=="CMD-SHELL").then(||json!({"command":h["Test"][1],"interval":seconds("Interval",30),"timeout":seconds("Timeout",30),"grace":seconds("StartPeriod",0),"retries":h["Retries"].as_u64().filter(|n|*n>0).unwrap_or(3)}));
    let result = json!({"labels":labels,"environment":c["Env"],"entrypoint":entry.first(),"command":command,"workdir":c["WorkingDir"],"probe":probe});
    if result.to_string().len() > 24576
        || ["environment", "command", "labels"].iter().any(|k| {
            result[k]
                .as_array()
                .into_iter()
                .flatten()
                .any(|s| s.as_str().is_none_or(|s| s.chars().any(char::is_control)))
        })
    {
        return Err("Configuration is too large or contains multiline values. Use Duplicate for manual configuration.".into());
    }
    Ok(result)
}

fn missing_cpuset(controllers: &str) -> bool {
    !controllers.split_whitespace().any(|name| name == "cpuset")
}

impl Docker {
    // Only a known absence blocks edits. Other runtimes may manage their own cgroups.
    pub(super) fn affinity_unavailable(&self) -> bool {
        if !self.engine.is_podman() {
            return false;
        }
        let Some(uid) = self
            .socket
            .strip_prefix("unix:///run/user/")
            .and_then(|s| s.split('/').next())
            .and_then(|s| s.parse::<u32>().ok())
        else {
            return false;
        };
        let path = format!(
            "/sys/fs/cgroup/user.slice/user-{uid}.slice/user@{uid}.service/cgroup.controllers"
        );
        std::fs::read_to_string(path).is_ok_and(|list| missing_cpuset(&list))
    }

    pub(super) fn check_affinity(&self, limits: &Limits) -> Result<()> {
        if limits.affinity.is_some() && self.affinity_unavailable() {
            return Err("CPU affinity is unavailable. This user session lacks the cpuset controller. Clear affinity or choose another engine.".into());
        }
        Ok(())
    }
}

#[test]
fn affinity_requires_the_exact_controller() {
    assert!(missing_cpuset("cpu memory pids\n"));
    assert!(missing_cpuset("cpu cpuset.extra"));
    assert!(!missing_cpuset("cpu\tcpuset memory pids\n"));
}

#[test]
fn events_exclude_other_containers_and_command_arguments() {
    let raw = r#"{"id":"other","time":1,"Action":"pause"}
{"Actor":{"ID":"target"},"Action":"exec_create: sensitive","time":2}
{"Actor":{"ID":"target","Attributes":{"secret":"value"}},"Action":"rename","time":3}
{"id":"target","time":4,"Action":"unpause"}"#;
    assert_eq!(
        history(raw, "target"),
        vec![
            json!({"action":"unpause","time":4}),
            json!({"action":"rename","time":3})
        ]
    );
}

#[test]
fn recreation_omits_reserved_labels_and_rejects_multiline_values() {
    let mut c = json!({"Labels":{"com.docker.compose.project":"test","stage":"qa"},"Entrypoint":["/bin/sh","-c"],"Cmd":["echo hello"],"Env":["MODE=test"],"Healthcheck":{"Test":["CMD-SHELL","true"],"Interval":1000000000}});
    let result = settings(&c).unwrap();
    assert_eq!(result["labels"], json!(["stage=qa"]));
    assert_eq!(result["command"], json!(["-c", "echo hello"]));
    assert_eq!(result["probe"]["interval"], 1);
    c["Env"] = json!(["MODE=test\nOTHER=bad"]);
    assert!(settings(&c).is_err());
}
