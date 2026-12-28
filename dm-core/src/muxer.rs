use crate::ipc::ResolvedFormat;
use crate::models::{DownloadStatus, TaskProgress};
use anyhow::{anyhow, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::broadcast;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HlsOutcome {
    Completed,
    Cancelled,
}

#[derive(Deserialize)]
struct ExtractorResponse {
    title: String,
    items: Vec<ResolvedFormat>,
}

/// Calls the decoupled dm-extractor microservice first; falls back to direct yt-dlp if offline.
pub async fn resolve_media(
    url: &str,
    proxy_url: Option<&str>,
    headers: Option<&HashMap<String, String>>,
) -> Result<(String, Vec<ResolvedFormat>)> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(35))
        .build()?;

    match client
        .post("http://127.0.0.1:17890/resolve")
        .json(&json!({ "url": url, "proxy": proxy_url, "headers": headers }))
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            let parsed: ExtractorResponse = resp
                .json()
                .await
                .context("Invalid JSON from dm-extractor microservice")?;
            return Ok((parsed.title, parsed.items));
        }
        Ok(resp) => {
            let txt = resp.text().await.unwrap_or_default();
            eprintln!("[dm-core] dm-extractor returned error ({}), falling back to local yt-dlp", txt);
        }
        Err(_) => {
            eprintln!("[dm-core] dm-extractor offline on :17890, falling back to local yt-dlp");
        }
    }

    resolve_with_ytdlp_fallback(url, proxy_url).await
}

/// Losslessly muxes separated video and audio tracks into MP4 or MKV (zero re-encoding).
pub async fn mux_video_audio(
    video_path: &Path,
    audio_path: &Path,
    output_path: &Path,
) -> Result<()> {
    let mut cmd = Command::new("ffmpeg");
    cmd.arg("-y")
        .arg("-loglevel")
        .arg("error")
        .arg("-i")
        .arg(video_path)
        .arg("-i")
        .arg(audio_path)
        .arg("-c")
        .arg("copy");

    let is_mp4 = output_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("mp4"))
        .unwrap_or(false);
    if is_mp4 {
        cmd.arg("-movflags").arg("+faststart");
    }

    let status = cmd
        .arg(output_path)
        .status()
        .await
        .context("Failed to execute ffmpeg")?;

    if !status.success() {
        return Err(anyhow!("ffmpeg mux failed with exit status {}", status));
    }
    Ok(())
}

/// Measures total bytes written so far for an HLS/DASH output file and any sibling .part/fragment files.
fn measure_output_bytes(output_path: &Path) -> u64 {
    let mut total = std::fs::metadata(output_path).map(|m| m.len()).unwrap_or(0);
    let Some(parent) = output_path.parent() else {
        return total;
    };
    let base_name = output_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let stem = output_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if base_name.is_empty() && stem.is_empty() {
        return total;
    }
    let stem_frag_prefix = format!("{}.f", stem);
    if let Ok(entries) = std::fs::read_dir(parent) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p == output_path {
                continue;
            }
            if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                let is_related = (!base_name.is_empty() && name.starts_with(base_name))
                    || (!stem.is_empty() && name.starts_with(&stem_frag_prefix));
                if is_related && !name.ends_with(".ytdl") {
                    if let Ok(meta) = entry.metadata() {
                        if meta.is_file() {
                            total = total.saturating_add(meta.len());
                        }
                    }
                }
            }
        }
    }
    total
}

fn emit_hls_progress(
    event_tx: &broadcast::Sender<TaskProgress>,
    task_id: i64,
    filepath: &str,
    downloaded_bytes: u64,
    speed_bps: u64,
    connecting: bool,
) {
    let _ = event_tx.send(TaskProgress {
        download_id: task_id,
        filepath: filepath.to_string(),
        status: DownloadStatus::Downloading,
        downloaded_bytes,
        total_size: None,
        speed_bps,
        eta_secs: None,
        streaming_conns: if connecting { 0 } else { 1 },
        connecting_conns: if connecting { 1 } else { 0 },
        max_conns: 1,
        segments: vec![],
    });
}

/// Captures an HLS (.m3u8) or DASH (.mpd) stream losslessly with live speed/byte telemetry,
/// clean cancellation, and HTTP/SOCKS5 manual proxy support.
#[allow(clippy::too_many_arguments)]
pub async fn download_hls(
    task_id: i64,
    playlist_url: &str,
    output_path: &Path,
    headers: &HashMap<String, String>,
    referer: Option<&str>,
    proxy_url: Option<&str>,
    cancel: CancellationToken,
    event_tx: broadcast::Sender<TaskProgress>,
) -> Result<HlsOutcome> {
    let filepath_str = output_path.to_string_lossy().to_string();
    emit_hls_progress(&event_tx, task_id, &filepath_str, 0, 0, true);

    let mut header_blob = String::new();
    let mut user_agent =
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            .to_string();

    for (k, v) in headers {
        if k.eq_ignore_ascii_case("user-agent") {
            user_agent = v.clone();
        } else {
            header_blob.push_str(&format!("{}: {}\r\n", k, v));
        }
    }
    if let Some(ref_url) = referer {
        if !headers.keys().any(|k| k.eq_ignore_ascii_case("referer")) {
            header_blob.push_str(&format!("Referer: {}\r\n", ref_url));
        }
    }

    let clean_proxy = proxy_url.map(str::trim).filter(|s| !s.is_empty());
    let is_socks_proxy = clean_proxy
        .map(|p| p.to_lowercase().starts_with("socks"))
        .unwrap_or(false);
    let is_dash = playlist_url.to_lowercase().contains(".mpd");

    // Try fast lossless ffmpeg remux for HLS unless DASH or SOCKS5 proxy (yt-dlp handles SOCKS5 & DASH natively)
    if !is_dash && !is_socks_proxy {
        let mut cmd = Command::new("ffmpeg");
        cmd.arg("-y")
            .arg("-loglevel")
            .arg("error")
            .arg("-nostats")
            .arg("-progress")
            .arg("pipe:1")
            .arg("-user_agent")
            .arg(&user_agent);

        if let Some(proxy) = clean_proxy {
            cmd.arg("-http_proxy").arg(proxy);
            cmd.env("http_proxy", proxy)
                .env("https_proxy", proxy)
                .env("HTTP_PROXY", proxy)
                .env("HTTPS_PROXY", proxy)
                .env("ALL_PROXY", proxy)
                .env("all_proxy", proxy);
        }

        if !header_blob.is_empty() {
            cmd.arg("-headers").arg(&header_blob);
        }

        cmd.arg("-protocol_whitelist")
            .arg("file,http,https,tcp,tls,crypto")
            .arg("-i")
            .arg(playlist_url)
            .arg("-c")
            .arg("copy")
            .arg("-movflags")
            .arg("+faststart")
            .arg(output_path)
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        if let Ok(mut child) = cmd.spawn() {
            let mut reader = child.stdout.take().map(|out| BufReader::new(out).lines());
            let mut ticker = tokio::time::interval(Duration::from_millis(500));
            let mut last_tick = Instant::now();
            let mut last_bytes = 0u64;
            let mut reported_bytes = 0u64;
            let mut smooth_speed = 0.0f64;

            loop {
                tokio::select! {
                    _ = cancel.cancelled() => {
                        let _ = child.kill().await;
                        let _ = child.wait().await;
                        return Ok(HlsOutcome::Cancelled);
                    }
                    line_res = async {
                        match reader.as_mut() {
                            Some(r) => r.next_line().await,
                            None => std::future::pending().await,
                        }
                    } => {
                        match line_res {
                            Ok(Some(line)) => {
                                if let Some(val) = line.strip_prefix("total_size=") {
                                    if let Ok(n) = val.trim().parse::<u64>() {
                                        reported_bytes = reported_bytes.max(n);
                                    }
                                }
                            }
                            Ok(None) | Err(_) => {
                                reader = None;
                            }
                        }
                    }
                    _ = ticker.tick() => {
                        let disk_bytes = measure_output_bytes(output_path);
                        let cur_bytes = reported_bytes.max(disk_bytes);
                        let dt = last_tick.elapsed().as_secs_f64().max(0.05);
                        let delta = cur_bytes.saturating_sub(last_bytes);
                        let inst = delta as f64 / dt;
                        smooth_speed = if smooth_speed == 0.0 {
                            inst
                        } else {
                            smooth_speed * 0.45 + inst * 0.55
                        };
                        last_bytes = cur_bytes;
                        last_tick = Instant::now();
                        emit_hls_progress(
                            &event_tx,
                            task_id,
                            &filepath_str,
                            cur_bytes,
                            smooth_speed as u64,
                            false,
                        );
                    }
                    status_res = child.wait() => {
                        if let Ok(status) = status_res {
                            if status.success() {
                                return Ok(HlsOutcome::Completed);
                            }
                        }
                        break;
                    }
                }
            }
        }
    }

    if cancel.is_cancelled() {
        return Ok(HlsOutcome::Cancelled);
    }

    // Parallel chunk download + join/mux fallback via yt-dlp (handles DASH .mpd, SOCKS5, and multi-track HLS)
    let ytdlp_bin = find_ytdlp_binary();
    let mut ydl = Command::new(&ytdlp_bin);
    ydl.args([
        "-4",
        "--newline",
        "--no-warnings",
        "--concurrent-fragments",
        "8",
        "--merge-output-format",
        "mp4",
        "-f",
        "bv*+ba/b",
        "-o",
    ])
    .arg(output_path);

    if let Some(proxy) = clean_proxy {
        ydl.args(["--proxy", proxy]);
    }

    ydl.args(["--user-agent", &user_agent]);
    if let Some(ref_url) = referer {
        ydl.args(["--referer", ref_url]);
    }
    for (k, v) in headers {
        if !k.eq_ignore_ascii_case("user-agent") && !k.eq_ignore_ascii_case("referer") {
            ydl.args(["--add-header", &format!("{}: {}", k, v)]);
        }
    }
    ydl.arg(playlist_url)
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    let mut child = ydl
        .spawn()
        .with_context(|| format!("Failed to execute {} for chunked HLS/DASH stream", ytdlp_bin.display()))?;

    let mut ticker = tokio::time::interval(Duration::from_millis(500));
    let mut last_tick = Instant::now();
    let mut last_bytes = measure_output_bytes(output_path);
    let mut smooth_speed = 0.0f64;

    loop {
        tokio::select! {
            _ = cancel.cancelled() => {
                let _ = child.kill().await;
                let _ = child.wait().await;
                return Ok(HlsOutcome::Cancelled);
            }
            _ = ticker.tick() => {
                let cur_bytes = measure_output_bytes(output_path);
                let dt = last_tick.elapsed().as_secs_f64().max(0.05);
                let delta = cur_bytes.saturating_sub(last_bytes);
                let inst = delta as f64 / dt;
                smooth_speed = if smooth_speed == 0.0 {
                    inst
                } else {
                    smooth_speed * 0.45 + inst * 0.55
                };
                last_bytes = cur_bytes;
                last_tick = Instant::now();
                emit_hls_progress(
                    &event_tx,
                    task_id,
                    &filepath_str,
                    cur_bytes,
                    smooth_speed as u64,
                    false,
                );
            }
            status_res = child.wait() => {
                let ydl_status = status_res
                    .context("Failed waiting for yt-dlp chunked HLS/DASH process")?;
                if !ydl_status.success() {
                    return Err(anyhow!("Chunked HLS/DASH download failed with status {}", ydl_status));
                }
                return Ok(HlsOutcome::Completed);
            }
        }
    }
}

async fn resolve_with_ytdlp_fallback(
    url: &str,
    proxy_url: Option<&str>,
) -> Result<(String, Vec<ResolvedFormat>)> {
    let ytdlp_bin = find_ytdlp_binary();
    let mut cmd = Command::new(&ytdlp_bin);
    cmd.args(["-4", "--no-playlist", "--no-warnings", "--skip-download", "-J"]);
    if let Some(proxy) = proxy_url.map(str::trim).filter(|s| !s.is_empty()) {
        cmd.args(["--proxy", proxy]);
    }
    let output = cmd
        .arg(url)
        .output()
        .await
        .with_context(|| format!("Failed to run {}", ytdlp_bin.display()))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(anyhow!("yt-dlp error: {}", stderr.trim()));
    }

    let json: Value = serde_json::from_slice(&output.stdout).context("Invalid yt-dlp JSON")?;
    let title = json["title"].as_str().unwrap_or("video").to_string();
    let duration = json["duration"].as_f64().unwrap_or(0.0);
    let formats = json["formats"]
        .as_array()
        .ok_or_else(|| anyhow!("No formats array returned"))?;

    struct AudioTrack {
        url: String,
        ext: String,
        label: String,
        codec: String,
        abr: f64,
        size: u64,
        headers: HashMap<String, String>,
    }

    let mut audios: Vec<AudioTrack> = Vec::new();
    for f in formats {
        let proto = f["protocol"].as_str().unwrap_or("");
        if proto != "https" && proto != "http" {
            continue;
        }
        if f["vcodec"].as_str().unwrap_or("none") != "none"
            || f["acodec"].as_str().unwrap_or("none") == "none"
        {
            continue;
        }
        let Some(f_url) = f["url"].as_str() else {
            continue;
        };
        let fid = f["format_id"].as_str().unwrap_or("");
        if fid.contains("drc") {
            continue;
        }
        let abr = f["abr"].as_f64().or_else(|| f["tbr"].as_f64()).unwrap_or(0.0);
        let codec = short_codec(f["acodec"].as_str().unwrap_or(""));
        let ext = f["ext"].as_str().unwrap_or("m4a").to_string();
        audios.push(AudioTrack {
            url: f_url.to_string(),
            ext,
            label: if abr > 0.0 {
                format!("{}k {}", abr.round() as u64, codec)
            } else {
                codec.clone()
            },
            codec,
            abr,
            size: extract_size(f, duration, abr),
            headers: extract_headers(f),
        });
    }

    audios.sort_by(|a, b| b.abr.partial_cmp(&a.abr).unwrap_or(std::cmp::Ordering::Equal));
    let best_m4a = audios
        .iter()
        .find(|a| a.ext == "m4a" || a.codec == "AAC")
        .or_else(|| audios.first());
    let best_webm = audios
        .iter()
        .find(|a| a.ext == "webm" || a.codec == "Opus")
        .or_else(|| audios.first());

    let mut items: Vec<ResolvedFormat> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for f in formats {
        let proto = f["protocol"].as_str().unwrap_or("");
        if proto != "https" && proto != "http" {
            continue;
        }
        let vcodec = f["vcodec"].as_str().unwrap_or("none");
        let acodec = f["acodec"].as_str().unwrap_or("none");
        if vcodec == "none" {
            continue;
        }
        let Some(f_url) = f["url"].as_str() else {
            continue;
        };
        let height = f["height"].as_i64().unwrap_or(0);
        if height < 240 {
            continue;
        }

        let fps = f["fps"].as_f64().unwrap_or(30.0).round() as i64;
        let codec = short_codec(vcodec);
        let res_label = if fps >= 50 {
            format!("{}p{}", height, fps)
        } else {
            format!("{}p", height)
        };
        let tbr = f["vbr"].as_f64().or_else(|| f["tbr"].as_f64()).unwrap_or(0.0);
        let v_size = extract_size(f, duration, tbr);
        let fid = f["format_id"].as_str().unwrap_or("0");
        let headers = extract_headers(f);

        if acodec != "none" {
            if !seen.insert(format!("prog-{}", res_label)) {
                continue;
            }
            items.push(ResolvedFormat {
                id: format!("ytd-p-{}", fid),
                kind: "direct".into(),
                resolution: res_label,
                audio_quality: format!("Built-in {}", short_codec(acodec)),
                codec,
                height,
                size_bytes: v_size,
                video_url: f_url.to_string(),
                audio_url: None,
                ext: f["ext"].as_str().unwrap_or("mp4").to_string(),
                title: title.clone(),
                headers,
            });
        } else {
            let is_webm = f["ext"].as_str().unwrap_or("") == "webm" || codec == "VP9";
            if is_webm && height <= 1080 {
                continue;
            }
            let out_ext = if is_webm { "mkv" } else { "mp4" };
            if !seen.insert(format!("adp-{}-{}", res_label, out_ext)) {
                continue;
            }
            let paired = if is_webm { best_webm } else { best_m4a };
            items.push(ResolvedFormat {
                id: format!("ytd-a-{}", fid),
                kind: if paired.is_some() { "muxed" } else { "direct" }.into(),
                resolution: res_label,
                audio_quality: paired
                    .map(|a| a.label.clone())
                    .unwrap_or_else(|| "No Audio".into()),
                codec,
                height,
                size_bytes: if v_size > 0 {
                    v_size + paired.map(|a| a.size).unwrap_or(0)
                } else {
                    0
                },
                video_url: f_url.to_string(),
                audio_url: paired.map(|a| a.url.clone()),
                ext: out_ext.into(),
                title: title.clone(),
                headers,
            });
        }
    }

    items.sort_by(|a, b| b.height.cmp(&a.height).then(b.size_bytes.cmp(&a.size_bytes)));

    for a in [best_m4a, best_webm].into_iter().flatten() {
        if seen.insert(format!("aud-{}", a.label)) {
            items.push(ResolvedFormat {
                id: format!("ytd-aud-{}", a.ext),
                kind: "audio".into(),
                resolution: "Audio Only".into(),
                audio_quality: a.label.clone(),
                codec: a.codec.clone(),
                height: -1,
                size_bytes: a.size,
                video_url: a.url.clone(),
                audio_url: None,
                ext: a.ext.clone(),
                title: title.clone(),
                headers: a.headers.clone(),
            });
        }
    }

    Ok((title, items))
}

fn find_ytdlp_binary() -> PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        let local = PathBuf::from(home).join(".local/bin/yt-dlp");
        if local.exists() {
            return local;
        }
    }
    PathBuf::from("yt-dlp")
}

fn extract_size(f: &Value, duration: f64, kbps: f64) -> u64 {
    if let Some(n) = f["filesize"].as_u64() {
        return n;
    }
    if let Some(n) = f["filesize_approx"].as_u64() {
        return n;
    }
    if duration > 0.0 && kbps > 0.0 {
        return ((kbps * 1000.0 / 8.0) * duration) as u64;
    }
    0
}

fn extract_headers(f: &Value) -> HashMap<String, String> {
    let mut map = HashMap::new();
    if let Some(obj) = f["http_headers"].as_object() {
        for (k, v) in obj {
            if let Some(val) = v.as_str() {
                map.insert(k.clone(), val.to_string());
            }
        }
    }
    map
}

fn short_codec(raw: &str) -> String {
    let s = raw.to_lowercase();
    if s.starts_with("av01") {
        "AV1".into()
    } else if s.starts_with("vp9") || s.starts_with("vp09") {
        "VP9".into()
    } else if s.starts_with("avc1") || s.contains("h264") {
        "H.264".into()
    } else if s.starts_with("hev1") || s.starts_with("hvc1") {
        "HEVC".into()
    } else if s.starts_with("opus") {
        "Opus".into()
    } else if s.starts_with("mp4a") || s.contains("aac") {
        "AAC".into()
    } else {
        raw.split('.').next().unwrap_or("Media").to_uppercase()
    }
}

pub fn sanitize_filename(raw: &str, default_ext: &str) -> String {
    let base = sanitize_keep_ext(raw);
    if base.to_lowercase().ends_with(&format!(".{}", default_ext)) {
        base
    } else {
        format!("{}.{}", base, default_ext)
    }
}

pub fn sanitize_keep_ext(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\n' | '\r' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').to_string();
    if trimmed.is_empty() {
        "download.bin".to_string()
    } else if trimmed.len() > 140 {
        trimmed.chars().take(140).collect()
    } else {
        trimmed
    }
}
