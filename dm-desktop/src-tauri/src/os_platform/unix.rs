use std::os::unix::net::UnixStream as StdUnixStream;
use std::path::PathBuf;
use std::process::{Child, Command};

pub fn socket_path() -> Result<PathBuf, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME env var not set".to_string())?;
    Ok(PathBuf::from(home).join(".local/share/idm-core/daemon.sock"))
}

pub fn platform_is_daemon_reachable() -> bool {
    socket_path()
        .ok()
        .and_then(|p| StdUnixStream::connect(p).ok())
        .is_some()
}

pub fn platform_graceful_stop(children: &mut [Child]) {
    for child in children.iter() {
        unsafe {
            libc::kill(child.id() as i32, libc::SIGTERM);
        }
    }
}

pub fn platform_install_bridge(
    _ext_id: &str,
    bridge_bin: &PathBuf,
    manifest_body: &str,
) -> Result<String, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME env var not set".to_string())?;
    let targets = [
        ".config/google-chrome/NativeMessagingHosts",
        ".config/chromium/NativeMessagingHosts",
        ".config/BraveSoftware/Brave-Browser/NativeMessagingHosts",
        ".config/microsoft-edge/NativeMessagingHosts",
        ".config/vivaldi/NativeMessagingHosts",
    ];
    for rel in targets {
        let dir = PathBuf::from(&home).join(rel);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        std::fs::write(dir.join("com.dmcore.bridge.json"), manifest_body)
            .map_err(|e| e.to_string())?;
    }
    Ok(format!(
        "Linked Chrome, Chromium, Brave, Edge & Vivaldi to {}",
        bridge_bin.display()
    ))
}

pub fn platform_get_autostart() -> Result<bool, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME not set".to_string())?;
    Ok(PathBuf::from(home)
        .join(".config/autostart/dm-desktop.desktop")
        .exists())
}

pub fn platform_set_autostart(enabled: bool) -> Result<bool, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME not set".to_string())?;
    let dir = PathBuf::from(home).join(".config/autostart");
    let entry = dir.join("dm-desktop.desktop");

    if enabled {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let desktop = format!(
            "[Desktop Entry]\nType=Application\nName=Download Manager\nExec=\"{}\"\nX-GNOME-Autostart-enabled=true\n",
            exe.display()
        );
        std::fs::write(&entry, desktop).map_err(|e| e.to_string())?;
    } else if entry.exists() {
        std::fs::remove_file(&entry).map_err(|e| e.to_string())?;
    }
    Ok(enabled)
}

pub fn platform_open_path(target: &PathBuf) -> Result<(), String> {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    Command::new(opener)
        .arg(target)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn platform_open_url(url: &str) -> Result<(), String> {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    Command::new(opener)
        .arg(url)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}
