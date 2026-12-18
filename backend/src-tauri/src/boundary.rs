use crate::domain::{self, engine::Engine};
use serde_json::Value;
use tauri::ipc::{Invoke, InvokeBody};

pub fn local(url: &url::Url, dev: bool) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match (url.scheme(), url.host_str(), url.port()) {
        ("tauri", Some("localhost"), None) | ("http" | "https", Some("tauri.localhost"), None) => {
            true
        }
        ("http", Some("127.0.0.1"), Some(1420)) => dev,
        _ => false,
    }
}

fn valid(command: &str, payload: &Value) -> bool {
    let Some(args) = payload.as_object() else {
        return false;
    };
    let fields: &[&str] = match command {
        "about_system" | "check_update" | "host_metrics" | "engine_doctor" | "install_runtime" => {
            &[]
        }
        "open_stacklab_project" => &["releases"],
        "list_containers" | "engine_report" | "resource_inventory" => &["engine"],
        "resource_action" => &["engine", "server", "action"],
        "create_container" => &["engine", "draft"],
        "change_container" => &["engine", "id", "name", "action"],
        "manage_stacklab" => &["engine", "start"],
        "recent_logs" | "container_stats" => &["engine", "id"],
        "local_terminal_open" => &["cols", "rows", "output"],
        "terminal_open" => &["engine", "id", "spec", "output"],
        "terminal_control" => &["session", "action"],
        "container_tool" => &["engine", "id", "server", "operation", "path"],
        "health" => &["engine", "id", "url"],
        "workspace" => &["action"],
        "send_request" => &["draft"],
        "cancel_request" => &["id"],
        _ => return false,
    };
    if args.len() != fields.len() || !fields.iter().all(|k| args.contains_key(*k)) {
        return false;
    }
    if let Some(engine) = args.get("engine") {
        if !engine.as_str().is_some_and(|s| s.len() < 32)
            || serde_json::from_value::<Engine>(engine.clone()).is_err()
        {
            return false;
        }
    }
    if let Some(id) = args.get("id") {
        let Some(id) = id.as_str() else { return false };
        if command == "cancel_request" {
            return id.len() == 36 && uuid::Uuid::parse_str(id).is_ok();
        }
        if !domain::valid_id(id) {
            return false;
        }
    }
    match command {
        "resource_action" => {
            args["server"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
                && args["action"].to_string().len() <= 2048
                && serde_json::from_value::<domain::resources::ResourceAction>(
                    args["action"].clone(),
                )
                .is_ok()
        }
        "change_container" => {
            args["name"].as_str().is_some_and(|s| {
                !s.is_empty() && s.len() <= 512 && !s.chars().any(char::is_control)
            }) && matches!(
                args["action"].as_str(),
                Some("stop" | "remove" | "restart" | "start")
            )
        }
        "open_stacklab_project" => args["releases"].is_boolean(),
        "health" => args["url"].as_str().is_some_and(|url| url.len() <= 128),
        "manage_stacklab" => args["start"].is_boolean(),
        "workspace" => {
            if matches!(
                args["action"]["kind"].as_str(),
                Some("list" | "backup" | "restore")
            ) {
                return args["action"].as_object().is_some_and(|a| a.len() == 1);
            }
            args["action"].as_object().is_some_and(|a| {
                a.len() <= 5
                    && a.values()
                        .all(|v| v.is_boolean() || v.as_str().is_some_and(|s| s.len() <= 512))
            }) && serde_json::from_value::<domain::workspace::Action>(args["action"].clone())
                .is_ok()
        }
        "local_terminal_open" | "terminal_open" => {
            let valid_target = if command == "local_terminal_open" {
                let dimension = |key: &str| args[key].as_u64().and_then(|n| u16::try_from(n).ok());
                dimension("cols")
                    .zip(dimension("rows"))
                    .is_some_and(|(cols, rows)| crate::adapters::terminal::size(cols, rows).is_ok())
            } else {
                args["spec"].to_string().len() <= 2048
                    && serde_json::from_value::<crate::adapters::terminal::Open>(
                        args["spec"].clone(),
                    )
                    .is_ok_and(|spec| spec.valid())
            };
            valid_target
                && args["output"]
                    .as_str()
                    .and_then(|s| s.strip_prefix("__CHANNEL__:"))
                    .is_some_and(|s| s.parse::<u32>().is_ok())
        }
        "terminal_control" => {
            args["session"]
                .as_str()
                .is_some_and(|s| s.len() == 36 && uuid::Uuid::parse_str(s).is_ok())
                && args["action"].to_string().len() <= 32768
                && serde_json::from_value::<crate::adapters::terminal::Control>(
                    args["action"].clone(),
                )
                .is_ok()
        }
        "container_tool" => {
            args["server"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
                && matches!(
                    args["operation"].as_str(),
                    Some("terminal" | "list" | "preview")
                )
                && args["path"]
                    .as_str()
                    .is_some_and(crate::adapters::tools::valid_path)
        }
        "create_container" => {
            args["draft"].to_string().len() <= 32768
                && serde_json::from_value::<domain::Draft>(args["draft"].clone()).is_ok()
        }
        "send_request" => valid_request(&args["draft"]),
        _ => true,
    }
}

fn valid_request(value: &Value) -> bool {
    let Some(d) = value.as_object() else {
        return false;
    };
    if d.len() > 8 {
        return false;
    }
    let string = |field: &str, max: usize| {
        d.get(field)
            .and_then(Value::as_str)
            .is_some_and(|s| s.len() <= max)
    };
    let pairs = |field: &str, count: usize| {
        d.get(field).and_then(Value::as_array).is_some_and(|list| {
            list.len() <= count
                && list.iter().all(|v| {
                    v.as_array().is_some_and(|p| {
                        p.len() == 2
                            && p.iter()
                                .all(|x| x.as_str().is_some_and(|s| s.len() <= 8192))
                    })
                })
        })
    };
    string("id", 36)
        && string("method", 7)
        && string("format", 4)
        && string("url", 8192)
        && string("body", domain::requests::LIMIT)
        && pairs("params", 100)
        && pairs("headers", 64)
        && d.get("auth").is_none_or(|v| {
            v.is_null()
                || v.as_object().is_some_and(|a| {
                    a.len() == 4
                        && a.values()
                            .all(|x| x.as_str().is_some_and(|s| s.len() <= 8192))
                })
        })
        && serde_json::from_value::<domain::requests::Draft>(value.clone()).is_ok()
}

// Only commands with validated payloads can be dispatched by the local WebView.
fn released(command: &str) -> bool {
    matches!(
        command,
        "list_containers"
            | "engine_doctor"
            | "check_update"
            | "host_metrics"
            | "about_system"
            | "open_stacklab_project"
            | "send_request"
            | "cancel_request"
            | "resource_inventory"
            | "resource_action"
            | "engine_report"
            | "install_runtime"
            | "manage_stacklab"
            | "workspace"
            | "create_container"
            | "change_container"
            | "local_terminal_open"
            | "terminal_open"
            | "terminal_control"
            | "container_tool"
            | "recent_logs"
            | "container_stats"
            | "health"
    )
}

pub fn guard(dispatch: impl Fn(Invoke) -> bool) -> impl Fn(Invoke) -> bool {
    move |invoke| {
        let message = &invoke.message;
        if message.webview_ref().label() != "main"
            || invoke.acl.is_none()
            || !matches!(message.payload(),InvokeBody::Json(value) if released(message.command()) && valid(message.command(),value))
        {
            invoke
                .resolver
                .reject("Invalid or unauthorized desktop command.");
            return true;
        }
        dispatch(invoke)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn local_navigation_only() {
        for origin in [
            "tauri://localhost/",
            "http://tauri.localhost",
            "https://tauri.localhost",
        ] {
            assert!(local(&origin.parse().unwrap(), false));
        }
        let dev = "http://127.0.0.1:1420/".parse().unwrap();
        assert!(local(&dev, true));
        assert!(!local(&dev, false));
        for origin in [
            "https://tauri.localhost.example/",
            "http://127.0.0.1:8080/",
            "file:///tmp/index.html",
            "http://user@tauri.localhost",
        ] {
            assert!(!local(&origin.parse().unwrap(), true));
        }
    }
    #[test]
    fn reject_extra_or_malformed_arguments() {
        for command in ["send_request", "cancel_request", "resource_inventory"] {
            assert!(released(command));
            assert!(!valid(command, &json!({"unexpected":true})));
        }
        assert!(!valid("list_containers", &json!({"engine":"kiri"})));
        assert!(released("change_container"));
        assert!(released("host_metrics") && valid("host_metrics", &json!({})));
        assert!(!valid("host_metrics", &json!({"engine":"local"})));
        assert!(released("check_update") && valid("check_update", &json!({})));
        assert!(!valid(
            "check_update",
            &json!({"url":"https://example.org"})
        ));
        assert!(valid("install_runtime", &json!({})));
        assert!(!valid("install_runtime", &json!({"packages":["extra"]})));
        assert!(valid("list_containers", &json!({"engine":"local"})));
        assert!(!valid("list_containers", &json!({"engine":"remote"})));
        assert!(!valid("unknown", &json!({})));
        assert!(valid("workspace", &json!({"action":{"kind":"list"}})));
        assert!(!valid(
            "workspace",
            &json!({"action":{"kind":"create","name":"test","extra":1}})
        ));
        assert!(!valid(
            "recent_logs",
            &json!({"engine":"local","id":"short"})
        ));
        let mut req = json!({"draft":{"method":"GET","url":"http://localhost","format":"none","params":[],"headers":[],"auth":null,"body":"","id":uuid::Uuid::new_v4().to_string()}});
        assert!(valid("send_request", &req));
        req["draft"]["extra"] = json!(true);
        assert!(!valid("send_request", &req));
    }
}

#[test]
fn resource_commands_are_strictly_typed() {
    use serde_json::json;
    let allowed = |action: Value| {
        valid(
            "resource_action",
            &json!({"engine":"native","server":"daemon","action":action}),
        )
    };
    assert!(released("resource_action"));
    assert!(allowed(
        json!({"kind":"delete_image","id":"a".repeat(64),"tag":null})
    ));
    assert!(allowed(
        json!({"kind":"create_network","name":"demo-network"})
    ));
    assert!(!allowed(json!({"kind":"delete_volume","name":"data"})));
    assert!(!allowed(
        json!({"kind":"delete_network","name":"net","id":"a".repeat(64),"force":true})
    ));
    assert!(!allowed(json!({"kind":"prune"})));
    assert!(!valid(
        "resource_action",
        &json!({"engine":"local","action":{"kind":"create_volume","name":"data"}})
    ));
}

#[test]
fn local_terminal_only_accepts_dimensions_and_channel() {
    let mut args = serde_json::json!({"cols":80,"rows":24,"output":"__CHANNEL__:9"});
    assert!(released("local_terminal_open"));
    assert!(valid("local_terminal_open", &args));
    assert!(!valid("terminal_open", &args));
    args["cols"] = 0.into();
    assert!(!valid("local_terminal_open", &args));
    args["cols"] = 80.into();
    args["command"] = "sh".into();
    assert!(!valid("local_terminal_open", &args));
}

#[test]
fn terminals_require_an_exact_target_and_known_shell() {
    use serde_json::json;
    let mut request = json!({"engine":"native","id":"a".repeat(64),
        "spec":{"server":"daemon","started":"now","shell":"sh","cols":90,"rows":24},
        "output":"__CHANNEL__:123"});
    assert!(released("terminal_open") && released("terminal_control"));
    assert!(valid("terminal_open", &request));
    request["spec"]["shell"] = json!("/usr/bin/env");
    assert!(!valid("terminal_open", &request));
    request["spec"]["shell"] = json!("bash");
    request["spec"]["command"] = json!("unexpected");
    assert!(!valid("terminal_open", &request));
    assert!(!valid(
        "terminal_control",
        &json!({"session":"invalid","action":{"kind":"close"}})
    ));
}
