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
            let data = self.inspection(id)?;
            self.verify()?;
            return Ok(super::edit::Shown::read(&data).json(&data));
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
