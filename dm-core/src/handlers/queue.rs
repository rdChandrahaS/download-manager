use crate::di::{AppContext, BoxFuture, RpcHandler};
use crate::ipc::RpcResponse;
use crate::models::QueueConfig;
use anyhow::{Context, Result};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
struct AddBatchParams {
    pattern_or_urls: String,
    #[serde(default = "default_conns")]
    connections: usize,
    #[serde(default)]
    start_immediately: bool,
    #[serde(default)]
    proxy_url: Option<String>,
}

fn default_conns() -> usize {
    8
}

pub struct AddBatchHandler;
impl RpcHandler for AddBatchHandler {
    fn method(&self) -> &'static str {
        "add_batch"
    }
    fn description(&self) -> &'static str {
        "Expand wildcard pattern or multi-URL list into queue"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let p: AddBatchParams =
                serde_json::from_value(payload).context("Invalid 'add_batch' params")?;
            ctx.manager
                .add_batch(p.pattern_or_urls, p.connections, p.start_immediately, p.proxy_url)
                .await
        })
    }
}

pub struct GetQueueStatusHandler;
impl RpcHandler for GetQueueStatusHandler {
    fn method(&self) -> &'static str {
        "get_queue_status"
    }
    fn description(&self) -> &'static str {
        "Get scheduler queue state and active counts"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, _payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move { ctx.manager.get_queue_status().await })
    }
}

#[derive(Deserialize)]
struct SetQueueConfigParams {
    config: QueueConfig,
}

pub struct SetQueueConfigHandler;
impl RpcHandler for SetQueueConfigHandler {
    fn method(&self) -> &'static str {
        "set_queue_config"
    }
    fn description(&self) -> &'static str {
        "Update queue concurrency, schedule window, and power action"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let p: SetQueueConfigParams =
                serde_json::from_value(payload).context("Invalid 'set_queue_config' params")?;
            ctx.manager.set_queue_config(p.config).await
        })
    }
}

pub struct StartQueueHandler;
impl RpcHandler for StartQueueHandler {
    fn method(&self) -> &'static str {
        "start_queue"
    }
    fn description(&self) -> &'static str {
        "Start scheduled queue processing"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, _payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move { ctx.manager.start_queue().await })
    }
}

pub struct StopQueueHandler;
impl RpcHandler for StopQueueHandler {
    fn method(&self) -> &'static str {
        "stop_queue"
    }
    fn description(&self) -> &'static str {
        "Stop scheduled queue processing"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, _payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move { ctx.manager.stop_queue().await })
    }
}
