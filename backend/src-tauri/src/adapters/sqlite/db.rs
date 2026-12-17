// Small private binding to the platform SQLite library (including Windows 10+).
use std::{
    ffi::{c_char, c_int, c_void, CStr, CString},
    path::Path,
    ptr,
};
type Handle = *mut c_void;
#[cfg_attr(windows, link(name = "winsqlite3"))]
#[cfg_attr(not(windows), link(name = "sqlite3"))]
extern "C" {
    fn sqlite3_open(path: *const c_char, out: *mut Handle) -> c_int;
    fn sqlite3_close(db: Handle) -> c_int;
    fn sqlite3_busy_timeout(db: Handle, ms: c_int) -> c_int;
    fn sqlite3_prepare_v2(
        db: Handle,
        sql: *const c_char,
        len: c_int,
        out: *mut Handle,
        tail: *mut *const c_char,
    ) -> c_int;
    fn sqlite3_bind_text(
        stmt: Handle,
        index: c_int,
        value: *const c_char,
        len: c_int,
        destroy: Option<unsafe extern "C" fn(Handle)>,
    ) -> c_int;
    fn sqlite3_step(stmt: Handle) -> c_int;
    fn sqlite3_column_count(stmt: Handle) -> c_int;
    fn sqlite3_column_text(stmt: Handle, index: c_int) -> *const c_char;
    fn sqlite3_finalize(stmt: Handle) -> c_int;
}
pub struct Db(Handle);
struct Statement(Handle);
impl Drop for Db {
    fn drop(&mut self) {
        unsafe {
            sqlite3_close(self.0);
        }
    }
}
impl Drop for Statement {
    fn drop(&mut self) {
        unsafe {
            sqlite3_finalize(self.0);
        }
    }
}
const ERR: &str = "Workspace database unavailable. Check storage permissions and retry.";
impl Db {
    pub fn open(path: &Path) -> Result<Self, String> {
        let path = CString::new(path.to_str().ok_or(ERR)?).map_err(|_| ERR)?;
        let mut raw = ptr::null_mut();
        // SQLite owns the handle until Drop, including the error case.
        unsafe {
            let status = sqlite3_open(path.as_ptr(), &mut raw);
            let db = Db(raw);
            if status != 0 || sqlite3_busy_timeout(raw, 3000) != 0 {
                return Err(ERR.into());
            }
            Ok(db)
        }
    }
    pub fn run(&self, sql: &str, args: &[&str]) -> Result<Vec<Vec<String>>, String> {
        let sql = CString::new(sql).map_err(|_| ERR)?;
        let params = args
            .iter()
            .map(|s| CString::new(*s))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| ERR)?;
        let mut raw = ptr::null_mut();
        // Fixed SQL only. Bound buffers outlive the statement (reverse drop order).
        // Copy each SQLite-owned text value before the next step.
        unsafe {
            if sqlite3_prepare_v2(self.0, sql.as_ptr(), -1, &mut raw, ptr::null_mut()) != 0
                || raw.is_null()
            {
                return Err(ERR.into());
            }
            let _stmt = Statement(raw);
            for (i, p) in params.iter().enumerate() {
                if sqlite3_bind_text(raw, i as i32 + 1, p.as_ptr(), -1, None) != 0 {
                    return Err(ERR.into());
                }
            }
            let mut result = Vec::new();
            loop {
                match sqlite3_step(raw) {
                    100 => {
                        let mut row = Vec::new();
                        for i in 0..sqlite3_column_count(raw) {
                            let p = sqlite3_column_text(raw, i);
                            if p.is_null() {
                                return Err(ERR.into());
                            }
                            row.push(CStr::from_ptr(p).to_str().map_err(|_| ERR)?.to_owned());
                        }
                        result.push(row);
                    }
                    101 => return Ok(result),
                    _ => return Err(ERR.into()),
                }
            }
        }
    }
}
