use webkit2gtk::glib::{gobject_ffi, prelude::ObjectExt};

/// Stops a pinch on the touchpad from zooming the window.
/// WebKitGTK has no setting for this. Windows and macOS have it off already.
pub fn lock(view: &webkit2gtk::WebView) {
    // SAFETY: WebKitGTK stores its zoom gesture, a GObject, under this name for as long as the
    // view lives. This runs on the main thread, and only removes the handlers of that gesture.
    unsafe {
        if let Some(gesture) = view.data::<gobject_ffi::GObject>("wk-view-zoom-gesture") {
            gobject_ffi::g_signal_handlers_destroy(gesture.as_ptr());
        }
    }
}
