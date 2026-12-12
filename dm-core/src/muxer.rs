use anyhow::{anyhow, Context, Result};
use std::collections::HashMap;
use std::path::Path;
use tokio::process::Command;

/// Losslessly muxes separated video and audio tracks into a single playable MP4 (zero re-encoding).
pub async fn mux_video_audio(
    video_path: &Path,
    audio_path: &Path,
    output_path: &Path,
) -> Result<()> {
    let status = Command::new("ffmpeg")
        .arg("-y")
        .arg("-loglevel")
        .arg("error")
        .arg("-i")
        .arg(video_path)
        .arg("-i")
        .arg(audio_path)
        .arg("-c")
        .arg("copy")
        .arg("-movflags")
        .arg("+faststart")
        .arg(output_path)
        .status()
        .await
        .context("Failed to execute ffmpeg (is ffmpeg installed?)")?;

    if !status.success() {
        return Err(anyhow!("ffmpeg mux failed with exit status {}", status));
    }
    Ok(())
}

/// Captures an HLS (.m3u8) stream losslessly while preserving Cookie, Referer, and User-Agent.
pub async fn download_hls(
    playlist_url: &str,
    output_path: &Path,
    headers: &HashMap<String, String>,
    referer: Option<&str>,
) -> Result<()> {
    let mut header_blob = String::new();
    let mut user_agent = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36".to_string();

    for (k, v) in headers {
        if k.eq_ignore_ascii_case("user-agent") {
            user_agent = v.clone();
        } else {
            header_blob.push_str(&format!("{}: {}\r\n", k, v));
        }
    }
    if let Some(ref_url) = referer {
        if !headers.keys().any(|k| k.eq_ignore_ascii_case("referer")) {
            header_blob.push_str(&format!("Referer: {}\r\n", ref_url));
        }
    }

    let mut cmd = Command::new("ffmpeg");
    cmd.arg("-y")
        .arg("-loglevel")
        .arg("error")
        .arg("-user_agent")
        .arg(&user_agent);

    if !header_blob.is_empty() {
        cmd.arg("-headers").arg(&header_blob);
    }

    cmd.arg("-i")
        .arg(playlist_url)
        .arg("-c")
        .arg("copy")
        .arg("-movflags")
        .arg("+faststart")
        .arg(output_path);

    let status = cmd
        .status()
        .await
        .context("Failed to execute ffmpeg for HLS stream")?;

    if !status.success() {
        return Err(anyhow!("ffmpeg HLS download failed with status {}", status));
    }
    Ok(())
}

/// Cleans webpage titles into safe Linux/Windows filenames.
pub fn sanitize_filename(raw: &str, default_ext: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\n' | '\r' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').to_string();
    let base = if trimmed.is_empty() {
        "video".to_string()
    } else if trimmed.len() > 120 {
        trimmed.chars().take(120).collect()
    } else {
        trimmed
    };

    if base.to_lowercase().ends_with(&format!(".{}", default_ext)) {
        base
    } else {
        format!("{}.{}", base, default_ext)
    }
}

pub fn sanitize_keep_ext(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\n' | '\r' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').to_string();
    if trimmed.is_empty() {
        "download.bin".to_string()
    } else if trimmed.len() > 140 {
        trimmed.chars().take(140).collect()
    } else {
        trimmed
    }
}