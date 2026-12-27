//! Confirmations in StackLab's own window. Rust opens the window, writes its text and
//! reads the answer. The main window can neither open one nor answer it.
use crate::domain::prompt::Prompt;
use std::{
    collections::HashMap,
    sync::{
        mpsc::{channel, Receiver, RecvTimeoutError, Sender},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{window::Color, AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

pub const LABEL: &str = "confirm-";
const LIMIT: Duration = Duration::from_secs(60);

enum Event {
    Shown,
    Answer(bool),
}
#[derive(Default)]
pub struct Prompts(Mutex<HashMap<String, (Prompt, Sender<Event>)>>);
impl Prompts {
    fn open(&self, label: &str, prompt: Prompt) -> Option<Receiver<Event>> {
        let (sender, receiver) = channel();
        self.0.lock().ok()?.insert(label.into(), (prompt, sender));
        Some(receiver)
    }
    fn show(&self, label: &str) -> Option<Prompt> {
        let open = self.0.lock().ok()?;
        let (prompt, sender) = open.get(label)?;
        let _ = sender.send(Event::Shown);
        Some(prompt.clone())
    }
    fn answer(&self, label: &str, accept: bool) {
        if let Some((_, sender)) = self.0.lock().ok().and_then(|mut open| open.remove(label)) {
            let _ = sender.send(Event::Answer(accept));
        }
    }
    /// A closed window counts as Cancel.
    pub fn close(&self, label: &str) {
        self.answer(label, false);
    }
    pub fn clear(&self) {
        if let Ok(mut open) = self.0.lock() {
            open.clear();
        }
    }
}

/// None means the page never appeared, so nobody has seen the question.
fn wait(events: &Receiver<Event>, load: Duration, limit: Duration) -> Option<bool> {
    let started = Instant::now();
    match events.recv_timeout(load) {
        Ok(Event::Shown) => {}
        Ok(Event::Answer(_)) | Err(RecvTimeoutError::Disconnected) => return Some(false),
        Err(RecvTimeoutError::Timeout) => return None,
    }
    loop {
        match events.recv_timeout(limit.saturating_sub(started.elapsed())) {
            Ok(Event::Shown) => {}
            Ok(Event::Answer(accept)) => return Some(accept && started.elapsed() <= limit),
            Err(_) => return Some(false),
        }
    }
}

fn window(app: &AppHandle, label: &str, prompt: &Prompt) -> tauri::Result<WebviewWindow> {
    let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App("confirm.html".into()))
        .title(&prompt.title)
        .inner_size(480.0, prompt.height())
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .decorations(false)
        .skip_taskbar(true)
        .background_color(Color(19, 29, 40, 255))
        .center();
    // A window attached to a hidden one may not appear.
    if let Some(main) = app
        .get_webview_window("main")
        .filter(|main| main.is_visible().unwrap_or(false))
    {
        builder = builder.parent(&main)?;
    }
    builder.build()
}

/// Blocks until the user answers. Call it from a worker thread only.
pub fn ask(app: &AppHandle, prompt: Prompt) -> bool {
    let prompts = app.state::<Prompts>();
    let label = format!("{LABEL}{}", uuid::Uuid::new_v4());
    let answer = prompts.open(&label, prompt.clone()).and_then(|events| {
        let window = window(app, &label, &prompt).ok()?;
        let answer = wait(&events, Duration::from_secs(10), LIMIT);
        let _ = window.destroy();
        answer
    });
    prompts.close(&label);
    answer.unwrap_or_else(|| system(app, &prompt))
}

fn system(app: &AppHandle, prompt: &Prompt) -> bool {
    let started = Instant::now();
    app.dialog()
        .message(prompt.plain())
        .title(&prompt.title)
        .buttons(MessageDialogButtons::OkCancelCustom(
            prompt.action.clone(),
            "Cancel".into(),
        ))
        .blocking_show()
        && started.elapsed() <= LIMIT
}

// The label comes from Tauri, so a window can only read and answer its own question.
#[tauri::command]
pub fn confirm_prompt(app: AppHandle, window: WebviewWindow) -> Option<Prompt> {
    app.state::<Prompts>().show(window.label())
}
#[tauri::command]
pub fn confirm_answer(app: AppHandle, window: WebviewWindow, accept: bool) {
    app.state::<Prompts>().answer(window.label(), accept);
}

#[cfg(test)]
mod tests {
    use super::*;
    const SHORT: Duration = Duration::from_millis(40);
    fn opened() -> (Prompts, Receiver<Event>) {
        let prompts = Prompts::default();
        let events = prompts
            .open("confirm-a", Prompt::text("Title", "Delete a?"))
            .unwrap();
        (prompts, events)
    }
    #[test]
    fn only_its_own_window_can_accept() {
        let (prompts, events) = opened();
        assert!(prompts.show("main").is_none());
        prompts.answer("main", true);
        assert_eq!(prompts.show("confirm-a").unwrap().title, "Title");
        prompts.answer("confirm-a", true);
        prompts.answer("confirm-a", false);
        assert_eq!(wait(&events, SHORT, LIMIT), Some(true));
    }
    #[test]
    fn closing_expiring_or_answering_unseen_never_accepts() {
        let (prompts, events) = opened();
        prompts.show("confirm-a");
        prompts.close("confirm-a");
        assert_eq!(wait(&events, SHORT, LIMIT), Some(false));
        let (prompts, events) = opened();
        prompts.answer("confirm-a", true);
        assert_eq!(wait(&events, SHORT, LIMIT), Some(false));
        let (prompts, events) = opened();
        prompts.show("confirm-a");
        assert_eq!(wait(&events, SHORT, SHORT), Some(false));
        let (prompts, events) = opened();
        prompts.clear();
        assert_eq!(wait(&events, SHORT, LIMIT), Some(false));
        let (_prompts, events) = opened();
        assert_eq!(wait(&events, SHORT, LIMIT), None);
    }
}
