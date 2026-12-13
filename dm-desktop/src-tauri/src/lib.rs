use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

#[cfg(unix)]
use tokio::net::UnixStream;

fn socket_path() -> Result<PathBuf, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME env var not set".to_string())?;
    Ok(PathBuf::from(home).join(".local/share/idm-core/daemon.sock"))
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
    Err("Windows Named Pipe bridge will be wired in the cross-platform workspace step.".into())
}

#[tauri::command]
async fn ping_daemon() -> Result<bool, String> {
    Ok(rpc_call(json!({ "method": "ping" })).await.is_ok())
}

#[tauri::command]
async fn list_downloads() -> Result<Value, String> {
    let resp = rpc_call(json!({ "method": "list" })).await?;
    Ok(resp.get("tasks").cloned().unwrap_or_else(|| json!([])))
}

#[tauri::command]
async fn add_download(
    url: String,
    filename: Option<String>,
    connections: usize,
    limit_kbps: u64,
) -> Result<Value, String> {
    rpc_call(json!({
        "method": "add",
        "url": url,
        "output": null,
        "filename": filename,
        "connections": connections,
        "limit_kbps": limit_kbps,
        "headers": HashMap::<String, String>::new(),
        "referer": null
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
    std::process::Command::new("xdg-open")
        .arg(&target)
        .spawn()
        .map_err(|e| e.to_string())?;

    #[cfg(target_os = "windows")]
    std::process::Command::new("explorer")
        .arg(&target)
        .spawn()
        .map_err(|e| e.to_string())?;

    #[cfg(target_os = "macos")]
    std::process::Command::new("open")
        .arg(&target)
        .spawn()
        .map_err(|e| e.to_string())?;

    Ok(())
}

/// Continuously subscribes to dm-core's Unix socket and pushes 500ms progress frames to React.
fn start_progress_listener(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        #[cfg(unix)]
        loop {
            let Ok(sock) = socket_path() else {
                tokio::time::sleep(Duration::from_secs(2)).await;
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
                        tokio::time::sleep(Duration::from_secs(2)).await;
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

            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Native System Tray (Ubuntu AppIndicator / Windows Taskbar)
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
                    "quit" => app.exit(0),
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
            // Hide to tray on window close (classic IDM behavior)
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .invoke_handler(tauri::generate_handler![
            ping_daemon,
            list_downloads,
            add_download,
            pause_download,
            resume_download,
            remove_download,
            set_speed_limit,
            open_path
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}