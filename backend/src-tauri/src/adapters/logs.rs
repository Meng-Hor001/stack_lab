use super::{clean, Docker};
use crate::domain::{Result, BUSY};
use std::{
    io::{BufRead, BufReader, Read},
    process::{Child, Stdio},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc::{self, Receiver, SyncSender},
        Arc, Mutex,
    },
    thread,
};

const LIMIT: usize = 4096;
const CAPACITY: usize = 512;

// Read complete lines without allocating in proportion to untrusted log output.
// Oversized records are discarded in full so a truncated secret cannot leak.
fn read_stream(pipe: impl Read, stream: &str, tx: SyncSender<String>, drops: Arc<AtomicUsize>) {
    let mut input = BufReader::new(pipe);
    let mut line = Vec::new();
    let mut overflow = false;
    while let Ok(bytes) = input.fill_buf() {
        if bytes.is_empty() {
            break;
        }
        let newline = bytes.iter().position(|b| *b == b'\n');
        let count = newline.unwrap_or(bytes.len());
        overflow |= line.len() + count > LIMIT;
        if !overflow {
            line.extend_from_slice(&bytes[..count]);
        }
        input.consume(count + usize::from(newline.is_some()));
        if newline.is_none() {
            continue;
        }
        if overflow {
            drops.fetch_add(1, Ordering::Relaxed);
        } else {
            let text = String::from_utf8_lossy(&line);
            if text.as_bytes().get(10) == Some(&b'T') && text.contains("Z ") {
                let record = format!("{} [{stream}]", clean(&text));
                match tx.try_send(record) {
                    Ok(()) => {}
                    Err(mpsc::TrySendError::Full(_)) => {
                        drops.fetch_add(1, Ordering::Relaxed);
                    }
                    Err(mpsc::TrySendError::Disconnected(_)) => break,
                }
            }
        }
        overflow = false;
        line.clear();
    }
}

struct Stream {
    token: String,
    child: Child,
    lines: Receiver<String>,
    drops: Arc<AtomicUsize>,
}
impl Drop for Stream {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct Follow(Mutex<Option<Stream>>);
#[derive(serde::Serialize)]
pub struct Batch {
    lines: Vec<String>,
    dropped: usize,
    ended: bool,
}
impl Follow {
    pub fn clear(&self) {
        if let Ok(mut guard) = self.0.lock() {
            guard.take();
        }
    }
    pub fn open(&self, docker: &Docker, id: &str) -> Result<String> {
        let mut guard = self.0.lock().map_err(|_| BUSY)?;
        guard.take();
        #[cfg(target_os = "linux")]
        let mut command = {
            let mut cmd = std::process::Command::new("/usr/bin/docker");
            cmd.env_clear()
                .env("PATH", "/usr/bin:/bin")
                .args(["--host", &docker.socket]);
            cmd
        };
        #[cfg(not(target_os = "linux"))]
        let mut command = super::desktop_cli(&docker.socket);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command
            .args(["logs", "--timestamps", "--follow", "--tail", "200", id])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| "Logs unavailable. Check the Docker CLI.")?;
        let (tx, lines) = mpsc::sync_channel(CAPACITY);
        let drops = Arc::new(AtomicUsize::new(0));
        let stdout = child.stdout.take().expect("piped stdout");
        let stderr = child.stderr.take().expect("piped stderr");
        let (sender, count) = (tx.clone(), drops.clone());
        thread::spawn(move || read_stream(stdout, "stdout", sender, count));
        let count = drops.clone();
        thread::spawn(move || read_stream(stderr, "stderr", tx, count));
        let token = uuid::Uuid::new_v4().to_string();
        *guard = Some(Stream {
            token: token.clone(),
            child,
            lines,
            drops,
        });
        Ok(token)
    }
    pub fn read(&self, token: &str, close: bool) -> Result<Batch> {
        let mut guard = self.0.lock().map_err(|_| BUSY)?;
        let stream = guard
            .as_mut()
            .filter(|s| s.token == token)
            .ok_or("Log subscription ended.")?;
        let mut lines = Vec::new();
        let mut ended = close;
        if !close {
            for _ in 0..CAPACITY {
                match stream.lines.try_recv() {
                    Ok(line) => lines.push(line),
                    Err(mpsc::TryRecvError::Empty) => break,
                    Err(mpsc::TryRecvError::Disconnected) => {
                        ended = true;
                        break;
                    }
                }
            }
            lines.sort_by(|a, b| {
                a.split_whitespace()
                    .next()
                    .cmp(&b.split_whitespace().next())
            });
        }
        let dropped = stream.drops.swap(0, Ordering::Relaxed);
        if ended {
            let mut old = guard.take().unwrap();
            if !close && !old.child.wait().is_ok_and(|s| s.success()) {
                return Err(
                    "Logs unavailable. Check the logging driver and runtime connection.".into(),
                );
            }
        }
        Ok(Batch {
            lines,
            dropped,
            ended,
        })
    }
}

#[test]
fn log_flood_counts_skips_keeps_repeats_and_redacts() {
    let (tx, rx) = mpsc::sync_channel(3);
    let drops = Arc::new(AtomicUsize::new(0));
    let timestamp = "2026-12-19T00:00:00.000Z ";
    let line = format!("{timestamp}same\n");
    let input = format!(
        "{timestamp}{}\n{timestamp}token=private\n{}",
        "x".repeat(65536),
        line.repeat(5000)
    );
    read_stream(input.as_bytes(), "stdout", tx, drops.clone());
    let lines: Vec<_> = rx.iter().collect();
    assert_eq!(lines.len(), 3);
    assert!(lines[0].contains("sensitive line hidden"));
    assert_eq!(lines[1], lines[2]);
    assert_eq!(drops.load(Ordering::Relaxed), 4999);
}

#[cfg(unix)]
#[test]
fn fifty_stream_switches_reject_stale_tokens_and_reap_children() {
    let follow = Follow::default();
    let mut prior = String::new();
    for i in 0..50 {
        let token = i.to_string();
        let child = std::process::Command::new("/bin/sleep")
            .arg("10")
            .spawn()
            .unwrap();
        let (_tx, lines) = mpsc::sync_channel(1);
        *follow.0.lock().unwrap() = Some(Stream {
            token: token.clone(),
            child,
            lines,
            drops: Arc::default(),
        });
        assert!(follow.read(&prior, true).is_err());
        assert!(follow.read(&token, false).is_ok());
        prior = token;
    }
    follow.clear();
    assert!(follow.read(&prior, false).is_err());
}

#[test]
#[ignore = "requires a disposable Docker log producer for 30 minutes"]
fn sustained_follow() -> Result<()> {
    use std::time::{Duration, Instant};
    let docker = Docker::connect(crate::domain::engine::Engine::Local)?;
    let id = std::env::var("STACKLAB_LOG_FIXTURE").map_err(|_| "Missing fixture")?;
    if !crate::domain::valid_id(&id) {
        return Err("Expected full fixture ID.".into());
    }
    let follow = Follow::default();
    let mut token = follow.open(&docker, &id)?;
    let begin = Instant::now();
    let (mut switches, mut count, mut dropped) = (0, 0, 0);
    while begin.elapsed() < Duration::from_secs(1800) {
        thread::sleep(Duration::from_millis(250));
        let batch = follow.read(&token, false)?;
        assert!(!batch.ended && batch.lines.len() <= CAPACITY);
        count += batch.lines.len();
        dropped += batch.dropped;
        if switches < 50 && begin.elapsed().as_secs() > switches * 35 + 5 {
            let old = token;
            assert!(follow.read(&old, true)?.ended);
            token = follow.open(&docker, &id)?;
            assert!(follow.read(&old, false).is_err());
            switches += 1;
        }
    }
    follow.clear();
    println!("received={count} dropped={dropped} switches={switches}");
    assert!(count > 0 && dropped > 0 && switches == 50);
    Ok(())
}
