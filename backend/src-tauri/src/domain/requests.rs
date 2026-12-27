use super::Result;
use base64::prelude::{Engine as _, BASE64_STANDARD};
use serde::{Deserialize, Serialize};
use url::{Host, Url};

pub const LIMIT: usize = 1024 * 1024;
pub const HEADER_LIMIT: usize = 65536;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Link {
    pub engine: super::engine::Engine,
    pub server: String,
    pub generation: String,
    pub container: String,
    pub port: super::Port,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CredentialRef {
    pub workspace: String,
    pub id: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    pub credential: Option<CredentialRef>,
    pub link: Option<Link>,
    pub id: String,
    pub method: String,
    pub url: String,
    pub params: Vec<(String, String)>,
    pub headers: Vec<(String, String)>,
    pub format: String,
    pub body: String,
    pub auth: Option<Auth>,
    /// Open the address a redirect names. Token requests leave this off.
    #[serde(default)]
    pub redirects: bool,
    /// Text fields of a multipart form.
    #[serde(default)]
    pub form: Vec<(String, String)>,
    /// Field name and the ID of a file the user picked.
    #[serde(default)]
    pub files: Vec<(String, String)>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Auth {
    pub origin: String,
    kind: String,
    name: String,
    secret: String,
}
#[derive(Clone)]
pub struct Request {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub approval: Option<String>,
    pub sensitive: Vec<String>,
    pub redirects: bool,
    /// Text fields of a multipart form, sent together with `files`.
    pub form: Option<Vec<(String, String)>>,
    pub files: Vec<(String, std::path::PathBuf)>,
}
impl Request {
    /// The request a redirect asks for, or None when it should not be followed. Another server
    /// never receives credentials, custom headers or a body.
    pub fn redirected(&self, status: u16, location: &str) -> Option<Self> {
        if !matches!(status, 301 | 302 | 303 | 307 | 308)
            || location.is_empty()
            || location.contains("[redacted]")
        {
            return None;
        }
        let from = Url::parse(&self.url).ok()?;
        let mut url = from.join(location).ok()?;
        url.set_fragment(None);
        if !matches!(url.scheme(), "http" | "https")
            || !url.has_host()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port() == Some(0)
            || url.as_str().len() > 16384
            // A public server must not reach services on this computer.
            || (local(&url) && !local(&from))
        {
            return None;
        }
        let same = url.origin() == from.origin();
        let reads = (status == 303 && self.method != "HEAD")
            || (matches!(status, 301 | 302) && self.method == "POST");
        let body = if reads { None } else { self.body.clone() };
        let form = if reads { None } else { self.form.clone() };
        if !same
            && (body.is_some()
                || form.is_some()
                || !(reads || matches!(self.method.as_str(), "GET" | "HEAD" | "OPTIONS")))
        {
            return None;
        }
        let headers = self
            .headers
            .iter()
            .filter(|(name, _)| {
                let name = name.to_ascii_lowercase();
                (same || matches!(name.as_str(), "accept" | "accept-language" | "user-agent"))
                    && !(reads && name.starts_with("content-"))
            })
            .cloned()
            .collect();
        Some(Self {
            method: if reads {
                "GET".into()
            } else {
                self.method.clone()
            },
            url: url.into(),
            headers,
            body,
            approval: None,
            sensitive: self.sensitive.clone(),
            redirects: true,
            files: if form.is_some() {
                self.files.clone()
            } else {
                vec![]
            },
            form,
        })
    }
}
/// How long each part of a request took, in milliseconds.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Timing {
    pub lookup: f64,
    pub connect: f64,
    /// None without TLS.
    pub tls: Option<f64>,
    /// From sending the request to the first byte of the response.
    pub wait: f64,
    pub download: f64,
}
impl Timing {
    pub fn add(self, next: Self) -> Self {
        Self {
            lookup: self.lookup + next.lookup,
            connect: self.connect + next.connect,
            tls: match (self.tls, next.tls) {
                (None, None) => None,
                (a, b) => Some(a.unwrap_or(0.0) + b.unwrap_or(0.0)),
            },
            wait: self.wait + next.wait,
            download: self.download + next.download,
        }
    }
    /// Reads curl's cumulative seconds: lookup, connect, TLS, first byte and total.
    pub fn read(text: &str) -> Option<Self> {
        let times = text
            .split_whitespace()
            .map(|part| {
                part.parse::<f64>()
                    .ok()
                    .filter(|n| n.is_finite() && *n >= 0.0)
            })
            .collect::<Option<Vec<_>>>()?;
        let [lookup, connect, tls, first, total] = times[..] else {
            return None;
        };
        let ms = |from: f64, to: f64| ((to - from).max(0.0) * 100_000.0).round() / 100.0;
        Some(Self {
            lookup: ms(0.0, lookup),
            connect: ms(lookup, connect),
            tls: (tls > 0.0).then(|| ms(connect, tls)),
            wait: ms(connect.max(tls), first),
            download: ms(first, total),
        })
    }
}

#[test]
fn timing_splits_cumulative_seconds() {
    let secure = Timing::read("0.010 0.015 0.040 0.100 0.101\n").unwrap();
    assert_eq!(
        secure,
        Timing {
            lookup: 10.0,
            connect: 5.0,
            tls: Some(25.0),
            wait: 60.0,
            download: 1.0
        }
    );
    assert_eq!(Timing::read("0 0.001 0 0.003 0.003").unwrap().tls, None);
    for text in ["", "1 2 3", "a b c d e", "0 0 0 0 inf"] {
        assert_eq!(Timing::read(text), None);
    }
}

#[derive(Serialize)]
pub struct Response {
    pub start: u64,
    pub end: u64,
    pub url: String,
    pub status: u16,
    pub ms: u128,
    pub headers: Vec<(String, String)>,
    pub body: String,
    pub bytes: usize,
    pub truncated: bool,
    pub binary: bool,
    pub timing: Option<Timing>,
    /// Status of each redirect that was followed and the address it led to.
    pub redirects: Vec<(u16, String)>,
}

/// The most files one request can upload.
pub const FILES: usize = 20;

/// Headers that carry a credential. They need the same origin review as Auth.
fn secret_header(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().replace('_', "-").as_str(),
        "authorization"
            | "cookie"
            | "x-api-key"
            | "api-key"
            | "apikey"
            | "x-auth-token"
            | "x-access-token"
    )
}

fn local(url: &Url) -> bool {
    match url.host() {
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        Some(Host::Domain(name)) => name == "localhost",
        None => false,
    }
}

/// True when credentials would cross the network without encryption.
pub fn exposed(origin: &str) -> bool {
    !Url::parse(origin).is_ok_and(|url| url.scheme() == "https" || local(&url))
}

fn valid_host(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 255
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-:[]".contains(&b))
}

fn valid_header(name: &str, value: &str) -> bool {
    let name = name.to_ascii_lowercase();
    !name.is_empty()
        && name.len() <= 128
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
        && !value.chars().any(char::is_control)
        && value.len() <= 8192
        && !name.starts_with("proxy-")
        && !name.starts_with("sec-")
        && !matches!(
            name.as_str(),
            "content-length"
                | "transfer-encoding"
                | "connection"
                | "expect"
                | "upgrade"
                | "te"
                | "trailer"
                | "keep-alive"
                | "forwarded"
                | "x-forwarded-host"
                | "x-http-method-override"
        )
}

/// Accepts a bare host such as localhost:8080/orders, like the editor does.
pub fn web_address(text: &str) -> String {
    let url = text.trim_matches(' ');
    let authority = url.split(['/', '?']).next().unwrap_or("");
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) if !authority.ends_with(']') => (host, Some(port)),
        _ => (authority, None),
    };
    let named = !host.is_empty()
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b));
    let ipv6 = host
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .is_some_and(|h| {
            !h.is_empty()
                && h.bytes()
                    .all(|b| b.is_ascii_hexdigit() || b":.".contains(&b))
        });
    let numbered =
        port.is_none_or(|p| (1..=5).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()));
    let full = if (named || ipv6) && numbered {
        format!("http://{url}")
    } else {
        url.to_owned()
    };
    // Spaces after the server name are sent as %20. A server name cannot contain one.
    let server = full
        .find("://")
        .map(|at| at + 3)
        .and_then(|start| full[start..].find(['/', '?']).map(|length| start + length));
    match server {
        Some(end) => format!("{}{}", &full[..end], full[end..].replace(' ', "%20")),
        None => full,
    }
}

fn check_address(url: &str) -> Result<()> {
    if url.is_empty() {
        return Err("Enter a request URL.".into());
    }
    if url.len() > 8192 {
        return Err("Request URL exceeds 8 KiB.".into());
    }
    if url
        .chars()
        .any(|c| c == '\\' || c.is_control() || c.is_whitespace())
    {
        return Err(
            "Remove spaces from the server name, and any backslashes or line breaks from the URL."
                .into(),
        );
    }
    if url.contains('#') {
        return Err("Remove # and everything after it from the URL.".into());
    }
    let (scheme, rest) = url
        .split_once("://")
        .ok_or("Start the URL with a server, for example http://localhost:8080/orders.")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme.starts_with("kafka") {
        return Err(
            "Kafka does not use HTTP. Send the request to the service that publishes the message."
                .into(),
        );
    }
    if !matches!(scheme.as_str(), "http" | "https") {
        return Err("Use an http:// or https:// URL.".into());
    }
    let authority = rest.split(['/', '?']).next().unwrap_or("");
    if authority.contains('@') {
        return Err("Remove the username and password from the URL. Use Auth instead.".into());
    }
    if authority.is_empty() {
        return Err("Check the server name and port in the URL.".into());
    }
    Ok(())
}

impl Draft {
    pub fn validate(self) -> Result<Request> {
        if !matches!(
            self.method.as_str(),
            "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS"
        ) {
            return Err("Unsupported HTTP method.".into());
        }
        let address = web_address(&self.url);
        check_address(&address)?;
        let mut url =
            Url::parse(&address).map_err(|_| "Check the server name and port in the URL.")?;
        if !matches!(url.scheme(), "http" | "https")
            || !url.has_host()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port() == Some(0)
        {
            return Err("Check the server name and port in the URL.".into());
        }
        if self.params.len() > 100
            || self
                .params
                .iter()
                .any(|(k, v)| k.is_empty() || k.len() + v.len() > 8192)
        {
            return Err("Supply names for up to 100 query parameters.".into());
        }
        if !self.params.is_empty() {
            url.query_pairs_mut().extend_pairs(&self.params);
        }
        if url.as_str().len() > 16384 {
            return Err("Request URL exceeds 16 KiB.".into());
        }
        let mut headers = self.headers;
        if headers.len() > 64
            || headers.iter().any(|(k, v)| {
                !valid_header(k, v) || (k.eq_ignore_ascii_case("host") && !valid_host(v))
            })
        {
            return Err(
                "Invalid or reserved header. StackLab sets connection headers itself.".into(),
            );
        }
        for (i, (name, _)) in headers.iter().enumerate() {
            if (secret_header(name) || name.eq_ignore_ascii_case("host"))
                && headers[..i]
                    .iter()
                    .any(|(k, _)| k.eq_ignore_ascii_case(name))
            {
                return Err(format!("Remove the duplicate {name} header."));
            }
        }
        let multipart = self.format == "multipart";
        if multipart {
            let names = self.form.iter().chain(&self.files).map(|(name, _)| name);
            if self.method == "HEAD"
                || self.form.len() > 100
                || self.files.len() > FILES
                || self.form.is_empty() && self.files.is_empty()
            {
                return Err(
                    "Add up to 100 fields and 20 files. HEAD requests cannot send them.".into(),
                );
            }
            // curl ends the name at the first equals sign.
            if names.into_iter().any(|name| {
                name.is_empty() || name.contains('=') || name.chars().any(char::is_control)
            }) || self.form.iter().any(|(_, value)| value.contains('\0'))
            {
                return Err("Give each form field a name without an equals sign.".into());
            }
            if headers
                .iter()
                .any(|(k, _)| k.eq_ignore_ascii_case("content-type"))
            {
                return Err("Remove the Content-Type header. StackLab sets it for uploads.".into());
            }
        } else if !self.form.is_empty() || !self.files.is_empty() {
            return Err("Unsupported body format.".into());
        }
        let body = match self.format.as_str() {
            "none" | "multipart" => None,
            "json" | "raw" => {
                if self.method == "HEAD" || self.body.len() > LIMIT || self.body.contains('\0') {
                    return Err(
                        "Bodies must be text up to 1 MiB and are unavailable for HEAD.".into(),
                    );
                }
                if self.format == "json" {
                    serde_json::from_str::<serde_json::Value>(&self.body).map_err(|e| {
                        format!("Invalid JSON at line {}, column {}.", e.line(), e.column())
                    })?;
                }
                if !headers
                    .iter()
                    .any(|(k, _)| k.eq_ignore_ascii_case("content-type"))
                {
                    headers.push((
                        "Content-Type".into(),
                        if self.format == "json" {
                            "application/json"
                        } else {
                            "text/plain; charset=utf-8"
                        }
                        .into(),
                    ));
                }
                Some(self.body)
            }
            _ => return Err("Unsupported body format.".into()),
        };
        let origin = url.origin().ascii_serialization();
        let mut approval = None;
        let mut sensitive = Vec::new();
        // Public OAuth clients send credentials in the form body, without HTTP Basic.
        let oauth_form = self.method == "POST"
            && headers.iter().any(|(name, value)| {
                name.eq_ignore_ascii_case("content-type")
                    && value
                        .split(';')
                        .next()
                        .unwrap_or("")
                        .trim()
                        .eq_ignore_ascii_case("application/x-www-form-urlencoded")
            })
            && body.as_ref().is_some_and(|text| {
                url::form_urlencoded::parse(text.as_bytes()).any(|(key, value)| {
                    key == "grant_type"
                        && matches!(value.as_ref(), "authorization_code" | "refresh_token")
                })
            });
        if oauth_form && exposed(&origin) {
            return Err("OAuth sign-in requires HTTPS or loopback.".into());
        }
        for (_, value) in headers
            .iter()
            .filter(|(name, value)| secret_header(name) && !value.is_empty())
        {
            approval = Some(origin.clone());
            sensitive.push(value.clone());
            if let Some((scheme, token)) = value.split_once(' ') {
                sensitive.push(token.trim().to_owned());
                if scheme.eq_ignore_ascii_case("basic") {
                    let login = BASE64_STANDARD
                        .decode(token.trim())
                        .ok()
                        .and_then(|bytes| String::from_utf8(bytes).ok());
                    if let Some((_, password)) = login.as_deref().and_then(|l| l.split_once(':')) {
                        sensitive.push(password.to_owned());
                    }
                }
            }
        }
        // The confirmation warns when the connection is not encrypted.
        if self.auth.is_some() || oauth_form {
            approval = Some(origin.clone());
        }
        if let Some(auth) = self.auth {
            if auth.origin != origin {
                return Err("Origin changed. Review authentication again.".into());
            }
            if auth.secret.is_empty()
                || auth.secret.len() > 8192
                || auth.name.len() > 256
                || auth
                    .secret
                    .chars()
                    .chain(auth.name.chars())
                    .any(char::is_control)
            {
                return Err("Enter valid session credentials.".into());
            }
            sensitive.push(auth.secret.clone());
            let (key, value) = match auth.kind.as_str() {
                "basic" if !auth.name.contains(':') => (
                    "Authorization".to_owned(),
                    format!(
                        "Basic {}",
                        BASE64_STANDARD.encode(format!("{}:{}", auth.name, auth.secret))
                    ),
                ),
                "bearer" => (
                    "Authorization".to_owned(),
                    format!("Bearer {}", auth.secret),
                ),
                "key" if valid_header(&auth.name, &auth.secret) => (auth.name, auth.secret),
                _ => return Err("Invalid authentication settings.".into()),
            };
            if headers.iter().any(|(k, _)| k.eq_ignore_ascii_case(&key)) {
                return Err("Remove the duplicate authentication header.".into());
            }
            if let Some(encoded) = value.strip_prefix("Basic ") {
                sensitive.push(encoded.to_owned());
            }
            headers.push((key, value));
        }
        if headers
            .iter()
            .map(|(k, v)| k.len() + v.len() + 4)
            .sum::<usize>()
            > HEADER_LIMIT
        {
            return Err("Request headers exceed 64 KiB.".into());
        }
        Ok(Request {
            method: self.method,
            url: url.into(),
            headers,
            body,
            approval,
            sensitive,
            redirects: self.redirects,
            form: multipart.then_some(self.form),
            files: vec![],
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn uploads_need_plain_field_names_and_stay_with_their_server() {
        let upload = |form: &[(&str, &str)], files: &[(&str, &str)]| {
            let own = |rows: &[(&str, &str)]| -> Vec<_> {
                rows.iter()
                    .map(|(k, v)| (k.to_string(), v.to_string()))
                    .collect()
            };
            let mut draft = draft();
            (draft.method, draft.url) = ("POST".into(), "https://a.test/up".into());
            (draft.format, draft.body) = ("multipart".into(), String::new());
            draft.headers = vec![];
            (draft.form, draft.files) = (own(form), own(files));
            draft
        };
        let request = upload(&[("note", "@/etc/passwd")], &[("photo", "id")])
            .validate()
            .ok()
            .unwrap();
        assert!(request.body.is_none() && request.form.is_some() && request.files.is_empty());
        assert!(request.redirected(307, "https://b.test/").is_none());
        assert!(request.redirected(307, "/two").unwrap().form.is_some());
        assert!(request
            .redirected(302, "https://b.test/")
            .unwrap()
            .form
            .is_none());
        for bad in [
            upload(&[], &[]),
            upload(&[("", "x")], &[]),
            upload(&[("a=b", "x")], &[]),
            upload(&[], &[("a\nb", "id")]),
            upload(&[], &[("a", "id"); FILES + 1]),
        ] {
            assert!(bad.validate().is_err());
        }
        let mut typed = upload(&[("a", "b")], &[]);
        typed.headers = vec![("Content-Type".into(), "text/plain".into())];
        assert!(typed.validate().is_err());
        let mut other = upload(&[("a", "b")], &[]);
        other.format = "none".into();
        assert!(other.validate().is_err());
    }
    #[test]
    fn redirects_never_carry_secrets_to_another_server() {
        let request = |method: &str, url: &str, body: Option<&str>| Request {
            method: method.into(),
            url: url.into(),
            headers: [
                ("Authorization", "Bearer dummy"),
                ("X-Custom", "dummy"),
                ("Accept", "text/html"),
                ("Content-Type", "text/plain"),
            ]
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .into(),
            body: body.map(Into::into),
            approval: Some("https://a.test".into()),
            sensitive: vec!["dummy".into()],
            redirects: true,
            form: None,
            files: vec![],
        };
        let get = request("GET", "https://a.test/one?x=1", None);
        let next = get.redirected(302, "two#part").unwrap();
        assert_eq!(
            (next.url.as_str(), next.headers.len()),
            ("https://a.test/two", 4)
        );
        for other in [
            "https://b.test/",
            "http://a.test/one",
            "https://a.test:8443/",
            "//b.test/x",
        ] {
            let next = get.redirected(307, other).unwrap();
            assert_eq!(
                next.headers,
                [("Accept".to_string(), "text/html".to_string())],
                "{other}"
            );
        }
        let post = request("POST", "https://a.test/one", Some("private"));
        for status in [301, 302, 303] {
            let next = post.redirected(status, "https://b.test/").unwrap();
            assert_eq!((next.method.as_str(), next.body.is_none()), ("GET", true));
            let next = post.redirected(status, "/two").unwrap();
            assert!(next.headers.iter().all(|(k, _)| k != "Content-Type"));
        }
        let next = post.redirected(308, "/two").unwrap();
        assert_eq!(
            (next.method.as_str(), next.body.as_deref()),
            ("POST", Some("private"))
        );
        assert!(post.redirected(307, "https://b.test/").is_none());
        assert!(request("DELETE", "https://a.test/one", None)
            .redirected(302, "https://b.test/")
            .is_none());
        for refused in [
            "",
            "[redacted]",
            "file:///etc/passwd",
            "ftp://b.test/",
            "https://me:dummy@b.test/",
            "http://localhost:2375/",
            "http://127.0.0.1/",
        ] {
            assert!(get.redirected(302, refused).is_none(), "{refused}");
        }
        assert!(get.redirected(304, "/two").is_none() && get.redirected(200, "/two").is_none());
        let near = request("GET", "http://localhost:9092/a", None);
        assert!(near
            .redirected(302, "http://localhost:8080/login")
            .is_some());
    }
    fn draft() -> Draft {
        Draft {
            redirects: false,
            form: vec![],
            files: vec![],
            credential: None,
            link: None,
            id: uuid::Uuid::new_v4().to_string(),
            method: "POST".into(),
            url: "http://127.0.0.1:18080/orders?tag=old%20value".into(),
            params: vec![("tag".into(), "a b".into()), ("tag".into(), "a&b".into())],
            headers: vec![],
            format: "json".into(),
            body: r#"{"count":3}"#.into(),
            auth: None,
        }
    }
    #[test]
    fn public_oauth_grants_require_origin_review() {
        for grant in ["authorization_code", "refresh_token"] {
            for scheme in ["http", "https"] {
                let mut request = draft();
                request.format = "raw".into();
                request.headers.push((
                    "Content-Type".into(),
                    "application/x-www-form-urlencoded".into(),
                ));
                request.body = format!("client_id=test&grant_type={grant}");
                request.url = format!("{scheme}://issuer.example/token");
                if scheme == "http" {
                    assert!(request.validate().is_err());
                    continue;
                }
                let checked = request.validate().unwrap();
                assert_eq!(checked.approval.as_deref(), Some("https://issuer.example"));
                assert_eq!(checked.headers.len(), 1);
            }
        }
    }

    #[test]
    fn preserves_query_order_and_validates_json() {
        let req = draft().validate().unwrap();
        assert!(req.url.ends_with("?tag=old%20value&tag=a+b&tag=a%26b"));
        assert_eq!(req.headers[0].1, "application/json");
        let mut bad = draft();
        bad.body = "{".into();
        assert!(bad.validate().is_err());
    }
    #[test]
    fn bare_hosts_use_http_and_problems_are_named() {
        for (url, expected) in [
            ("localhost:8080/orders", "http://localhost:8080/orders"),
            (
                " http://localhost:8080/orders ",
                "http://localhost:8080/orders",
            ),
            ("order-service/a?b=c:d", "http://order-service/a?b=c:d"),
            (
                "localhost/my orders?q=a b",
                "http://localhost/my%20orders?q=a%20b",
            ),
            ("[::1]:8080/a", "http://[::1]:8080/a"),
            ("https://example.test/a", "https://example.test/a"),
        ] {
            let mut d = draft();
            d.params.clear();
            d.url = url.into();
            assert_eq!(d.validate().ok().unwrap().url, expected);
        }
        for (url, part) in [
            ("", "Enter a request URL"),
            ("/orders", "Start the URL with a server"),
            ("kafka://localhost:9092", "Kafka does not use HTTP"),
            ("ftp://localhost", "http:// or https://"),
            ("http://local host", "Remove spaces"),
            ("http://local host/a", "Remove spaces"),
            ("http://localhost/a\tb", "Remove spaces"),
            ("http://localhost/#a", "Remove #"),
            ("http://user:pass@localhost", "Use Auth instead"),
            ("http://localhost:99999", "server name and port"),
        ] {
            let mut d = draft();
            d.url = url.into();
            let error = d.validate().err().unwrap().to_string();
            assert!(error.contains(part), "{url}: {error}");
        }
        let mut d = draft();
        d.url = "user:pass@localhost".into();
        assert!(d.validate().is_err());
    }
    #[test]
    fn rejects_unsafe_targets_and_transport_overrides() {
        for url in [
            "file:///tmp/test",
            "http://user:pass@localhost",
            "http://127.0.0.1:80/#foo",
            "ftp://localhost",
            "https://localhost\n",
        ] {
            let mut d = draft();
            d.url = url.into();
            assert!(d.validate().is_err());
        }
        for name in [
            "Content-Length",
            "transfer-Encoding",
            "proxy-authORIZATION",
            "@file",
            "connection",
        ] {
            let mut d = draft();
            d.headers.push((name.into(), "1".into()));
            assert!(d.validate().is_err());
        }
        let mut d = draft();
        d.headers.push(("Test".into(), "ok\r\nOther: value".into()));
        assert!(d.validate().is_err());
    }
    #[test]
    fn credential_headers_need_approval_and_are_masked() {
        for (name, value, secret) in [
            ("Authorization", "Bearer abc", "abc"),
            ("authorization", "Basic dXNlcjpwYXNz", "pass"),
            ("Cookie", "session=abc", "session=abc"),
            ("X-API-Key", "abc", "abc"),
            ("x_api_key", "abc", "abc"),
        ] {
            let mut d = draft();
            d.headers.push((name.into(), value.into()));
            let req = d.validate().ok().unwrap();
            assert_eq!(req.approval.as_deref(), Some("http://127.0.0.1:18080"));
            assert!(req.sensitive.iter().any(|s| s == secret), "{name}");
            let mut d = draft();
            d.headers = vec![(name.into(), value.into()), (name.into(), value.into())];
            assert!(d.validate().is_err());
        }
        let mut d = draft();
        d.headers.push(("Host".into(), "orders.test:8080".into()));
        assert!(d.validate().ok().unwrap().approval.is_none());
        let mut d = draft();
        d.headers.push(("Host".into(), "a/b".into()));
        assert!(d.validate().is_err());
        for (origin, risky) in [
            ("http://192.168.1.5:8080", true),
            ("http://localhost.example.test", true),
            ("https://api.test", false),
            ("http://localhost:8080", false),
            ("http://[::1]:8080", false),
        ] {
            assert_eq!(exposed(origin), risky, "{origin}");
        }
    }
    #[test]
    fn authentication_bound_to_origin() {
        for (kind, name, expected) in [
            ("basic", "user", "Basic dXNlcjpwYXNz"),
            ("key", "X-API-Key", "pass"),
            ("bearer", "", "Bearer pass"),
        ] {
            for (url, allowed) in [
                ("http://127.0.0.1:18080/health", true),
                ("http://127.0.0.1:18081/health", false),
                ("https://127.0.0.1:18080/health", false),
            ] {
                let mut d = draft();
                d.url = url.into();
                d.auth = Some(Auth {
                    kind: kind.into(),
                    origin: "http://127.0.0.1:18080".into(),
                    name: name.into(),
                    secret: "pass".into(),
                });
                let req = d.validate();
                assert_eq!(req.is_ok(), allowed);
                if let Ok(req) = req {
                    assert_eq!(req.headers.last().unwrap().1, expected);
                }
            }
        }
    }
}
