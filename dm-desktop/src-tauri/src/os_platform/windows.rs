use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW,
    RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE, KEY_WRITE,
    REG_OPTION_NON_VOLATILE, REG_SZ,
};

fn to_wide(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
}

fn app_local_dir() -> Result<PathBuf, String> {
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        Ok(PathBuf::from(local).join("idm-core"))
    } else {
        let profile =
            std::env::var("USERPROFILE").map_err(|_| "USERPROFILE env var not set".to_string())?;
        Ok(PathBuf::from(profile).join("AppData/Local/idm-core"))
    }
}

fn set_hkcu_string(subkey: &str, value_name: Option<&str>, data: &str) -> Result<(), String> {
    let subkey_w = to_wide(subkey);
    let name_w = value_name.map(to_wide);
    let data_w = to_wide(data);
    let data_bytes = (data_w.len() * std::mem::size_of::<u16>()) as u32;

    unsafe {
        let mut hkey: HKEY = null_mut();
        let status = RegCreateKeyExW(
            HKEY_CURRENT_USER,
            subkey_w.as_ptr(),
            0,
            null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            null(),
            &mut hkey,
            null_mut(),
        );
        if status != ERROR_SUCCESS {
            return Err(format!("RegCreateKeyExW failed ({}) for {}", status, subkey));
        }

        let set_status = RegSetValueExW(
            hkey,
            name_w.as_ref().map(|v| v.as_ptr()).unwrap_or(null()),
            0,
            REG_SZ,
            data_w.as_ptr() as *const u8,
            data_bytes,
        );
        RegCloseKey(hkey);

        if set_status != ERROR_SUCCESS {
            return Err(format!(
                "RegSetValueExW failed ({}) for {}",
                set_status, subkey
            ));
        }
    }
    Ok(())
}

fn delete_hkcu_value(subkey: &str, value_name: &str) -> Result<(), String> {
    let subkey_w = to_wide(subkey);
    let name_w = to_wide(value_name);

    unsafe {
        let mut hkey: HKEY = null_mut();
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            subkey_w.as_ptr(),
            0,
            KEY_SET_VALUE,
            &mut hkey,
        ) != ERROR_SUCCESS
        {
            return Ok(());
        }
        let status = RegDeleteValueW(hkey, name_w.as_ptr());
        RegCloseKey(hkey);
        if status != ERROR_SUCCESS && status != ERROR_FILE_NOT_FOUND {
            return Err(format!("RegDeleteValueW failed ({})", status));
        }
    }
    Ok(())
}

fn query_hkcu_value_exists(subkey: &str, value_name: &str) -> bool {
    let subkey_w = to_wide(subkey);
    let name_w = to_wide(value_name);

    unsafe {
        let mut hkey: HKEY = null_mut();
        if RegOpenKeyExW(HKEY_CURRENT_USER, subkey_w.as_ptr(), 0, KEY_READ, &mut hkey)
            != ERROR_SUCCESS
        {
            return false;
        }
        let mut typ: u32 = 0;
        let mut len: u32 = 0;
        let exists = RegQueryValueExW(
            hkey,
            name_w.as_ptr(),
            null(),
            &mut typ,
            null_mut(),
            &mut len,
        ) == ERROR_SUCCESS;
        RegCloseKey(hkey);
        exists
    }
}

pub fn platform_is_daemon_reachable() -> bool {
    std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(crate::os_platform::WINDOWS_PIPE_NAME)
        .is_ok()
}

pub fn platform_graceful_stop(children: &mut [Child]) {
    for child in children.iter_mut() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

pub fn platform_install_bridge(
    _ext_id: &str,
    _bridge_bin: &PathBuf,
    manifest_body: &str,
) -> Result<String, String> {
    let app_dir = app_local_dir()?;
    std::fs::create_dir_all(&app_dir).map_err(|e| e.to_string())?;
    let manifest_path = app_dir.join("com.dmcore.bridge.json");
    std::fs::write(&manifest_path, manifest_body).map_err(|e| e.to_string())?;
    let manifest_str = manifest_path.to_string_lossy().to_string();

    let reg_keys = [
        r"Software\Google\Chrome\NativeMessagingHosts\com.dmcore.bridge",
        r"Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.dmcore.bridge",
        r"Software\Microsoft\Edge\NativeMessagingHosts\com.dmcore.bridge",
        r"Software\Vivaldi\NativeMessagingHosts\com.dmcore.bridge",
    ];
    for key in reg_keys {
        set_hkcu_string(key, None, &manifest_str)?;
    }
    Ok(format!(
        "Registered native bridge in Windows Registry -> {}",
        manifest_path.display()
    ))
}

pub fn platform_get_autostart() -> Result<bool, String> {
    Ok(query_hkcu_value_exists(
        r"Software\Microsoft\Windows\CurrentVersion\Run",
        "DMCoreDownloadManager",
    ))
}

pub fn platform_set_autostart(enabled: bool) -> Result<bool, String> {
    let run_key = r"Software\Microsoft\Windows\CurrentVersion\Run";
    if enabled {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let cmd = format!("\"{}\"", exe.display());
        set_hkcu_string(run_key, Some("DMCoreDownloadManager"), &cmd)?;
    } else {
        delete_hkcu_value(run_key, "DMCoreDownloadManager")?;
    }
    Ok(enabled)
}

pub fn platform_open_path(target: &PathBuf) -> Result<(), String> {
    Command::new("explorer")
        .arg(target)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn platform_open_url(url: &str) -> Result<(), String> {
    Command::new("cmd")
        .args(["/C", "start", "", url])
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}