use super::{execute_input, Command, Duration, Result};

fn identifier(name: &str) -> bool {
    !name.is_empty()
        && !name.as_bytes()[0].is_ascii_digit()
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

pub fn validate(address: &str, method: &str, plaintext: bool) -> Result<()> {
    let (host, port) = address.rsplit_once(':').ok_or("Enter host:port.")?;
    let local = host == "localhost"
        || host == "[::1]"
        || host
            .parse::<std::net::Ipv4Addr>()
            .is_ok_and(|ip| ip.is_loopback());
    if address.len() > 260
        || port.parse::<u16>().unwrap_or(0) == 0
        || !port.bytes().all(|b| b.is_ascii_digit())
        || (!local
            && (host.starts_with('-')
                || host.is_empty()
                || !host
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b))))
    {
        return Err("Enter a hostname and port without a URL scheme.".into());
    }
    if plaintext && !local {
        return Err("Plaintext gRPC requires loopback.".into());
    }
    if !method.is_empty()
        && (method.len() > 512
            || !method.split_once('/').is_some_and(|(service, rpc)| {
                service.split('.').all(identifier) && identifier(rpc)
            }))
    {
        return Err("Use package.Service/Method.".into());
    }
    Ok(())
}

pub fn call(address: String, method: String, plaintext: bool, message: String) -> Result<String> {
    validate(&address, &method, plaintext)?;
    let mut command = Command::new("grpcurl");
    command.args(["-max-time", "25", "-max-msg-sz", "1048576"]);
    if plaintext {
        command.arg("-plaintext");
    }
    let input = if method.is_empty() {
        command.args([&address, "list"]);
        None
    } else {
        if message.len() > 1048576
            || !serde_json::from_str::<serde_json::Value>(&message).is_ok_and(|v| v.is_object())
        {
            return Err("Enter a JSON object up to 1 MiB.".into());
        }
        command.args(["-d", "@", &address, &method]);
        Some(message)
    };
    execute_input(command,false,Duration::from_secs(30),input)
        .map_err(|_|"gRPC failed. Check grpcurl, TLS, server reflection, method and message. Verify writes before retrying.".into())
}

#[test]
fn grpc_targets() {
    assert!(validate("127.0.0.1:50051", "api.Orders/Get", true).is_ok());
    assert!(validate("api.example:443", "", false).is_ok());
    assert!(validate("api.example:443", "", true).is_err());
    assert!(validate("-insecure:443", "", false).is_err());
    assert!(validate("localhost:443", "-help", true).is_err());
}
