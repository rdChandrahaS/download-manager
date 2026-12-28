use crate::models::{GrabbedFile, QueueConfig, QueueState, TaskProgress, TaskSummary};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[cfg(unix)]
use anyhow::Result;
#[cfg(unix)]
use std::path::PathBuf;

#[cfg(unix)]
pub fn default_socket_path() -> Result<PathBuf> {
    Ok(crate::os::data_dir()?.join("daemon.sock"))
}

#[cfg(windows)]
pub fn default_pipe_name() -> &'static str {
    crate::os::WINDOWS_PIPE_NAME
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResolvedFormat {
    pub id: String,
    pub kind: String,
    pub resolution: String,
    #[serde(rename = "audioQuality")]
    pub audio_quality: String,
    pub codec: String,
    pub height: i64,
    #[serde(rename = "sizeBytes")]
    pub size_bytes: u64,
    #[serde(rename = "videoUrl")]
    pub video_url: String,
    #[serde(rename = "audioUrl")]
    pub audio_url: Option<String>,
    pub ext: String,
    pub title: String,
    pub headers: HashMap<String, String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "method", rename_all = "snake_case")]
pub enum RpcRequest {
    Ping,
    Add {
        url: String,
        output: Option<String>,
        #[serde(default)]
        filename: Option<String>,
        connections: usize,
        limit_kbps: u64,
        #[serde(default)]
        headers: HashMap<String, String>,
        referer: Option<String>,
        #[serde(default)]
        proxy_url: Option<String>,
    },
    AddMuxed {
        video_url: String,
        audio_url: String,
        #[serde(default)]
        output: Option<String>,
        filename: String,
        connections: usize,
        #[serde(default)]
        headers: HashMap<String, String>,
        referer: Option<String>,
        #[serde(default)]
        proxy_url: Option<String>,
    },
    AddHls {
        url: String,
        #[serde(default)]
        output: Option<String>,
        filename: String,
        #[serde(default)]
        headers: HashMap<String, String>,
        referer: Option<String>,
        #[serde(default)]
        proxy_url: Option<String>,
    },
    AddBatch {
        pattern_or_urls: String,
        connections: usize,
        start_immediately: bool,
        #[serde(default)]
        proxy_url: Option<String>,
    },
    RefreshUrl {
        id: i64,
        new_url: String,
        #[serde(default)]
        headers: HashMap<String, String>,
        referer: Option<String>,
        connections: usize,
        #[serde(default)]
        proxy_url: Option<String>,
    },
    GetQueueStatus,
    SetQueueConfig {
        config: QueueConfig,
    },
    StartQueue,
    StopQueue,
    SiteGrab {
        url: String,
        max_depth: usize,
        same_domain: bool,
        extensions: Vec<String>,
        max_pages: usize,
        #[serde(default)]
        proxy_url: Option<String>,
    },
    ResolveMedia {
        url: String,
        #[serde(default)]
        proxy_url: Option<String>,
        #[serde(default)]
        headers: HashMap<String, String>,
    },
    Pause {
        id: i64,
    },
    Resume {
        id: i64,
        connections: usize,
        limit_kbps: Option<u64>,
        #[serde(default)]
        proxy_url: Option<String>,
    },
    SetLimit {
        id: Option<i64>,
        limit_kbps: u64,
    },
    List,
    Remove {
        id: i64,
        delete_file: bool,
    },
    Subscribe,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RpcResponse {
    Ok {
        message: String,
    },
    TaskCreated {
        id: i64,
        filepath: String,
        total_size: Option<u64>,
        supports_range: bool,
    },
    TaskList {
        tasks: Vec<TaskSummary>,
    },
    ResolvedMedia {
        title: String,
        items: Vec<ResolvedFormat>,
    },
    QueueStatus(QueueState),
    GrabResult {
        files: Vec<GrabbedFile>,
        pages_scanned: usize,
    },
    Progress(TaskProgress),
    Data {
        data: serde_json::Value,
    },
    Error {
        message: String,
    },
}