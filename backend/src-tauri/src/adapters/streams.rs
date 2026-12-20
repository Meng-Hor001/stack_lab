use crate::domain::Result;
use futures_util::{SinkExt, StreamExt};
use std::{collections::HashMap, sync::Mutex, time::Duration};
use tokio::sync::mpsc;
use tokio_tungstenite::{
    connect_async_with_config,
    tungstenite::{protocol::WebSocketConfig, Message},
};
use url::{Host, Url};

const MAX: usize = 65536;
#[derive(Default)]
pub struct Streams(Mutex<HashMap<String, mpsc::Sender<String>>>);
impl Streams {
    pub fn clear(&self) {
        if let Ok(mut map) = self.0.lock() {
            map.clear();
        }
    }
    pub fn start(&self, key: &str) -> Result<mpsc::Receiver<String>> {
        let mut map = self.0.lock().map_err(|_| "Streams unavailable.")?;
        if map.len() >= 4 || map.contains_key(key) {
            return Err("Stream busy.".into());
        }
        let (sender, receiver) = mpsc::channel(8);
        map.insert(key.into(), sender);
        Ok(receiver)
    }
    pub fn control(&self, key: &str, text: Option<String>) -> Result<()> {
        let mut map = self.0.lock().map_err(|_| "Streams unavailable.")?;
        if let Some(text) = text {
            if text.len() > MAX {
                return Err("Maximum message size is 64 KiB.".into());
            }
            map.get(key)
                .ok_or("Stream closed.")?
                .try_send(text)
                .map_err(|_| "Stream busy or closed.")?;
        } else {
            map.remove(key);
        }
        Ok(())
    }
}
pub fn destination(address: &str) -> Result<Url> {
    let url = Url::parse(address).map_err(|_| "Enter a valid stream URL.")?;
    let local = match url.host() {
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        Some(Host::Domain("localhost")) => true,
        _ => false,
    };
    if address.len() > 4096
        || address.contains('\\')
        || address.chars().any(|c| c.is_whitespace() || c.is_control())
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || !(matches!(url.scheme(), "https" | "wss")
            || local && matches!(url.scheme(), "http" | "ws"))
    {
        return Err(
            "Use HTTPS or WSS without credentials or fragments. Plaintext requires loopback."
                .into(),
        );
    }
    Ok(url)
}

#[derive(Default)]
struct Events {
    line: Vec<u8>,
    data: String,
    event: String,
    cr: bool,
    started: bool,
}
impl Events {
    fn feed(
        &mut self,
        chunk: &[u8],
        emit: &mut impl FnMut(&str, String) -> Result<()>,
    ) -> Result<()> {
        for &byte in chunk {
            let skip = self.cr && byte == b'\n';
            self.cr = byte == b'\r';
            if skip {
                continue;
            }
            if !matches!(byte, b'\r' | b'\n') {
                if self.line.len() + self.data.len() > MAX {
                    return Err("Event exceeds 64 KiB.".into());
                }
                self.line.push(byte);
                continue;
            }
            let raw = std::str::from_utf8(&self.line).map_err(|_| "Invalid UTF-8 event.")?;
            let line = if self.started {
                raw
            } else {
                raw.trim_start_matches('\u{feff}')
            };
            self.started = true;
            if line.is_empty() {
                if self.data.pop().is_some() {
                    let name = if self.event.is_empty() {
                        "message"
                    } else {
                        &self.event
                    };
                    emit(name, std::mem::take(&mut self.data))?;
                }
                self.event.clear();
            } else {
                let (key, value) = line.split_once(':').unwrap_or((line, ""));
                let value = value.strip_prefix(' ').unwrap_or(value);
                match key {
                    "event" => self.event = value.into(),
                    "data" => {
                        self.data.push_str(value);
                        self.data.push('\n');
                    }
                    _ => {}
                }
            }
            self.line.clear();
        }
        Ok(())
    }
}

pub async fn run(
    url: Url,
    mut input: mpsc::Receiver<String>,
    mut output: impl FnMut(&str, String) -> Result<()>,
) -> Result<()> {
    let mut remaining = 4 * 1024 * 1024usize;
    let mut count = 0;
    let mut emit = |name: &str, text: String| {
        count += 1;
        if count > 1001 || text.len() + name.len() > remaining {
            return Err("Capture limit reached. Connect again to continue.".into());
        }
        remaining -= text.len() + name.len();
        output(name, text)
    };
    if matches!(url.scheme(), "ws" | "wss") {
        let config = WebSocketConfig::default()
            .max_frame_size(Some(MAX))
            .max_message_size(Some(MAX));
        let connect = connect_async_with_config(url.as_str(), Some(config), false);
        let (mut socket, _) = tokio::select! {
            _=input.recv()=>return Ok(()),
            result=tokio::time::timeout(Duration::from_secs(10),connect)=>result.map_err(|_|"Connection timed out.")?.map_err(|_|"WebSocket handshake failed. Check URL and TLS.")?
        };
        emit("", String::new())?;
        loop {
            tokio::select! {
                biased;
                next=input.recv()=>match next.filter(|_|!input.is_closed()){
                    Some(text)=>tokio::time::timeout(Duration::from_secs(5),socket.send(Message::text(text))).await.map_err(|_|"Send timed out.")?.map_err(|_|"Send failed.")?,
                    None=>{let _=tokio::time::timeout(Duration::from_secs(1),socket.close(None)).await;return Ok(());}
                },
                frame=socket.next()=>match frame {
                    Some(Ok(Message::Text(text)))=>emit("received",text.to_string())?,
                    Some(Ok(Message::Binary(bytes)))=>emit("binary",format!("{} bytes",bytes.len()))?,
                    Some(Ok(Message::Close(_)))|None=>return Ok(()),
                    Some(Err(_))=>return Err("WebSocket closed unexpectedly or message exceeded 64 KiB.".into()),
                    _=>{}
                }
            }
        }
    }
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Cannot initialize HTTPS.")?;
    let request = client.get(url).header("Accept", "text/event-stream").send();
    let mut response = tokio::select! {
        _=input.recv()=>return Ok(()),
        result=tokio::time::timeout(Duration::from_secs(10),request)=>result.map_err(|_|"Connection timed out.")?.map_err(|_|"SSE connection failed. Check URL and TLS.")?
    };
    if response.status() != 200
        || !response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| {
                v.split(';')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .eq_ignore_ascii_case("text/event-stream")
            })
    {
        return Err(format!(
            "Expected HTTP 200 and text/event-stream. Received HTTP {}.",
            response.status()
        ));
    }
    emit("", String::new())?;
    let mut events = Events::default();
    loop {
        tokio::select! {
            _=input.recv()=>return Ok(()),
            part=response.chunk()=>match part.map_err(|_|"Event stream interrupted.")? {
                Some(bytes)=>events.feed(&bytes,&mut emit)?,None=>return Ok(())
            }
        }
    }
}

#[test]
fn stream_validation() {
    for url in [
        "ws://localhost:3000",
        "http://[::1]/events",
        "wss://example.org/",
        "https://example.org/stream",
    ] {
        assert!(destination(url).is_ok());
    }
    for url in [
        "ws://remote.test",
        "http://remote.test",
        "https://key@remote.test",
        "file:///tmp/a",
        "wss://host/#fragment",
    ] {
        assert!(destination(url).is_err());
    }
}
#[test]
fn event_framing() {
    let mut events = Events::default();
    let mut captured = Vec::new();
    for byte in
        "\u{feff}:hello\r\nevent: update\r\ndata: café\ndata: two\r\n\r\ndata:\n\n".as_bytes()
    {
        events
            .feed(&[*byte], &mut |name, text| {
                captured.push((name.to_string(), text));
                Ok(())
            })
            .unwrap();
    }
    assert_eq!(
        captured,
        [
            ("update".into(), "café\ntwo".into()),
            ("message".into(), "".into())
        ]
    );
}

#[tokio::test]
#[ignore = "requires a loopback socket"]
async fn protocol_loopback_websocket() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = destination(&format!("ws://{}/echo", listener.local_addr().unwrap())).unwrap();
    let server = tokio::spawn(async move {
        let (socket, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(socket).await.unwrap();
        let msg = ws.next().await.unwrap().unwrap();
        ws.send(msg).await.unwrap();
        ws.close(None).await.unwrap();
    });
    let streams = Streams::default();
    let mut seen = Vec::new();
    let future = run(url, streams.start("test").unwrap(), |kind, text| {
        if kind.is_empty() {
            streams.control("test", Some("hello".into()))?;
        } else {
            seen.push(text);
        }
        Ok(())
    });
    tokio::time::timeout(Duration::from_secs(5), future)
        .await
        .unwrap()
        .unwrap();
    server.await.unwrap();
    assert_eq!(seen, ["hello"]);
}

#[tokio::test]
#[ignore = "requires a loopback socket"]
async fn protocol_loopback_sse() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = destination(&format!("http://{}/events", listener.local_addr().unwrap())).unwrap();
    let server = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut data = [0; 4096];
        socket.read_exact(&mut data[..4]).await.unwrap();
        assert_eq!(&data[..4], b"GET ");
        let _ = socket.read(&mut data).await.unwrap();
        socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nConnection: close\r\n\r\nevent: price\ndata: 42\n\n").await.unwrap();
    });
    let streams = Streams::default();
    let mut seen = Vec::new();
    let future = run(url, streams.start("test").unwrap(), |kind, text| {
        if !kind.is_empty() {
            seen.push((kind.to_owned(), text));
        }
        Ok(())
    });
    tokio::time::timeout(Duration::from_secs(5), future)
        .await
        .unwrap()
        .unwrap();
    server.await.unwrap();
    assert_eq!(seen, [("price".into(), "42".into())]);
}
