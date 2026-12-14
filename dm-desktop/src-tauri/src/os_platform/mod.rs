use serde_json::json;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::time::Duration;

#[cfg(windows)]
pub const WINDOWS_PIPE_NAME: &str = r"\\.\pipe\dm-core-daemon";

#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub use unix::*;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::*;

pub fn resolve_sidecar(base_name: &str) -> Result<PathBuf, String> {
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
            let matches_os = if cfg!(windows) {
                fname.ends_with(".exe")
            } else {
                !fname.ends_with(".exe")
            };
            if fname.starts_with(&prefix) && matches_os {
                return Ok(entry.path());
            }
        }
    }

    Err(format!(
        "Sidecar '{}' not found. Run ./build-sidecars.sh first.",
        base_name
    ))
}

pub fn stop_sidecars(children: &mut Vec<Child>) {
    platform_graceful_stop(children);

    let deadline = std::time::Instant::now() + Duration::from_millis(2500);
    while std::time::Instant::now() < deadline {
        let mut all_exited = true;
        for child in children.iter_mut() {
            if matches!(child.try_wait(), Ok(None)) {
                all_exited = false;
            }
        }
        if all_exited {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }

    for child in children.iter_mut() {
        if matches!(child.try_wait(), Ok(None)) {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    children.clear();
}

pub fn build_bridge_manifest(extension_id: &str, bridge_bin: &PathBuf) -> Result<String, String> {
    let manifest = json!({
        "name": "com.dmcore.bridge",
        "description": "DM-Core Native Messaging Bridge",
        "path": bridge_bin.to_string_lossy(),
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{}/", extension_id)]
    });
    serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())
}

pub fn open_target_path(path: &str, folder_only: bool) -> Result<(), String> {
    let target = if folder_only {
        PathBuf::from(path)
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| PathBuf::from(path))
    } else {
        PathBuf::from(path)
    };
    platform_open_path(&target)
}

pub fn open_url(url: &str) -> Result<(), String> {
    platform_open_url(url)
}

pub fn install_bridge(extension_id: &str) -> Result<String, String> {
    let ext_id = extension_id.trim();
    if ext_id.len() < 16 {
        return Err("Enter a valid 32-character Chromium/Vivaldi Extension ID.".into());
    }
    let bridge_bin = resolve_sidecar("dm-bridge")?;
    let body = build_bridge_manifest(ext_id, &bridge_bin)?;
    platform_install_bridge(ext_id, &bridge_bin, &body)
}

pub fn get_autostart_enabled() -> Result<bool, String> {
    platform_get_autostart()
}

pub fn set_autostart_enabled(enabled: bool) -> Result<bool, String> {
    platform_set_autostart(enabled)
}

pub fn is_daemon_reachable() -> bool {
    platform_is_daemon_reachable()
}

pub fn spawn_command(cmd: &mut Command) -> std::io::Result<Child> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn()
}