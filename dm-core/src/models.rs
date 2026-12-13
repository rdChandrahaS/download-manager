use std::sync::{Arc, Mutex};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum DownloadStatus {
    Queued,
    Downloading,
    Paused,
    Completed,
    Failed,
}

impl DownloadStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Queued => "QUEUED",
            Self::Downloading => "DOWNLOADING",
            Self::Paused => "PAUSED",
            Self::Completed => "COMPLETED",
            Self::Failed => "FAILED",
        }
    }

    pub fn from_str(s: &str) -> Self {
        match s {
            "QUEUED" => Self::Queued,
            "DOWNLOADING" => Self::Downloading,
            "PAUSED" => Self::Paused,
            "COMPLETED" => Self::Completed,
            "FAILED" => Self::Failed,
            _ => Self::Paused,
        }
    }
}

#[derive(Debug, Clone)]
pub struct DownloadTask {
    pub id: i64,
    pub url: String,
    pub filepath: String,
    pub total_size: Option<u64>,
    pub supports_range: bool,
    pub etag: Option<String>,
    pub referer: Option<String>,
    pub headers_json: Option<String>,
    pub status: DownloadStatus,
}

#[derive(Debug, Clone)]
pub struct SegmentRecord {
    pub id: i64,
    pub download_id: i64,
    pub start_byte: u64,
    pub current_byte: u64,
    pub end_byte: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SegmentState {
    Pending,
    Connecting,
    Downloading,
    Done,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SegmentSnapshot {
    pub id: i64,
    pub start: u64,
    pub current: u64,
    pub end: u64,
    pub state: SegmentState,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskProgress {
    pub download_id: i64,
    pub filepath: String,
    pub status: DownloadStatus,
    pub downloaded_bytes: u64,
    pub total_size: Option<u64>,
    pub speed_bps: u64,
    pub eta_secs: Option<u64>,
    pub streaming_conns: usize,
    pub connecting_conns: usize,
    pub max_conns: usize,
    pub segments: Vec<SegmentSnapshot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskSummary {
    pub id: i64,
    pub url: String,
    pub filepath: String,
    pub total_size: Option<u64>,
    pub downloaded_bytes: u64,
    pub supports_range: bool,
    pub etag: Option<String>,
    pub referer: Option<String>,
    pub status: DownloadStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PowerAction {
    #[default]
    None,
    Suspend,
    PowerOff,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueueConfig {
    pub max_concurrent: usize,
    pub start_time: Option<String>,
    pub stop_time: Option<String>,
    pub power_action: PowerAction,
}

impl Default for QueueConfig {
    fn default() -> Self {
        Self {
            max_concurrent: 2,
            start_time: None,
            stop_time: None,
            power_action: PowerAction::None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueueState {
    pub running: bool,
    pub queued_count: usize,
    pub active_count: usize,
    pub config: QueueConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrabbedFile {
    pub url: String,
    pub filename: String,
    pub ext: String,
}

#[derive(Debug, Clone)]
pub struct LiveSegment {
    pub id: i64,
    pub start: u64,
    pub bounds: Arc<Mutex<SegmentBounds>>,
}

impl LiveSegment {
    pub fn new(rec: &SegmentRecord) -> Self {
        Self {
            id: rec.id,
            start: rec.start_byte,
            bounds: Arc::new(Mutex::new(SegmentBounds {
                current: rec.current_byte,
                end: rec.end_byte,
            })),
        }
    }

    pub fn remaining(&self) -> u64 {
        let b = self.bounds.lock().unwrap();
        if b.current <= b.end {
            b.end - b.current + 1
        } else {
            0
        }
    }

    pub fn snapshot(&self) -> (u64, u64) {
        let b = self.bounds.lock().unwrap();
        (b.current, b.end)
    }
}

#[derive(Debug)]
pub struct ProbeInfo {
    pub final_url: String,
    pub filename: String,
    pub total_size: Option<u64>,
    pub supports_range: bool,
    pub etag: Option<String>,
}

#[derive(Debug)]
pub struct SegmentBounds {
    pub current: u64,
    pub end: u64,
}
