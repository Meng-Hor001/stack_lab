use crate::domain::{
    requests::{Request, Response, HEADER_LIMIT, LIMIT},
    Result, CANCELLED,
};
use std::{
    io::{Read, Write},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

// Values are always quoted curl configuration strings on stdin. No request
// content, URLs or authentication values appear in process arguments.
fn option(config: &mut String, key: &str, value: &str) {
    config.push_str(key);
    config.push_str(" = \"");
    for c in value.chars() {
        match c {
            '\\' | '"' => {
                config.push('\\');
                config.push(c)
            }
            '\n' => config.push_str("\\n"),
            '\r' => config.push_str("\\r"),
            '\t' => config.push_str("\\t"),
            _ => config.push(c),
        }
    }
    config.push_str("\"\n");
}
fn configuration(req: &Request) -> String {
    let mut config = String::new();
    option(&mut config, "url", &req.url);
    if req.method == "HEAD" {
        config.push_str("head\n")
    } else {
        option(&mut config, "request", &req.method);
    }
    for (name, value) in &req.headers {
        let header = if value.is_empty() {
            format!("{name};")
        } else {
            format!("{name}: {value}")
        };
        option(&mut config, "header", &header);
    }
    if let Some(body) = &req.body {
        option(&mut config, "data-raw", body);
    }
    config
}
const MAX: usize = HEADER_LIMIT + LIMIT + 1;
pub fn send(req: Request, cancel: &AtomicBool) -> Result<Response> {
    let input = configuration(&req);
    let start = Instant::now();
    if cancel.load(Ordering::Acquire) {
        return Err(CANCELLED.into());
    }
    let mut child = Command::new(if cfg!(windows) {
        "curl.exe"
    } else {
        "/usr/bin/curl"
    })
    .env_clear()
    .args([
        "-q",
        "--silent",
        "--globoff",
        "--http1.1",
        "--proto",
        "=http,https",
        "--noproxy",
        "*",
        "--connect-timeout",
        "5",
        "--max-time",
        "20",
        "--include",
        "--config",
        "-",
    ])
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::null())
    .spawn()
    .map_err(|_| "Cannot start curl.")?;
    let mut stdin = child.stdin.take().ok_or("HTTP input unavailable.")?;
    let stdout = child.stdout.take().ok_or("HTTP output unavailable.")?;
    let writer = thread::spawn(move || stdin.write_all(input.as_bytes()));
    let reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout.take(MAX as u64).read_to_end(&mut bytes)?;
        Ok::<_, std::io::Error>(bytes)
    });
    let status = loop {
        if cancel.load(Ordering::Acquire) || start.elapsed() > Duration::from_secs(21) {
            break None;
        }
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if !reader.is_finished() => thread::sleep(Duration::from_millis(15)),
            Ok(None) => {
                thread::sleep(Duration::from_millis(10));
                break child.try_wait().ok().flatten();
            }
            Err(_) => break None,
        }
    };
    if status.is_none() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let written = matches!(writer.join(), Ok(Ok(())));
    let output = reader
        .join()
        .map_err(|_| "HTTP reader stopped.")?
        .map_err(|_| "Response unavailable.")?;
    if cancel.load(Ordering::Acquire) {
        return Err(CANCELLED.into());
    }
    if !written {
        return Err("Unable to prepare HTTP request.".into());
    }
    if output.len() < MAX {
        match status.and_then(|s| s.code()) {
            Some(0) => {}
            Some(28) | None => {
                return Err("Request timed out. Check the service before retrying.".into())
            }
            Some(35 | 51 | 58 | 60 | 77 | 90) => {
                return Err("TLS verification failed. Check the certificate and hostname.".into())
            }
            _ => return Err("HTTP request failed. Check the address and service.".into()),
        }
    }
    parse(req.url, &output, start.elapsed().as_millis())
}

fn parse(url: String, bytes: &[u8], ms: u128) -> Result<Response> {
    let mut offset = 0;
    loop {
        let mut fields = [httparse::EMPTY_HEADER; 128];
        let mut response = httparse::Response::new(&mut fields);
        let n = response
            .parse(&bytes[offset..])
            .map_err(|_| "Invalid HTTP response headers.")?;
        let httparse::Status::Complete(n) = n else {
            return Err("Incomplete HTTP response.".into());
        };
        offset += n;
        if offset > HEADER_LIMIT {
            return Err("Response headers exceed 64 KiB.".into());
        }
        let status = response.code.ok_or("Missing response status.")?;
        if status < 200 && status != 101 {
            continue;
        }
        let headers = response
            .headers
            .iter()
            .map(|h| {
                let key = h.name.to_ascii_lowercase();
                let value = if ["cookie", "authorization", "api-key", "secret", "token"]
                    .iter()
                    .any(|s| key.contains(s))
                {
                    "[redacted]".into()
                } else {
                    String::from_utf8_lossy(h.value).into_owned()
                };
                (h.name.to_owned(), value)
            })
            .collect();
        let raw = &bytes[offset..];
        let truncated = raw.len() > LIMIT;
        let part = &raw[..raw.len().min(LIMIT)];
        let text = match std::str::from_utf8(part) {
            Ok(s) => Some(s),
            Err(e) if truncated && e.error_len().is_none() => {
                std::str::from_utf8(&part[..e.valid_up_to()]).ok()
            }
            _ => None,
        }
        .filter(|s| !s.contains('\0'));
        return Ok(Response {
            url,
            status,
            ms,
            headers,
            body: text.unwrap_or_default().into(),
            bytes: text.map_or(0, str::len),
            binary: text.is_none(),
            truncated,
        });
    }
}
