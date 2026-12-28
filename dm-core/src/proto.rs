use crate::models::{DownloadStatus, SegmentSnapshot, SegmentState, TaskProgress};
use anyhow::{anyhow, Result};
use prost::Message;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

/// Magic prefix byte ('P') that switches an IPC connection into binary Protobuf v3 mode.
/// Connections starting with '{' remain 100% compatible with legacy NDJSON clients.
pub const PROTO_MAGIC: u8 = 0x50;
const MAX_FRAME_BYTES: usize = 16 * 1024 * 1024;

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

fn status_to_str(status: &DownloadStatus) -> &'static str {
    match status {
        DownloadStatus::Queued => "QUEUED",
        DownloadStatus::Downloading => "DOWNLOADING",
        DownloadStatus::Paused => "PAUSED",
        DownloadStatus::Completed => "COMPLETED",
        DownloadStatus::Failed => "FAILED",
    }
}

fn seg_state_to_str(state: &SegmentState) -> &'static str {
    match state {
        SegmentState::Connecting => "connecting",
        SegmentState::Downloading => "streaming",
        SegmentState::Pending => "idle",       
        SegmentState::Done => "done",
    }
}

impl From<&TaskProgress> for TaskProgressProto {
    fn from(p: &TaskProgress) -> Self {
        Self {
            download_id: p.download_id,
            filepath: p.filepath.clone(),
            status: status_to_str(&p.status).to_string(),
            downloaded_bytes: p.downloaded_bytes,
            has_total_size: p.total_size.is_some(),
            total_size: p.total_size.unwrap_or(0),
            speed_bps: p.speed_bps,
            has_eta_secs: p.eta_secs.is_some(),
            eta_secs: p.eta_secs.unwrap_or(0),
            streaming_conns: p.streaming_conns as u32,
            connecting_conns: p.connecting_conns as u32,
            max_conns: p.max_conns as u32,
            segments: p
                .segments
                .iter()
                .map(|s: &SegmentSnapshot| SegmentSnapshotProto {
                    id: s.id,
                    start: s.start,
                    end: s.end,
                    current: s.current,
                    state: seg_state_to_str(&s.state).to_string(),
                })
                .collect(),
        }
    }
}

pub async fn write_proto_frame<W, M>(writer: &mut W, msg: &M) -> Result<()>
where
    W: AsyncWrite + Unpin,
    M: Message,
{
    let bytes = msg.encode_to_vec();
    let len = bytes.len() as u32;
    writer.write_all(&len.to_be_bytes()).await?;
    writer.write_all(&bytes).await?;
    writer.flush().await?;
    Ok(())
}

pub async fn read_proto_frame<R, M>(reader: &mut R) -> Result<M>
where
    R: AsyncRead + Unpin,
    M: Message + Default,
{
    let mut len_buf = [0u8; 4];
    reader.read_exact(&mut len_buf).await?;
    let len = u32::from_be_bytes(len_buf) as usize;
    if len > MAX_FRAME_BYTES {
        return Err(anyhow!("Protobuf frame exceeds maximum size ({} bytes)", len));
    }
    let mut payload = vec![0u8; len];
    reader.read_exact(&mut payload).await?;
    M::decode(payload.as_slice()).map_err(|e| anyhow!("Protobuf decode error: {}", e))
}
