//! The icon in the system tray, and closing the window to it.
use crate::{adapters, application, commands, domain};
use domain::engine::Engine;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct Tray {
    ready: AtomicBool,
    keep: AtomicBool,
}
impl Tray {
    /// Whether an icon can be seen now. Without one, a hidden window could not be opened again.
    pub fn visible(&self) -> bool {
        self.ready.load(Ordering::Relaxed) && host()
    }
    pub fn keep(&self, on: bool) {
        self.keep.store(on, Ordering::Relaxed);
    }
    pub fn hides(&self) -> bool {
        self.keep.load(Ordering::Relaxed) && self.visible()
    }
}

/// The tray library stops the whole app when its system library is missing, so look first.
#[cfg(target_os = "linux")]
fn supported() -> bool {
    [
        c"libayatana-appindicator3.so.1",
        c"libappindicator3.so.1",
        c"libayatana-appindicator3.so",
        c"libappindicator3.so",
    ]
    .iter()
    // SAFETY: the names are valid C strings. The library stays loaded for the tray to use.
    .any(|name| !unsafe { libc::dlopen(name.as_ptr(), libc::RTLD_LAZY) }.is_null())
}
#[cfg(not(target_os = "linux"))]
fn supported() -> bool {
    true
}

/// Some Linux desktops have no tray.
#[cfg(target_os = "linux")]
fn host() -> bool {
    let mut command = std::process::Command::new("busctl");
    command.args([
        "--user",
        "--timeout=1",
        "get-property",
        "org.kde.StatusNotifierWatcher",
        "/StatusNotifierWatcher",
        "org.kde.StatusNotifierWatcher",
        "IsStatusNotifierHostRegistered",
    ]);
    adapters::execute(command, false, std::time::Duration::from_secs(2))
        .is_ok_and(|text| text.trim() == "b true")
}
#[cfg(not(target_os = "linux"))]
fn host() -> bool {
    true
}

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn engine(app: &AppHandle, start: bool) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !start
            && !commands::confirm(
                &app,
                "Stop StackLab Engine",
                if cfg!(target_os = "linux") {
                    "Stop the engine now? Containers can keep running. Stop them first if you need to."
                } else {
                    "Stop the engine now? Its running containers stop too."
                },
            )
        {
            return;
        }
        let session = app.state::<application::Session<adapters::Docker>>();
        if let Err(error) = session.manage_stacklab(Engine::Native, start) {
            show(&app);
            app.dialog()
                .message(error)
                .title("StackLab Engine")
                .show(|_| {});
        }
    });
}

/// StackLab works without a tray, so a failure only means there is no icon.
pub fn create(app: &AppHandle) {
    if !supported() {
        return;
    }
    let build = || -> tauri::Result<()> {
        let item = |id: &str, text: &str| MenuItemBuilder::with_id(id, text).build(app);
        let menu = MenuBuilder::new(app)
            .items(&[&item("open", "Open StackLab")?])
            .separator()
            .items(&[
                &item("start", "Start StackLab Engine")?,
                &item("stop", "Stop StackLab Engine")?,
            ])
            .separator()
            .items(&[&item("quit", "Quit StackLab")?])
            .build()?;
        let mut tray = TrayIconBuilder::with_id("stacklab")
            .menu(&menu)
            .tooltip("StackLab")
            .show_menu_on_left_click(cfg!(target_os = "macos"))
            .on_menu_event(|app, event| match event.id().as_ref() {
                "open" => show(app),
                "start" => engine(app, true),
                "stop" => engine(app, false),
                "quit" => match app.get_webview_window("main") {
                    // Closing the window also ends terminals, streams and the local proxy.
                    Some(window) => {
                        let _ = window.destroy();
                    }
                    None => app.exit(0),
                },
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    if !cfg!(target_os = "macos") {
                        show(tray.app_handle());
                    }
                }
            });
        if let Some(icon) = app.default_window_icon() {
            tray = tray.icon(icon.clone());
        }
        tray.build(app)?;
        Ok(())
    };
    app.state::<Tray>()
        .ready
        .store(build().is_ok(), Ordering::Relaxed);
}

#[test]
fn a_window_never_hides_without_a_tray() {
    let tray = Tray::default();
    assert!(!tray.visible() && !tray.hides());
    tray.keep(true);
    assert!(!tray.hides());
}
