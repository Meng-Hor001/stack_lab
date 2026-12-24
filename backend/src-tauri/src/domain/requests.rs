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
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Auth {
    pub origin: String,
    kind: String,
    name: String,
    secret: String,
}
pub struct Request {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub approval: Option<String>,
    pub sensitive: Vec<String>,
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
            "authorization"
                | "host"
                | "cookie"
                | "content-length"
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

impl Draft {
    pub fn validate(self) -> Result<Request> {
        if !matches!(
            self.method.as_str(),
            "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS"
        ) {
            return Err("Unsupported HTTP method.".into());
        }
        if self.url.len() > 8192
            || self.url.contains(['\\', '#'])
            || self
                .url
                .chars()
                .any(|c| c.is_control() || c.is_whitespace())
            || !self.url.split_once("://").is_some_and(|(_, tail)| {
                tail.split(['/', '?'])
                    .next()
                    .is_some_and(|authority| !authority.is_empty() && !authority.contains('@'))
            })
        {
            return Err(
                "Enter an HTTP or HTTPS URL without credentials, spaces or fragments.".into(),
            );
        }
        let mut url = Url::parse(&self.url).map_err(|_| "Invalid request URL.")?;
        if !matches!(url.scheme(), "http" | "https")
            || !url.has_host()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port() == Some(0)
        {
            return Err("Use an HTTP or HTTPS host without embedded credentials.".into());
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
                !valid_header(k, v)
                    || matches!(
                        k.to_ascii_lowercase().replace('_', "-").as_str(),
                        "x-api-key" | "api-key" | "apikey" | "x-auth-token" | "x-access-token"
                    )
            })
        {
            return Err("Invalid or reserved header. Use Auth for credentials.".into());
        }
        let body = match self.format.as_str() {
            "none" => None,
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
        if self.auth.is_some() || oauth_form {
            let local = match url.host() {
                Some(Host::Ipv4(ip)) => ip.is_loopback(),
                Some(Host::Ipv6(ip)) => ip.is_loopback(),
                Some(Host::Domain("localhost")) => true,
                _ => false,
            };
            if url.scheme() != "https" && !local {
                return Err("Authentication requires HTTPS or loopback.".into());
            }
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
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn draft() -> Draft {
        Draft {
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
            "HOST",
            "transfer-Encoding",
            "cookie",
            "Authorization",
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
