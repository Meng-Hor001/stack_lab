use super::Result;
use base64::prelude::{Engine as _, BASE64_STANDARD};
use serde::{Deserialize, Serialize};
use url::{Host, Url};

pub const LIMIT: usize = 1024 * 1024;
pub const HEADER_LIMIT: usize = 65536;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    pub id: String,
    pub method: String,
    pub url: String,
    pub params: Vec<(String, String)>,
    pub headers: Vec<(String, String)>,
    pub format: String,
    pub body: String,
    pub auth: Option<Auth>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Auth {
    origin: String,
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
}
#[derive(Serialize)]
pub struct Response {
    pub url: String,
    pub status: u16,
    pub ms: u128,
    pub headers: Vec<(String, String)>,
    pub body: String,
    pub bytes: usize,
    pub truncated: bool,
    pub binary: bool,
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
            || headers
                .iter()
                .any(|(k, v)| !valid_header(k, v) || k.eq_ignore_ascii_case("x-api-key"))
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
        if let Some(auth) = self.auth {
            let local = match url.host() {
                Some(Host::Ipv4(ip)) => ip.is_loopback(),
                Some(Host::Ipv6(ip)) => ip.is_loopback(),
                Some(Host::Domain("localhost")) => true,
                _ => false,
            };
            if url.scheme() != "https" && !local {
                return Err("Authentication requires HTTPS or loopback.".into());
            }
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
            headers.push((key, value));
            approval = Some(origin);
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
        })
    }
}
