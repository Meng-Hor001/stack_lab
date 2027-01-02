// Docker Desktop's dial-stdio transport returns one HTTP response per connection.
// Decode the transfer framing before UTF-8: a chunk may split a code point.
const INVALID: &str = "Invalid Docker API response.";

fn line(data: &mut &[u8]) -> Result<String, String> {
    let end = data.windows(2).position(|v| v == b"\r\n").ok_or(INVALID)?;
    let value = std::str::from_utf8(&data[..end]).map_err(|_| INVALID)?;
    *data = &data[end + 2..];
    Ok(value.to_owned())
}

pub fn body(path: &str, mut data: &[u8]) -> Result<String, String> {
    let status = line(&mut data)?;
    let mut parts = status.split_whitespace();
    if !matches!(parts.next(), Some("HTTP/1.0" | "HTTP/1.1")) {
        return Err(INVALID.into());
    }
    let code = parts
        .next()
        .ok_or(INVALID)?
        .parse::<u16>()
        .map_err(|_| INVALID)?;
    match code {
        200 | 201 => {}
        404 if path.starts_with("/containers/") && path.ends_with("/json") => {
            return Err(crate::domain::CONTAINER_GONE.into());
        }
        _ => return Err(format!("Docker API returned HTTP {code}.")),
    }
    let mut chunked = false;
    let mut length = None;
    loop {
        let field = line(&mut data)?;
        if field.is_empty() {
            break;
        }
        let (name, value) = field.split_once(':').ok_or(INVALID)?;
        if name.eq_ignore_ascii_case("transfer-encoding") {
            if chunked || !value.trim().eq_ignore_ascii_case("chunked") {
                return Err(INVALID.into());
            }
            chunked = true;
        } else if name.eq_ignore_ascii_case("content-length") {
            if length.is_some() {
                return Err(INVALID.into());
            }
            length = Some(value.trim().parse::<usize>().map_err(|_| INVALID)?);
        }
    }
    if length.is_some_and(|n| chunked || data.len() != n) {
        return Err(INVALID.into());
    }
    if !chunked {
        return String::from_utf8(data.to_vec()).map_err(|_| INVALID.into());
    }
    let mut result = Vec::new();
    loop {
        let size = line(&mut data)?;
        let n = usize::from_str_radix(size.split(';').next().unwrap_or_default(), 16)
            .map_err(|_| INVALID)?;
        if n == 0 {
            while !line(&mut data)?.is_empty() {}
            if !data.is_empty() {
                return Err(INVALID.into());
            }
            return String::from_utf8(result).map_err(|_| INVALID.into());
        }
        result.extend_from_slice(data.get(..n).ok_or(INVALID)?);
        data = data[n..].strip_prefix(b"\r\n").ok_or(INVALID)?;
    }
}

#[test]
fn responses() {
    assert_eq!(
        body(
            "/events",
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n[]\r\n0\r\n\r\n"
        )
        .unwrap(),
        "[]"
    );
    assert_eq!(
        body("/info", b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}").unwrap(),
        "{}"
    );
    assert_eq!(
        body("/containers/id/json", b"HTTP/1.1 404 Missing\r\n\r\n{}"),
        Err(crate::domain::CONTAINER_GONE.into())
    );
    assert!(body("/info", b"HTTP/1.1 404 Missing\r\n\r\n{}").is_err());
}

#[test]
fn split_unicode_and_incomplete_responses() {
    assert_eq!(body("/events", b"HTTP/1.1 200 OK\r\nTransfer-Encoding:chunked\r\n\r\n1\r\n\xc3\r\n1;ext=a\r\n\xa9\r\n0\r\n\r\n").unwrap(), "é");
    for raw in [
        "Content-Length: 3\r\n\r\n{}",
        "Transfer-Encoding: chunked\r\n\r\n8\r\n[]",
        "Transfer-Encoding: chunked\r\n\r\n2\r\n[]\r\n0",
        "Transfer-Encoding: chunked\r\nContent-Length: 5\r\n\r\n0\r\n\r\n",
    ] {
        assert!(body("/events", format!("HTTP/1.1 200 OK\r\n{raw}").as_bytes()).is_err());
    }
}
