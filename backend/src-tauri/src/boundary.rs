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
        "check_update" | "host_metrics" | "engine_doctor" | "install_runtime" => &[],
        "list_containers" | "engine_report" | "resource_inventory" => &["engine"],
        "create_container" => &["engine", "draft"],
        "change_container" => &["engine", "id", "name", "action"],
        "manage_stacklab" => &["engine", "start"],
        "recent_logs" | "container_stats" => &["engine", "id"],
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
        "change_container" => {
            args["name"].as_str().is_some_and(|s| {
                !s.is_empty() && s.len() <= 512 && !s.chars().any(char::is_control)
            }) && matches!(
                args["action"].as_str(),
                Some("stop" | "remove" | "restart" | "start")
            )
        }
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
            | "send_request"
            | "cancel_request"
            | "resource_inventory"
            | "engine_report"
            | "install_runtime"
            | "manage_stacklab"
            | "workspace"
            | "create_container"
            | "change_container"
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
