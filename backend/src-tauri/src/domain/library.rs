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
        if let Some(checks) = req.get("checks") {
            let fields = checks.as_object().ok_or(INVALID)?;
            if fields.len() != 5
                || ["status", "milliseconds", "header", "pointer", "expected"]
                    .iter()
                    .any(|key| {
                        checks[key]
                            .as_str()
                            .is_none_or(|s| s.encode_utf16().count() > 512)
                    })
            {
                return Err(INVALID.into());
            }
            if checks["expected"] != ""
                && checks["pointer"]
                    .as_str()
                    .ok_or(INVALID)?
                    .split('/')
                    .any(sensitive)
            {
                return Err(SECRET.into());
            }
        }
        if let Some(captures) = req.get("captures") {
            let rows = captures
                .as_array()
                .filter(|rows| rows.len() <= 16)
                .ok_or(INVALID)?;
            // Only where to find a value and its variable name. Never the value itself.
            if !rows.iter().all(|row| {
                row.as_array().is_some_and(|pair| {
                    pair.len() == 2
                        && pair.iter().all(|text| {
                            text.as_str()
                                .is_some_and(|s| !s.is_empty() && s.encode_utf16().count() <= 512)
                        })
                })
            }) {
                return Err(INVALID.into());
            }
        }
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
fn captures_hold_a_pointer_and_a_name() {
    use serde_json::json;
    let check = |captures| {
        validate_storage(&json!({"requests":[{"url":"","captures":captures}]}).to_string()).is_ok()
    };
    assert!(check(json!([["/customer/id", "customer_id"]])));
    assert!(check(json!([])));
    for bad in [
        json!({}),
        json!([["/id"]]),
        json!([["/id", ""]]),
        json!([["/id", 1]]),
        json!([["/id", "id", "value"]]),
        json!(vec![json!(["/id", "id"]); 17]),
    ] {
        assert!(!check(bad));
    }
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

#[test]
fn persisted_checks_accept_plain_scalars_and_reject_credential_paths() {
    let mut data = serde_json::json!({"requests":[{"url":"https://example.test",
        "checks":{"status":"200","milliseconds":"500","header":"Content-Type",
                  "pointer":"/items/0/name","expected":"\"ready\""}}]});
    validate_storage(&data.to_string()).unwrap();
    data["requests"][0]["checks"]["pointer"] = "/user/access_token".into();
    assert!(validate_storage(&data.to_string()).is_err());
    data["requests"][0]["checks"]["pointer"] = 42.into();
    assert!(validate_storage(&data.to_string()).is_err());
}
