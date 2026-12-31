use super::*;

fn cancel_during_transfer(
    job: &Job,
    run: impl FnOnce() -> Result<String> + Send,
) -> Result<String> {
    std::thread::scope(|scope| {
        let worker = scope.spawn(run);
        while !worker.is_finished() && job.transferred.load(Ordering::Relaxed) == 0 {
            std::thread::sleep(Duration::from_millis(5));
        }
        job.cancelled.store(true, Ordering::Relaxed);
        worker.join().unwrap()
    })
}

pub(in crate::adapters) fn runtime() -> Docker {
    use super::super::Engine;
    Docker::connect(match std::env::var("STACKLAB_TEST_ENGINE").as_deref() {
        Ok("native") => Engine::Native,
        Ok("podman") => Engine::Podman,
        Ok("local") => Engine::Local,
        _ => panic!("Select a disposable STACKLAB_TEST_ENGINE"),
    })
    .unwrap()
}

#[test]
#[ignore = "requires a disposable Linux container runtime with alpine:3.21"]
fn live_recovery() {
    exercise_recovery(runtime());
}

pub(in crate::adapters) fn exercise_recovery(d: Docker) {
    let src = format!("sl-test-{}", uuid::Uuid::new_v4());
    let dst = format!("{src}-copy");
    let partial = format!("{src}-partial");
    let full = format!("{src}-full");
    let cli = |a: &[&str]| run(&d.socket, a);
    let shell = |v: &str, s: &str| {
        cli(&[
            "run",
            "--rm",
            "--network=none",
            "-v",
            &format!("{v}:/data"),
            IMAGE,
            "sh",
            "-ec",
            s,
        ])
    };
    cli(&["volume", "create", &src]).unwrap();

    let result = (|| -> Result<()> {
        let inventory = serde_json::to_value(d.inventory()?).unwrap();
        assert!(inventory["volumes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["name"] == src && v["driver_options"] == false));
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.slvolume");
        let job = Job::default();
        let created = cli(&["volume", "inspect", "--format", "{{.CreatedAt}}", &src])?;
        let cancelled = Job::default();
        cancelled.cancelled.store(true, Ordering::Relaxed);
        assert_eq!(
            d.save_volume(&src, &created, &path, &cancelled)
                .unwrap_err(),
            CANCELLED
        );
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
        let empty = dir.path().join("empty.slvolume");
        d.save_volume(&src, &created, &empty, &job)?;
        let found = crate::adapters::opened::peek(&empty)?;
        assert_eq!(found.source.as_deref(), Some(&src[..]));
        assert!(!found.locked && found.saved.is_some());
        assert_eq!(
            d.load_volume(&dst, &empty, &job, |_| false).unwrap_err(),
            CANCELLED
        );
        assert!(d
            .load_volume(&dst, &empty, &job, |_| true)?
            .contains("0 files"));
        cli(&["volume", "rm", &dst])?;
        shell(
            &src,
            r#"cd /data; mkdir -p nested/empty; echo hello >nested/សួស្តី; dd if=/dev/zero of=nested/big bs=1M count=4; dd if=/dev/urandom of=bin bs=1M count=128; chmod 640 bin; chown 71:72 bin"#,
        )?;
        let check="cd /data; test -d nested/empty; sha256sum bin nested/big; sha256sum nested/សួស្តី; stat -c '%u:%g %a' bin";
        let before = shell(&src, check)?;
        let interrupt = Job::default();
        let interrupted = cancel_during_transfer(&interrupt, || {
            d.save_volume(&src, &created, &path, &interrupt)
        });
        if interrupted.as_deref().err().map(String::as_str) != Some(CANCELLED)
            || path.exists()
            || interrupt.transferred.load(Ordering::Relaxed) == 0
        {
            return Err(format!(
                "Active transfer cancellation failed: {interrupted:?}"
            ));
        }
        d.save_volume(&src, &created, &path, &job)?;
        assert!(d.save_volume(&src, &created, &path, &job).is_err());
        assert!(d.load_volume(&src, &path, &job, |_| true).is_err());
        let restore = Job::default();
        let cancellation = cancel_during_transfer(&restore, || {
            d.load_volume(&partial, &path, &restore, |_| true)
        })
        .unwrap_err();
        if !cancellation.contains(CANCELLED)
            || !cancellation.contains(&partial)
            || restore.transferred.load(Ordering::Relaxed) == 0
        {
            return Err(format!(
                "Missing active restore cancellation report: {cancellation}"
            ));
        }
        let small = Job {
            limit_nested: true,
            ..Job::default()
        };
        let failure = d.load_volume(&full, &path, &small, |_| true).unwrap_err();
        if !failure.contains("Volume transfer failed") || !failure.contains(&full) {
            return Err(format!("Missing full destination warning: {failure}"));
        }
        for name in [&partial, &full] {
            let info = d.volume_info(name, None)?;
            if info["Labels"]["stacklab.restore"].as_str().is_none()
                || !cli(&["ps", "-aq", "--filter", &format!("volume={name}")])?.is_empty()
            {
                return Err(format!(
                    "Unexpected helper or missing partial volume: {name}"
                ));
            }
            if d.load_volume(name, &path, &job, |_| true).is_ok() {
                return Err("Reused an incomplete destination".into());
            }
        }
        d.load_volume(&dst, &path, &job, |_| true)?;
        let damaged = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
        damaged.set_len(100).unwrap();
        drop(damaged);
        assert_eq!(
            d.load_volume(&format!("{dst}-bad"), &path, &job, |_| panic!(
                "invalid archive reached confirmation"
            ))
            .unwrap_err(),
            BAD
        );
        assert_eq!(before, shell(&dst, check)?);
        assert_eq!(before, shell(&src, check)?);
        Ok(())
    })();
    for v in [&src, &dst, &partial, &full] {
        let _ = cli(&["volume", "rm", v]);
    }
    result.unwrap();
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires local postgres:18.4 and alpine:3.21"]
fn live_database() {
    let d = runtime();
    let src = format!("sl-pg-{}", uuid::Uuid::new_v4());
    let dst = format!("{src}-copy");
    let cli = |a: &[&str]| run(&d.socket, a);
    let start = |v: &str| -> Result<()> {
        cli(&[
            "run",
            "--pull=never",
            "--name",
            v,
            "-d",
            "--network=none",
            "-e",
            "POSTGRES_HOST_AUTH_METHOD=trust",
            "-v",
            &format!("{v}:/var/lib/postgresql"),
            "postgres:18.4",
        ])?;
        for _ in 0..60 {
            if cli(&["exec", v, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]).is_ok() {
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        Err("Test database did not become ready.".into())
    };
    let sql = |v: &str, s: &str| cli(&["exec", v, "psql", "-U", "postgres", "-Atc", s]);
    let result = (|| -> Result<()> {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("orders.slvolume");
        let job = Job::default();
        cli(&["volume", "create", &src])?;
        start(&src)?;
        let created = cli(&["volume", "inspect", "--format", "{{.CreatedAt}}", &src])?;
        sql(
            &src,
            "CREATE TABLE orders(id int); INSERT INTO orders VALUES (12345)",
        )?;
        if d.save_volume(&src, &created, &path, &job).is_ok() || path.exists() {
            return Err("Live backup was allowed".into());
        }
        cli(&["stop", &src])?;
        d.save_volume(&src, &created, &path, &job)?;
        d.load_volume(&dst, &path, &job, |_| true)?;
        start(&dst)?;
        if sql(&dst, "SELECT id FROM orders")? != "12345" {
            return Err("Record missing".into());
        }
        Ok(())
    })();
    for v in [&src, &dst] {
        let _ = cli(&["rm", "-f", v]);
        let _ = cli(&["volume", "rm", v]);
    }
    result.unwrap()
}

fn fixture(entry: Option<(&[u8], tar::EntryType)>) -> File {
    let mut f = tempfile::tempfile().unwrap();
    begin(&mut f, "orders").unwrap();
    for (name, kind) in std::iter::once(("./".as_bytes(), tar::EntryType::Directory)).chain(entry) {
        let mut h = tar::Header::new_gnu();
        h.as_mut_bytes()[..name.len()].copy_from_slice(name);
        h.set_entry_type(kind);
        h.set_size(0);
        h.set_cksum();
        f.write_all(h.as_bytes()).unwrap();
    }
    f.write_all(&[0; 1024]).unwrap();
    f
}
#[test]
fn empty_corrupt_and_truncated() {
    let mut f = fixture(None);
    let job = Job::default();
    let report = validate(&mut f, true, &job).unwrap();
    assert_eq!((report.files, report.bytes), (0, 0));
    validate(&mut f, false, &job).unwrap();
    f.seek(SeekFrom::Start(32)).unwrap();
    f.write_all(b"X").unwrap();
    assert!(validate(&mut f, false, &job).is_err());
    let mut f = fixture(None);
    validate(&mut f, true, &job).unwrap();
    f.set_len(f.metadata().unwrap().len() - 1).unwrap();
    assert!(validate(&mut f, false, &job).is_err());
    assert!(validate(&mut f, true, &job).is_err());
}
#[test]
fn rejects_escape_and_special_entries() {
    use tar::EntryType::*;
    for (p, k) in [
        ("../bad", Regular),
        ("./sub/../../bad", Regular),
        ("/absolute", Regular),
        ("link", Symlink),
        ("hard", Link),
        ("dev", Block),
        ("fifo", Fifo),
    ] {
        assert!(validate(&mut fixture(Some((p.as_bytes(), k))), true, &Job::default()).is_err());
    }
}
#[test]
fn cancelled_or_full_disk() {
    #[cfg(target_os = "linux")]
    assert_eq!(
        copy_chunks(
            &b"payload"[..],
            File::options().write(true).open("/dev/full").unwrap(),
            &Job::default()
        )
        .unwrap_err(),
        IO
    );
    let job = Job::default();
    assert_eq!(
        copy_chunks(&b"payload"[..], &mut [0u8; 2][..], &job).unwrap_err(),
        IO
    );
    job.cancelled.store(true, Ordering::Relaxed);
    assert_eq!(
        validate(&mut fixture(None), true, &job).err().unwrap(),
        CANCELLED
    );
}
#[test]
fn rejects_external_or_changed_volumes() {
    let mut v = serde_json::json!({"Name":"data","Scope":"local","Driver":"local","Options":null,"CreatedAt":"today"});
    assert!(eligible(&v, "data", Some("today")).is_ok());
    assert!(eligible(&v, "data", Some("yesterday")).is_err());
    v["Options"] = serde_json::json!({"type":"nfs"});
    assert!(eligible(&v, "data", None).is_err());
}

#[test]
fn a_password_locks_the_whole_file() {
    let secret = |text: &str| Some(SecretString::from(text.to_owned()));
    let file = |bytes: &[u8]| {
        let mut file = tempfile::tempfile().unwrap();
        file.write_all(bytes).unwrap();
        file.rewind().unwrap();
        file
    };
    let read = |bytes: &[u8], password| {
        let mut out = tempfile::tempfile().unwrap();
        lock::open(file(bytes), &mut out, password, &Job::default())?;
        out.rewind().unwrap();
        let mut found = vec![];
        out.read_to_end(&mut found).unwrap();
        Result::Ok(found)
    };
    let mut out = tempfile::tempfile().unwrap();
    let lock = Lock::new(secret("example password").unwrap()).unwrap();
    lock.seal(&mut file(b"customer records"), &mut out, &Job::default())
        .unwrap();
    // What a schedule keeps contains neither the password nor the open private key.
    let kept = serde_json::to_string(&lock).unwrap();
    assert!(!kept.contains("example") && !kept.to_uppercase().contains("AGE-SECRET-KEY"));
    assert!(!lock.key().windows(14).any(|b| b == b"AGE-SECRET-KEY"));
    out.rewind().unwrap();
    let mut sealed = vec![];
    out.read_to_end(&mut sealed).unwrap();
    assert!(!sealed.windows(8).any(|bytes| bytes == b"customer"));
    assert_eq!(
        read(&sealed, secret("example password")).unwrap(),
        b"customer records"
    );
    assert!(read(&sealed, None).unwrap_err().contains("has a password"));
    assert_eq!(read(&sealed, secret("other")).unwrap_err(), lock::WRONG);
    sealed.pop();
    assert_eq!(
        read(&sealed, secret("example password")).unwrap_err(),
        lock::WRONG
    );
    // Files without a password still open.
    assert_eq!(read(b"plain", None).unwrap(), b"plain");
}
