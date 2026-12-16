// Docker's local dial-stdio transport returns one HTTP response per connection.
pub fn body(raw: &str) -> Result<String, String> {
    let invalid = "Invalid Docker API response.";
    let (head, body) = raw.split_once("\r\n\r\n").ok_or(invalid)?;
    if head.split_whitespace().nth(1) != Some("200") {
        return Err(format!(
            "Docker API returned {}",
            head.lines().next().unwrap_or_default()
        ));
    }
    let mut data = body.as_bytes();
    if !head
        .lines()
        .any(|s| s.eq_ignore_ascii_case("transfer-encoding: chunked"))
    {
        return Ok(body.to_owned());
    }
    let mut result = Vec::new();
    loop {
        let end = data.windows(2).position(|v| v == b"\r\n").ok_or(invalid)?;
        let size = std::str::from_utf8(&data[..end]).map_err(|_| invalid)?;
        let n = usize::from_str_radix(size.split(';').next().unwrap_or_default(), 16)
            .map_err(|_| invalid)?;
        if n == 0 {
            break;
        }
        data = &data[end + 2..];
        result.extend_from_slice(data.get(..n).ok_or(invalid)?);
        data = data[n..].strip_prefix(b"\r\n").ok_or(invalid)?;
    }
    String::from_utf8(result).map_err(|_| invalid.into())
}
#[test]
fn responses() {
    assert_eq!(
        body("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n[]\r\n0\r\n\r\n").unwrap(),
        "[]"
    );
    assert_eq!(
        body("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}").unwrap(),
        "{}"
    );
    assert!(body("HTTP/1.1 404 Missing\r\n\r\n{}").is_err());
    assert!(body("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n8\r\n[]").is_err());
}
