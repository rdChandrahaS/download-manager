use anyhow::{Context, Result};
use std::path::PathBuf;
use std::process::Command;

pub fn platform_data_dir() -> Result<PathBuf> {
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        Ok(PathBuf::from(local).join("idm-core"))
    } else {
        let profile = std::env::var("USERPROFILE").context("USERPROFILE env var not set")?;
        Ok(PathBuf::from(profile).join("AppData/Local/idm-core"))
    }
}

pub fn platform_downloads_dir() -> PathBuf {
    std::env::var("USERPROFILE")
        .map(|p| PathBuf::from(p).join("Downloads"))
        .unwrap_or_else(|_| PathBuf::from("./Downloads"))
}

pub fn default_pipe_name() -> &'static str {
    crate::os::WINDOWS_PIPE_NAME
}

pub fn platform_suspend() -> Result<()> {
    Command::new("rundll32.exe")
        .args(["powrprof.dll,SetSuspendState", "0,1,0"])
        .spawn()?;
    Ok(())
}

pub fn platform_power_off() -> Result<()> {
    Command::new("shutdown")
        .args(["/s", "/t", "0"])
        .spawn()?;
    Ok(())
}
