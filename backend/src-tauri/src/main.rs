// Without this, Windows opens a terminal window next to the app.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod adapters;
mod application;
mod boundary;
mod commands;
mod domain;

fn main() {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args
        .first()
        .is_some_and(|a| a == "--check-workflow" || a == "--run-workflow")
    {
        #[cfg(windows)]
        adapters::attach_terminal();
        let code = application::workflow::cli(&args).unwrap_or_else(|message| {
            eprintln!("{}", serde_json::json!({"error":message}));
            2
        });
        std::process::exit(code);
    }
    let background = args.iter().any(|a| a == adapters::autostart::BACKGROUND);
    use adapters::terminal::Terminals;
    use tauri::Manager;
    tauri::Builder::default()
        .manage(std::sync::Arc::new(
            application::requests::Pending::default(),
        ))
        .manage(application::Session::<adapters::Docker>::default())
        .manage(Terminals::default())
        .manage(adapters::compose::workspace::Projects::default())
        .manage(adapters::streams::Streams::default())
        .manage(adapters::https::Proxy::default())
        .manage(adapters::logs::Follow::default())
        .setup(move |app| {
            if background {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.minimize();
                }
            }
            Ok(())
        })
        .on_page_load(|view, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                view.state::<Terminals>().clear();
                view.state::<adapters::streams::Streams>().clear();
                view.state::<adapters::https::Proxy>().stop();
                view.state::<adapters::logs::Follow>().clear();
            }
        })
        .on_window_event(|win, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                win.state::<Terminals>().clear();
                win.state::<adapters::streams::Streams>().clear();
                win.state::<adapters::https::Proxy>().stop();
                win.state::<adapters::logs::Follow>().clear();
                #[cfg(target_os = "linux")]
                adapters::remote::disconnect();
            }
        })
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("navigation")
                .on_navigation(|view, url| {
                    view.label() == "main" && boundary::local(url, tauri::is_dev())
                })
                .build(),
        )
        .invoke_handler(boundary::guard(tauri::generate_handler![
            commands::list_containers,
            commands::compose_project,
            commands::compose_workspace,
            commands::projects::project_archive,
            commands::local_https,
            commands::run_workflow,
            commands::inventory_events,
            commands::check_update,
            commands::install_update,
            commands::answer_update,
            commands::host_metrics,
            commands::about_system,
            commands::open_stacklab_project,
            commands::open_local_port,
            commands::start_with_computer,
            commands::requests::send_request,
            commands::requests::grpc_call,
            commands::requests::proto_methods,
            commands::requests::stream_open,
            commands::requests::stream_control,
            commands::requests::api_credentials,
            commands::requests::cancel_request,
            commands::workspace::workspace,
            commands::workspace::api_library,
            commands::workspace::request_history,
            commands::workspace::export_collection,
            commands::manage_stacklab,
            commands::remote_docker,
            commands::install_runtime,
            commands::engine_report,
            commands::engine_resources,
            commands::set_engine_resources,
            commands::resource_inventory,
            commands::resource_action,
            commands::delete_resources,
            commands::image_review,
            commands::create_container,
            commands::configure_container,
            commands::change_container,
            commands::recent_logs,
            commands::follow_logs,
            commands::read_logs,
            commands::requests::request_logs,
            commands::container_tool,
            commands::container_archive,
            commands::volume_archive,
            commands::volume_control,
            commands::terminal::ssh_import,
            commands::terminal::ssh_keys,
            commands::terminal::ssh_identities,
            commands::terminal::ssh_key_open,
            commands::terminal::ssh_terminal_open,
            commands::terminal::local_terminal_open,
            commands::terminal::terminal_open,
            commands::terminal::terminal_control,
            commands::health,
            commands::container_stats,
            commands::container_usage
        ]))
        .run(tauri::generate_context!())
        .expect("StackLab failed to start");
}
