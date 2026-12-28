use prost::Message;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

pub const PROTO_MAGIC: u8 = 0x50;
const MAX_FRAME_BYTES: usize = 16 * 1024 * 1024;
static REQ_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, PartialEq, Message)]
pub struct RpcEnvelope {
    #[prost(string, tag = "1")]
    pub method: String,
    #[prost(bytes = "vec", tag = "2")]
    pub payload_json: Vec<u8>,
    #[prost(uint64, tag = "3")]
    pub request_id: u64,
}

#[derive(Clone, PartialEq, Message)]
pub struct RpcReply {
    #[prost(bool, tag = "1")]
    pub ok: bool,
    #[prost(bytes = "vec", tag = "2")]
    pub payload_json: Vec<u8>,
    #[prost(string, tag = "3")]
    pub error: String,
    #[prost(uint64, tag = "4")]
    pub request_id: u64,
}

#[derive(Clone, PartialEq, Message)]
pub struct SegmentSnapshotProto {
    #[prost(int64, tag = "1")]
    pub id: i64,
    #[prost(uint64, tag = "2")]
    pub start: u64,
    #[prost(uint64, tag = "3")]
    pub end: u64,
    #[prost(uint64, tag = "4")]
    pub current: u64,
    #[prost(string, tag = "5")]
    pub state: String,
}

#[derive(Clone, PartialEq, Message)]
pub struct TaskProgressProto {
    #[prost(int64, tag = "1")]
    pub download_id: i64,
    #[prost(string, tag = "2")]
    pub filepath: String,
    #[prost(string, tag = "3")]
    pub status: String,
    #[prost(uint64, tag = "4")]
    pub downloaded_bytes: u64,
    #[prost(bool, tag = "5")]
    pub has_total_size: bool,
    #[prost(uint64, tag = "6")]
    pub total_size: u64,
    #[prost(uint64, tag = "7")]
    pub speed_bps: u64,
    #[prost(bool, tag = "8")]
    pub has_eta_secs: bool,
    #[prost(uint64, tag = "9")]
    pub eta_secs: u64,
    #[prost(uint32, tag = "10")]
    pub streaming_conns: u32,
    #[prost(uint32, tag = "11")]
    pub connecting_conns: u32,
    #[prost(uint32, tag = "12")]
    pub max_conns: u32,
    #[prost(message, repeated, tag = "13")]
    pub segments: Vec<SegmentSnapshotProto>,
}

async fn write_frame<W, M>(writer: &mut W, msg: &M) -> Result<(), String>
where
    W: AsyncWrite + Unpin,
    M: Message,
{
    let bytes = msg.encode_to_vec();
    let len = bytes.len() as u32;
    writer
        .write_all(&len.to_be_bytes())
        .await
        .map_err(|e| e.to_string())?;
    writer
        .write_all(&bytes)
        .await
        .map_err(|e| e.to_string())?;
    writer.flush().await.map_err(|e| e.to_string())?;
    Ok(())
}

async fn read_frame<R, M>(reader: &mut R) -> Result<M, String>
where
    R: AsyncRead + Unpin,
    M: Message + Default,
{
    let mut len_buf = [0u8; 4];
    reader
        .read_exact(&mut len_buf)
        .await
        .map_err(|e| e.to_string())?;
    let len = u32::from_be_bytes(len_buf) as usize;
    if len > MAX_FRAME_BYTES {
        return Err(format!("Protobuf frame too large ({} bytes)", len));
    }
    let mut payload = vec![0u8; len];
    reader
        .read_exact(&mut payload)
        .await
        .map_err(|e| e.to_string())?;
    M::decode(payload.as_slice()).map_err(|e| format!("Protobuf decode error: {}", e))
}

/// Sends a Protobuf v3 RPC request over Unix socket or Named Pipe and decodes the reply.
pub async fn send_proto_rpc<IO>(mut stream: IO, payload: Value) -> Result<Value, String>
where
    IO: AsyncRead + AsyncWrite + Unpin,
{
    let method = payload
        .get("method")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing RPC method".to_string())?
        .to_string();
    let payload_json = serde_json::to_vec(&payload).map_err(|e| e.to_string())?;
    let req_id = REQ_COUNTER.fetch_add(1, Ordering::Relaxed);

    stream
        .write_all(&[PROTO_MAGIC])
        .await
        .map_err(|e| e.to_string())?;
    write_frame(
        &mut stream,
        &RpcEnvelope {
            method,
            payload_json,
            request_id: req_id,
        },
    )
    .await?;

    let reply: RpcReply = read_frame(&mut stream).await?;
    if !reply.ok {
        return Err(if reply.error.is_empty() {
            "Unknown microservice error".to_string()
        } else {
            reply.error
        });
    }

    let parsed: Value = serde_json::from_slice(&reply.payload_json).map_err(|e| e.to_string())?;
    if parsed.get("type").and_then(|v| v.as_str()) == Some("error") {
        let msg = parsed
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Unknown daemon error");
        return Err(msg.to_string());
    }
    Ok(parsed)
}

/// Subscribes to high-frequency binary Protobuf `TaskProgressProto` telemetry frames.
pub async fn consume_proto_progress_stream<IO>(app: &AppHandle, stream: IO)
where
    IO: AsyncRead + AsyncWrite + Unpin,
{
    let (mut read_half, mut write_half) = tokio::io::split(stream);
    if write_half.write_all(&[PROTO_MAGIC]).await.is_err() {
        return;
    }
    let sub_env = RpcEnvelope {
        method: "subscribe".to_string(),
        payload_json: Vec::new(),
        request_id: 0,
    };
    if write_frame(&mut write_half, &sub_env).await.is_err() {
        return;
    }

    let _ = app.emit("dm-daemon-status", true);
    loop {
        match read_frame::<_, TaskProgressProto>(&mut read_half).await {
            Ok(p) => {
                let segs: Vec<Value> = p
                    .segments
                    .into_iter()
                    .map(|s| {
                        json!({
                            "id": s.id,
                            "start": s.start,
                            "end": s.end,
                            "current": s.current,
                            "state": s.state,
                        })
                    })
                    .collect();

                let ev = json!({
                    "type": "progress",
                    "download_id": p.download_id,
                    "filepath": p.filepath,
                    "status": p.status,
                    "downloaded_bytes": p.downloaded_bytes,
                    "total_size": if p.has_total_size { Some(p.total_size) } else { None },
                    "speed_bps": p.speed_bps,
                    "eta_secs": if p.has_eta_secs { Some(p.eta_secs) } else { None },
                    "streaming_conns": p.streaming_conns,
                    "connecting_conns": p.connecting_conns,
                    "max_conns": p.max_conns,
                    "segments": segs,
                });
                let _ = app.emit("dm-progress", ev);
            }
            Err(_) => break,
        }
    }
}
