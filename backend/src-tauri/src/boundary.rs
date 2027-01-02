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

fn channel(value: &Value) -> bool {
    value
        .as_str()
        .and_then(|s| s.strip_prefix("__CHANNEL__:"))
        .is_some_and(|n| n.parse::<u32>().is_ok())
}

/// The server and job ID that every long transfer carries.
fn transfer(args: &serde_json::Map<String, Value>) -> bool {
    args["server"]
        .as_str()
        .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
        && args["job"]
            .as_str()
            .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
}

fn valid(command: &str, payload: &Value) -> bool {
    let Some(args) = payload.as_object() else {
        return false;
    };
    let fields: &[&str] = match command {
        "about_system" | "check_update" | "host_metrics" | "install_runtime"
        | "engine_resources" => &[],
        "set_engine_resources" => &["limits"],
        "install_update" => &["version", "output"],
        "answer_update" => &["install"],
        "open_stacklab_project" => &["releases"],
        "open_local_port" => &["port"],
        "start_with_computer" | "keep_in_tray" => &["enabled"],
        "pick_files" | "pick_build_folder" => &[],
        "registry_accounts" => &["engine", "action"],
        "image_search" => &["query"],
        "push_image" => &["engine", "server", "id", "reference", "job", "output"],
        "build_image" => &["engine", "server", "request", "job", "output"],
        "container_files" => &["engine", "server", "id", "action", "job"],
        "mock_server" => &["action"],
        "release_notes" => &["version"],
        "container_problems" => &["engine", "since"],
        "show_alert" => &["title", "detail"],
        "inventory_events" => &["engine", "since"],
        "list_containers" | "engine_report" | "resource_inventory" | "container_usage"
        | "disk_usage" => &["engine"],
        "image_review" => &["engine", "server", "generation", "request"],
        "delete_resources" => &["engine", "server", "actions"],
        "resource_action" => &["engine", "server", "action"],
        "configure_container" => &["engine", "edit"],
        "edit_container" => &["engine", "edit", "draft"],
        "local_https" => &["action", "route"],
        "run_workflow" => &["engine", "id", "generation", "document"],
        "project_archive" | "compose_workspace" => &["engine", "server", "generation", "request"],
        "compose_project" => &["engine", "server", "generation", "up"],
        "create_container" => &["engine", "draft"],
        "change_container" => &["engine", "id", "name", "action"],
        "change_containers" => &["engine", "items", "action"],
        "manage_stacklab" => &["engine", "start"],
        "rest_engine" => &["minutes"],
        "remote_docker" => &["action"],
        "follow_logs" => &["engine", "id", "server", "generation"],
        "read_logs" => &["token", "close"],
        "recent_logs" | "container_stats" => &["engine", "id"],
        "ssh_import" | "ssh_keys" => &[],
        "api_credentials" => &["workspace", "action"],
        "request_history" => &["workspace", "action"],
        "ssh_identities" => &["workspace", "action"],
        "ssh_key_open" => &["task", "cols", "rows", "output"],
        "ssh_terminal_open" => &["target", "cols", "rows", "output"],
        "local_terminal_open" => &["cols", "rows", "output"],
        "terminal_open" => &["engine", "id", "spec", "output"],
        "terminal_control" => &["session", "action"],
        "volume_archive" => &[
            "engine",
            "server",
            "generation",
            "name",
            "created",
            "password",
            "job",
        ],
        "open_backup" => &["schedule"],
        "restore_backup" => &[
            "engine",
            "server",
            "generation",
            "backup",
            "name",
            "password",
            "job",
        ],
        "volume_schedule" => &["request"],
        "volume_control" => &["job", "cancel"],
        "volume_files" => &["engine", "server", "name", "operation", "path"],
        "image_file" => &["engine", "server", "image", "job"],
        "container_archive" => &["engine", "server", "generation", "container", "name"],
        "copy_container" => &["engine", "items", "server", "generation", "job"],
        "container_tool" => &["engine", "id", "server", "operation", "path"],
        "health" => &["engine", "id", "url"],
        "api_library" => &["workspace", "revision", "document"],
        "export_collection" => &["document"],
        "workspace" => &["action"],
        "request_logs" => &["link", "start", "end", "margin"],
        "grpc_call" => &["address", "method", "message", "plaintext", "source"],
        "proto_methods" => &["source"],
        "stream_open" => &["session", "address", "output"],
        "stream_control" => &["session", "text"],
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
            || (engine == "remote" && !remote_ready(command))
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
        "install_update" => {
            args["version"]
                .as_str()
                .is_some_and(crate::adapters::updates::stable)
                && args["output"]
                    .as_str()
                    .and_then(|s| s.strip_prefix("__CHANNEL__:"))
                    .is_some_and(|n| n.parse::<u32>().is_ok())
        }
        "local_https" => match args["action"].as_str() {
            Some("start") => {
                args["route"].to_string().len() <= 4096
                    && serde_json::from_value::<crate::adapters::https::Route>(
                        args["route"].clone(),
                    )
                    .is_ok()
            }
            Some("status" | "stop" | "export_ca") => args["route"].is_null(),
            Some(s) if s.starts_with("container:") => {
                domain::valid_id(&s[10..]) && args["route"].is_null()
            }
            Some(s) if s.starts_with("remove:https://") && s.len() <= 128 => {
                args["route"].is_null()
            }
            _ => false,
        },
        "run_workflow" => {
            args["generation"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s.len() <= 128)
                && args["document"].as_str().is_some_and(|s| s.len() <= 16384)
        }
        "project_archive" => {
            ["server", "generation"].iter().all(|k| {
                args[*k]
                    .as_str()
                    .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
            }) && serde_json::from_value::<crate::commands::projects::Request>(
                args["request"].clone(),
            )
            .is_ok_and(|r| r.valid())
        }
        "compose_workspace" => {
            ["server", "generation"].iter().all(|key| {
                args[*key]
                    .as_str()
                    .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
            }) && serde_json::from_value::<crate::adapters::compose::workspace::Request>(
                args["request"].clone(),
            )
            .is_ok_and(|r| r.valid())
        }
        "compose_project" => {
            args["up"].is_boolean()
                && ["server", "generation"].iter().all(|k| {
                    args[*k]
                        .as_str()
                        .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
                })
        }
        "image_review" => {
            ["server", "generation"].iter().all(|k| {
                args[*k]
                    .as_str()
                    .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
            }) && serde_json::from_value::<crate::adapters::image_review::Request>(
                args["request"].clone(),
            )
            .is_ok_and(|r| r.valid())
        }
        "delete_resources" => {
            use domain::resources::ResourceAction;
            args["server"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
                && args["actions"].as_array().is_some_and(|items| {
                    !items.is_empty()
                        && items.iter().all(|item| {
                            item.to_string().len() <= 2048
                                && serde_json::from_value::<ResourceAction>(item.clone()).is_ok_and(
                                    |action| {
                                        matches!(
                                            action,
                                            ResourceAction::DeleteNetwork { .. }
                                                | ResourceAction::DeleteVolume { .. }
                                                | ResourceAction::DeleteImage { .. }
                                        ) && action.validate().is_ok()
                                    },
                                )
                        })
                })
        }
        "resource_action" => {
            args["server"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
                && args["action"].to_string().len() <= 2048
                && serde_json::from_value::<domain::resources::ResourceAction>(
                    args["action"].clone(),
                )
                .is_ok_and(|action| action.validate().is_ok())
        }
        "follow_logs" => {
            args["server"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
                && args["generation"]
                    .as_str()
                    .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
        }
        "read_logs" => {
            args["close"].is_boolean()
                && args["token"]
                    .as_str()
                    .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
        }
        "inventory_events" => args["since"].is_u64(),
        "change_container" => {
            args["name"].as_str().is_some_and(|s| {
                !s.is_empty() && s.len() <= 512 && !s.chars().any(char::is_control)
            }) && matches!(
                args["action"].as_str(),
                Some("stop" | "remove" | "restart" | "start")
            )
        }
        "change_containers" => {
            matches!(args["action"].as_str(), Some("stop" | "remove" | "start"))
                && args["items"].as_array().is_some_and(|items| {
                    (1..=50).contains(&items.len())
                        && items.iter().all(|item| {
                            serde_json::from_value::<(String, String)>(item.clone()).is_ok_and(
                                |(id, name)| {
                                    domain::valid_id(&id)
                                        && !name.is_empty()
                                        && name.len() <= 512
                                        && !name.chars().any(char::is_control)
                                },
                            )
                        })
                })
        }
        "open_stacklab_project" => args["releases"].is_boolean(),
        #[cfg(unix)]
        "remote_docker" => {
            args["action"].to_string().len() <= 4096
                && serde_json::from_value::<crate::adapters::remote::Action>(args["action"].clone())
                    .is_ok_and(|action| action.valid())
        }
        "health" => args["url"].as_str().is_some_and(|url| url.len() <= 128),
        "answer_update" => args["install"].is_boolean(),
        "keep_in_tray" => args["enabled"].is_boolean(),
        "registry_accounts" => {
            use crate::adapters::registry::Action;
            serde_json::from_value::<Action>(args["action"].clone()).is_ok_and(|a| a.valid())
        }
        "image_search" => {
            serde_json::from_value::<crate::adapters::hub::Query>(args["query"].clone())
                .is_ok_and(|q| q.valid())
        }
        "push_image" => {
            transfer(args)
                && channel(&args["output"])
                && args["id"]
                    .as_str()
                    .is_some_and(|id| domain::valid_id(id.trim_start_matches("sha256:")))
                && args["reference"]
                    .as_str()
                    .is_some_and(domain::resources::tag_ok)
        }
        "build_image" => {
            transfer(args)
                && channel(&args["output"])
                && serde_json::from_value::<crate::adapters::build::Request>(
                    args["request"].clone(),
                )
                .is_ok_and(|r| r.valid())
        }
        "volume_schedule" => {
            serde_json::from_value::<crate::commands::schedules::Request>(args["request"].clone())
                .is_ok_and(|r| r.valid())
        }
        "volume_files" => {
            args["server"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
                && args["name"]
                    .as_str()
                    .is_some_and(crate::adapters::backup::valid_name)
                && matches!(args["operation"].as_str(), Some("list" | "preview"))
                && args["path"]
                    .as_str()
                    .is_some_and(crate::adapters::tools::valid_path)
        }
        "image_file" => {
            transfer(args)
                && serde_json::from_value::<Option<(String, Option<String>)>>(args["image"].clone())
                    .is_ok_and(|image| {
                        image.is_none_or(|(id, tag)| {
                            domain::valid_id(&id)
                                && tag.as_deref().is_none_or(domain::resources::reference_ok)
                        })
                    })
        }
        "container_files" => {
            transfer(args)
                && args["id"].as_str().is_some_and(domain::valid_id)
                && serde_json::from_value::<crate::adapters::files::Action>(args["action"].clone())
                    .is_ok_and(|a| a.valid())
        }
        "mock_server" => {
            serde_json::from_value::<crate::adapters::mock::Action>(args["action"].clone()).is_ok()
        }
        "release_notes" => {
            args["version"].is_null()
                || args["version"]
                    .as_str()
                    .is_some_and(crate::adapters::updates::stable)
        }
        "container_problems" => args["since"].is_u64(),
        "show_alert" => ["title", "detail"].iter().all(|key| {
            args[*key]
                .as_str()
                .is_some_and(|text| text.len() <= 300 && !text.chars().any(char::is_control))
        }),
        "start_with_computer" => args["enabled"].is_null() || args["enabled"].is_boolean(),
        "open_local_port" => args["port"]
            .as_u64()
            .is_some_and(|port| (1..=65535).contains(&port)),
        "manage_stacklab" => args["start"].is_boolean(),
        "rest_engine" => args["minutes"]
            .as_u64()
            .is_some_and(|n| (5..=60).contains(&n)),
        "set_engine_resources" => serde_json::from_value::<
            crate::adapters::desktop::resources::Limits,
        >(args["limits"].clone())
        .is_ok(),
        "api_credentials" => {
            args["workspace"]
                .as_str()
                .is_some_and(|w| !w.is_empty() && w.len() <= 128)
                && args["action"].to_string().len() <= 16384
                && serde_json::from_value::<crate::adapters::sqlite::credentials::Action>(
                    args["action"].clone(),
                )
                .is_ok()
        }
        "request_history" => {
            args["workspace"]
                .as_str()
                .is_some_and(|w| !w.is_empty() && w.len() <= 128)
                && args["action"].to_string().len() <= 8192
                && serde_json::from_value::<crate::adapters::sqlite::history::Action>(
                    args["action"].clone(),
                )
                .is_ok()
        }
        "api_library" | "export_collection" => {
            let document = args["document"].as_str().is_some_and(|s| {
                s.len() <= 4_194_304
                    && serde_json::from_str::<Value>(s).is_ok_and(|v| v.is_object())
            });
            if command == "export_collection" {
                return document;
            }
            (document || args["document"].is_null())
                && args["revision"]
                    .as_u64()
                    .is_some_and(|v| v <= u32::MAX as u64)
                && args["workspace"]
                    .as_str()
                    .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
        }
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
        "ssh_import" | "ssh_keys" => true,
        "ssh_identities" => {
            args["workspace"]
                .as_str()
                .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
                && serde_json::from_value::<crate::adapters::sqlite::identities::IdentityAction>(
                    args["action"].clone(),
                )
                .is_ok_and(|a| a.valid())
        }
        "ssh_key_open" | "ssh_terminal_open" | "local_terminal_open" | "terminal_open" => {
            let valid_target = if command != "terminal_open" {
                if command == "ssh_key_open"
                    && !serde_json::from_value::<crate::adapters::keychain::Task>(
                        args["task"].clone(),
                    )
                    .is_ok_and(|t| t.valid())
                {
                    return false;
                }
                if command == "ssh_terminal_open"
                    && !serde_json::from_value::<crate::adapters::terminal::SshTarget>(
                        args["target"].clone(),
                    )
                    .is_ok_and(|t| t.valid())
                {
                    return false;
                }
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
        "volume_control" | "volume_archive" => {
            args["job"]
                .as_str()
                .is_some_and(|s| s.len() == 36 && uuid::Uuid::parse_str(s).is_ok())
                && if command == "volume_control" {
                    args["cancel"].is_boolean()
                } else {
                    ["server", "generation"].iter().all(|k| {
                        args[*k]
                            .as_str()
                            .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
                    }) && args["name"]
                        .as_str()
                        .is_some_and(crate::adapters::backup::valid_name)
                        && args["created"]
                            .as_str()
                            .is_some_and(|s| !s.is_empty() && s.len() <= 128)
                        && (args["password"].is_null()
                            || args["password"]
                                .as_str()
                                .is_some_and(crate::commands::schedules::strong))
                }
        }
        "open_backup" => args["schedule"].is_null() || is_uuid(&args["schedule"]),
        "restore_backup" => {
            ["backup", "job"].iter().all(|key| is_uuid(&args[*key]))
                && ["server", "generation"].iter().all(|key| {
                    args[*key]
                        .as_str()
                        .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
                })
                && args["name"]
                    .as_str()
                    .is_some_and(crate::adapters::backup::valid_name)
                && (args["password"].is_null()
                    || args["password"]
                        .as_str()
                        .is_some_and(|s| !s.is_empty() && s.len() <= 1024))
        }
        "copy_container" => {
            ["server", "generation"].iter().all(|key| {
                args[*key]
                    .as_str()
                    .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
            }) && args["engine"] != "native"
                && args["job"]
                    .as_str()
                    .is_some_and(|s| s.len() == 36 && uuid::Uuid::parse_str(s).is_ok())
                && serde_json::from_value::<Vec<(String, String)>>(args["items"].clone())
                    .is_ok_and(|items| crate::adapters::copy::valid_copies(&items))
        }
        "container_archive" => {
            ["server", "generation"].iter().all(|key| {
                args[*key]
                    .as_str()
                    .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
            }) && args["container"].as_str().is_some_and(domain::valid_id)
                && args["name"]
                    .as_str()
                    .is_some_and(crate::adapters::backup::valid_name)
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
        "configure_container" => {
            args["edit"].to_string().len() <= 4096
                && serde_json::from_value::<domain::Edit>(args["edit"].clone()).is_ok()
        }
        "edit_container" => {
            args["edit"].to_string().len() <= 4096
                && serde_json::from_value::<domain::Edit>(args["edit"].clone()).is_ok()
                && args["draft"].to_string().len() <= 131072
                && serde_json::from_value::<domain::Draft>(args["draft"].clone()).is_ok()
        }
        "create_container" => {
            args["draft"].to_string().len() <= 32768
                && serde_json::from_value::<domain::Draft>(args["draft"].clone()).is_ok()
        }
        "request_logs" => {
            args["link"].to_string().len() <= 4096
                && serde_json::from_value::<domain::requests::Link>(args["link"].clone()).is_ok()
                && args["start"].is_u64()
                && args["end"].is_u64()
                && matches!(args["margin"].as_u64(), Some(1 | 5 | 30))
        }
        "grpc_call" => {
            let (Some(address), Some(method), Some(plain)) = (
                args["address"].as_str(),
                args["method"].as_str(),
                args["plaintext"].as_bool(),
            ) else {
                return false;
            };
            crate::adapters::grpc::validate(address, method, plain).is_ok()
                && args["message"].as_str().is_some_and(|s| s.len() <= 1048576)
                && (args["source"].is_null()
                    || args["source"].as_str().is_some_and(|s| s.len() <= 262144))
        }
        "proto_methods" => args["source"].as_str().is_some_and(|s| s.len() <= 262144),
        "stream_open" | "stream_control" => {
            args["session"]
                .as_str()
                .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
                && if command == "stream_open" {
                    args["address"]
                        .as_str()
                        .is_some_and(|s| crate::adapters::streams::destination(s).is_ok())
                        && args["output"].as_str().is_some_and(|s| {
                            s.strip_prefix("__CHANNEL__:")
                                .is_some_and(|n| n.parse::<u32>().is_ok())
                        })
                } else {
                    args["text"].is_null()
                        || args["text"].as_str().is_some_and(|s| s.len() <= 65536)
                }
        }
        "send_request" => valid_request(&args["draft"]),
        _ => true,
    }
}

fn is_uuid(value: &Value) -> bool {
    value
        .as_str()
        .is_some_and(|s| s.len() == 36 && uuid::Uuid::parse_str(s).is_ok())
}

// Commands that never read local paths or treat a published port as local.
// New commands stay unavailable to a remote host until they are listed here.
fn remote_ready(command: &str) -> bool {
    matches!(
        command,
        "volume_archive"
            | "open_backup"
            | "restore_backup"
            | "list_containers"
            | "container_problems"
            | "inventory_events"
            | "resource_inventory"
            | "image_review"
            | "resource_action"
            | "delete_resources"
            | "create_container"
            | "configure_container"
            | "edit_container"
            | "change_container"
            | "change_containers"
            | "recent_logs"
            | "follow_logs"
            | "container_stats"
            | "container_usage"
            | "disk_usage"
            | "container_tool"
            | "container_files"
            | "volume_files"
            | "image_file"
            | "push_image"
            | "registry_accounts"
            | "terminal_open"
    )
}

fn valid_request(value: &Value) -> bool {
    let Some(d) = value.as_object() else {
        return false;
    };
    if d.len() > 13
        || d.get("credential")
            .is_some_and(|v| v.to_string().len() > 512)
        || d.get("link").is_some_and(|v| v.to_string().len() > 4096)
    {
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
        && string("format", 9)
        && string("url", 8192)
        && string("body", domain::requests::LIMIT)
        && pairs("params", 100)
        && pairs("headers", 64)
        && (!d.contains_key("form") || pairs("form", 100))
        && (!d.contains_key("files") || pairs("files", domain::requests::FILES))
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
            | "inventory_events"
            | "check_update"
            | "release_notes"
            | "install_update"
            | "answer_update"
            | "host_metrics"
            | "about_system"
            | "open_stacklab_project"
            | "open_local_port"
            | "start_with_computer"
            | "grpc_call"
            | "proto_methods"
            | "stream_open"
            | "stream_control"
            | "send_request"
            | "pick_files"
            | "registry_accounts"
            | "image_search"
            | "push_image"
            | "pick_build_folder"
            | "build_image"
            | "container_files"
            | "volume_files"
            | "volume_schedule"
            | "image_file"
            | "mock_server"
            | "keep_in_tray"
            | "container_problems"
            | "show_alert"
            | "cancel_request"
            | "resource_inventory"
            | "image_review"
            | "resource_action"
            | "delete_resources"
            | "engine_report"
            | "engine_resources"
            | "set_engine_resources"
            | "install_runtime"
            | "manage_stacklab"
            | "rest_engine"
            | "remote_docker"
            | "api_library"
            | "api_credentials"
            | "request_history"
            | "export_collection"
            | "workspace"
            | "configure_container"
            | "edit_container"
            | "local_https"
            | "run_workflow"
            | "compose_project"
            | "project_archive"
            | "compose_workspace"
            | "create_container"
            | "change_container"
            | "change_containers"
            | "ssh_import"
            | "ssh_keys"
            | "ssh_identities"
            | "ssh_key_open"
            | "local_terminal_open"
            | "terminal_open"
            | "terminal_control"
            | "container_archive"
            | "open_backup"
            | "restore_backup"
            | "copy_container"
            | "volume_archive"
            | "volume_control"
            | "container_tool"
            | "request_logs"
            | "recent_logs"
            | "follow_logs"
            | "read_logs"
            | "container_stats"
            | "container_usage"
            | "disk_usage"
            | "health"
    )
}

/// The only commands a confirmation window can use. `released` refuses them to the main window.
fn confirms(command: &str, payload: &Value) -> bool {
    payload.as_object().is_some_and(|args| match command {
        "confirm_prompt" => args.is_empty(),
        "confirm_answer" => args.len() == 1 && args.get("accept").is_some_and(Value::is_boolean),
        _ => false,
    })
}

/// Keeps each window on its own page.
pub fn page(label: &str, url: &url::Url, dev: bool) -> bool {
    local(url, dev)
        && (label == "main"
            || label.starts_with(crate::commands::prompt::LABEL) && url.path() == "/confirm.html")
}

pub fn guard(dispatch: impl Fn(Invoke) -> bool) -> impl Fn(Invoke) -> bool {
    move |invoke| {
        let message = &invoke.message;
        let label = message.webview_ref().label();
        if label.starts_with(crate::commands::prompt::LABEL)
            && invoke.acl.is_some()
            && matches!(message.payload(),InvokeBody::Json(value) if confirms(message.command(),value))
        {
            return dispatch(invoke);
        }
        if label != "main"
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
    fn confirmations_stay_in_their_own_window() {
        for command in ["confirm_prompt", "confirm_answer"] {
            assert!(!released(command));
            assert!(!include_str!("../permissions/desktop.toml").contains(command));
        }
        assert!(confirms("confirm_prompt", &json!({})));
        assert!(confirms("confirm_answer", &json!({"accept":true})));
        assert!(!confirms("confirm_answer", &json!({"accept":"yes"})));
        assert!(!confirms(
            "confirm_answer",
            &json!({"accept":true,"label":"x"})
        ));
        assert!(!confirms("change_container", &json!({})));
        let page = |label, path: &str| {
            page(
                label,
                &format!("tauri://localhost{path}").parse().unwrap(),
                false,
            )
        };
        assert!(page("main", "/") && page("confirm-a", "/confirm.html"));
        assert!(!page("confirm-a", "/") && !page("other", "/confirm.html"));
    }
    #[test]
    fn archive_permissions() {
        let permissions = include_str!("../permissions/desktop.toml");
        for command in [
            "volume_archive",
            "volume_control",
            "container_archive",
            "open_backup",
            "restore_backup",
        ] {
            assert!(released(command) && permissions.contains(&format!("\"{command}\"")));
        }
        assert!(!permissions.contains("\"ssh_terminal_open\""));
    }
    #[test]
    fn a_request_can_use_every_setting_at_once() {
        let port = serde_json::json!({"host": "8080", "target": "80/tcp", "ip": "127.0.0.1"});
        let mut draft = serde_json::json!({
            "id": "5b0d3c1e-6f0a-4a53-9a52-0c0a3f0f2b11", "method": "POST", "url": "http://127.0.0.1:8080/",
            "params": [], "headers": [], "format": "multipart", "body": "", "auth": null, "redirects": true,
            "link": {"engine": "local", "server": "s", "generation": "g", "container": "a".repeat(64), "port": port},
            "credential": {"workspace": "w", "id": "c"}, "form": [["note", "hi"]], "files": [["photo", "id"]]
        });
        assert!(
            released("send_request") && valid("send_request", &serde_json::json!({"draft": draft}))
        );
        draft["files"] = serde_json::json!([["photo"]]);
        assert!(!valid("send_request", &serde_json::json!({"draft": draft})));
        assert!(released("pick_files") && valid("pick_files", &serde_json::json!({})));
        assert!(!valid(
            "pick_files",
            &serde_json::json!({"path": "/etc/passwd"})
        ));
        assert!(!valid(
            "keep_in_tray",
            &serde_json::json!({"enabled": "yes"})
        ));
    }
    #[test]
    fn alerts_are_short_plain_text() {
        let ask = |title: &str| {
            valid(
                "show_alert",
                &serde_json::json!({"title": title, "detail": ""}),
            )
        };
        assert!(released("show_alert") && ask("orders stopped"));
        assert!(!ask("a\nb") && !ask(&"a".repeat(301)));
        let check = |since: serde_json::Value| {
            valid(
                "container_problems",
                &serde_json::json!({"engine": "remote", "since": since}),
            )
        };
        let job = "6f9619ff-8b86-d011-b42d-00cf4fc964ff";
        let long = "a".repeat(64);
        for (command, args, fine) in [
            (
                "image_search",
                json!({"query":{"kind":"search","text":"redis"}}),
                true,
            ),
            (
                "image_search",
                json!({"query":{"kind":"tags","name":"../x"}}),
                false,
            ),
            (
                "registry_accounts",
                json!({"engine":"native","action":{"kind":"list"}}),
                true,
            ),
            (
                "registry_accounts",
                json!({"engine":"native","action":{"kind":"save","host":"ghcr.io","user":"a:b","password":"x"}}),
                false,
            ),
            (
                "push_image",
                json!({"engine":"native","server":"s","id":long,"reference":"a/b:1","job":job,"output":"__CHANNEL__:3"}),
                true,
            ),
            (
                "push_image",
                json!({"engine":"native","server":"s","id":long,"reference":"--all-tags","job":job,"output":"__CHANNEL__:3"}),
                false,
            ),
            (
                "container_files",
                json!({"engine":"native","server":"s","id":long,"action":{"kind":"save","path":"/a/b","folder":false},"job":job}),
                true,
            ),
            (
                "container_files",
                json!({"engine":"native","server":"s","id":long,"action":{"kind":"save","path":"/","folder":true},"job":job}),
                false,
            ),
            (
                "container_files",
                json!({"engine":"native","server":"s","id":long,"action":{"kind":"add","path":"/a/../b","folder":true},"job":job}),
                false,
            ),
            (
                "container_files",
                json!({"engine":"native","server":"s","id":long,"action":{"kind":"add","path":"/a","folder":true},"job":"x"}),
                false,
            ),
            (
                "build_image",
                json!({"engine":"native","server":"s","request":{"folder":job,"file":"Dockerfile","tag":"a:1","target":"","args":[],"fresh":false},"job":job,"output":"__CHANNEL__:3"}),
                true,
            ),
            (
                "build_image",
                json!({"engine":"native","server":"s","request":{"folder":job,"file":"Dockerfile","tag":"a:1","target":"--x","args":[],"fresh":false},"job":job,"output":"__CHANNEL__:3"}),
                false,
            ),
            ("mock_server", json!({"action":{"kind":"stop"}}), true),
            ("mock_server", json!({"action":{"kind":"start"}}), false),
        ] {
            assert!(released(command));
            assert_eq!(valid(command, &args), fine, "{command} {args}");
        }
        assert!(!remote_ready("build_image") && remote_ready("container_files"));
        for (version, fine) in [
            (serde_json::json!(null), true),
            ("0.2.0".into(), true),
            ("../latest".into(), false),
        ] {
            assert_eq!(
                valid("release_notes", &serde_json::json!({"version": version})),
                fine
            );
        }
        assert!(
            released("release_notes")
                && released("container_problems")
                && check(0.into())
                && !check((-1).into())
        );
    }
    #[test]
    fn the_engine_rests_only_after_a_real_pause() {
        let ask = |minutes: serde_json::Value| {
            valid("rest_engine", &serde_json::json!({ "minutes": minutes }))
        };
        assert!(released("rest_engine") && ask(5.into()) && ask(60.into()));
        assert!(!ask(0.into()) && !ask(61.into()) && !ask("5".into()));
    }
    #[test]
    fn copies_name_another_local_engine_and_a_job() {
        let request = |engine: &str, name: &str, job: &str| {
            valid(
                "copy_container",
                &serde_json::json!({"engine": engine, "items": [["a".repeat(64), name]], "server": "s", "generation": "g", "job": job}),
            )
        };
        let job = "5b0d3c1e-6f0a-4a53-9a52-0c0a3f0f2b11";
        assert!(request("local", "orders", job) && request("desktop", "orders", job));
        assert!(!request("native", "orders", job) && !request("remote", "orders", job));
        assert!(!request("local", "--privileged", job) && !request("local", "orders", "job"));
        let several = |items: serde_json::Value| {
            valid(
                "copy_container",
                &serde_json::json!({"engine": "local", "items": items, "server": "s", "generation": "g", "job": job}),
            )
        };
        let (a, b) = ("a".repeat(64), "b".repeat(64));
        assert!(several(serde_json::json!([[a, "web"], [b, "db"]])));
        assert!(!several(serde_json::json!([])) && !several(serde_json::json!([["a", "web"]])));
        assert!(!several(serde_json::json!([[a, "web"], [b, "web"]])));
        assert!(!several(serde_json::json!([[a, "web"], [a, "db"]])));
    }

    // Tauri rejects a registered command that has no permission, even if it is released here.
    #[test]
    fn released_commands_have_a_permission() {
        let quoted = |text: &str| -> std::collections::BTreeSet<String> {
            text.split('"')
                .skip(1)
                .step_by(2)
                .map(String::from)
                .collect()
        };
        let permissions = include_str!("../permissions/desktop.toml");
        let allowed = quoted(permissions.split_once("commands.allow").unwrap().1);
        let handler = include_str!("main.rs")
            .split_once("generate_handler![")
            .unwrap()
            .1;
        let registered: std::collections::BTreeSet<String> = handler[..handler.find(']').unwrap()]
            .split(',')
            .filter_map(|path| path.trim().rsplit("::").next())
            .filter(|name| !name.is_empty() && released(name))
            .map(String::from)
            .collect();
        assert!(registered.contains("grpc_call") && registered.contains("list_containers"));
        assert_eq!(registered, allowed);
    }

    #[test]
    fn only_loopback_ports_and_known_containers_open() {
        for command in ["open_local_port", "start_with_computer"] {
            assert!(released(command));
        }
        assert!(valid("open_local_port", &json!({"port":18080})));
        for port in [json!(0), json!(65536), json!("80"), json!("//example.com")] {
            assert!(!valid("open_local_port", &json!({"port":port})));
        }
        assert!(valid("start_with_computer", &json!({"enabled":null})));
        assert!(!valid("start_with_computer", &json!({"enabled":"yes"})));
        let id = "a".repeat(64);
        assert!(valid(
            "local_https",
            &json!({"action":format!("container:{id}"),"route":null})
        ));
        assert!(!valid(
            "local_https",
            &json!({"action":"container:other","route":null})
        ));
    }
    #[test]
    fn archive_boundary() {
        let job = uuid::Uuid::new_v4().to_string();
        let mut volume = json!({"engine":"local","server":"daemon","generation":"generation","created":"today","password":null,"name":"orders-copy","job":job});
        assert!(released("volume_archive") && valid("volume_archive", &volume));
        volume["password"] = json!("short");
        assert!(!valid("volume_archive", &volume));
        volume["password"] = json!("example password");
        assert!(valid("volume_archive", &volume));
        assert!(released("volume_schedule"));
        assert!(valid(
            "volume_schedule",
            &json!({"request":{"kind":"list"}})
        ));
        volume["path"] = json!("/tmp/file");
        assert!(!valid("volume_archive", &volume));
        let files = |operation: &str, path: &str| {
            valid(
                "volume_files",
                &json!({"engine":"local","server":"daemon","name":"orders","operation":operation,"path":path}),
            )
        };
        assert!(released("volume_files") && files("list", "/") && files("preview", "/a b/c"));
        assert!(!files("terminal", "/") && !files("list", "/../etc"));
        let image = |image: Value| {
            valid(
                "image_file",
                &json!({"engine":"local","server":"daemon","image":image,"job":job}),
            )
        };
        assert!(released("image_file") && image(json!(null)));
        assert!(image(json!(["a".repeat(64), "orders:1"])) && image(json!(["a".repeat(64), null])));
        assert!(!image(json!(["a".repeat(64), "--output=/tmp/x"])) && !image(json!(["x", null])));
        assert!(
            released("volume_control")
                && valid("volume_control", &json!({"job":job,"cancel":true}))
        );
        let mut archive = json!({"engine":"local","server":"daemon","generation":"generation","container":"a".repeat(64),"name":"orders-copy"});
        assert!(released("container_archive") && valid("container_archive", &archive));
        archive["container"] = json!(null);
        assert!(!valid("container_archive", &archive));
        archive["container"] = json!("a".repeat(64));
        archive["path"] = json!("/tmp/file");
        assert!(!valid("container_archive", &archive));
        // The page names an opened file by its ID and never by a path.
        assert!(valid("open_backup", &json!({"schedule":null})));
        assert!(valid("open_backup", &json!({"schedule":job})));
        assert!(!valid("open_backup", &json!({"schedule":"/etc/passwd"})));
        assert!(!valid(
            "open_backup",
            &json!({"schedule":null,"path":"/etc/passwd"})
        ));
        let restore = |key: &str, value: Value| {
            let mut args = json!({"engine":"local","server":"daemon","generation":"generation","backup":job,
                "name":"orders-restored","password":null,"job":job});
            args[key] = value;
            valid("restore_backup", &args)
        };
        assert!(restore("password", json!("short")) && restore("engine", json!("remote")));
        assert!(!restore("backup", json!("/tmp/orders.slvolume")));
        assert!(!restore("name", json!("--all")) && !restore("password", json!("")));
        assert!(!restore("path", json!("/tmp/orders.slvolume")));
    }
    #[cfg(unix)]
    #[test]
    fn remote_runtime_is_limited_to_host_independent_commands() {
        assert!(include_str!("../permissions/desktop.toml").contains("\"remote_docker\""));
        assert!(released("remote_docker"));
        for command in ["project_archive", "compose_workspace", "local_https"] {
            assert!(released(command) && !remote_ready(command));
        }
        let allowed = |action: Value| valid("remote_docker", &json!({"action":action}));
        assert!(allowed(json!({"kind":"status"})) && allowed(json!({"kind":"disconnect"})));
        let mut connect = json!({"kind":"connect","target":{"ssh":{"host":"build","user":"deploy","port":null,"folder":""},"socket":"/var/run/docker.sock"}});
        assert!(allowed(connect.clone()));
        connect["target"]["ssh"]["host"] = json!("-oProxyCommand=id");
        assert!(!allowed(connect.clone()));
        connect["target"]["ssh"]["host"] = json!("build");
        connect["target"]["command"] = json!("id");
        assert!(!allowed(connect));

        let id = "a".repeat(64);
        for engine in ["local", "remote"] {
            assert!(valid("list_containers", &json!({"engine":engine})));
            assert!(valid("recent_logs", &json!({"engine":engine,"id":id})));
        }
        let mut volume = json!({"engine":"remote","server":"s","generation":"g",
            "created":"timestamp","password":null,"name":"orders","job":uuid::Uuid::new_v4().to_string()});
        assert!(valid("volume_archive", &volume));
        volume["name"] = json!("../orders");
        assert!(!valid("volume_archive", &volume));
        let blocked = [
            (
                "health",
                json!({"id":id,"url":"http://127.0.0.1:8080/health"}),
            ),
            ("manage_stacklab", json!({"start":true})),
            (
                "compose_project",
                json!({"server":"s","generation":"g","up":true}),
            ),
            (
                "run_workflow",
                json!({"id":id,"generation":"g","document":"{}"}),
            ),
            (
                "container_archive",
                json!({"server":"s","generation":"g","container":id,"name":"orders"}),
            ),
        ];
        for (command, mut payload) in blocked {
            payload["engine"] = json!("local");
            assert!(valid(command, &payload), "{command}");
            payload["engine"] = json!("remote");
            assert!(!valid(command, &payload), "{command}");
        }
    }
    #[test]
    fn protocol_commands_accept_only_typed_inputs() {
        let mut rpc = json!({"address":"localhost:1234","method":"example.Service/Get","plaintext":true,"message":"{}","source":null});
        assert!(valid("grpc_call", &rpc));
        rpc["source"] = json!("syntax = \"proto3\";");
        assert!(valid("grpc_call", &rpc));
        rpc["address"] = json!("remote.example:80");
        assert!(!valid("grpc_call", &rpc));
        let mut stream = json!({"session":uuid::Uuid::new_v4().to_string(),"address":"wss://example.test","output":"__CHANNEL__:123"});
        assert!(valid("stream_open", &stream));
        stream["output"] = json!("invalid");
        assert!(!valid("stream_open", &stream));
        assert!(valid(
            "stream_control",
            &json!({"session":stream["session"],"text":null})
        ));
    }
    #[test]
    fn reject_extra_or_malformed_arguments() {
        for command in [
            "send_request",
            "cancel_request",
            "resource_inventory",
            "grpc_call",
            "proto_methods",
            "stream_open",
            "stream_control",
        ] {
            assert!(released(command));
            assert!(!valid(command, &json!({"unexpected":true})));
        }
        assert!(!valid("list_containers", &json!({"engine":"kiri"})));
        assert!(released("change_container"));
        assert!(released("host_metrics") && valid("host_metrics", &json!({})));
        assert!(include_str!("../permissions/desktop.toml").contains("\"container_usage\""));
        for engine in ["native", "remote"] {
            assert!(valid("container_usage", &json!({"engine":engine})));
        }
        assert!(released("container_usage"));
        assert!(include_str!("../permissions/desktop.toml").contains("\"disk_usage\""));
        assert!(released("disk_usage") && valid("disk_usage", &json!({"engine":"remote"})));
        assert!(!valid(
            "disk_usage",
            &json!({"engine":"local","prune":true})
        ));
        assert!(!valid(
            "container_usage",
            &json!({"engine":"local","id":"a"})
        ));
        assert!(!valid("host_metrics", &json!({"engine":"local"})));
        let mut update = json!({"version":"1.9.1","output":"__CHANNEL__:123"});
        assert!(released("install_update") && valid("install_update", &update));
        update["url"] = "https://example.com/update".into();
        assert!(!valid("install_update", &update));
        assert!(valid("answer_update", &json!({"install":true})));
        assert!(!valid("answer_update", &json!({"install":"yes"})));
        assert!(!valid(
            "answer_update",
            &json!({"install":true,"version":"1.9.1"})
        ));
        assert!(released("check_update") && valid("check_update", &json!({})));
        assert!(!valid(
            "check_update",
            &json!({"url":"https://example.org"})
        ));
        assert!(valid("engine_resources", &json!({})));
        let mut limits = json!({"limits":{"memory":2,"cpus":4}});
        assert!(valid("set_engine_resources", &limits));
        limits["limits"]["path"] = json!("C:\\");
        assert!(!valid("set_engine_resources", &limits));
        assert!(!valid(
            "set_engine_resources",
            &json!({"limits":{"memory":-2,"cpus":4}})
        ));
        assert!(valid("install_runtime", &json!({})));
        assert!(!valid("install_runtime", &json!({"packages":["extra"]})));
        assert!(valid("list_containers", &json!({"engine":"local"})));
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
        req["draft"]["link"] = json!({"engine":"local","server":"server","generation":"first",
            "container":"a".repeat(64),"port":{"host":"80","target":"80/tcp","ip":"127.0.0.1"}});
        assert!(valid("send_request", &req));
        let mut window = json!({"link":req["draft"]["link"],"start":1000,"end":1100,"margin":1});
        assert!(released("request_logs") && valid("request_logs", &window));
        window["margin"] = json!(100);
        assert!(!valid("request_logs", &window));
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
    let batch = |actions: Value| {
        valid(
            "delete_resources",
            &json!({"engine":"native","server":"daemon","actions":actions}),
        )
    };
    let change = |items: Value, action: &str| {
        valid(
            "change_containers",
            &json!({"engine":"native","items":items,"action":action}),
        )
    };
    let web = json!(["a".repeat(64), "web"]);
    assert!(released("change_containers"));
    assert!(change(json!([web]), "stop") && change(json!([web, web]), "start"));
    assert!(!change(json!([web]), "restart") && !change(json!([]), "stop"));
    assert!(!change(json!([["bad", "web"]]), "stop"));
    assert!(!change(json!(vec![web; 51]), "stop"));
    assert!(batch(
        json!([{"kind":"delete_network","name":"net","id":"a".repeat(64)}])
    ));
    assert!(!batch(json!([])));
    assert!(!batch(json!([{"kind":"create_volume","name":"data"}])));
    assert!(released("resource_action"));
    assert!(released("inventory_events"));
    assert!(valid(
        "inventory_events",
        &json!({"engine":"local","since":123})
    ));
    assert!(!valid(
        "inventory_events",
        &json!({"engine":"local","since":-1})
    ));
    for kind in ["connect_network", "disconnect_network"] {
        assert!(allowed(
            json!({"kind":kind,"name":"test-net","id":"a".repeat(64),"container":"b".repeat(64)})
        ));
        assert!(!allowed(
            json!({"kind":kind,"name":"bridge","id":"a".repeat(64),"container":"b".repeat(64)})
        ));
        assert!(!allowed(
            json!({"kind":kind,"name":"test-net","id":"a".repeat(64),"container":"short"})
        ));
    }
    assert!(allowed(
        json!({"kind":"tag_image","id":"a".repeat(64),"reference":"localhost:5000/team/api:dev"})
    ));
    assert!(!allowed(
        json!({"kind":"tag_image","id":"a".repeat(64),"reference":"localhost:5000/team/api"})
    ));
    assert!(allowed(
        json!({"kind":"delete_image","id":"a".repeat(64),"tag":null})
    ));
    assert!(allowed(
        json!({"kind":"create_network","name":"demo-network"})
    ));
    assert!(allowed(
        json!({"kind":"create_network","name":"demo","internal":true})
    ));
    assert!(!allowed(
        json!({"kind":"create_network","name":"demo","subnet":"8.8.8.0/24"})
    ));
    assert!(!allowed(json!({"kind":"delete_volume","name":"data"})));
    assert!(!allowed(
        json!({"kind":"delete_network","name":"net","id":"a".repeat(64),"force":true})
    ));
    assert!(!allowed(json!({"kind":"prune"})));
    let untag = json!({"kind":"untag_image","id":"a".repeat(64),"reference":"team/api:dev"});
    assert!(allowed(untag.clone()) && !batch(json!([untag])));
    assert!(allowed(json!({"kind":"clear_build_cache"})));
    assert!(!allowed(json!({"kind":"clear_build_cache","all":true})));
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

#[test]
fn ssh_terminal_is_deferred_even_for_structured_targets() {
    let mut args = serde_json::json!({"cols":80,"rows":24,"output":"__CHANNEL__:9",
        "target":{"host":"dev","port":null,"user":"","folder":"/srv/project"}});
    assert!(!released("ssh_terminal_open"));
    assert!(valid("ssh_terminal_open", &args));
    assert!(!valid("local_terminal_open", &args));
    args["target"]["command"] = "sh".into();
    assert!(!valid("ssh_terminal_open", &args));
}

#[test]
fn key_operations_reject_paths_and_passphrases() {
    use serde_json::json;
    let mut args = json!({"task":{"kind":"generate","name":"dev","algorithm":"ed25519"},"cols":80,"rows":24,"output":"__CHANNEL__:1"});
    assert!(valid("ssh_key_open", &args));
    args["task"]["name"] = "../dev".into();
    assert!(!valid("ssh_key_open", &args));
    args["task"]["name"] = "dev".into();
    args["task"]["passphrase"] = "test".into();
    assert!(!valid("ssh_key_open", &args));
    assert!(!valid("ssh_import", &json!({"path":"/tmp/other"})));
}

#[test]
fn workflow_compose_and_https_contracts() {
    use serde_json::json;
    let mut project = json!({"engine":"local","server":"s","generation":"g","up":true});
    assert!(valid("compose_project", &project));
    project["file"] = "/tmp/other.yaml".into();
    assert!(!valid("compose_project", &project));
    let mut workflow =
        json!({"engine":"local","id":"a".repeat(64),"generation":"g","document":"{}"});
    assert!(valid("run_workflow", &workflow));
    workflow["document"] = "x".repeat(16385).into();
    assert!(!valid("run_workflow", &workflow));
    assert!(valid(
        "local_https",
        &json!({"action":"status","route":null})
    ));
    assert!(!valid(
        "local_https",
        &json!({"action":"start","route":null})
    ));
    assert!(!valid(
        "local_https",
        &json!({"action":"trust","route":null})
    ));
    for cmd in ["compose_project", "run_workflow", "local_https"] {
        assert!(released(cmd));
    }
}
