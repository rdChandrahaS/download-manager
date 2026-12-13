use anyhow::{Context, Result};
use std::path::PathBuf;
use std::process::Command;

pub fn platform_data_dir() -> Result<PathBuf> {
    let home = std::env::var("HOME").context("HOME env var not set")?;
    Ok(PathBuf::from(home).join(".local/share/idm-core"))
}

pub fn platform_downloads_dir() -> PathBuf {
    std::env::var("HOME")
        .map(|h| PathBuf::from(h).join("Downloads"))
        .unwrap_or_else(|_| PathBuf::from("./Downloads"))
}

pub fn default_socket_path() -> Result<PathBuf> {
    Ok(crate::os::data_dir()?.join("daemon.sock"))
}

pub fn platform_suspend() -> Result<()> {
    Command::new("systemctl").arg("suspend").spawn()?;
    Ok(())
}

pub fn platform_power_off() -> Result<()> {
    Command::new("systemctl").arg("poweroff").spawn()?;
    Ok(())
}
