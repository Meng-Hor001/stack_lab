use crate::domain::{
    requests::{Draft, Request, Response},
    Result, BUSY, CANCELLED,
};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};

#[derive(Default)]
pub struct Pending(Mutex<Option<(String, Arc<AtomicBool>)>>);
pub struct Ticket {
    pending: Arc<Pending>,
    flag: Arc<AtomicBool>,
}
impl Pending {
    pub fn start(self: &Arc<Self>, id: &str) -> Result<Ticket> {
        if uuid::Uuid::parse_str(id).is_err() {
            return Err("Invalid request ID.".into());
        }
        let mut active = self.0.lock().map_err(|_| BUSY)?;
        if active.is_some() {
            return Err("Another request is still finishing.".into());
        }
        let flag = Arc::new(AtomicBool::new(false));
        *active = Some((id.into(), flag.clone()));
        Ok(Ticket {
            pending: self.clone(),
            flag,
        })
    }
    pub fn cancel(&self, id: &str) -> bool {
        if let Ok(active) = self.0.lock() {
            if let Some((key, flag)) = &*active {
                if key == id {
                    flag.store(true, Ordering::Release);
                    return true;
                }
            }
        }
        false
    }
}
impl Drop for Ticket {
    fn drop(&mut self) {
        if let Ok(mut active) = self.pending.0.lock() {
            *active = None;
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
        if req.approval.as_ref().is_some_and(|origin| !confirm(origin))
            || self.flag.load(Ordering::Acquire)
        {
            return Err(CANCELLED.into());
        }
        transport(req, &self.flag)
    }
}
