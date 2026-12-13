use serde::{Deserialize, Serialize};

#[derive(Serialize, Clone)]
pub struct ReleaseUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub release_url: String,
    pub asset_url: Option<String>,
    pub update_available: bool,
    pub is_major_or_minor: bool,
    pub notes: String,
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    assets: Vec<GitHubAsset>,
}

#[derive(Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
}

fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let clean = raw.trim().trim_start_matches('v').split('-').next()?;
    let mut parts = clean.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    Some((major, minor, patch))
}

#[tauri::command]
pub async fn check_for_update(owner: String, repo: String) -> Result<ReleaseUpdateInfo, String> {
    let current_str = env!("CARGO_PKG_VERSION").to_string();
    let current = parse_semver(&current_str)
        .ok_or_else(|| format!("Invalid current version: {}", current_str))?;

    let url = format!(
        "https://api.github.com/repos/{}/{}/releases/latest",
        owner.trim(),
        repo.trim()
    );

    let client = reqwest::Client::builder()
        .user_agent(format!("dm-desktop/{}", current_str))
        .build()
        .map_err(|e| e.to_string())?;

    let rel: GitHubRelease = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let latest = parse_semver(&rel.tag_name)
        .ok_or_else(|| format!("Invalid release tag: {}", rel.tag_name))?;

    let update_available = latest > current;
    let is_major_or_minor = update_available && (latest.0 > current.0 || latest.1 > current.1);

    let asset_url = rel
        .assets
        .iter()
        .find(|a| {
            let name = a.name.to_lowercase();
            #[cfg(target_os = "linux")]
            {
                name.ends_with(".appimage") || name.ends_with(".deb")
            }
            #[cfg(target_os = "windows")]
            {
                name.ends_with(".msi") || name.ends_with(".exe")
            }
            #[cfg(not(any(target_os = "linux", target_os = "windows")))]
            {
                let _ = name;
                false
            }
        })
        .map(|a| a.browser_download_url.clone());

    Ok(ReleaseUpdateInfo {
        current_version: current_str,
        latest_version: rel.tag_name.trim_start_matches('v').to_string(),
        release_url: rel.html_url,
        asset_url,
        update_available,
        is_major_or_minor,
        notes: rel.body.unwrap_or_default(),
    })
}