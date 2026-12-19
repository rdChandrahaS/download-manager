use serde_json::{json, Value};
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Clone)]
pub struct FormatSelectionParams {
    pub url: String,
    pub max_height: i32,
    pub preferred_codec: String,
    pub audio_pref: String,
    pub audio_only: bool,
    pub proxy_url: Option<String>,
}

/// Abstract media resolution provider interface (decouples Tauri commands from HTTP/CLI backends).
pub trait MediaProvider: Send + Sync {
    fn resolve_media<'a>(
        &'a self,
        url: &'a str,
        proxy_url: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Value, String>>;

    fn resolve_playlist<'a>(
        &'a self,
        url: &'a str,
        proxy_url: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Value, String>>;

    fn select_format<'a>(
        &'a self,
        params: &'a FormatSelectionParams,
    ) -> BoxFuture<'a, Result<Value, String>>;
}

/// Primary provider talking to the decoupled local dm-extractor microservice.
pub struct HttpExtractorProvider {
    base_url: String,
}

impl HttpExtractorProvider {
    pub fn new(base_url: impl Into<String>) -> Self {
        Self {
            base_url: base_url.into().trim_end_matches('/').to_string(),
        }
    }

    async fn post_json(&self, path: &str, body: Value, timeout_secs: u64) -> Result<Value, String> {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(timeout_secs))
            .build()
            .map_err(|e| e.to_string())?;
        let resp = client
            .post(format!("{}{}", self.base_url, path))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Extractor offline or unreachable: {}", e))?;
        if !resp.status().is_success() {
            let txt = resp.text().await.unwrap_or_default();
            return Err(format!("Extractor error: {}", txt));
        }
        resp.json::<Value>().await.map_err(|e| e.to_string())
    }
}

impl MediaProvider for HttpExtractorProvider {
    fn resolve_media<'a>(
        &'a self,
        url: &'a str,
        proxy_url: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            self.post_json("/resolve", json!({ "url": url, "proxy": proxy_url }), 45)
                .await
        })
    }

    fn resolve_playlist<'a>(
        &'a self,
        url: &'a str,
        proxy_url: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            self.post_json(
                "/resolve-playlist",
                json!({ "url": url, "proxy": proxy_url }),
                60,
            )
            .await
        })
    }

    fn select_format<'a>(
        &'a self,
        params: &'a FormatSelectionParams,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            self.post_json(
                "/select-format",
                json!({
                    "url": params.url,
                    "maxHeight": params.max_height,
                    "preferredCodec": params.preferred_codec,
                    "audioPref": params.audio_pref,
                    "audioOnly": params.audio_only,
                    "proxy": params.proxy_url,
                }),
                45,
            )
            .await
        })
    }
}

/// Generic CLI fallback provider using yt-dlp (supports playlists & media on 1,000+ sites).
pub struct YtDlpCliProvider;

impl YtDlpCliProvider {
    fn resolve_entry_url(entry: &Value) -> String {
        let raw = entry
            .get("webpage_url")
            .or_else(|| entry.get("url"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if raw.starts_with("http://") || raw.starts_with("https://") {
            return raw;
        }
        if !raw.is_empty() {
            let ie = entry
                .get("ie_key")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_lowercase();
            if ie.contains("youtube") {
                return format!("https://www.youtube.com/watch?v={}", raw);
            }
        }
        raw
    }

    async fn run_json(args: &[&str], url: &str, proxy_url: Option<&str>) -> Result<Value, String> {
        let mut cmd = tokio::process::Command::new("yt-dlp");
        cmd.args(args);
        if let Some(p) = proxy_url {
            let trimmed = p.trim();
            if !trimmed.is_empty() {
                cmd.args(["--proxy", trimmed]);
            }
        }
        cmd.arg(url);

        let out = cmd
            .output()
            .await
            .map_err(|e| format!("Failed to execute yt-dlp fallback: {}", e))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(format!("yt-dlp failed: {}", err.trim()));
        }
        serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())
    }
}

impl MediaProvider for YtDlpCliProvider {
    fn resolve_media<'a>(
        &'a self,
        url: &'a str,
        proxy_url: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            let raw = Self::run_json(
                &["-4", "--no-playlist", "--no-warnings", "--skip-download", "-J"],
                url,
                proxy_url,
            )
            .await?;
            let title = raw
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("video")
                .to_string();
            let formats = raw
                .get("formats")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();

            let mut best_audio: Option<(f64, String, String)> = None;
            let mut items = Vec::new();
            for f in &formats {
                let furl = match f.get("url").and_then(|v| v.as_str()) {
                    Some(u) if !u.is_empty() => u.to_string(),
                    _ => continue,
                };
                let vcodec = f.get("vcodec").and_then(|v| v.as_str()).unwrap_or("none");
                let acodec = f.get("acodec").and_then(|v| v.as_str()).unwrap_or("none");
                let ext = f.get("ext").and_then(|v| v.as_str()).unwrap_or("mp4").to_string();
                let abr = f.get("abr").and_then(|v| v.as_f64()).unwrap_or(0.0);
                if vcodec == "none" && acodec != "none" {
                    if best_audio.as_ref().map(|a| abr > a.0).unwrap_or(true) {
                        best_audio = Some((abr, furl, ext));
                    }
                }
            }

            for (idx, f) in formats.iter().enumerate() {
                let furl = match f.get("url").and_then(|v| v.as_str()) {
                    Some(u) if !u.is_empty() => u.to_string(),
                    _ => continue,
                };
                let vcodec = f.get("vcodec").and_then(|v| v.as_str()).unwrap_or("none");
                let acodec = f.get("acodec").and_then(|v| v.as_str()).unwrap_or("none");
                let height = f.get("height").and_then(|v| v.as_i64()).unwrap_or(0);
                let ext = f.get("ext").and_then(|v| v.as_str()).unwrap_or("mp4");
                if vcodec != "none" && height > 0 {
                    let has_audio = acodec != "none";
                    let is_manifest = furl.contains(".m3u8") || furl.contains(".mpd");
                    let (kind, audio_url) = if is_manifest {
                        ("hls", None)
                    } else if !has_audio {
                        if let Some((_, ref aurl, _)) = best_audio {
                            ("muxed", Some(aurl.clone()))
                        } else {
                            ("direct", None)
                        }
                    } else {
                        ("direct", None)
                    };
                    items.push(json!({
                        "id": format!("cli-{}-{}", height, idx),
                        "kind": kind,
                        "resolution": format!("{}p", height),
                        "audioQuality": if has_audio || audio_url.is_some() || is_manifest { "Best Audio" } else { "No Audio" },
                        "codec": vcodec,
                        "height": height,
                        "sizeBytes": f.get("filesize").or_else(|| f.get("filesize_approx")).and_then(|v| v.as_u64()).unwrap_or(0),
                        "videoUrl": furl,
                        "audioUrl": audio_url,
                        "ext": if kind == "muxed" || kind == "hls" { "mp4" } else { ext },
                        "title": title,
                        "headers": {}
                    }));
                }
            }
            items.sort_by(|a, b| {
                let ha = a.get("height").and_then(|v| v.as_i64()).unwrap_or(0);
                let hb = b.get("height").and_then(|v| v.as_i64()).unwrap_or(0);
                hb.cmp(&ha)
            });
            Ok(json!({ "title": title, "items": items }))
        })
    }

    fn resolve_playlist<'a>(
        &'a self,
        url: &'a str,
        proxy_url: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            let raw = Self::run_json(
                &["-4", "--flat-playlist", "--dump-single-json", "--no-warnings"],
                url,
                proxy_url,
            )
            .await?;
            let title = raw
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("Playlist")
                .to_string();
            let mut entries = Vec::new();
            let raw_arr = raw
                .get("entries")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_else(|| vec![raw.clone()]);

            for (idx, entry) in raw_arr.iter().enumerate() {
                let id = entry
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| (idx + 1).to_string());
                let eurl = Self::resolve_entry_url(entry);
                if eurl.is_empty() {
                    continue;
                }
                let etitle = entry
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Item")
                    .to_string();
                let duration = entry.get("duration").and_then(|v| v.as_f64());
                entries.push(json!({
                    "id": id,
                    "title": etitle,
                    "url": eurl,
                    "duration": duration
                }));
            }
            Ok(json!({
                "title": title,
                "count": entries.len(),
                "entries": entries
            }))
        })
    }

    fn select_format<'a>(
        &'a self,
        params: &'a FormatSelectionParams,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            let resolved = self
                .resolve_media(&params.url, params.proxy_url.as_deref())
                .await?;
            let items = resolved
                .get("items")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            if items.is_empty() {
                return Err("No downloadable formats found".to_string());
            }
            if params.audio_only {
                if let Some(aud) = items
                    .iter()
                    .find(|i| i.get("kind").and_then(|v| v.as_str()) == Some("audio"))
                {
                    return Ok(aud.clone());
                }
                return Ok(items[0].clone());
            }

            let video_items: Vec<Value> = items
                .into_iter()
                .filter(|i| i.get("kind").and_then(|v| v.as_str()) != Some("audio"))
                .collect();
            if video_items.is_empty() {
                return Err("No downloadable video formats found".to_string());
            }

            let cap = params.max_height as i64;
            let target_h = if cap > 0 {
                video_items
                    .iter()
                    .filter_map(|v| v.get("height").and_then(|h| h.as_i64()))
                    .filter(|&h| h <= cap)
                    .max()
                    .unwrap_or_else(|| {
                        video_items
                            .iter()
                            .filter_map(|v| v.get("height").and_then(|h| h.as_i64()))
                            .min()
                            .unwrap_or(0)
                    })
            } else {
                video_items
                    .iter()
                    .filter_map(|v| v.get("height").and_then(|h| h.as_i64()))
                    .max()
                    .unwrap_or(0)
            };

            let chosen = video_items
                .into_iter()
                .find(|v| v.get("height").and_then(|h| h.as_i64()).unwrap_or(0) == target_h)
                .ok_or_else(|| "No matching resolution found".to_string())?;
            Ok(chosen)
        })
    }
}

/// Chains multiple MediaProvider implementations in priority order (e.g. HTTP extractor -> CLI fallback).
pub struct CompositeMediaProvider {
    providers: Vec<Arc<dyn MediaProvider>>,
}

impl CompositeMediaProvider {
    pub fn new(providers: Vec<Arc<dyn MediaProvider>>) -> Self {
        Self { providers }
    }
}

impl MediaProvider for CompositeMediaProvider {
    fn resolve_media<'a>(
        &'a self,
        url: &'a str,
        proxy_url: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            let mut last_err = String::from("No media providers configured");
            for p in &self.providers {
                match p.resolve_media(url, proxy_url).await {
                    Ok(v) => return Ok(v),
                    Err(e) => last_err = e,
                }
            }
            Err(last_err)
        })
    }

    fn resolve_playlist<'a>(
        &'a self,
        url: &'a str,
        proxy_url: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            let mut last_err = String::from("No media providers configured");
            for p in &self.providers {
                match p.resolve_playlist(url, proxy_url).await {
                    Ok(v) => return Ok(v),
                    Err(e) => last_err = e,
                }
            }
            Err(last_err)
        })
    }

    fn select_format<'a>(
        &'a self,
        params: &'a FormatSelectionParams,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            let mut last_err = String::from("No media providers configured");
            for p in &self.providers {
                match p.select_format(params).await {
                    Ok(v) => return Ok(v),
                    Err(e) => last_err = e,
                }
            }
            Err(last_err)
        })
    }
}
