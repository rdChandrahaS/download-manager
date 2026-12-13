use anyhow::{Context, Result};
use reqwest::{Client, Proxy};
use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

pub fn build_http_client(force_ipv4: bool, proxy_url: Option<&str>) -> Result<Client> {
    let mut builder = Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .user_agent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36");

    if force_ipv4 {
        builder = builder.local_address(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
    }

    if let Some(raw) = proxy_url.map(str::trim).filter(|s| !s.is_empty()) {
        let proxy = Proxy::all(raw).with_context(|| format!("Invalid proxy URL: {}", raw))?;
        builder = builder.proxy(proxy);
    }

    builder.build().context("Failed to build HTTP client")
}