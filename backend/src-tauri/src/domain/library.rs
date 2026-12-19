// Apply the same persistence policy to IPC writes and database restores.
use super::Result;
use serde_json::Value;

fn sensitive(name: &str) -> bool {
    matches!(
        name.trim()
            .to_ascii_lowercase()
            .replace(['-', '_', '.'], "")
            .as_str(),
        "authorization"
            | "proxyauthorization"
            | "cookie"
            | "setcookie"
            | "password"
            | "passwd"
            | "secret"
            | "clientsecret"
            | "token"
            | "accesstoken"
            | "refreshtoken"
            | "authtoken"
            | "xauthtoken"
            | "xaccesstoken"
            | "apikey"
            | "xapikey"
            | "privatekey"
    )
}

fn literal(value: &str) -> bool {
    let value = value.trim();
    !value.is_empty()
        && !value
            .strip_prefix("{{")
            .and_then(|s| s.strip_suffix("}}"))
            .is_some_and(|s| !s.trim().is_empty() && !s.contains(['{', '}']))
}

fn contains_secret(value: &Value) -> bool {
    match value {
        Value::Object(fields) => fields.iter().any(|(key, v)| {
            (sensitive(key) && !v.is_null() && v.as_str().is_none_or(literal)) || contains_secret(v)
        }),
        Value::Array(items) => items.iter().any(contains_secret),
        _ => false,
    }
}

pub fn validate_storage(document: &str) -> Result<()> {
    const INVALID: &str = "Invalid API library data.";
    const SECRET: &str = "Remove credential values before saving. Use Auth for secrets.";
    if document.len() > 4_194_304 {
        return Err(INVALID.into());
    }
    let data: Value = serde_json::from_str(document).map_err(|_| INVALID)?;
    if !data.is_object()
        || ["requests", "environments"]
            .iter()
            .any(|key| data.get(key).is_some_and(|value| !value.is_array()))
    {
        return Err(INVALID.into());
    }
    for env in data["environments"].as_array().into_iter().flatten() {
        for var in env["variables"].as_array().ok_or(INVALID)? {
            if var["secret"].as_bool().ok_or(INVALID)? && var["value"] != "" {
                return Err(SECRET.into());
            }
        }
    }
    for req in data["requests"].as_array().into_iter().flatten() {
        let url = req["url"].as_str().ok_or(INVALID)?;
        let authority = url
            .trim()
            .split_once("://")
            .map(|(_, rest)| rest.split(['/', '?', '#']).next().unwrap_or_default());
        let query = url
            .split_once('?')
            .map_or("", |(_, q)| q.split('#').next().unwrap_or_default());
        if req.get("auth").is_some()
            || authority.is_some_and(|s| s.contains('@'))
            || url::form_urlencoded::parse(query.as_bytes())
                .any(|(k, v)| sensitive(&k) && literal(&v))
        {
            return Err(SECRET.into());
        }
        for field in ["params", "headers", "form"] {
            for pair in req[field].as_array().into_iter().flatten() {
                if sensitive(pair[0].as_str().ok_or(INVALID)?)
                    && literal(pair[1].as_str().ok_or(INVALID)?)
                {
                    return Err(SECRET.into());
                }
            }
        }
        let body = req["body"].as_str().unwrap_or_default();
        if serde_json::from_str::<Value>(body).is_ok_and(|v| contains_secret(&v)) {
            return Err(SECRET.into());
        }
    }
    Ok(())
}

#[test]
fn library_rejects_plaintext_credentials_without_echoing_them() {
    use serde_json::json;
    for req in [
        json!({"url":"http://user:sample@localhost"}),
        json!({"url":"{{base}}/?access%5Ftoken=sample"}),
        json!({"url":"", "auth":{"secret":"sample"}}),
        json!({"url":"", "headers":[["X-API-Key","sample"]]}),
        json!({"url":"", "params":[["token","sample"]]}),
        json!({"url":"", "form":[["password","sample"]]}),
        json!({"url":"", "body":r#"{"users":[{"clientSecret":"sample"}]}"#}),
    ] {
        let err = validate_storage(&json!({"requests":[req]}).to_string()).unwrap_err();
        assert!(!err.contains("sample"));
    }
    assert!(validate_storage(
        r#"{"environments":[{"variables":[{"secret":true,"value":"sample"}]}]}"#
    )
    .is_err());
    validate_storage(
        r#"{"requests":[{"url":"{{base}}/orders/1","body":"{\"password\":\"{{pass}}\"}"}]}"#,
    )
    .unwrap();
}
