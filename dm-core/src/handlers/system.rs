use crate::di::{AppContext, BoxFuture, RpcHandler};
use crate::ipc::RpcResponse;
use anyhow::Result;
use serde_json::{json, Value};

pub struct PingHandler;
impl RpcHandler for PingHandler {
    fn method(&self) -> &'static str {
        "ping"
    }
    fn description(&self) -> &'static str {
        "Health check ping"
    }
    fn handle<'a>(&'a self, _ctx: &'a AppContext, _payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async {
            Ok(RpcResponse::Ok {
                message: "pong".into(),
            })
        })
    }
}

pub struct CapabilitiesHandler;
impl RpcHandler for CapabilitiesHandler {
    fn method(&self) -> &'static str {
        "capabilities"
    }
    fn description(&self) -> &'static str {
        "Lists all registered microservice RPC handlers and transport protocol metadata"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, _payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let methods: Vec<Value> = ctx
                .services
                .list_capabilities()
                .into_iter()
                .map(|(name, desc)| json!({ "method": name, "description": desc }))
                .collect();
            Ok(RpcResponse::Data {
                data: json!({
                    "service": "dm-core",
                    "version": env!("CARGO_PKG_VERSION"),
                    "protocol": "protobuf-v3 + ndjson-compat",
                    "handler_count": methods.len(),
                    "handlers": methods
                }),
            })
        })
    }
}
