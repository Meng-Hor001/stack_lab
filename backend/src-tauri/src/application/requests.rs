use crate::domain::{
    requests::{Draft, Request, Response},
    Result, BUSY, CANCELLED,
};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};

#[derive(Default)]
pub struct Pending(Mutex<std::collections::HashMap<String, Arc<AtomicBool>>>);
pub struct Ticket {
    id: String,
    pending: Arc<Pending>,
    flag: Arc<AtomicBool>,
}
impl Pending {
    pub fn start(self: &Arc<Self>, id: &str) -> Result<Ticket> {
        if uuid::Uuid::parse_str(id).is_err() {
            return Err("Invalid request ID.".into());
        }
        let mut active = self.0.lock().map_err(|_| BUSY)?;
        if active.len() >= 4 || active.contains_key(id) {
            return Err("Request already pending or four requests in progress.".into());
        }
        let flag = Arc::new(AtomicBool::new(false));
        active.insert(id.into(), flag.clone());
        Ok(Ticket {
            id: id.into(),
            pending: self.clone(),
            flag,
        })
    }
    pub fn cancel(&self, id: &str) -> bool {
        if let Ok(active) = self.0.lock() {
            if let Some(flag) = active.get(id) {
                flag.store(true, Ordering::Release);
                return true;
            }
        }
        false
    }
}
impl Drop for Ticket {
    fn drop(&mut self) {
        if let Ok(mut active) = self.pending.0.lock() {
            active.remove(&self.id);
        }
    }
}
impl Ticket {
    pub fn send(
        &self,
        draft: Draft,
        confirm: impl FnOnce(&str) -> bool,
        transport: impl FnOnce(Request, &AtomicBool) -> Result<Response>,
    ) -> Result<Response> {
        let req = draft.validate()?;
        let started = std::time::Instant::now();
        if self.flag.load(Ordering::Acquire)
            || req.approval.as_ref().is_some_and(|origin| !confirm(origin))
            || started.elapsed() > std::time::Duration::from_secs(60)
            || self.flag.load(Ordering::Acquire)
        {
            return Err(CANCELLED.into());
        }
        transport(req, &self.flag)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancellation_is_scoped_and_releases_slot() {
        let pending = Arc::new(Pending::default());
        let id = uuid::Uuid::new_v4().to_string();
        let ticket = pending.start(&id).unwrap();
        assert!(pending.start(&id).is_err());
        let others: Vec<_> = (0..3)
            .map(|_| pending.start(&uuid::Uuid::new_v4().to_string()).unwrap())
            .collect();
        assert!(pending.start(&uuid::Uuid::new_v4().to_string()).is_err());
        assert!(!pending.cancel("other"));
        assert!(pending.cancel(&id));
        let draft=serde_json::from_value(serde_json::json!({"id":id,"url":"http://localhost","method":"GET","params":[],"headers":[],"body":"","format":"none"})).unwrap();
        let result = ticket.send(
            draft,
            |_| panic!(),
            |_, _| panic!("cancelled request reached transport"),
        );
        assert_eq!(result.err().as_deref(), Some(CANCELLED));
        assert!(others.iter().all(|t| !t.flag.load(Ordering::Acquire)));
        drop(ticket);
        assert!(pending.start(&id).is_ok());
    }
    #[test]
    fn declined_origin_never_invokes_transport() {
        let pending = Arc::new(Pending::default());
        let id = uuid::Uuid::new_v4().to_string();
        let ticket = pending.start(&id).unwrap();
        let draft=serde_json::from_value(serde_json::json!({"id":id,"url":"https://example.test","method":"GET","params":[],"headers":[],"body":"","format":"none","auth":{"kind":"bearer","name":"","secret":"dummy","origin":"https://example.test"}})).unwrap();
        let result = ticket.send(
            draft,
            |origin| {
                assert_eq!(origin, "https://example.test");
                false
            },
            |_, _| panic!("unapproved request reached transport"),
        );
        assert_eq!(result.err().as_deref(), Some(CANCELLED));
    }
}
