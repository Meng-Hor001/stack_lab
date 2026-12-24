// Each opt-in route has an independent Caddy child. Every proxied request must pass a live identity check.
use crate::domain::{requests::Link, Result, BUSY};
use std::{
    io::{Read, Write},
    net::TcpListener,
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Route {
    pub link: Link,
    pub label: String,
    pub port: u16,
}
impl Route {
    pub fn address(&self) -> Result<(String, String)> {
        let name = &self.label;
        if !(1..=63).contains(&name.len())
            || name.starts_with('-')
            || name.ends_with('-')
            || !name
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
            || !matches!(self.port, 8443..=8450 | 443)
            || !self.link.port.local_tcp()
            || self.link.port.host == self.port.to_string()
        {
            return Err("Choose a lowercase DNS label and a separate HTTPS port.".into());
        }
        Ok((
            format!("{name}.stacklab.localhost"),
            format!("http://127.0.0.1:{}", self.link.port.host),
        ))
    }
}
fn config(host: &str, port: u16, upstream: &str, guard: u16, challenge: &str) -> String {
    format!(
        r#"{{
    admin off
    persist_config off
    skip_install_trust
    auto_https disable_redirects
    storage file_system ./data
    servers {{
        strict_sni_host on
        protocols h1 h2
    }}
}}
https://{host}:{port} {{
    bind 127.0.0.1
    tls internal
    route {{
        respond /.stacklab-ready-{challenge} "{challenge}" 200
        forward_auth 127.0.0.1:{guard} {{
            uri /check
            header_up -Authorization
            header_up -Cookie
        }}
        reverse_proxy {upstream}
    }}
}}
"#
    )
}

// Test SNI, hostname and the local CA without sending a request to the workload.
fn tls_ready(dir: &Path, host: &str, port: u16, challenge: &str) -> Result<bool> {
    let root = dir.join("data/pki/authorities/local/root.crt");
    if !root.is_file() {
        return Ok(false);
    }
    let mut curl = Command::new(if cfg!(windows) {
        "curl.exe"
    } else {
        "/usr/bin/curl"
    });
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        curl.creation_flags(0x08000000);
    }
    curl.args([
        "-q",
        "--silent",
        "--fail",
        "--noproxy",
        "*",
        "--proto",
        "=https",
        "--max-time",
        "2",
        "--max-filesize",
        "128",
        "--resolve",
        &format!("{host}:{port}:127.0.0.1"),
    ]);
    if cfg!(windows) {
        curl.arg("--ssl-no-revoke");
    }
    let result = curl
        .arg("--cacert")
        .arg(root)
        .arg(format!("https://{host}:{port}/.stacklab-ready-{challenge}"))
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|_| "Install curl to verify local HTTPS.")?;
    Ok(result.status.success() && result.stdout == challenge.as_bytes())
}

struct Active {
    child: Child,
    url: String,
    container: String,
    stop: Arc<AtomicBool>,
}
impl Drop for Active {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
#[derive(Default, Clone)]
pub struct Proxy(Arc<Mutex<Vec<Active>>>);
impl Proxy {
    pub fn stop(&self) {
        if let Ok(mut state) = self.0.lock() {
            state.clear();
        }
    }
    pub fn status(&self) -> Result<Vec<String>> {
        let mut state = self.0.lock().map_err(|_| BUSY)?;
        state.retain_mut(|r| matches!(r.child.try_wait(), Ok(None)));
        Ok(state.iter().map(|r| r.url.clone()).collect())
    }

    /// Addresses that lead to one container.
    pub fn for_container(&self, id: &str) -> Result<Vec<String>> {
        let mut state = self.0.lock().map_err(|_| BUSY)?;
        state.retain_mut(|r| matches!(r.child.try_wait(), Ok(None)));
        Ok(state
            .iter()
            .filter(|r| r.container == id)
            .map(|r| r.url.clone())
            .collect())
    }

    pub fn remove(&self, url: &str) -> Result<()> {
        self.0.lock().map_err(|_| BUSY)?.retain(|r| r.url != url);
        Ok(())
    }
    pub fn start(
        &self,
        dir: &Path,
        route: Route,
        check: impl Fn() -> Result<()> + Send + 'static,
    ) -> Result<String> {
        let (host, upstream) = route.address()?;
        let mut state = self.0.try_lock().map_err(|_| BUSY)?;
        state.retain_mut(|r| matches!(r.child.try_wait(), Ok(None)));
        if state.iter().any(|r| {
            r.url.ends_with(&format!(":{}", route.port))
                || r.url.starts_with(&format!("https://{host}:"))
        }) {
            return Err("Choose a different HTTPS port and hostname for each route.".into());
        }
        if !host.ends_with(".localhost") {
            return Err("Local HTTPS hostnames must use the reserved .localhost domain.".into());
        }
        let listener =
            TcpListener::bind(("127.0.0.1", 0)).map_err(|_| "Cannot bind the route validator.")?;
        listener
            .set_nonblocking(true)
            .map_err(|_| "Cannot start the route validator.")?;
        let guard = listener.local_addr().map_err(|_| BUSY)?.port();
        let probe = TcpListener::bind(("127.0.0.1", route.port))
            .map_err(|_| "HTTPS port unavailable. Check permissions or use 8443.")?;
        let mut builder = std::fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder
            .create(dir)
            .map_err(|_| "Cannot prepare private Caddy storage.")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if !dir
                .symlink_metadata()
                .is_ok_and(|m| m.is_dir() && m.permissions().mode() & 0o077 == 0)
            {
                return Err("Caddy storage must be private to this user.".into());
            }
        }
        let programs = if cfg!(windows) {
            &[
                "C:\\Program Files\\Caddy\\caddy.exe",
                "C:\\ProgramData\\chocolatey\\lib\\caddy\\tools\\caddy.exe",
            ][..]
        } else {
            &[
                "/usr/bin/caddy",
                "/opt/homebrew/bin/caddy",
                "/usr/local/bin/caddy",
            ][..]
        };
        let program = programs
            .iter()
            .find(|p| Path::new(p).is_file())
            .copied()
            .or_else(|| {
                let command = if cfg!(windows) { "caddy.exe" } else { "caddy" };
                super::quiet(&mut Command::new(command))
                    .arg("version")
                    .output()
                    .ok()
                    .filter(|output| output.status.success())
                    .map(|_| command)
            })
            .ok_or("Caddy 2 is required for local HTTPS. Direct ports are still available.")?;
        check()?;
        let url = format!("https://{host}:{}", route.port);
        let stop = Arc::new(AtomicBool::new(false));
        drop(probe);
        let stderr = if std::env::var_os("STACKLAB_CADDY_TEST_LOGS").is_some() {
            Stdio::inherit()
        } else {
            Stdio::null()
        };
        let child = super::quiet(&mut Command::new(program))
            .args(["run", "--config", "-", "--adapter", "caddyfile"])
            .current_dir(dir)
            .env_remove("HTTP_PROXY")
            .env_remove("HTTPS_PROXY")
            .env_remove("ALL_PROXY")
            .env("NO_PROXY", "*")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(stderr)
            .spawn()
            .map_err(|_| "Cannot start Caddy.")?;
        let challenge = uuid::Uuid::new_v4().simple().to_string();
        let mut active = Active {
            child,
            url: url.clone(),
            container: route.link.container.clone(),
            stop: stop.clone(),
        };
        active
            .child
            .stdin
            .take()
            .ok_or(BUSY)?
            .write_all(config(&host, route.port, &upstream, guard, &challenge).as_bytes())
            .map_err(|_| "Caddy rejected the route.")?;
        let start = Instant::now();
        loop {
            if !matches!(active.child.try_wait(), Ok(None))
                || start.elapsed() > Duration::from_secs(12)
            {
                return Err(
                    "Local HTTPS verification failed. Check Caddy, the port and local certificate storage.".into(),
                );
            }
            if tls_ready(dir, &host, route.port, &challenge)? {
                check()?;
                break;
            }
            thread::sleep(Duration::from_millis(200));
        }
        state.push(active);
        let slot = self.clone();
        thread::spawn(move || {
            let mut last = Instant::now();
            while !stop.load(Ordering::Acquire) {
                if last.elapsed() > Duration::from_secs(3) {
                    if let Err(err) = check() {
                        if err != BUSY {
                            break;
                        }
                    }
                    last = Instant::now();
                    if slot.status().is_err() || stop.load(Ordering::Acquire) {
                        break;
                    }
                }
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        if stream
                            .set_read_timeout(Some(Duration::from_secs(1)))
                            .is_err()
                        {
                            continue;
                        }
                        let mut data = [0; 16384];
                        let mut n = 0;
                        while n < data.len() && !data[..n].windows(4).any(|s| s == b"\r\n\r\n") {
                            match stream.read(&mut data[n..]) {
                                Ok(len) if len > 0 => n += len,
                                _ => break,
                            }
                        }
                        let ok = data[..n].starts_with(b"GET /check HTTP/1.")
                            && data[..n].ends_with(b"\r\n\r\n")
                            && check().is_ok()
                            && !stop.load(Ordering::Acquire);
                        let status = if ok {
                            "204 No Content"
                        } else {
                            "403 Forbidden"
                        };
                        let _ = write!(
                            stream,
                            "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
                        );
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(30))
                    }
                    Err(_) => break,
                }
            }
            if let Ok(mut active) = slot.0.lock() {
                active.retain(|r| !Arc::ptr_eq(&r.stop, &stop));
            }
        });
        Ok(url)
    }
}

#[test]
fn only_local_routes() {
    let mut route:Route=serde_json::from_value(serde_json::json!({"label":"orders","port":8443,"link":{"engine":"local","server":"test","generation":"test","container":"test","port":{"ip":"127.0.0.1","host":"18080","target":"8000/tcp"}}})).unwrap();
    let (host, upstream) = route.address().unwrap();
    let file = config(&host, 8443, &upstream, 12345, "probe");
    for required in [
        "respond /.stacklab-ready-probe \"probe\" 200",
        "admin off",
        "bind 127.0.0.1",
        "skip_install_trust",
        "strict_sni_host on",
        "forward_auth 127.0.0.1:12345",
        "reverse_proxy http://127.0.0.1:18080",
    ] {
        assert!(file.contains(required));
    }
    for invalid in ["", "UPPER", "x.y", "-a", "foo\n}", "x/", "test:44"] {
        route.label = invalid.into();
        assert!(route.address().is_err());
    }
}

#[test]
#[ignore = "requires Caddy 2 and curl; starts a temporary loopback proxy"]
fn live_route_trust_conflict_and_cleanup() -> Result<()> {
    use std::sync::atomic::AtomicBool;

    let hostname = format!("sl{}", uuid::Uuid::new_v4().simple());
    let mut route: Route = serde_json::from_value(serde_json::json!({
        "label": hostname,
        "port": 8443,
        "link": {"engine":"local","server":"test","generation":"test","container":"test",
            "port":{"ip":"127.0.0.1","host":"18080","target":"8000/tcp"}}
    }))
    .map_err(|error| error.to_string())?;
    let dir = std::env::temp_dir().join(format!("stacklab-https-{}", uuid::Uuid::new_v4()));
    let proxy = Proxy::default();
    let (test_port, occupied) = [8443, 443]
        .into_iter()
        .find_map(|port| {
            TcpListener::bind(("127.0.0.1", port))
                .ok()
                .map(|listener| (port, listener))
        })
        .ok_or("Ports 8443 and 443 must be available for the HTTPS integration check.")?;
    route.port = test_port;
    let conflict = proxy.start(&dir, route, || Ok(())).unwrap_err();
    assert!(conflict.to_string().contains("HTTPS port unavailable"));
    drop(occupied);

    let upstream = TcpListener::bind(("127.0.0.1", 0)).map_err(|_| "Cannot bind test upstream.")?;
    upstream
        .set_nonblocking(true)
        .map_err(|_| "Cannot start test upstream.")?;
    let upstream_port = upstream.local_addr().map_err(|_| BUSY)?.port();
    let upstream_stop = Arc::new(AtomicBool::new(false));
    let stop_server = upstream_stop.clone();
    let server = thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(60);
        while !stop_server.load(Ordering::Acquire) && Instant::now() < deadline {
            match upstream.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
                    let mut request = [0; 4096];
                    let _ = stream.read(&mut request);
                    let _ = stream.write_all(
                        b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
                    );
                }
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(20));
                }
                Err(_) => break,
            }
        }
    });

    let route: Route = serde_json::from_value(serde_json::json!({
        "label":hostname,"port":test_port,
        "link":{"engine":"local","server":"test","generation":"test","container":"test",
            "port":{"ip":"127.0.0.1","host":upstream_port.to_string(),"target":"8000/tcp"}}
    }))
    .map_err(|error| error.to_string())?;
    let allowed = Arc::new(AtomicBool::new(true));
    let check_allowed = allowed.clone();
    let (host, _) = route.address()?;
    let resolve = format!("{host}:{test_port}:127.0.0.1");
    let url = proxy.start(&dir, route, move || {
        if check_allowed.load(Ordering::Acquire) {
            Ok(())
        } else {
            Err("The test route is stale.".into())
        }
    })?;
    let ca = dir
        .join("data")
        .join("pki")
        .join("authorities")
        .join("local")
        .join("root.crt");
    let wait_start = Instant::now();
    while !ca.is_file() && wait_start.elapsed() < Duration::from_secs(5) {
        thread::sleep(Duration::from_millis(50));
    }
    if !ca.is_file() {
        proxy.stop();
        return Err("Caddy did not create its local root certificate.".into());
    }
    let untrusted = Command::new("curl")
        .args([
            "--silent",
            "--show-error",
            "--noproxy",
            "*",
            "--max-time",
            "5",
            "--resolve",
            &resolve,
            &url,
        ])
        .output()
        .map_err(|_| "curl is required for the HTTPS integration check.")?;
    assert!(
        !untrusted.status.success(),
        "The local CA must not be trusted automatically."
    );
    let mut trusted = Command::new("curl");
    trusted.args([
        "--silent",
        "--show-error",
        "--noproxy",
        "*",
        "--max-time",
        "5",
        "--resolve",
        &resolve,
    ]);
    if cfg!(windows) {
        // GitHub's Windows runner cannot reach the revocation endpoints for
        // this deliberately local CA, so keep chain validation but skip CRL.
        trusted.arg("--ssl-no-revoke");
    }
    let trusted = trusted
        .arg("--cacert")
        .arg(&ca)
        .arg(&url)
        .output()
        .map_err(|_| "curl is required for the HTTPS integration check.")?;
    if !trusted.status.success() || trusted.stdout != b"ok" {
        proxy.stop();
        return Err(format!(
            "The local hostname did not route over HTTPS with its explicit CA (status {}, stdout {:?}, stderr {}).",
            trusted.status,
            String::from_utf8_lossy(&trusted.stdout),
            String::from_utf8_lossy(&trusted.stderr)
        ));
    }

    allowed.store(false, Ordering::Release);
    let mut stale = Command::new("curl");
    stale.args([
        "--silent",
        "--fail",
        "--noproxy",
        "*",
        "--max-time",
        "5",
        "--resolve",
        &resolve,
    ]);
    if cfg!(windows) {
        stale.arg("--ssl-no-revoke");
    }
    let stale = stale
        .arg("--cacert")
        .arg(&ca)
        .arg(&url)
        .output()
        .map_err(|_| "curl is required for the HTTPS integration check.")?;
    assert!(
        !stale.status.success(),
        "A stale route must reject proxy requests."
    );
    let shutdown_start = Instant::now();
    while !proxy.status()?.is_empty() && shutdown_start.elapsed() < Duration::from_secs(5) {
        thread::sleep(Duration::from_millis(50));
    }
    assert!(proxy.status()?.is_empty(), "A stale route must shut down.");

    allowed.store(true, Ordering::Release);
    let restart_port = [8443, 443]
        .into_iter()
        .find_map(|port| {
            TcpListener::bind(("127.0.0.1", port)).ok().map(|listener| {
                drop(listener);
                port
            })
        })
        .ok_or("Caddy did not release a supported HTTPS port after route shutdown.")?;
    let route: Route = serde_json::from_value(serde_json::json!({
        "label":hostname,"port":restart_port,
        "link":{"engine":"local","server":"test","generation":"test","container":"test",
            "port":{"ip":"127.0.0.1","host":upstream_port.to_string(),"target":"8000/tcp"}}
    }))
    .map_err(|error| error.to_string())?;
    let first = proxy.start(&dir, route, || Ok(()))?;
    let second: Route = serde_json::from_value(serde_json::json!({
        "label":"another","port":8444,
        "link":{"engine":"local","server":"test","generation":"test","container":"test",
            "port":{"ip":"127.0.0.1","host":upstream_port.to_string(),"target":"8000/tcp"}}
    }))
    .map_err(|e| e.to_string())?;
    let other = proxy.start(&dir, second, || Ok(()))?;
    assert_eq!(proxy.status()?.len(), 2);
    proxy.remove(&other)?;
    assert_eq!(proxy.status()?, vec![first]);
    proxy.stop();
    assert!(proxy.status()?.is_empty());
    let address = std::net::SocketAddr::from(([127, 0, 0, 1], restart_port));
    let deadline = Instant::now() + Duration::from_secs(5);
    while std::net::TcpStream::connect_timeout(&address, Duration::from_millis(100)).is_ok()
        && Instant::now() < deadline
    {
        thread::sleep(Duration::from_millis(50));
    }
    assert!(
        std::net::TcpStream::connect_timeout(&address, Duration::from_millis(100)).is_err(),
        "Stopping must close the HTTPS listener."
    );
    upstream_stop.store(true, Ordering::Release);
    let _ = std::net::TcpStream::connect(("127.0.0.1", upstream_port));
    let _ = server.join();
    let _ = std::fs::remove_dir_all(dir);
    Ok(())
}

#[test]
#[ignore = "requires Caddy 2 CLI"]
fn caddy_adapter() {
    let mut cmd = if std::env::var_os("STACKLAB_CADDY_CONTAINER").is_some() {
        let mut c = Command::new("docker");
        c.args([
            "--host",
            "unix:///var/run/docker.sock",
            "run",
            "--rm",
            "-i",
            "--network",
            "none",
            "caddy:2-alpine",
            "caddy",
        ]);
        c
    } else {
        Command::new("caddy")
    };
    let mut c = cmd
        .args(["adapt", "--config", "-", "--adapter", "caddyfile"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    c.stdin
        .take()
        .unwrap()
        .write_all(
            config(
                "orders.stacklab.localhost",
                8443,
                "http://127.0.0.1:18080",
                18081,
                "probe",
            )
            .as_bytes(),
        )
        .unwrap();
    assert!(c.wait().unwrap().success());
}
