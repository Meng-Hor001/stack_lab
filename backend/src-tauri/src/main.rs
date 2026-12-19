mod adapters;
mod application;
mod boundary;
mod commands;
mod domain;

fn main() {
    use adapters::terminal::Terminals;
    use tauri::Manager;
    tauri::Builder::default()
        .manage(std::sync::Arc::new(
            application::requests::Pending::default(),
        ))
        .manage(application::Session::<adapters::Docker>::default())
        .manage(Terminals::default())
        .manage(adapters::logs::Follow::default())
        .on_page_load(|view, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                view.state::<Terminals>().clear();
                view.state::<adapters::logs::Follow>().clear();
            }
        })
        .on_window_event(|win, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                win.state::<Terminals>().clear();
                win.state::<adapters::logs::Follow>().clear();
            }
        })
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
            commands::inventory_events,
            commands::check_update,
            commands::host_metrics,
            commands::about_system,
            commands::open_stacklab_project,
            commands::requests::send_request,
            commands::requests::api_credentials,
            commands::requests::cancel_request,
            commands::workspace::workspace,
            commands::workspace::api_library,
            commands::workspace::request_history,
            commands::workspace::export_collection,
            commands::manage_stacklab,
            commands::install_runtime,
            commands::engine_doctor,
            commands::engine_report,
            commands::resource_inventory,
            commands::resource_action,
            commands::create_container,
            commands::configure_container,
            commands::change_container,
            commands::recent_logs,
            commands::follow_logs,
            commands::read_logs,
            commands::requests::request_logs,
            commands::container_tool,
            commands::terminal::ssh_import,
            commands::terminal::ssh_keys,
            commands::terminal::ssh_identities,
            commands::terminal::ssh_key_open,
            commands::terminal::ssh_terminal_open,
            commands::terminal::local_terminal_open,
            commands::terminal::terminal_open,
            commands::terminal::terminal_control,
            commands::health,
            commands::container_stats
        ]))
        .run(tauri::generate_context!())
        .expect("StackLab failed to start");
}
