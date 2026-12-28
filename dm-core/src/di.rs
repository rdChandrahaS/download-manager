use crate::ipc::RpcResponse;
use crate::manager::DownloadManager;
use anyhow::{anyhow, Result};
use serde_json::Value;
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Dependency-injected microservice RPC handler trait.
/// To add a new backend feature:
///   1. Create `dm-core/src/handlers/my_feature.rs` implementing `RpcHandler`
///   2. Add 1 line `reg.register(Arc::new(my_feature::MyFeatureHandler));` in `handlers/mod.rs`
pub trait RpcHandler: Send + Sync {
    fn method(&self) -> &'static str;
    fn description(&self) -> &'static str {
        "Microservice RPC handler"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>>;
}

/// Shared DI container injected into every microservice RPC handler.
#[derive(Clone)]
pub struct AppContext {
    pub manager: DownloadManager,
    pub force_ipv4: bool,
    pub services: Arc<ServiceRegistry>,
}

/// Dynamic plugin-style registry mapping RPC method names -> `Arc<dyn RpcHandler>`.
#[derive(Default)]
pub struct ServiceRegistry {
    handlers: HashMap<&'static str, Arc<dyn RpcHandler>>,
}

impl ServiceRegistry {
    pub fn new() -> Self {
        Self {
            handlers: HashMap::new(),
        }
    }

    pub fn register(&mut self, handler: Arc<dyn RpcHandler>) {
        self.handlers.insert(handler.method(), handler);
    }

    pub fn list_capabilities(&self) -> Vec<(&'static str, &'static str)> {
        let mut out: Vec<_> = self
            .handlers
            .values()
            .map(|h| (h.method(), h.description()))
            .collect();
        out.sort_by_key(|(m, _)| *m);
        out
    }

    pub async fn dispatch(
        &self,
        method: &str,
        ctx: &AppContext,
        payload: Value,
    ) -> Result<RpcResponse> {
        let Some(handler) = self.handlers.get(method) else {
            return Err(anyhow!("Unknown microservice RPC method '{}'", method));
        };
        handler.handle(ctx, payload).await
    }
}
