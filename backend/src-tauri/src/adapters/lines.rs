//! Runs a long Docker command and hands over its output while it runs.
use super::{quiet, volume::Job};
use crate::domain::{Result, UNCERTAIN};
use std::{
    collections::VecDeque,
    io::{BufRead, BufReader, Read},
    process::{Command, Stdio},
    sync::mpsc::{channel, RecvTimeoutError, Sender},
    time::{Duration, Instant},
};

const TAIL: usize = 60;
const LONGEST: u64 = 4000;

/// Removes terminal colours and other control characters.
fn plain(raw: &str) -> String {
    let mut text = String::new();
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.next_if_eq(&'[').is_some() {
                while chars.next().is_some_and(|c| !('@'..='~').contains(&c)) {}
            }
        } else if c == '\t' {
            text.push_str("  ");
        } else if !c.is_control() {
            text.push(c);
        }
    }
    text.trim_end().to_owned()
}

fn read(pipe: impl Read + Send + 'static, lines: Sender<String>) {
    std::thread::spawn(move || {
        let mut pipe = BufReader::new(pipe);
        loop {
            let mut raw = Vec::new();
            // A line without an end must not fill the memory.
            match pipe.by_ref().take(LONGEST).read_until(b'\n', &mut raw) {
                Ok(0) | Err(_) => return,
                Ok(_) => {}
            }
            let line = plain(&String::from_utf8_lossy(&raw));
            if !line.is_empty() && lines.send(line).is_err() {
                return;
            }
        }
    });
}

/// Returns whether the command succeeded and its last lines.
pub(super) fn follow(
    mut command: Command,
    job: &Job,
    limit: Duration,
    emit: &mut dyn FnMut(Vec<String>),
) -> Result<(bool, Vec<String>)> {
    job.check()?;
    let mut child = quiet(&mut command)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "Docker CLI unavailable.")?;
    let (sender, lines) = channel();
    if let Some(pipe) = child.stdout.take() {
        read(pipe, sender.clone());
    }
    if let Some(pipe) = child.stderr.take() {
        read(pipe, sender);
    }
    let started = Instant::now();
    let mut tail = VecDeque::new();
    let mut open = true;
    let mut ended = None;
    loop {
        let mut batch = Vec::new();
        let pause = Instant::now() + Duration::from_millis(150);
        while open && batch.len() < 500 {
            match lines.recv_timeout(pause.saturating_duration_since(Instant::now())) {
                Ok(line) => batch.push(line),
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => open = false,
            }
        }
        if !open && ended.is_none() {
            std::thread::sleep(Duration::from_millis(20));
        }
        tail.extend(batch.iter().cloned());
        while tail.len() > TAIL {
            tail.pop_front();
        }
        if !batch.is_empty() {
            emit(batch);
        }
        if ended.is_none() {
            ended = child
                .try_wait()
                .map_err(|_| UNCERTAIN)?
                .map(|status| (status, Instant::now()));
        }
        if let Some((status, at)) = ended {
            // A helper of the command can keep the output open after it ends.
            if !open || at.elapsed() > Duration::from_secs(2) {
                return Ok((status.success(), tail.into()));
            }
        } else if job.check().is_err() || started.elapsed() > limit {
            let _ = child.kill();
            let _ = child.wait();
            job.check()?;
            return Err(UNCERTAIN.into());
        }
    }
}

#[cfg(unix)]
#[test]
fn output_arrives_in_order_and_can_be_cancelled() {
    use std::sync::atomic::Ordering;
    let shell = |script: &str| {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", script]);
        command
    };
    let mut seen = Vec::new();
    let job = Job::default();
    let limit = Duration::from_secs(20);
    let (ok, tail) = follow(
        shell("i=0; while [ $i -lt 700 ]; do echo line $i; i=$((i+1)); done; printf '\\033[31mred\\033[0m\\tend'; exit 3"),
        &job, limit, &mut |lines| seen.extend(lines)).unwrap();
    assert!(!ok && seen.len() == 701 && seen[0] == "line 0");
    assert_eq!((tail.len(), tail[59].as_str()), (60, "red  end"));
    assert!(follow(shell("exit 0"), &job, limit, &mut |_| {}).unwrap().0);
    let started = Instant::now();
    let stopped = follow(shell("echo go; exec sleep 30"), &job, limit, &mut |_| {
        job.cancelled.store(true, Ordering::Relaxed)
    });
    assert_eq!(stopped.unwrap_err(), crate::domain::CANCELLED);
    assert!(started.elapsed() < Duration::from_secs(5));
}
