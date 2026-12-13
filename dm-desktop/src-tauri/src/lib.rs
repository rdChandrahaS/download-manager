use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

#[cfg(unix)]
use tokio::net::UnixStream;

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
        let Ok(mut guard) = self.children.lock() else {
            return;
        };

        #[cfg(unix)]
        for child in guard.iter() {
            unsafe {
                libc::kill(child.id() as i32, libc::SIGTERM);
            }
        }

        let deadline = std::time::Instant::now() + Duration::from_millis(2500);
        while std::time::Instant::now() < deadline {
            let mut all_exited = true;
            for child in guard.iter_mut() {
                if matches!(child.try_wait(), Ok(None)) {
                    all_exited = false;
                }
            }
            if all_exited {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }

        for child in guard.iter_mut() {
            if matches!(child.try_wait(), Ok(None)) {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
        guard.clear();
    }
}

fn socket_path() -> Result<PathBuf, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME env var not set".to_string())?;
    Ok(PathBuf::from(home).join(".local/share/idm-core/daemon.sock"))
}

fn resolve_sidecar(base_name: &str) -> Result<PathBuf, String> {
    let ext = if cfg!(windows) { ".exe" } else { "" };
    let exe_dir = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .parent()
        .ok_or_else(|| "Cannot resolve executable directory".to_string())?
        .to_path_buf();

    let sibling = exe_dir.join(format!("{}{}", base_name, ext));
    if sibling.exists() {
        return Ok(sibling);
    }

    let binaries_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries");
    if let Ok(entries) = std::fs::read_dir(&binaries_dir) {
        let prefix = format!("{}-", base_name);
        for entry in entries.flatten() {
            let fname = entry.file_name().to_string_lossy().to_string();
            if fname.starts_with(&prefix) {
                return Ok(entry.path());
            }
        }
    }

    Err(format!(
        "Sidecar '{}' not found. Run ./build-sidecars.sh first.",
        base_name
    ))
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
            if let Ok(child) = Command::new(&bin)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::inherit())
                .spawn()
            {
                state.track(child);
            }
        }
    }

    #[cfg(unix)]
    let daemon_up = socket_path()
        .ok()
        .and_then(|p| std::os::unix::net::UnixStream::connect(p).ok())
        .is_some();
    #[cfg(not(unix))]
    let daemon_up = false;

    if !daemon_up {
        if let Ok(bin) = resolve_sidecar("dm-core") {
            if let Ok(child) = Command::new(&bin)
                .args(["daemon", "-4"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::inherit())
                .spawn()
            {
                state.track(child);
            }
        }
    }
}

#[cfg(unix)]
async fn rpc_call(payload: Value) -> Result<Value, String> {
    let sock = socket_path()?;
    let mut stream = UnixStream::connect(&sock)
        .await
        .map_err(|e| format!("Daemon offline ({}): {}", sock.display(), e))?;

    let mut line = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
    line.push('\n');
    stream
        .write_all(line.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stream.flush().await.map_err(|e| e.to_string())?;

    let mut reader = BufReader::new(stream);
    let mut resp = String::new();
    reader.read_line(&mut resp).await.map_err(|e| e.to_string())?;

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

#[cfg(not(unix))]
async fn rpc_call(_payload: Value) -> Result<Value, String> {
    Err("Windows Named Pipe transport coming next.".into())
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
    let ext_id = extension_id.trim();
    if ext_id.len() < 16 {
        return Err("Enter a valid 32-character Chrome/Brave/Edge Extension ID.".into());
    }

    let bridge_bin = resolve_sidecar("dm-bridge")?;
    let manifest = json!({
        "name": "com.dmcore.bridge",
        "description": "DM-Core Native Messaging Bridge",
        "path": bridge_bin.to_string_lossy(),
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{}/", ext_id)]
    });
    let body = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;

    #[cfg(target_os = "linux")]
    {
        let home = std::env::var("HOME").map_err(|_| "HOME env var not set".to_string())?;
        let targets = [
            ".config/google-chrome/NativeMessagingHosts",
            ".config/chromium/NativeMessagingHosts",
            ".config/BraveSoftware/Brave-Browser/NativeMessagingHosts",
            ".config/microsoft-edge/NativeMessagingHosts",
        ];
        for rel in targets {
            let dir = PathBuf::from(&home).join(rel);
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            std::fs::write(dir.join("com.dmcore.bridge.json"), &body)
                .map_err(|e| e.to_string())?;
        }
        Ok(format!(
            "Linked Chrome, Chromium, Brave & Edge to {}",
            bridge_bin.display()
        ))
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = body;
        Err("Use Windows installer/registry registration on Windows.".into())
    }
}

#[tauri::command]
async fn get_autostart() -> Result<bool, String> {
    #[cfg(target_os = "linux")]
    {
        let home = std::env::var("HOME").map_err(|_| "HOME not set".to_string())?;
        Ok(PathBuf::from(home)
            .join(".config/autostart/dm-desktop.desktop")
            .exists())
    }
    #[cfg(not(target_os = "linux"))]
    Ok(false)
}

#[tauri::command]
async fn set_autostart(enabled: bool) -> Result<bool, String> {
    #[cfg(target_os = "linux")]
    {
        let home = std::env::var("HOME").map_err(|_| "HOME not set".to_string())?;
        let dir = PathBuf::from(home).join(".config/autostart");
        let entry = dir.join("dm-desktop.desktop");

        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let desktop = format!(
                "[Desktop Entry]\nType=Application\nName=DM-Core Download Manager\nExec=\"{}\"\nX-GNOME-Autostart-enabled=true\n",
                exe.display()
            );
            std::fs::write(&entry, desktop).map_err(|e| e.to_string())?;
        } else if entry.exists() {
            std::fs::remove_file(&entry).map_err(|e| e.to_string())?;
        }
        Ok(enabled)
    }
    #[cfg(not(target_os = "linux"))]
    Ok(enabled)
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
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "add",
        "url": url,
        "output": output,
        "filename": filename,
        "connections": connections,
        "limit_kbps": limit_kbps,
        "headers": HashMap::<String, String>::new(),
        "referer": null
    }))
    .await
}

#[tauri::command]
async fn add_batch(
    pattern_or_urls: String,
    connections: usize,
    start_immediately: bool,
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "add_batch",
        "pattern_or_urls": pattern_or_urls,
        "connections": connections,
        "start_immediately": start_immediately
    }))
    .await
}

#[tauri::command]
async fn refresh_download_url(
    id: i64,
    new_url: String,
    referer: Option<String>,
    connections: usize,
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "refresh_url",
        "id": id,
        "new_url": new_url,
        "headers": HashMap::<String, String>::new(),
        "referer": referer,
        "connections": connections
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
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "site_grab",
        "url": url,
        "max_depth": max_depth,
        "same_domain": same_domain,
        "extensions": extensions,
        "max_pages": max_pages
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
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "resume",
        "id": id,
        "connections": connections,
        "limit_kbps": limit_kbps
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
    let target = if folder_only {
        PathBuf::from(&path)
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| PathBuf::from(&path))
    } else {
        PathBuf::from(&path)
    };

    #[cfg(target_os = "linux")]
    Command::new("xdg-open")
        .arg(&target)
        .spawn()
        .map_err(|e| e.to_string())?;

    #[cfg(target_os = "windows")]
    Command::new("explorer")
        .arg(&target)
        .spawn()
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
async fn open_external_url(url: String) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    Command::new("xdg-open")
        .arg(&url)
        .spawn()
        .map_err(|e| e.to_string())?;

    #[cfg(target_os = "windows")]
    Command::new("cmd")
        .args(["/C", "start", "", &url])
        .spawn()
        .map_err(|e| e.to_string())?;

    Ok(())
}

fn start_progress_listener(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        #[cfg(unix)]
        loop {
            let Ok(sock) = socket_path() else {
                tokio::time::sleep(Duration::from_secs(1)).await;
                continue;
            };

            match UnixStream::connect(&sock).await {
                Ok(mut stream) => {
                    let _ = app.emit("dm-daemon-status", true);
                    if stream
                        .write_all(b"{\"method\":\"subscribe\"}\n")
                        .await
                        .is_err()
                    {
                        let _ = app.emit("dm-daemon-status", false);
                        tokio::time::sleep(Duration::from_secs(1)).await;
                        continue;
                    }
                    let _ = stream.flush().await;

                    let mut reader = BufReader::new(stream);
                    let mut line = String::new();
                    loop {
                        line.clear();
                        match reader.read_line(&mut line).await {
                            Ok(0) | Err(_) => break,
                            Ok(_) => {
                                if let Ok(val) = serde_json::from_str::<Value>(&line) {
                                    if val.get("type").and_then(|v| v.as_str()) == Some("progress")
                                    {
                                        let _ = app.emit("dm-progress", val);
                                    }
                                }
                            }
                        }
                    }
                    let _ = app.emit("dm-daemon-status", false);
                }
                Err(_) => {
                    let _ = app.emit("dm-daemon-status", false);
                }
            }

            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(SidecarState::new())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            ensure_sidecars_running(app.handle());

            let show_item = MenuItem::with_id(app, "show", "Show DM-Core", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("DM-Core Download Manager")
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
            open_external_url
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            app_handle.state::<SidecarState>().shutdown_all();
        }
    });
}
