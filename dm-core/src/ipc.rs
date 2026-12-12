use crate::db::Database;
use crate::models::{TaskProgress, TaskSummary};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;

pub fn default_socket_path() -> Result<PathBuf> {
    Ok(Database::data_dir()?.join("daemon.sock"))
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
    },
    Pause {
        id: i64,
    },
    Resume {
        id: i64,
        connections: usize,
        limit_kbps: Option<u64>,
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
    AddMuxed {
        video_url: String,
        audio_url: String,
        filename: String,
        connections: usize,
        #[serde(default)]
        headers: HashMap<String, String>,
        referer: Option<String>,
    },
    AddHls {
        url: String,
        filename: String,
        #[serde(default)]
        headers: HashMap<String, String>,
        referer: Option<String>,
    },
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
    Progress(TaskProgress),
    Error {
        message: String,
    },
}