use serde::Serialize;

/// What a confirmation window shows. Only Rust writes it. The page displays it as plain text.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Prompt {
    pub title: String,
    pub lines: Vec<String>,
    pub facts: Vec<(String, String)>,
    /// Label of the button that accepts.
    pub action: String,
    pub danger: bool,
}

const VERBS: [&str; 20] = [
    "Allow",
    "Connect",
    "Copy",
    "Create",
    "Delete",
    "Disconnect",
    "Import",
    "Install",
    "Pause",
    "Pull",
    "Push",
    "Remove",
    "Restore",
    "Resume",
    "Run",
    "Save",
    "Send",
    "Tag",
    "Update",
    "Stop",
];

impl Prompt {
    /// Names the button after the first word of the question, such as Delete.
    pub fn text(title: &str, message: &str) -> Self {
        let verb = message.split_whitespace().next().unwrap_or("");
        let action = if VERBS.contains(&verb) {
            verb
        } else {
            "Continue"
        };
        Self {
            title: title.into(),
            lines: message
                .lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .map(String::from)
                .collect(),
            facts: vec![],
            action: action.into(),
            danger: matches!(verb, "Delete" | "Remove") || message.contains("NOT ENCRYPTED"),
        }
    }

    /// The same content for the system dialog, used when the window cannot open.
    pub fn plain(&self) -> String {
        let facts = self
            .facts
            .iter()
            .map(|(name, value)| format!("{name}: {value}"));
        self.lines
            .iter()
            .cloned()
            .chain(facts)
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// Window height for a width of 480. Longer content scrolls.
    pub fn height(&self) -> f64 {
        let rows = |text: &str, width: usize| text.chars().count().div_ceil(width).max(1) as f64;
        let title = rows(&self.title, 40) * 28.0;
        let lines: f64 = self.lines.iter().map(|l| rows(l, 64) * 21.0 + 6.0).sum();
        let facts: f64 = self
            .facts
            .iter()
            .map(|(_, v)| rows(v, 34) * 19.0 + 21.0)
            .sum();
        let gap = if self.facts.is_empty() { 0.0 } else { 22.0 };
        (title + lines + facts + gap + 50.0 + 68.0).clamp(200.0, 620.0)
    }
}

#[test]
fn prompts_name_the_action_and_keep_every_line() {
    let delete = Prompt::text("Delete volume", "Delete volume data?\n\nDocker · server");
    assert_eq!((delete.action.as_str(), delete.danger), ("Delete", true));
    assert_eq!(delete.plain(), "Delete volume data?\nDocker · server");
    let send = Prompt::text("Review origin", "Send credentials to https://api.test?");
    assert_eq!((send.action.as_str(), send.danger), ("Send", false));
    assert!(Prompt::text("a", "Send it? This connection is NOT ENCRYPTED.").danger);
    assert_eq!(
        Prompt::text("a", "Set up StackLab Engine?").action,
        "Continue"
    );
    assert_eq!(Prompt::text("a", "").height(), 200.0);
    assert_eq!(
        Prompt::text("a", &"long line\n".repeat(200)).height(),
        620.0
    );
}
