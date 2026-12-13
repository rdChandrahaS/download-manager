use crate::models::PowerAction;
use anyhow::Result;
use std::path::PathBuf;

pub const WINDOWS_PIPE_NAME: &str = r"\\.\pipe\dm-core-daemon";

#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub use unix::*;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::*;

pub fn data_dir() -> Result<PathBuf> {
    let dir = platform_data_dir()?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

pub fn downloads_dir() -> PathBuf {
    let dir = platform_downloads_dir();
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub fn execute_power_action(action: PowerAction) {
    match action {
        PowerAction::None => {}
        PowerAction::Suspend => {
            if let Err(e) = platform_suspend() {
                eprintln!("Failed to suspend system: {}", e);
            }
        }
        PowerAction::PowerOff => {
            if let Err(e) = platform_power_off() {
                eprintln!("Failed to power off system: {}", e);
            }
        }
    }
}
