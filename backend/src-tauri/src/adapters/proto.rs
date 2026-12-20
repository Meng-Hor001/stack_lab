// Compile an in-memory schema. No filesystem imports or external compiler.
use crate::domain::Result;
use prost::Message;
use prost_reflect::{DescriptorPool, DynamicMessage, MessageDescriptor};
use std::time::Duration;
use tonic::codec::{Codec, DecodeBuf, Decoder, EncodeBuf, Encoder};
use tonic::transport::{ClientTlsConfig, Endpoint};
use tonic::Status;

struct DynamicCodec(MessageDescriptor);
impl Codec for DynamicCodec {
    type Encode = DynamicMessage;
    type Decode = DynamicMessage;
    type Encoder = Self;
    type Decoder = Self;
    fn encoder(&mut self) -> Self {
        Self(self.0.clone())
    }
    fn decoder(&mut self) -> Self {
        Self(self.0.clone())
    }
}
impl Encoder for DynamicCodec {
    type Item = DynamicMessage;
    type Error = Status;
    fn encode(
        &mut self,
        item: DynamicMessage,
        dst: &mut EncodeBuf<'_>,
    ) -> std::result::Result<(), Status> {
        item.encode(dst)
            .map_err(|_| Status::invalid_argument("Encoding failed"))
    }
}
impl Decoder for DynamicCodec {
    type Item = DynamicMessage;
    type Error = Status;
    fn decode(
        &mut self,
        src: &mut DecodeBuf<'_>,
    ) -> std::result::Result<Option<DynamicMessage>, Status> {
        DynamicMessage::decode(self.0.clone(), src)
            .map(Some)
            .map_err(|_| Status::data_loss("Invalid protobuf"))
    }
}
fn schema(source: &str) -> Result<DescriptorPool> {
    if source.len() > 262144 {
        return Err("Use a .proto up to 256 KiB.".into());
    }
    let file = protox_parse::parse("input.proto", source).map_err(|_| "Invalid .proto syntax.")?;
    if !file.dependency.is_empty() {
        return Err("Use a self-contained .proto without imports.".into());
    }
    let mut pool = DescriptorPool::new();
    pool.add_file_descriptor_proto(file)
        .map_err(|_| "Unresolved or duplicate protobuf definitions.")?;
    Ok(pool)
}
pub fn methods(source: &str) -> Result<Vec<String>> {
    let pool = schema(source)?;
    let mut names = Vec::new();
    for service in pool.services() {
        for method in service.methods() {
            if !method.is_client_streaming() && !method.is_server_streaming() {
                names.push(format!("{}/{}", service.full_name(), method.name()));
            }
        }
    }
    if names.is_empty() {
        return Err("No unary methods in this file.".into());
    }
    Ok(names)
}
pub async fn invoke(
    address: String,
    method: String,
    plaintext: bool,
    message: String,
    source: String,
) -> Result<String> {
    super::grpc::validate(&address, &method, plaintext)?;
    let pool = schema(&source)?;
    let (service, name) = method.split_once('/').ok_or("Choose a method.")?;
    let service = pool
        .get_service_by_name(service)
        .ok_or("Unknown service.")?;
    let rpc = service
        .methods()
        .find(|m| m.name() == name && !m.is_client_streaming() && !m.is_server_streaming())
        .ok_or("Choose a unary method.")?;
    let mut json = serde_json::Deserializer::from_str(&message);
    let input = DynamicMessage::deserialize(rpc.input(), &mut json)
        .map_err(|_| "The message does not match the protobuf input type.")?;
    json.end().map_err(|_| "Unexpected trailing JSON.")?;
    let scheme = if plaintext { "http" } else { "https" };
    let mut endpoint = Endpoint::from_shared(format!("{scheme}://{address}"))
        .map_err(|_| "Invalid gRPC endpoint.")?;
    if !plaintext {
        endpoint = endpoint
            .tls_config(ClientTlsConfig::new().with_native_roots())
            .map_err(|_| "Unable to configure TLS.")?;
    }
    let path = format!("/{method}")
        .parse()
        .map_err(|_| "Invalid RPC path.")?;
    tokio::time::timeout(Duration::from_secs(25), async {
        let channel = endpoint
            .connect_timeout(Duration::from_secs(5))
            .connect()
            .await
            .map_err(|_| "Connection failed. Check server and TLS.")?;
        let mut client = tonic::client::Grpc::new(channel)
            .max_decoding_message_size(1048576)
            .max_encoding_message_size(1048576);
        client
            .ready()
            .await
            .map_err(|_| "gRPC service unavailable.")?;
        let response = client
            .unary(tonic::Request::new(input), path, DynamicCodec(rpc.output()))
            .await
            .map_err(|e| {
                format!(
                    "gRPC failed ({:?}). Check the server before retrying writes.",
                    e.code()
                )
            })?;
        let output = serde_json::to_string_pretty(response.get_ref())
            .map_err(|_| "Invalid protobuf response.")?;
        if output.len() > 1048576 {
            return Err("JSON response exceeds 1 MiB.".into());
        }
        Ok(output)
    })
    .await
    .map_err(|_| "gRPC timed out. Check the server before retrying writes.")?
}

#[test]
fn local_schema() {
    let input="syntax = \"proto3\"; package demo; message Item { string title = 1; } service Store { rpc Add(Item) returns (Item); rpc Watch(Item) returns (stream Item); }";
    assert_eq!(methods(input).unwrap(), ["demo.Store/Add"]);
    assert!(methods("syntax = \"proto3\"; import \"other.proto\";").is_err());
    assert!(methods("bad").is_err());
}

#[tokio::test]
#[ignore = "requires a loopback socket"]
async fn protocol_loopback_grpc() {
    use tonic::codegen::http::{HeaderMap, Response};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap().to_string();
    let server = tokio::spawn(async move {
        let (socket, _) = listener.accept().await.unwrap();
        let mut connection = h2::server::handshake(socket).await.unwrap();
        let (request, mut respond) = connection.accept().await.unwrap().unwrap();
        assert_eq!(request.uri().path(), "/demo.Store/Add");
        let mut incoming = request.into_body();
        let driver = tokio::spawn(async move { while connection.accept().await.is_some() {} });
        let mut body = Vec::new();
        while let Some(data) = incoming.data().await {
            body.extend_from_slice(&data.unwrap());
        }
        assert_eq!(body, b"\0\0\0\0\x04\x0a\x02hi");
        let response = Response::builder()
            .header("content-type", "application/grpc")
            .body(())
            .unwrap();
        let mut stream = respond.send_response(response, false).unwrap();
        stream.send_data(body.into(), false).unwrap();
        let mut trailers = HeaderMap::new();
        trailers.insert("grpc-status", "0".parse().unwrap());
        stream.send_trailers(trailers).unwrap();
        driver.abort_handle()
    });
    let source = r#"syntax = "proto3"; package demo; message Item { string title = 1; } service Store { rpc Add(Item) returns (Item); }"#;
    let result = invoke(
        address,
        "demo.Store/Add".into(),
        true,
        r#"{"title":"hi"}"#.into(),
        source.into(),
    )
    .await
    .unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&result).unwrap()["title"],
        "hi"
    );
    server.await.unwrap().abort();
}
