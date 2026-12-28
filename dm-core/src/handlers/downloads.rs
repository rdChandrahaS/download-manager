use crate::di::{AppContext, BoxFuture, RpcHandler};
use crate::ipc::RpcResponse;
use anyhow::{Context, Result};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;

#[derive(Deserialize)]
struct AddParams {
    url: String,
    #[serde(default)]
    output: Option<String>,
    #[serde(default)]
    filename: Option<String>,
    #[serde(default = "default_conns")]
    connections: usize,
    #[serde(default)]
    limit_kbps: u64,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    referer: Option<String>,
    #[serde(default)]
    proxy_url: Option<String>,
}

fn default_conns() -> usize {
    8
}

pub struct AddDownloadHandler;
impl RpcHandler for AddDownloadHandler {
    fn method(&self) -> &'static str {
        "add"
    }
    fn description(&self) -> &'static str {
        "Start a multi-connection HTTP/HTTPS download"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let p: AddParams = serde_json::from_value(payload).context("Invalid 'add' params")?;
            ctx.manager
                .add_download(
                    p.url,
                    p.output,
                    p.filename,
                    p.connections,
                    p.limit_kbps,
                    p.headers,
                    p.referer,
                    p.proxy_url,
                )
                .await
        })
    }
}

#[derive(Deserialize)]
struct AddMuxedParams {
    video_url: String,
    audio_url: String,
    #[serde(default)]
    output: Option<String>,
    filename: String,
    #[serde(default = "default_conns")]
    connections: usize,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    referer: Option<String>,
    #[serde(default)]
    proxy_url: Option<String>,
}

pub struct AddMuxedHandler;
impl RpcHandler for AddMuxedHandler {
    fn method(&self) -> &'static str {
        "add_muxed"
    }
    fn description(&self) -> &'static str {
        "Download split video/audio streams and mux losslessly"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let p: AddMuxedParams = serde_json::from_value(payload).context("Invalid 'add_muxed' params")?;
            ctx.manager
                .add_muxed(
                    p.video_url,
                    p.audio_url,
                    p.output,
                    p.filename,
                    p.connections,
                    p.headers,
                    p.referer,
                    p.proxy_url,
                )
                .await
        })
    }
}

#[derive(Deserialize)]
struct AddHlsParams {
    url: String,
    #[serde(default)]
    output: Option<String>,
    filename: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    referer: Option<String>,
    #[serde(default)]
    proxy_url: Option<String>,
}

pub struct AddHlsHandler;
impl RpcHandler for AddHlsHandler {
    fn method(&self) -> &'static str {
        "add_hls"
    }
    fn description(&self) -> &'static str {
        "Capture chunked HLS (.m3u8) or DASH (.mpd) stream with live telemetry"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let p: AddHlsParams = serde_json::from_value(payload).context("Invalid 'add_hls' params")?;
            ctx.manager
                .add_hls(p.url, p.output, p.filename, p.headers, p.referer, p.proxy_url)
                .await
        })
    }
}

#[derive(Deserialize)]
struct RefreshUrlParams {
    id: i64,
    new_url: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    referer: Option<String>,
    #[serde(default = "default_conns")]
    connections: usize,
    #[serde(default)]
    proxy_url: Option<String>,
}

pub struct RefreshUrlHandler;
impl RpcHandler for RefreshUrlHandler {
    fn method(&self) -> &'static str {
        "refresh_url"
    }
    fn description(&self) -> &'static str {
        "Refresh expired download link without losing partial bytes"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let p: RefreshUrlParams =
                serde_json::from_value(payload).context("Invalid 'refresh_url' params")?;
            ctx.manager
                .refresh_url(p.id, p.new_url, p.headers, p.referer, p.connections, p.proxy_url)
                .await
        })
    }
}

#[derive(Deserialize)]
struct IdParam {
    id: i64,
}

pub struct PauseHandler;
impl RpcHandler for PauseHandler {
    fn method(&self) -> &'static str {
        "pause"
    }
    fn description(&self) -> &'static str {
        "Pause an active download task"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let p: IdParam = serde_json::from_value(payload).context("Invalid 'pause' params")?;
            ctx.manager.pause(p.id).await
        })
    }
}

#[derive(Deserialize)]
struct ResumeParams {
    id: i64,
    #[serde(default = "default_conns")]
    connections: usize,
    #[serde(default)]
    limit_kbps: Option<u64>,
    #[serde(default)]
    proxy_url: Option<String>,
}

pub struct ResumeHandler;
impl RpcHandler for ResumeHandler {
    fn method(&self) -> &'static str {
        "resume"
    }
    fn description(&self) -> &'static str {
        "Resume a paused, failed, or queued task"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let p: ResumeParams = serde_json::from_value(payload).context("Invalid 'resume' params")?;
            ctx.manager
                .resume(p.id, p.connections, p.limit_kbps, p.proxy_url)
                .await
        })
    }
}

#[derive(Deserialize)]
struct SetLimitParams {
    #[serde(default)]
    id: Option<i64>,
    limit_kbps: u64,
}

pub struct SetLimitHandler;
impl RpcHandler for SetLimitHandler {
    fn method(&self) -> &'static str {
        "set_limit"
    }
    fn description(&self) -> &'static str {
        "Apply global or per-task bandwidth cap"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let p: SetLimitParams =
                serde_json::from_value(payload).context("Invalid 'set_limit' params")?;
            ctx.manager.set_limit(p.id, p.limit_kbps).await
        })
    }
}

pub struct ListHandler;
impl RpcHandler for ListHandler {
    fn method(&self) -> &'static str {
        "list"
    }
    fn description(&self) -> &'static str {
        "List all tracked downloads"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, _payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move { ctx.manager.list().await })
    }
}

#[derive(Deserialize)]
struct RemoveParams {
    id: i64,
    #[serde(default)]
    delete_file: bool,
}

pub struct RemoveHandler;
impl RpcHandler for RemoveHandler {
    fn method(&self) -> &'static str {
        "remove"
    }
    fn description(&self) -> &'static str {
        "Remove a download task (and optionally delete file on disk)"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let p: RemoveParams = serde_json::from_value(payload).context("Invalid 'remove' params")?;
            ctx.manager.remove(p.id, p.delete_file).await
        })
    }
}
