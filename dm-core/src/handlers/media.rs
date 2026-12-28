use crate::di::{AppContext, BoxFuture, RpcHandler};
use crate::ipc::RpcResponse;
use crate::tools::grabber;
use anyhow::{Context, Result};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;

#[derive(Deserialize)]
struct ResolveMediaParams {
    url: String,
    #[serde(default)]
    proxy_url: Option<String>,
    #[serde(default)]
    headers: HashMap<String, String>,
}

pub struct ResolveMediaHandler;
impl RpcHandler for ResolveMediaHandler {
    fn method(&self) -> &'static str {
        "resolve_media"
    }
    fn description(&self) -> &'static str {
        "Resolve video/audio/HLS formats via dm-extractor microservice"
    }
    fn handle<'a>(&'a self, _ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let p: ResolveMediaParams =
                serde_json::from_value(payload).context("Invalid 'resolve_media' params")?;
            let (title, items) =
                crate::muxer::resolve_media(&p.url, p.proxy_url.as_deref(), Some(&p.headers))
                    .await?;
            Ok(RpcResponse::ResolvedMedia { title, items })
        })
    }
}

#[derive(Deserialize)]
struct SiteGrabParams {
    url: String,
    #[serde(default = "default_depth")]
    max_depth: usize,
    #[serde(default = "default_true")]
    same_domain: bool,
    #[serde(default)]
    extensions: Vec<String>,
    #[serde(default = "default_pages")]
    max_pages: usize,
    #[serde(default)]
    proxy_url: Option<String>,
}

fn default_depth() -> usize {
    2
}
fn default_true() -> bool {
    true
}
fn default_pages() -> usize {
    40
}

pub struct SiteGrabHandler;
impl RpcHandler for SiteGrabHandler {
    fn method(&self) -> &'static str {
        "site_grab"
    }
    fn description(&self) -> &'static str {
        "Crawl a website and extract downloadable file links"
    }
    fn handle<'a>(&'a self, ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
        Box::pin(async move {
            let p: SiteGrabParams =
                serde_json::from_value(payload).context("Invalid 'site_grab' params")?;
            let (files, pages_scanned) = grabber::crawl_site(
                &p.url,
                p.max_depth,
                p.same_domain,
                &p.extensions,
                p.max_pages,
                ctx.force_ipv4,
                p.proxy_url.as_deref(),
            )
            .await?;
            Ok(RpcResponse::GrabResult {
                files,
                pages_scanned,
            })
        })
    }
}
