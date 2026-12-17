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
    fn sqlite3_open_v2(
        path: *const c_char,
        out: *mut Handle,
        flags: c_int,
        vfs: *const c_char,
    ) -> c_int;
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
    fn sqlite3_backup_init(
        dest: Handle,
        dest_name: *const c_char,
        source: Handle,
        source_name: *const c_char,
    ) -> Handle;
    fn sqlite3_backup_step(backup: Handle, pages: c_int) -> c_int;
    fn sqlite3_backup_finish(backup: Handle) -> c_int;
    fn sqlite3_exec(
        db: Handle,
        sql: *const c_char,
        callback: Option<
            unsafe extern "C" fn(Handle, c_int, *mut *mut c_char, *mut *mut c_char) -> c_int,
        >,
        arg: Handle,
        err: *mut *mut c_char,
    ) -> c_int;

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
    pub(super) fn create_private(path: &Path) -> std::io::Result<()> {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        options.open(path).map(drop)
    }
    pub fn open(path: &Path) -> Result<Self, String> {
        match Self::create_private(path) {
            Ok(()) => (),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
            Err(_) => return Err(ERR.into()),
        }
        Self::open_existing(path)
    }
    pub(super) fn open_existing(path: &Path) -> Result<Self, String> {
        // Resolve the parent only. SQLite must never follow a link at the file itself.
        #[cfg(unix)]
        let path = path
            .parent()
            .ok_or(ERR)?
            .canonicalize()
            .map_err(|_| ERR)?
            .join(path.file_name().ok_or(ERR)?);
        let meta = path.symlink_metadata().map_err(|_| ERR)?;
        if !meta.is_file() {
            return Err(ERR.into());
        }
        #[cfg(unix)]
        if std::os::unix::fs::MetadataExt::nlink(&meta) != 1 {
            return Err(ERR.into());
        }
        let path = CString::new(path.to_str().ok_or(ERR)?).map_err(|_| ERR)?;
        let mut raw = ptr::null_mut();
        // SQLite owns the handle until Drop, including the error case.
        unsafe {
            const READWRITE: c_int = 0x00000002;
            const NOFOLLOW: c_int = 0x01000000;
            let status =
                sqlite3_open_v2(path.as_ptr(), &mut raw, READWRITE | NOFOLLOW, ptr::null());
            let db = Db(raw);
            if status != 0 || sqlite3_busy_timeout(raw, 3000) != 0 {
                return Err(ERR.into());
            }
            db.run("PRAGMA trusted_schema=OFF", &[])?;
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

impl Db {
    pub(super) fn backup_to(&self, destination: &Db) -> Result<(), String> {
        // SQLite takes a consistent snapshot, including committed WAL pages.
        // Both databases outlive the backup and finish runs even on step failure.
        unsafe {
            let backup =
                sqlite3_backup_init(destination.0, c"main".as_ptr(), self.0, c"main".as_ptr());
            if backup.is_null() {
                return Err("Cannot initialize workspace backup.".into());
            }
            let status = sqlite3_backup_step(backup, -1);
            let finished = sqlite3_backup_finish(backup);
            if status != 101 || finished != 0 {
                return Err("Workspace backup failed. Upgrade cancelled.".into());
            }
        }
        Ok(())
    }
    pub(super) fn migration(&self, script: &'static str) -> Result<(), String> {
        let sql = CString::new(script).map_err(|_| ERR)?;
        // Only compile-time migration files reach this function. No callback
        // or error output is requested and the SQL remains live during exec.
        if unsafe { sqlite3_exec(self.0, sql.as_ptr(), None, ptr::null_mut(), ptr::null_mut()) }
            != 0
        {
            return Err("Workspace upgrade failed. Existing data was retained.".into());
        }
        Ok(())
    }
}

#[cfg(all(test, unix))]
#[test]
fn private_workspace_rejects_links_and_disables_trusted_schema() {
    use std::os::unix::fs::{symlink, MetadataExt};
    let path = std::env::temp_dir().join(format!("stacklab-{}.sqlite", uuid::Uuid::new_v4()));
    let link = path.with_extension("link");
    let db = Db::open(&path).unwrap();
    assert_eq!(path.metadata().unwrap().mode() & 0o077, 0);
    assert_eq!(db.run("PRAGMA trusted_schema", &[]).unwrap(), [["0"]]);
    drop(db);
    symlink(&path, &link).unwrap();
    assert!(Db::open(&link).is_err());
    std::fs::remove_file(&link).unwrap();
    std::fs::hard_link(&path, &link).unwrap();
    assert!(Db::open(&path).is_err());
    std::fs::remove_file(link).unwrap();
    std::fs::remove_file(path).unwrap();
}
