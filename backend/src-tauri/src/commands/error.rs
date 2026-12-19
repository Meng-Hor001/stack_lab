// The wire format is shared by every command. Only user-facing messages
// from our adapters cross this boundary, never raw OS or SQLite errors.
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Code {
    Cancelled,
    ContainerGone,
    OutcomeUnknown,
    Busy,
    Interrupted,
    Storage,
    Failure,
}
#[derive(serde::Serialize, Debug)]
pub struct Failure {
    version: u8,
    code: Code,
    message: String,
}
impl Failure {
    pub fn new(code: Code, message: impl Into<String>) -> Self {
        Self {
            version: 1,
            code,
            message: message.into(),
        }
    }
}
impl From<String> for Failure {
    fn from(message: String) -> Self {
        let code = match message.as_str() {
            crate::domain::CANCELLED => Code::Cancelled,
            crate::domain::CONTAINER_GONE => Code::ContainerGone,
            crate::domain::CREATE_UNVERIFIED
            | crate::domain::UPDATE_UNVERIFIED
            | crate::domain::UNCERTAIN
            | crate::domain::RESTART_UNVERIFIED => Code::OutcomeUnknown,
            crate::domain::BUSY | crate::domain::ENGINE_BUSY => Code::Busy,
            _ => Code::Failure,
        };
        Self::new(code, message)
    }
}
impl From<&str> for Failure {
    fn from(message: &str) -> Self {
        message.to_owned().into()
    }
}
pub type Reply<T> = std::result::Result<T, Failure>;
#[test]
fn wire_errors_keep_action_outcomes() {
    use crate::domain::{CANCELLED, UNCERTAIN};
    assert_eq!(Failure::from(CANCELLED).code, Code::Cancelled);
    assert_eq!(
        Failure::from(crate::domain::RESTART_UNVERIFIED).code,
        Code::OutcomeUnknown
    );
    let wire = serde_json::to_value(Failure::from(UNCERTAIN)).unwrap();
    assert_eq!(wire["version"], 1);
    assert_eq!(wire["code"], "outcome_unknown");
    assert_eq!(wire["message"], UNCERTAIN);
}
