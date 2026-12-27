//! A small HTTP server on this computer that answers with replies the user wrote. It listens on
//! the loopback address only, so other computers cannot reach it.
use crate::domain::Result;
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    body::{Bytes, Incoming},
    header::{self, HeaderName, HeaderValue},
    service::service_fn,
    Method, Request, Response, StatusCode,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const HITS: usize = 100;
const BODY: usize = 1024 * 1024;
const METHODS: [&str; 8] = [
    "ANY", "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS",
];

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Route {
    method: String,
    /// Parts such as `:id` or `{id}` match any value. A last `*` matches the rest.
    path: String,
    status: u16,
    /// Content type of the body.
    content: String,
    headers: Vec<(String, String)>,
    body: String,
    delay: u64,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Setup {
    port: u16,
    /// The workspace that these routes belong to.
    owner: String,
    /// Lets web pages on other addresses read the replies.
    cors: bool,
    routes: Vec<Route>,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    /// Starts the server, or replaces the routes of the running one.
    Start {
        setup: Setup,
    },
    Stop,
    Status,
}

impl Route {
    fn check(&self) -> Result<()> {
        let name = format!("{} {}", self.method, self.path);
        if !METHODS.contains(&self.method.as_str())
            || !self.path.starts_with('/')
            || self.path.len() > 2048
            || self
                .path
                .chars()
                .any(|c| c.is_control() || c.is_whitespace() || matches!(c, '?' | '#'))
        {
            return Err(format!(
                "Enter a path such as /orders/:id for {}.",
                if self.path.is_empty() {
                    "the new route"
                } else {
                    &name
                }
            ));
        }
        if !(200..=599).contains(&self.status) {
            return Err(format!("Use a status from 200 to 599 for {name}."));
        }
        if self.body.len() > BODY || self.delay > 60_000 || self.headers.len() > 50 {
            return Err(format!(
                "Use a body up to 1 MB and a delay up to 60 seconds for {name}."
            ));
        }
        let fine = HeaderValue::from_str(&self.content).is_ok()
            && self.headers.iter().all(|(key, value)| {
                HeaderName::from_bytes(key.as_bytes()).is_ok_and(|key| {
                    ![
                        header::CONTENT_LENGTH,
                        header::TRANSFER_ENCODING,
                        header::CONNECTION,
                    ]
                    .contains(&key)
                }) && HeaderValue::from_str(value).is_ok()
            });
        if !fine {
            return Err(format!("Check the header names and values of {name}."));
        }
        Ok(())
    }

    /// The values of the named parts and how many parts matched word by word.
    fn matches(&self, path: &str) -> Option<(usize, HashMap<String, String>)> {
        let split = |s: &'_ str| -> Vec<String> {
            s.trim_matches('/').split('/').map(String::from).collect()
        };
        let (wanted, given) = (split(&self.path), split(path));
        let mut values = HashMap::new();
        let mut exact = 0;
        for (n, part) in wanted.iter().enumerate() {
            if part == "*" && n + 1 == wanted.len() {
                return Some((exact, values));
            }
            let value = decode(given.get(n)?);
            let name = part
                .strip_prefix(':')
                .or_else(|| part.strip_prefix('{')?.strip_suffix('}'));
            match name {
                Some(name) if !value.is_empty() => {
                    values.insert(name.to_owned(), value);
                }
                None if decode(part) == value => exact += 1,
                _ => return None,
            }
        }
        (wanted.len() == given.len()).then_some((exact, values))
    }
}
impl Setup {
    pub fn check(&self) -> Result<()> {
        if self.port < 1024 {
            return Err("Use a port from 1024 to 65535.".into());
        }
        if self.owner.len() > 64 || self.routes.len() > 200 {
            return Err("Use up to 200 routes.".into());
        }
        if self.routes.is_empty() {
            return Err("Add a route first.".into());
        }
        self.routes.iter().try_for_each(Route::check)
    }

    /// The route with the most exact parts wins. The first one wins a tie.
    fn find(&self, method: &str, path: &str) -> Found<'_> {
        let mut best: Option<(usize, &Route, HashMap<String, String>)> = None;
        let mut allowed = Vec::new();
        for route in &self.routes {
            let Some((exact, values)) = route.matches(path) else {
                continue;
            };
            let fits = route.method == "ANY"
                || route.method == method
                || method == "HEAD" && route.method == "GET";
            if !fits {
                allowed.push(route.method.as_str());
            } else if best.as_ref().is_none_or(|(most, ..)| exact > *most) {
                best = Some((exact, route, values));
            }
        }
        match best {
            Some((_, route, values)) => Found::Route(route, values),
            None if allowed.is_empty() => Found::Nothing,
            None => Found::Other(allowed.join(", ")),
        }
    }
}
enum Found<'a> {
    Route(&'a Route, HashMap<String, String>),
    /// The path exists for these methods.
    Other(String),
    Nothing,
}

fn decode(part: &str) -> String {
    let bytes = part.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut n = 0;
    while n < bytes.len() {
        let hex = (bytes[n] == b'%')
            .then(|| part.get(n + 1..n + 3))
            .flatten()
            .filter(|h| h.bytes().all(|b| b.is_ascii_hexdigit()))
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(bytes[n]));
        n += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn now() -> Duration {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
}

/// Replaces `{{path.id}}`, `{{query.name}}`, `{{uuid}}` and `{{now}}`. Values from the request are
/// escaped for the content type, so they cannot break the JSON or add markup.
fn fill(
    body: &str,
    content: &str,
    path: &HashMap<String, String>,
    query: &HashMap<String, String>,
) -> String {
    let escape = |value: &str| {
        if content.contains("json") {
            let quoted = serde_json::Value::from(value).to_string();
            quoted[1..quoted.len() - 1].to_owned()
        } else if content.contains("html") || content.contains("xml") {
            value
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('"', "&quot;")
        } else {
            value.to_owned()
        }
    };
    let mut out = String::with_capacity(body.len());
    let mut rest = body;
    while let Some((before, after)) = rest.split_once("{{") {
        out.push_str(before);
        let Some((name, tail)) = after.split_once("}}") else {
            out.push_str("{{");
            rest = after;
            break;
        };
        let key = name.trim();
        let value = match key {
            "uuid" => Some(uuid::Uuid::new_v4().to_string()),
            "now" => Some(now().as_millis().to_string()),
            _ => key
                .strip_prefix("path.")
                .map(|k| escape(path.get(k).map_or("", String::as_str)))
                .or_else(|| {
                    key.strip_prefix("query.")
                        .map(|k| escape(query.get(k).map_or("", String::as_str)))
                }),
        };
        match value {
            Some(value) => {
                out.push_str(&value);
                rest = tail;
            }
            None => {
                out.push_str("{{");
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// One answered request. Queries, headers and bodies are not kept.
#[derive(Clone, Debug, Serialize)]
pub struct Hit {
    time: u64,
    method: String,
    path: String,
    status: u16,
    matched: bool,
}
#[derive(Debug, Default, Serialize)]
pub struct Status {
    port: Option<u16>,
    owner: String,
    total: u64,
    hits: Vec<Hit>,
}

#[derive(Default)]
struct Inner {
    setup: Option<Arc<Setup>>,
    task: Option<tauri::async_runtime::JoinHandle<()>>,
    hits: VecDeque<Hit>,
    total: u64,
}
#[derive(Clone, Default)]
pub struct Mock(Arc<Mutex<Inner>>);

type Reply = Response<Full<Bytes>>;

async fn answer(
    state: Mock,
    request: Request<Incoming>,
) -> std::result::Result<Reply, std::convert::Infallible> {
    let method = request.method().as_str().to_owned();
    let path = request.uri().path().to_owned();
    let query: HashMap<_, _> =
        url::form_urlencoded::parse(request.uri().query().unwrap_or_default().as_bytes())
            .into_owned()
            .collect();
    let asked = request
        .headers()
        .get(header::ACCESS_CONTROL_REQUEST_HEADERS)
        .cloned();
    let preflight = request.method() == Method::OPTIONS
        && request
            .headers()
            .contains_key(header::ACCESS_CONTROL_REQUEST_METHOD);
    // Clients expect the whole request to be read before the reply.
    let read = Limited::new(request.into_body(), 16 * BODY)
        .collect()
        .await
        .is_ok();
    let setup = state.0.lock().ok().and_then(|inner| inner.setup.clone());
    let mut reply = Response::new(Full::default());
    let mut matched = false;
    let mut problem = |status: StatusCode, message: String| {
        *reply.status_mut() = status;
        reply.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        *reply.body_mut() = Full::from(serde_json::json!({ "error": message }).to_string());
    };
    let cors = setup.as_ref().is_some_and(|s| s.cors);
    match setup.as_ref().map(|s| s.find(&method, &path)) {
        _ if !read => problem(
            StatusCode::PAYLOAD_TOO_LARGE,
            "The request is larger than 16 MB".into(),
        ),
        Some(Found::Route(route, values)) => {
            matched = true;
            if route.delay > 0 {
                tokio::time::sleep(Duration::from_millis(route.delay)).await;
            }
            *reply.status_mut() = StatusCode::from_u16(route.status).unwrap_or(StatusCode::OK);
            let headers = reply.headers_mut();
            if !route.content.is_empty() {
                if let Ok(value) = HeaderValue::from_str(&route.content) {
                    headers.insert(header::CONTENT_TYPE, value);
                }
            }
            for (key, value) in &route.headers {
                if let (Ok(key), Ok(value)) = (
                    HeaderName::from_bytes(key.as_bytes()),
                    HeaderValue::from_str(value),
                ) {
                    headers.append(key, value);
                }
            }
            if !matches!(route.status, 204 | 304) {
                *reply.body_mut() = Full::from(fill(&route.body, &route.content, &values, &query));
            }
        }
        _ if cors && preflight => *reply.status_mut() = StatusCode::NO_CONTENT,
        Some(Found::Other(allowed)) => {
            problem(
                StatusCode::METHOD_NOT_ALLOWED,
                format!("{path} has a mock route for {allowed}, not for {method}"),
            );
            if let Ok(value) = HeaderValue::from_str(&allowed) {
                reply.headers_mut().insert(header::ALLOW, value);
            }
        }
        _ => problem(
            StatusCode::NOT_FOUND,
            format!("No mock route matches {method} {path}"),
        ),
    }
    if cors {
        let headers = reply.headers_mut();
        let any = HeaderValue::from_static("*");
        headers
            .entry(header::ACCESS_CONTROL_ALLOW_ORIGIN)
            .or_insert(any.clone());
        if preflight {
            headers.insert(
                header::ACCESS_CONTROL_ALLOW_METHODS,
                HeaderValue::from_static("GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS"),
            );
            headers.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, asked.unwrap_or(any));
        }
    }
    if let Ok(mut inner) = state.0.lock() {
        inner.total += 1;
        inner.hits.push_front(Hit {
            time: now().as_millis() as u64,
            method: method.chars().take(16).collect(),
            path: path.chars().take(300).collect(),
            status: reply.status().as_u16(),
            matched,
        });
        inner.hits.truncate(HITS);
    }
    Ok(reply)
}

async fn serve(state: Mock, listener: tokio::net::TcpListener) {
    // Stopping the server drops this set, which also ends its open connections.
    let mut open = tokio::task::JoinSet::new();
    loop {
        while open.try_join_next().is_some() {}
        let Ok((stream, _)) = listener.accept().await else {
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        if open.len() >= 256 {
            continue;
        }
        let state = state.clone();
        open.spawn(async move {
            let _ = hyper::server::conn::http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(Duration::from_secs(60))
                .serve_connection(
                    TokioIo::new(stream),
                    service_fn(move |request| answer(state.clone(), request)),
                )
                .await;
        });
    }
}

impl Mock {
    pub async fn start(&self, setup: Setup) -> Result<()> {
        setup.check()?;
        const BROKEN: &str = "The mock server is unavailable. Restart StackLab.";
        let same = {
            let mut inner = self.0.lock().map_err(|_| BROKEN)?;
            let same =
                inner.task.is_some() && inner.setup.as_ref().is_some_and(|s| s.port == setup.port);
            if same {
                inner.setup = Some(Arc::new(setup.clone()));
            }
            same
        };
        if same {
            return Ok(());
        }
        // The old server keeps running when the new port is taken.
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", setup.port))
            .await
            .map_err(|_| format!("Port {} is in use. Choose another port.", setup.port))?;
        self.stop();
        let mut inner = self.0.lock().map_err(|_| BROKEN)?;
        inner.setup = Some(Arc::new(setup));
        inner.task = Some(tauri::async_runtime::spawn(serve(self.clone(), listener)));
        Ok(())
    }

    pub fn stop(&self) {
        if let Ok(mut inner) = self.0.lock() {
            if let Some(task) = inner.task.take() {
                task.abort();
            }
            *inner = Inner::default();
        }
    }

    pub fn status(&self) -> Status {
        self.0.lock().map_or_else(
            |_| Status::default(),
            |inner| Status {
                port: inner.setup.as_ref().map(|s| s.port),
                owner: inner
                    .setup
                    .as_ref()
                    .map(|s| s.owner.clone())
                    .unwrap_or_default(),
                total: inner.total,
                hits: inner.hits.iter().cloned().collect(),
            },
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn route(method: &str, path: &str, status: u16, body: &str) -> Route {
        Route {
            method: method.into(),
            path: path.into(),
            status,
            content: "application/json".into(),
            headers: vec![],
            body: body.into(),
            delay: 0,
        }
    }

    #[test]
    fn the_most_exact_route_wins() {
        let setup = Setup {
            port: 4010,
            owner: String::new(),
            cors: true,
            routes: vec![
                route("GET", "/orders/:id", 200, "one"),
                route("GET", "/orders/latest", 200, "latest"),
                route("ANY", "/files/*", 200, "file"),
                route("POST", "/orders/{id}/items/{item}", 201, "item"),
            ],
        };
        setup.check().unwrap();
        let body = |method: &str, path: &str| match setup.find(method, path) {
            Found::Route(route, values) => {
                let mut values: Vec<_> = values.into_iter().map(|(k, v)| k + "=" + &v).collect();
                values.sort();
                format!("{} {}", route.body, values.join(" "))
            }
            Found::Other(allowed) => format!("only {allowed}"),
            Found::Nothing => "nothing".into(),
        };
        assert_eq!(body("GET", "/orders/a%20b%2"), "one id=a b%2");
        assert_eq!(body("HEAD", "/orders/latest/"), "latest ");
        assert_eq!(body("DELETE", "/files/a/b"), "file ");
        assert_eq!(body("POST", "/orders/1/items/2"), "item id=1 item=2");
        assert_eq!(body("GET", "/orders/1/items/2"), "only POST");
        for path in ["/", "/orders", "/orders/", "/orders/1/2", "//orders"] {
            assert_eq!(body("GET", path), "nothing", "{path}");
        }
    }

    #[test]
    fn request_values_cannot_break_the_reply() {
        let path = HashMap::from([("id".to_owned(), "a\"<b>{{uuid}}".to_owned())]);
        let none = HashMap::new();
        let json = r#"{"id":"{{ path.id }}","q":"{{query.x}}","keep":"{{other}}","open":"{{"#;
        assert_eq!(
            fill(json, "application/json", &path, &none),
            r#"{"id":"a\"<b>{{uuid}}","q":"","keep":"{{other}}","open":"{{"#
        );
        assert_eq!(
            fill("<p>{{path.id}}", "text/html", &path, &none),
            "<p>a&quot;&lt;b&gt;{{uuid}}"
        );
        assert_eq!(fill("{{uuid}}", "", &path, &none).len(), 36);
    }

    #[test]
    fn routes_are_checked() {
        for (path, status) in [
            ("orders", 200),
            ("/a b", 200),
            ("/a?b", 200),
            ("/a", 101),
            ("/a", 600),
        ] {
            assert!(route("GET", path, status, "").check().is_err(), "{path}");
        }
        assert!(route("TRACE", "/", 200, "").check().is_err());
        for header in [("Content-Length", "1"), ("a b", "x"), ("X-A", "a\r\nb: c")] {
            let mut bad = route("GET", "/", 200, "");
            bad.headers = vec![(header.0.into(), header.1.into())];
            assert!(bad.check().is_err());
        }
    }

    #[test]
    #[ignore = "opens a loopback port"]
    fn loopback_mock_server() {
        tauri::async_runtime::block_on(async {
            let port = std::net::TcpListener::bind("127.0.0.1:0")
                .unwrap()
                .local_addr()
                .unwrap()
                .port();
            let mock = Mock::default();
            let mut setup = Setup {
                port,
                owner: "w".into(),
                cors: true,
                routes: vec![
                    route("GET", "/orders/:id", 200, r#"{"id":"{{path.id}}"}"#),
                    route("POST", "/orders", 201, "made"),
                    route("DELETE", "/orders/:id", 204, "ignored"),
                ],
            };
            setup.routes[1].headers = vec![("X-Mock".into(), "yes".into())];
            setup.routes[1].delay = 150;
            mock.start(setup.clone()).await.unwrap();
            let web = reqwest::Client::builder().no_proxy().build().unwrap();
            let url = |path: &str| format!("http://127.0.0.1:{port}{path}");
            let got = web.get(url("/orders/7?token=DUMMY")).send().await.unwrap();
            assert_eq!(got.headers()["access-control-allow-origin"], "*");
            assert_eq!(got.text().await.unwrap(), r#"{"id":"7"}"#);
            let started = std::time::Instant::now();
            let made = web
                .post(url("/orders"))
                .body("x".repeat(300_000))
                .send()
                .await
                .unwrap();
            assert_eq!(
                (made.status().as_u16(), &made.headers()["x-mock"]),
                (201, &HeaderValue::from_static("yes"))
            );
            assert!(started.elapsed() >= Duration::from_millis(150));
            assert_eq!(
                web.delete(url("/orders/7"))
                    .send()
                    .await
                    .unwrap()
                    .text()
                    .await
                    .unwrap(),
                ""
            );
            assert_eq!(
                web.put(url("/orders/7")).send().await.unwrap().status(),
                405
            );
            assert_eq!(web.get(url("/none")).send().await.unwrap().status(), 404);
            let asked = web
                .request(Method::OPTIONS, url("/orders"))
                .header("Access-Control-Request-Method", "POST")
                .header("Access-Control-Request-Headers", "x-a")
                .send()
                .await
                .unwrap();
            assert_eq!(
                (
                    asked.status().as_u16(),
                    asked.headers()["access-control-allow-headers"]
                        .to_str()
                        .unwrap()
                ),
                (204, "x-a")
            );
            let status = mock.status();
            assert_eq!(
                (status.port, status.total, status.hits.len()),
                (Some(port), 6, 6)
            );
            assert!(!serde_json::to_string(&status).unwrap().contains("DUMMY"));
            // New routes apply without a restart, and a taken port keeps the old server.
            setup.routes[0].body = "new".into();
            mock.start(setup.clone()).await.unwrap();
            assert_eq!(
                web.get(url("/orders/7"))
                    .send()
                    .await
                    .unwrap()
                    .text()
                    .await
                    .unwrap(),
                "new"
            );
            let taken = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            setup.port = taken.local_addr().unwrap().port();
            assert!(mock.start(setup).await.unwrap_err().contains("in use"));
            assert_eq!(
                web.get(url("/orders/7")).send().await.unwrap().status(),
                200
            );
            mock.stop();
            tokio::time::sleep(Duration::from_millis(100)).await;
            assert!(web.get(url("/orders/7")).send().await.is_err());
            assert!(mock.status().port.is_none());
        });
    }
}
