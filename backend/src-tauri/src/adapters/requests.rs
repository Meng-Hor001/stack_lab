use crate::domain::{
    requests::{Request, Response, Timing, HEADER_LIMIT, LIMIT},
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
/// Common types curl does not know. It sends the others as plain binary data.
fn content_type(path: &str) -> Option<&'static str> {
    let ending = path.rsplit_once('.')?.1.to_ascii_lowercase();
    Some(match ending.as_str() {
        "csv" => "text/csv",
        "md" => "text/markdown",
        "json" => "application/json",
        "yaml" | "yml" => "application/yaml",
        "zip" => "application/zip",
        "gz" => "application/gzip",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        _ => return None,
    })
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
    for (name, value) in req.form.iter().flatten() {
        option(&mut config, "form-string", &format!("{name}={value}"));
    }
    for (name, path) in &req.files {
        let path = path.to_string_lossy();
        // The location is quoted once for curl's form option, and again for its configuration.
        let quoted = path.replace('\\', "\\\\").replace('"', "\\\"");
        let kind = content_type(&path).map_or(String::new(), |kind| format!(";type={kind}"));
        option(&mut config, "form", &format!("{name}=@\"{quoted}\"{kind}"));
    }
    config
}
const MAX: usize = HEADER_LIMIT + LIMIT + 1;
fn utc_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn send(req: Request, cancel: &AtomicBool) -> Result<Response> {
    send_within(req, cancel, 30)
}
pub fn send_within(req: Request, cancel: &AtomicBool, seconds: u64) -> Result<Response> {
    let input = configuration(&req);
    let utc_start = utc_ms();
    let start = Instant::now();
    if cancel.load(Ordering::Acquire) {
        return Err(CANCELLED.into());
    }
    #[cfg(windows)]
    let mut curl = {
        use std::os::windows::process::CommandExt;
        let root = std::env::var_os("SystemRoot")
            .map(std::path::PathBuf::from)
            .filter(|path| path.is_absolute())
            .ok_or("Windows system directory unavailable.")?;
        // Winsock needs SystemRoot even when curl runs without user settings.
        let mut command = Command::new(root.join("System32").join("curl.exe"));
        command
            .env_clear()
            .env("SystemRoot", root)
            .creation_flags(0x08000000);
        command
    };
    #[cfg(not(windows))]
    let mut curl = {
        let mut command = Command::new("/usr/bin/curl");
        command.env_clear();
        command
    };
    let mut child = curl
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
            &seconds.to_string(),
            "--include",
            "--write-out",
            // stderr carries only these numbers, so the response stays untouched.
            "%{stderr}%{time_namelookup} %{time_connect} %{time_appconnect} %{time_starttransfer} %{time_total}",
            "--config",
            "-",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "Cannot start curl.")?;
    let mut stdin = child.stdin.take().ok_or("HTTP input unavailable.")?;
    let stdout = child.stdout.take().ok_or("HTTP output unavailable.")?;
    let stderr = child.stderr.take().ok_or("HTTP output unavailable.")?;
    let timer = thread::spawn(move || {
        let mut text = String::new();
        let _ = stderr.take(1024).read_to_string(&mut text);
        text
    });
    let writer = thread::spawn(move || stdin.write_all(input.as_bytes()));
    let overflow = std::sync::Arc::new(AtomicBool::new(false));
    let signal = overflow.clone();
    let reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout.take(MAX as u64).read_to_end(&mut bytes)?;
        signal.store(bytes.len() == MAX, Ordering::Release);
        Ok::<_, std::io::Error>(bytes)
    });
    let status = loop {
        if cancel.load(Ordering::Acquire) || start.elapsed() > Duration::from_secs(seconds + 1) {
            break None;
        }
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if overflow.load(Ordering::Acquire) => break None,
            Ok(None) => thread::sleep(Duration::from_millis(15)),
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
            Some(26) => {
                return Err("A file could not be read. Choose it again.".into())
            }
            Some(6) => {
                return Err("Cannot find this host. Container names work only inside Docker. Use localhost and the published port.".into())
            }
            Some(7) => {
                return Err("Cannot connect. Check that the service is running and its port is published.".into())
            }
            Some(1 | 52 | 56) => {
                return Err("The server did not send a complete HTTP response. Check that this port serves HTTP. Kafka brokers do not.".into())
            }
            _ => return Err("HTTP request failed. Check the address and service.".into()),
        }
    }
    let mut response = parse(req.url, &output, start.elapsed().as_millis())?;
    response.start = utc_start;
    response.end = utc_ms();
    response.timing = timer.join().ok().and_then(|text| Timing::read(&text));
    mask_echoes(&mut response, &req.sensitive);
    Ok(response)
}

const HOPS: usize = 10;
/// Sends a request and opens the addresses it is redirected to. `allowed` sees each new address.
pub fn follow(
    mut req: Request,
    cancel: &AtomicBool,
    seconds: u64,
    allowed: impl Fn(&str) -> bool,
) -> Result<Response> {
    let started = Instant::now();
    let mut path: Vec<(u16, String)> = Vec::new();
    let mut first: Option<(String, u64)> = None;
    let mut timing: Option<Timing> = None;
    loop {
        let left = seconds.saturating_sub(started.elapsed().as_secs()).max(1);
        let next = req.redirects.then(|| req.clone());
        let mut response = send_within(req, cancel, left).map_err(|error| match path.last() {
            Some((_, url)) if error != CANCELLED => {
                format!("{error} The server redirected the request to {url}.")
            }
            _ => error,
        })?;
        let (url, start) = first.get_or_insert((response.url.clone(), response.start));
        timing = match (timing, response.timing) {
            (Some(a), Some(b)) if !path.is_empty() => Some(a.add(b)),
            (None, b) if path.is_empty() => b,
            _ => None,
        };
        let target = next.and_then(|from| {
            let (_, location) = response
                .headers
                .iter()
                .find(|(name, _)| name.eq_ignore_ascii_case("location"))?;
            from.redirected(response.status, location)
        });
        match target.filter(|target| allowed(&target.url)) {
            Some(_) if path.len() == HOPS => {
                return Err("The server redirected the request more than 10 times.".into())
            }
            Some(target) => {
                path.push((response.status, target.url.clone()));
                req = target;
            }
            None => {
                response.url = url.clone();
                response.start = *start;
                if !path.is_empty() {
                    response.ms = started.elapsed().as_millis();
                }
                response.timing = timing;
                response.redirects = path;
                return Ok(response);
            }
        }
    }
}

fn mask_echoes(response: &mut Response, secrets: &[String]) {
    for secret in secrets.iter().filter(|s| !s.is_empty()) {
        if response.body.contains(secret) {
            response.body = "[response contains session credentials]".into();
            response.bytes = response.body.len();
        }
        if response.url.contains(secret) {
            response.url = "[redacted]".into();
        }
        for (name, value) in &mut response.headers {
            if name.contains(secret) {
                *name = "[redacted]".into();
            }
            if value.contains(secret) {
                *value = "[redacted]".into();
            }
        }
    }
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
                let value = if [
                    "cookie",
                    "authorization",
                    "api-key",
                    "api_key",
                    "apikey",
                    "secret",
                    "token",
                    "password",
                    "session",
                ]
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
            start: 0,
            end: 0,
            url,
            status,
            ms,
            headers,
            body: text.unwrap_or_default().into(),
            bytes: text.map_or(0, str::len),
            binary: text.is_none(),
            truncated,
            timing: None,
            redirects: vec![],
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Answers each connection with the next reply and returns what it was sent.
    fn serve(replies: Vec<String>) -> (u16, thread::JoinHandle<Vec<String>>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen = thread::spawn(move || {
            replies
                .into_iter()
                .map(|reply| {
                    let (mut stream, _) = listener.accept().unwrap();
                    let mut text = Vec::new();
                    let mut buf = [0; 4096];
                    loop {
                        let n = stream.read(&mut buf).unwrap();
                        text.extend(&buf[..n]);
                        let sent = String::from_utf8_lossy(&text).into_owned();
                        let body = sent.split_once("\r\n\r\n").map(|(_, body)| body.len());
                        if n == 0
                            || body.is_some_and(|n| n >= 4 || !sent.contains("Content-Length"))
                        {
                            stream.write_all(reply.as_bytes()).unwrap();
                            return sent;
                        }
                    }
                })
                .collect()
        });
        (port, seen)
    }
    fn moved(status: u16, to: &str) -> String {
        format!("HTTP/1.1 {status} Moved\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
    }
    const DONE: &str = "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\ndone";
    fn post(port: u16) -> Request {
        Request {
            redirects: true,
            form: None,
            files: vec![],
            url: format!("http://127.0.0.1:{port}/start"),
            method: "POST".into(),
            headers: vec![("Authorization".into(), "Bearer dummy-token".into())],
            body: Some("data".into()),
            approval: None,
            sensitive: vec!["dummy-token".into()],
        }
    }
    #[test]
    #[ignore = "requires permission to bind disposable loopback sockets"]
    fn loopback_upload() {
        let dir = tempfile::tempdir().unwrap();
        // Characters that could end an option early. Windows forbids some of them in names.
        let name = if cfg!(windows) {
            "a, b;type=x.csv"
        } else {
            "a\", b;type=x \\n.csv"
        };
        let file = dir.path().join(name);
        let data = "x".repeat(300_000) + "END-OF-FILE";
        std::fs::write(&file, &data).unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let (mut seen, mut buf) = (Vec::new(), [0; 65536]);
            while !seen.ends_with(b"--\r\n") {
                let n = stream.read(&mut buf).unwrap();
                assert!(n > 0);
                seen.extend(&buf[..n]);
            }
            stream.write_all(DONE.as_bytes()).unwrap();
            String::from_utf8(seen).unwrap()
        });
        let mut request = post(port);
        request.body = None;
        request.form = Some(vec![("note".into(), "@/etc/passwd;type=x\n\"hi\"".into())]);
        request.files = vec![("report".into(), file)];
        let reply = follow(request, &AtomicBool::new(false), 20, |_| true).unwrap();
        assert_eq!(reply.body, "done");
        let seen = server.join().unwrap();
        assert!(seen.starts_with("POST /start") && seen.contains("multipart/form-data; boundary="));
        assert!(
            seen.contains("\r\n\r\n@/etc/passwd;type=x\n\"hi\"\r\n"),
            "text is sent as it is"
        );
        assert!(
            seen.contains("name=\"report\"; filename=\"a")
                && seen.contains("Content-Type: text/csv")
        );
        assert!(seen.contains(&data) && !seen.contains("root:"));
        let mut gone = post(port);
        gone.body = None;
        gone.form = Some(vec![]);
        gone.files = vec![("report".into(), dir.path().join("missing"))];
        assert!(send(gone, &AtomicBool::new(false)).is_err());
    }
    #[test]
    #[ignore = "requires permission to bind disposable loopback sockets"]
    fn loopback_redirects() {
        let quiet = AtomicBool::new(false);
        let (other, other_saw) = serve(vec![DONE.into()]);
        let (port, saw) = serve(vec![
            moved(307, "/again"),
            moved(302, &format!("http://127.0.0.1:{other}/end")),
        ]);
        let reply = follow(post(port), &quiet, 20, |_| true).unwrap();
        assert_eq!((reply.status, reply.body.as_str()), (200, "done"));
        assert_eq!(reply.url, format!("http://127.0.0.1:{port}/start"));
        assert_eq!(
            reply.redirects,
            [
                (307, format!("http://127.0.0.1:{port}/again")),
                (302, format!("http://127.0.0.1:{other}/end"))
            ]
        );
        assert!(reply.timing.is_some());
        let saw = saw.join().unwrap();
        assert!(
            saw[1].starts_with("POST /again")
                && saw[1].contains("dummy-token")
                && saw[1].ends_with("data")
        );
        let end = &other_saw.join().unwrap()[0];
        assert!(
            end.starts_with("GET /end") && !end.contains("dummy-token") && !end.contains("data"),
            "{end}"
        );

        // Not asked to follow, or not allowed to.
        for (redirects, allowed) in [(false, true), (true, false)] {
            let (port, _) = serve(vec![moved(302, "/again")]);
            let mut request = post(port);
            request.redirects = redirects;
            let reply = follow(request, &quiet, 20, |_| allowed).unwrap();
            assert_eq!((reply.status, reply.redirects.len()), (302, 0));
        }
        let (port, _) = serve((0..11).map(|_| moved(302, "/loop")).collect());
        assert!(follow(post(port), &quiet, 20, |_| true)
            .err()
            .unwrap()
            .contains("more than 10 times"));
        let (port, _) = serve(vec![moved(302, "http://127.0.0.1:1/")]);
        let error = follow(post(port), &quiet, 20, |_| true).err().unwrap();
        assert!(
            error.starts_with("Cannot connect.") && error.contains("127.0.0.1:1"),
            "{error}"
        );
    }
    #[test]
    fn response_does_not_echo_session_auth() {
        let mut response = parse(
            "http://localhost/?test=fixture-key".into(),
            b"HTTP/1.1 200 OK\r\nCustom: fixture-key\r\n\r\nfixture-key",
            1,
        )
        .unwrap();
        mask_echoes(&mut response, &["fixture-key".into()]);
        assert!(!serde_json::to_string(&response)
            .unwrap()
            .contains("fixture-key"));
    }
    #[test]
    fn configuration_quotes_multiline_text() {
        let mut cfg = String::new();
        option(&mut cfg, "data-raw", "@example\"\nurl = \"other\\path");
        assert_eq!(cfg.lines().count(), 1);
        assert_eq!(
            cfg,
            "data-raw = \"@example\\\"\\nurl = \\\"other\\\\path\"\n"
        );
    }
    #[test]
    fn response_preserves_http_errors_and_masks_cookies() {
        let response=parse("http://localhost/".into(),b"HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 404 Not Found\r\nSet-Cookie: dummy\r\n\r\nmissing",2).unwrap();
        assert_eq!(response.status, 404);
        assert_eq!(response.body, "missing");
        assert_eq!(response.headers[0].1, "[redacted]");
    }
    #[test]
    fn bounded_response_with_split_character_and_binary() {
        let mut raw = b"HTTP/1.1 200 OK\r\n\r\n".to_vec();
        raw.extend(vec![b'a'; LIMIT - 1]);
        raw.extend("界".as_bytes());
        let response = parse("test".into(), &raw, 1).unwrap();
        assert!(response.truncated);
        assert_eq!(response.bytes, LIMIT - 1);
        let binary = parse("test".into(), b"HTTP/1.1 200 OK\r\n\r\n\xff\x00", 1).unwrap();
        assert!(binary.binary);
        assert_eq!(binary.bytes, 0);
    }
    #[test]
    #[ignore = "requires permission to bind a disposable loopback socket"]
    fn loopback_json_post() {
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/echo?t=1&t=2", listener.local_addr().unwrap());
        let fixture = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut data = Vec::new();
            let mut buf = [0; 2048];
            while !data.ends_with(b"{\"ok\":true}") {
                let count = stream.read(&mut buf).unwrap();
                assert!(count > 0);
                data.extend_from_slice(&buf[..count]);
            }
            stream
                .write_all(
                    b"HTTP/1.1 404 Not Found\r\nContent-Length: 4\r\nConnection: close\r\n\r\ntest",
                )
                .unwrap();
            String::from_utf8(data).unwrap()
        });
        let req = Request {
            redirects: false,
            form: None,
            files: vec![],
            url,
            method: "POST".into(),
            headers: vec![("Content-Type".into(), "application/json".into())],
            body: Some("{\"ok\":true}".into()),
            approval: None,
            sensitive: vec![],
        };
        let result = send(req, &AtomicBool::new(false)).unwrap();
        assert_eq!(result.status, 404);
        assert_eq!(result.body, "test");
        let timing = result.timing.expect("curl reports timing");
        assert!(timing.tls.is_none() && timing.connect + timing.wait > 0.0);
        let wire = fixture.join().unwrap();
        assert!(wire.starts_with("POST /echo?t=1&t=2 HTTP/1.1"));
        assert!(wire.contains("Content-Type: application/json"));
    }
}

#[cfg(test)]
mod transport_tests {
    use super::*;
    use std::{net::TcpListener, sync::Arc};

    fn post(listener: &TcpListener) -> Request {
        Request {
            redirects: false,
            form: None,
            files: vec![],
            method: "POST".into(),
            url: format!("http://{}/orders", listener.local_addr().unwrap()),
            headers: vec![("Authorization".into(), "Bearer synthetic".into())],
            body: Some("id=1".into()),
            approval: None,
            sensitive: vec!["synthetic".into()],
        }
    }

    fn receive(listener: &TcpListener) -> std::net::TcpStream {
        listener.set_nonblocking(true).unwrap();
        let start = Instant::now();
        let mut stream = loop {
            match listener.accept() {
                Ok((stream, _)) => break stream,
                Err(e)
                    if e.kind() == std::io::ErrorKind::WouldBlock
                        && start.elapsed() < Duration::from_secs(5) =>
                {
                    thread::sleep(Duration::from_millis(10))
                }
                Err(e) => panic!("fixture did not receive a request: {e}"),
            }
        };
        stream.set_nonblocking(false).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let mut wire = Vec::new();
        let mut buf = [0; 512];
        while !wire.ends_with(b"\r\n\r\nid=1") {
            let count = stream.read(&mut buf).unwrap();
            assert!(count > 0 && wire.len() < 4096);
            wire.extend_from_slice(&buf[..count]);
        }
        assert!(wire.starts_with(b"POST /orders HTTP/1.1"));
        assert!(String::from_utf8(wire)
            .unwrap()
            .contains("Bearer synthetic"));
        stream
    }

    fn assert_no_connection(listener: &TcpListener) {
        listener.set_nonblocking(true).unwrap();
        assert_eq!(
            listener.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
    }

    #[test]
    #[ignore = "requires loopback sockets and curl"]
    fn cross_origin_redirect_does_not_replay_credentials() {
        let first = TcpListener::bind("127.0.0.1:0").unwrap();
        let second = TcpListener::bind("127.0.0.1:0").unwrap();
        let destination = second.local_addr().unwrap();
        let request = post(&first);
        let fixture = thread::spawn(move || {
            let mut stream = receive(&first);
            write!(stream,"HTTP/1.1 307 Temporary Redirect\r\nLocation: http://{destination}/other\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
        });
        let reply = send(request, &AtomicBool::new(false)).unwrap();
        fixture.join().unwrap();
        assert_eq!(reply.status, 307);
        assert_no_connection(&second);
    }

    #[test]
    #[ignore = "requires loopback sockets and curl"]
    fn cancel_after_server_received_write_does_not_retry() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let request = post(&listener);
        let cancel = Arc::new(AtomicBool::new(false));
        let signal = cancel.clone();
        let client = thread::spawn(move || send(request, &signal));
        let mut stream = receive(&listener);
        cancel.store(true, Ordering::Release);
        assert_eq!(client.join().unwrap().err().as_deref(), Some(CANCELLED));
        // Windows may report a reset instead of EOF when curl is terminated.
        match stream.read(&mut [0]) {
            Ok(0) => {}
            Err(e) if e.kind() == std::io::ErrorKind::ConnectionReset => {}
            other => panic!("expected the cancelled socket to close, got {other:?}"),
        }
        assert_no_connection(&listener);
    }
}

#[test]
#[ignore = "requires scripts/check-invalid-tls.py"]
fn invalid_tls_is_not_replayed() {
    let port = std::env::var("STACKLAB_TLS_FIXTURE")
        .unwrap()
        .parse::<u16>()
        .unwrap();
    let request = Request {
        redirects: false,
        form: None,
        files: vec![],
        method: "GET".into(),
        url: format!("https://127.0.0.1:{port}/"),
        headers: vec![],
        body: None,
        approval: None,
        sensitive: vec![],
    };
    assert!(send(request, &AtomicBool::new(false))
        .err()
        .is_some_and(|e| e.starts_with("TLS verification failed")));
}
