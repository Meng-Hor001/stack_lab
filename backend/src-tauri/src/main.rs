mod adapters;
mod application;
mod commands;
mod domain;

fn main() {
    tauri::Builder::default()
        .manage(application::Session::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            commands::list_containers,
            commands::workspace::workspace,
            commands::manage_stacklab,
            commands::install_runtime,
            commands::engine_doctor,
            commands::engine_report,
            commands::resource_inventory,
            commands::create_container,
            commands::change_container,
            commands::recent_logs,
            commands::health,
            commands::container_stats
        ])
        .run(tauri::generate_context!())
        .expect("StackLab failed to start");
}
