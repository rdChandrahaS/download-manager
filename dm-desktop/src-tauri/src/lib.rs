mod os_platform;
mod updater;

use os_platform::{
    get_autostart_enabled, install_bridge, is_daemon_reachable, open_target_path, open_url,
    resolve_sidecar, set_autostart_enabled, spawn_command, stop_sidecars,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};

#[cfg(unix)]
use os_platform::socket_path;
#[cfg(unix)]
use tokio::net::UnixStream;

#[cfg(windows)]
use os_platform::WINDOWS_PIPE_NAME;
#[cfg(windows)]
use tokio::net::windows::named_pipe::ClientOptions;

struct SidecarState {
    children: Mutex<Vec<Child>>,
}

impl SidecarState {
    fn new() -> Self {
        Self {
            children: Mutex::new(Vec::new()),
        }
    }

    fn track(&self, child: Child) {
        if let Ok(mut guard) = self.children.lock() {
            guard.push(child);
        }
    }

    fn shutdown_all(&self) {
        if let Ok(mut guard) = self.children.lock() {
            stop_sidecars(&mut guard);
        }
    }
}

fn ensure_sidecars_running(app: &AppHandle) {
    let state = app.state::<SidecarState>();

    let extractor_up = std::net::TcpStream::connect_timeout(
        &"127.0.0.1:17890".parse().unwrap(),
        Duration::from_millis(200),
    )
    .is_ok();

    if !extractor_up {
        if let Ok(bin) = resolve_sidecar("dm-extractor") {
            let mut cmd = Command::new(&bin);
            cmd.stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::inherit());
            if let Ok(child) = spawn_command(&mut cmd) {
                state.track(child);
            }
        }
    }

    if !is_daemon_reachable() {
        if let Ok(bin) = resolve_sidecar("dm-core") {
            let mut cmd = Command::new(&bin);
            cmd.args(["daemon", "-4"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::inherit());
            if let Ok(child) = spawn_command(&mut cmd) {
                state.track(child);
            }
        }
    }
}

async fn send_rpc_over_stream<IO>(mut stream: IO, payload: Value) -> Result<Value, String>
where
    IO: AsyncRead + AsyncWrite + Unpin,
{
    let mut line = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
    line.push('\n');
    stream
        .write_all(line.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stream.flush().await.map_err(|e| e.to_string())?;

    let mut reader = BufReader::new(stream);
    let mut resp = String::new();
    reader
        .read_line(&mut resp)
        .await
        .map_err(|e| e.to_string())?;

    let parsed: Value = serde_json::from_str(&resp).map_err(|e| e.to_string())?;
    if parsed.get("type").and_then(|v| v.as_str()) == Some("error") {
        let msg = parsed
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Unknown daemon error");
        return Err(msg.to_string());
    }
    Ok(parsed)
}

async fn rpc_call(payload: Value) -> Result<Value, String> {
    #[cfg(unix)]
    {
        let sock = socket_path()?;
        let stream = UnixStream::connect(&sock)
            .await
            .map_err(|e| format!("Daemon offline ({}): {}", sock.display(), e))?;
        send_rpc_over_stream(stream, payload).await
    }

    #[cfg(windows)]
    {
        let client = ClientOptions::new()
            .open(WINDOWS_PIPE_NAME)
            .map_err(|e| format!("Daemon offline ({}): {}", WINDOWS_PIPE_NAME, e))?;
        send_rpc_over_stream(client, payload).await
    }
}

#[tauri::command]
async fn get_service_health() -> Result<Value, String> {
    let daemon = rpc_call(json!({ "method": "ping" })).await.is_ok();
    let extractor = tokio::net::TcpStream::connect("127.0.0.1:17890")
        .await
        .is_ok();
    Ok(json!({ "daemon": daemon, "extractor": extractor }))
}

#[tauri::command]
async fn install_browser_bridge(extension_id: String) -> Result<String, String> {
    install_bridge(&extension_id)
}

#[tauri::command]
async fn get_autostart() -> Result<bool, String> {
    get_autostart_enabled()
}

#[tauri::command]
async fn set_autostart(enabled: bool) -> Result<bool, String> {
    set_autostart_enabled(enabled)
}

#[tauri::command]
async fn list_downloads() -> Result<Value, String> {
    let resp = rpc_call(json!({ "method": "list" })).await?;
    Ok(resp.get("tasks").cloned().unwrap_or_else(|| json!([])))
}

#[tauri::command]
async fn add_download(
    url: String,
    output: Option<String>,
    filename: Option<String>,
    connections: usize,
    limit_kbps: u64,
    proxy_url: Option<String>,
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "add",
        "url": url,
        "output": output,
        "filename": filename,
        "connections": connections,
        "limit_kbps": limit_kbps,
        "headers": HashMap::<String, String>::new(),
        "referer": null,
        "proxy_url": proxy_url
    }))
    .await
}

#[tauri::command]
async fn add_batch(
    pattern_or_urls: String,
    connections: usize,
    start_immediately: bool,
    proxy_url: Option<String>,
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "add_batch",
        "pattern_or_urls": pattern_or_urls,
        "connections": connections,
        "start_immediately": start_immediately,
        "proxy_url": proxy_url
    }))
    .await
}

#[tauri::command]
async fn refresh_download_url(
    id: i64,
    new_url: String,
    referer: Option<String>,
    connections: usize,
    proxy_url: Option<String>,
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "refresh_url",
        "id": id,
        "new_url": new_url,
        "headers": HashMap::<String, String>::new(),
        "referer": referer,
        "connections": connections,
        "proxy_url": proxy_url
    }))
    .await
}

#[tauri::command]
async fn get_queue_status() -> Result<Value, String> {
    rpc_call(json!({ "method": "get_queue_status" })).await
}

#[tauri::command]
async fn set_queue_config(
    max_concurrent: usize,
    start_time: Option<String>,
    stop_time: Option<String>,
    power_action: String,
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "set_queue_config",
        "config": {
            "max_concurrent": max_concurrent,
            "start_time": start_time,
            "stop_time": stop_time,
            "power_action": power_action
        }
    }))
    .await
}

#[tauri::command]
async fn start_queue() -> Result<Value, String> {
    rpc_call(json!({ "method": "start_queue" })).await
}

#[tauri::command]
async fn stop_queue() -> Result<Value, String> {
    rpc_call(json!({ "method": "stop_queue" })).await
}

#[tauri::command]
async fn site_grab(
    url: String,
    max_depth: usize,
    same_domain: bool,
    extensions: Vec<String>,
    max_pages: usize,
    proxy_url: Option<String>,
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "site_grab",
        "url": url,
        "max_depth": max_depth,
        "same_domain": same_domain,
        "extensions": extensions,
        "max_pages": max_pages,
        "proxy_url": proxy_url
    }))
    .await
}

#[tauri::command]
async fn pause_download(id: i64) -> Result<Value, String> {
    rpc_call(json!({ "method": "pause", "id": id })).await
}

#[tauri::command]
async fn resume_download(
    id: i64,
    connections: usize,
    limit_kbps: Option<u64>,
    proxy_url: Option<String>,
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "resume",
        "id": id,
        "connections": connections,
        "limit_kbps": limit_kbps,
        "proxy_url": proxy_url
    }))
    .await
}

#[tauri::command]
async fn remove_download(id: i64, delete_file: bool) -> Result<Value, String> {
    rpc_call(json!({
        "method": "remove",
        "id": id,
        "delete_file": delete_file
    }))
    .await
}

#[tauri::command]
async fn set_speed_limit(id: Option<i64>, limit_kbps: u64) -> Result<Value, String> {
    rpc_call(json!({
        "method": "set_limit",
        "id": id,
        "limit_kbps": limit_kbps
    }))
    .await
}

#[tauri::command]
async fn open_path(path: String, folder_only: bool) -> Result<(), String> {
    open_target_path(&path, folder_only)
}

#[tauri::command]
async fn open_external_url(url: String) -> Result<(), String> {
    open_url(&url)
}

async fn consume_progress_stream<IO>(app: &AppHandle, stream: IO)
where
    IO: AsyncRead + AsyncWrite + Unpin,
{
    let (read_half, mut write_half) = tokio::io::split(stream);
    if write_half
        .write_all(b"{\"method\":\"subscribe\"}\n")
        .await
        .is_err()
    {
        return;
    }
    if write_half.flush().await.is_err() {
        return;
    }

    let _ = app.emit("dm-daemon-status", true);
    let mut reader = BufReader::new(read_half);
    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                if let Ok(val) = serde_json::from_str::<Value>(&line) {
                    if val.get("type").and_then(|v| v.as_str()) == Some("progress") {
                        let _ = app.emit("dm-progress", val);
                    }
                }
            }
        }
    }
}

fn start_progress_listener(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            #[cfg(unix)]
            {
                if let Ok(sock) = socket_path() {
                    if let Ok(stream) = UnixStream::connect(&sock).await {
                        consume_progress_stream(&app, stream).await;
                    }
                }
            }

            #[cfg(windows)]
            {
                if let Ok(client) = ClientOptions::new().open(WINDOWS_PIPE_NAME) {
                    consume_progress_stream(&app, client).await;
                }
            }

            let _ = app.emit("dm-daemon-status", false);
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    });
}


#[tauri::command]
async fn resolve_media(url: String, proxy_url: Option<String>) -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(40))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post("http://127.0.0.1:17890/resolve")
        .json(&json!({ "url": url, "proxy": proxy_url }))
        .send()
        .await
        .map_err(|e| format!("Extractor offline or unreachable: {}", e))?;
    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Media extraction failed: {}", body));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

async fn fallback_resolve_playlist_ytdlp(url: &str, proxy_url: Option<&str>) -> Result<Value, String> {
    let mut cmd = tokio::process::Command::new("yt-dlp");
    cmd.args(["-4", "--flat-playlist", "--dump-single-json", "--no-warnings"]);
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
        .map_err(|e| format!("Failed to run yt-dlp fallback for playlist: {}", e))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("yt-dlp playlist failed: {}", err.trim()));
    }
    let raw: Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let title = raw.get("title").and_then(|v| v.as_str()).unwrap_or("Playlist").to_string();
    let mut entries = Vec::new();
    if let Some(arr) = raw.get("entries").and_then(|v| v.as_array()) {
        for (idx, entry) in arr.iter().enumerate() {
            let id = entry
                .get("id")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| (idx + 1).to_string());
            let mut eurl = entry
                .get("url")
                .or_else(|| entry.get("webpage_url"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if !eurl.is_empty() && !eurl.starts_with("http") {
                eurl = format!("https://www.youtube.com/watch?v={}", eurl);
            }
            if eurl.is_empty() {
                continue;
            }
            let etitle = entry
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("Video")
                .to_string();
            let duration = entry.get("duration").and_then(|v| v.as_f64());
            entries.push(json!({
                "id": id,
                "title": etitle,
                "url": eurl,
                "duration": duration
            }));
        }
    }
    Ok(json!({
        "title": title,
        "count": entries.len(),
        "entries": entries
    }))
}

async fn fallback_select_format_ytdlp(
    url: &str,
    max_height: i32,
    audio_only: bool,
    proxy_url: Option<&str>,
) -> Result<Value, String> {
    let mut cmd = tokio::process::Command::new("yt-dlp");
    cmd.args(["-4", "--no-playlist", "--no-warnings", "--skip-download", "-J"]);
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
        .map_err(|e| format!("Failed to run yt-dlp fallback: {}", e))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("yt-dlp format lookup failed: {}", err.trim()));
    }
    let raw: Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let title = raw.get("title").and_then(|v| v.as_str()).unwrap_or("video").to_string();
    let formats = raw.get("formats").and_then(|v| v.as_array()).cloned().unwrap_or_default();

    let mut best_audio: Option<(f64, String, String)> = None;
    let mut videos: Vec<(i64, bool, String, String, String)> = Vec::new();

    for f in &formats {
        let furl = match f.get("url").and_then(|v| v.as_str()) {
            Some(u) if !u.is_empty() => u.to_string(),
            _ => continue,
        };
        let vcodec = f.get("vcodec").and_then(|v| v.as_str()).unwrap_or("none");
        let acodec = f.get("acodec").and_then(|v| v.as_str()).unwrap_or("none");
        let ext = f.get("ext").and_then(|v| v.as_str()).unwrap_or("mp4").to_string();
        let height = f.get("height").and_then(|v| v.as_i64()).unwrap_or(0);
        let abr = f.get("abr").and_then(|v| v.as_f64()).unwrap_or(0.0);

        if vcodec == "none" && acodec != "none" {
            if best_audio.as_ref().map(|a| abr > a.0).unwrap_or(true) {
                best_audio = Some((abr, furl, ext));
            }
        } else if vcodec != "none" && height > 0 {
            let has_audio = acodec != "none";
            videos.push((height, has_audio, furl, ext, vcodec.to_string()));
        }
    }

    if audio_only {
        if let Some((_, aurl, aext)) = best_audio {
            return Ok(json!({
                "id": "ytdlp-audio",
                "kind": "audio",
                "resolution": "Audio Only",
                "audioQuality": "Best Audio",
                "codec": aext.to_uppercase(),
                "height": -1,
                "sizeBytes": 0,
                "videoUrl": aurl,
                "audioUrl": null,
                "ext": aext,
                "title": title,
                "headers": {}
            }));
        }
    }

    if videos.is_empty() {
        return Err("No downloadable video formats found".to_string());
    }

    let target_h = if max_height > 0 {
        let cap = max_height as i64;
        videos
            .iter()
            .filter(|v| v.0 <= cap)
            .map(|v| v.0)
            .max()
            .unwrap_or_else(|| videos.iter().map(|v| v.0).min().unwrap_or(0))
    } else {
        videos.iter().map(|v| v.0).max().unwrap_or(0)
    };

    let chosen = videos
        .into_iter()
        .filter(|v| v.0 == target_h)
        .max_by_key(|v| v.1)
        .ok_or_else(|| "No matching resolution found".to_string())?;

    let (h, has_audio, vurl, vext, vcodec) = chosen;
    if !has_audio {
        if let Some((_, aurl, _)) = best_audio {
            return Ok(json!({
                "id": format!("ytdlp-mux-{}", h),
                "kind": "muxed",
                "resolution": format!("{}p", h),
                "audioQuality": "Best Audio",
                "codec": vcodec,
                "height": h,
                "sizeBytes": 0,
                "videoUrl": vurl,
                "audioUrl": aurl,
                "ext": "mp4",
                "title": title,
                "headers": {}
            }));
        }
    }

    Ok(json!({
        "id": format!("ytdlp-{}", h),
        "kind": if vurl.contains(".m3u8") || vurl.contains(".mpd") { "hls" } else { "direct" },
        "resolution": format!("{}p", h),
        "audioQuality": if has_audio { "Built-in Audio" } else { "No Audio" },
        "codec": vcodec,
        "height": h,
        "sizeBytes": 0,
        "videoUrl": vurl,
        "audioUrl": null,
        "ext": vext,
        "title": title,
        "headers": {}
    }))
}

#[tauri::command]
async fn resolve_playlist(url: String, proxy_url: Option<String>) -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    if let Ok(resp) = client
        .post("http://127.0.0.1:17890/resolve-playlist")
        .json(&json!({ "url": url, "proxy": proxy_url }))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(val) = resp.json::<Value>().await {
                return Ok(val);
            }
        }
    }
    fallback_resolve_playlist_ytdlp(&url, proxy_url.as_deref()).await
}

#[tauri::command]
async fn select_media_format(
    url: String,
    max_height: i32,
    preferred_codec: String,
    audio_pref: String,
    audio_only: bool,
    proxy_url: Option<String>,
) -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|e| e.to_string())?;
    if let Ok(resp) = client
        .post("http://127.0.0.1:17890/select-format")
        .json(&json!({
            "url": url,
            "maxHeight": max_height,
            "preferredCodec": preferred_codec,
            "audioPref": audio_pref,
            "audioOnly": audio_only,
            "proxy": proxy_url
        }))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(val) = resp.json::<Value>().await {
                return Ok(val);
            }
        }
    }
    fallback_select_format_ytdlp(&url, max_height, audio_only, proxy_url.as_deref()).await
}

#[tauri::command]
async fn add_muxed_download(
    video_url: String,
    audio_url: String,
    filename: String,
    connections: usize,
    headers: Option<HashMap<String, String>>,
    referer: Option<String>,
    proxy_url: Option<String>,
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "add_muxed",
        "video_url": video_url,
        "audio_url": audio_url,
        "filename": filename,
        "connections": connections,
        "headers": headers.unwrap_or_default(),
        "referer": referer,
        "proxy_url": proxy_url
    }))
    .await
}

#[tauri::command]
async fn add_hls_download(
    url: String,
    filename: String,
    headers: Option<HashMap<String, String>>,
    referer: Option<String>,
    proxy_url: Option<String>,
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "add_hls",
        "url": url,
        "filename": filename,
        "headers": headers.unwrap_or_default(),
        "referer": referer,
        "proxy_url": proxy_url
    }))
    .await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .manage(SidecarState::new())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            ensure_sidecars_running(app.handle());

            let show_item = MenuItem::with_id(app, "show", "Show Download Manager", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Download Manager")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "quit" => {
                        app.state::<SidecarState>().shutdown_all();
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(w) = tray.app_handle().get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            let _ = tray.build(app)?;

            start_progress_listener(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_service_health,
            install_browser_bridge,
            get_autostart,
            set_autostart,
            list_downloads,
            add_download,
            add_batch,
            refresh_download_url,
            get_queue_status,
            set_queue_config,
            start_queue,
            stop_queue,
            site_grab,
            pause_download,
            resume_download,
            remove_download,
            set_speed_limit,
            open_path,
            open_external_url,
            resolve_media,
            resolve_playlist,
            select_media_format,
            add_muxed_download,
            add_hls_download,
            updater::check_for_update
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            app_handle.state::<SidecarState>().shutdown_all();
        }
    });
}