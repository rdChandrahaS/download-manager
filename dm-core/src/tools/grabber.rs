use crate::models::GrabbedFile;
use anyhow::{anyhow, Result};
use regex::Regex;
use std::collections::{HashSet, VecDeque};
use std::time::Duration;
use url::Url;

/// Crawls up to `max_depth` levels / `max_pages` HTML pages and collects links matching `extensions`.
pub async fn crawl_site(
    start_url: &str,
    max_depth: usize,
    same_domain: bool,
    extensions: &[String],
    max_pages: usize,
) -> Result<(Vec<GrabbedFile>, usize)> {
    let seed = Url::parse(start_url).map_err(|e| anyhow!("Invalid start URL: {}", e))?;
    let seed_host = seed.host_str().unwrap_or("").to_lowercase();

    let ext_set: HashSet<String> = extensions
        .iter()
        .map(|s| s.trim().trim_start_matches('.').to_lowercase())
        .filter(|s| !s.is_empty())
        .collect();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()?;

    let attr_re = Regex::new(r#"(?i)(?:href|src)\s*=\s*["']([^"'#]+)["']"#).unwrap();

    let mut queue: VecDeque<(Url, usize)> = VecDeque::new();
    let mut visited_pages: HashSet<String> = HashSet::new();
    let mut seen_files: HashSet<String> = HashSet::new();
    let mut files: Vec<GrabbedFile> = Vec::new();

    let page_cap = max_pages.clamp(1, 50);
    let depth_cap = max_depth.clamp(1, 3);

    queue.push_back((seed, 0));

    while let Some((page_url, depth)) = queue.pop_front() {
        if visited_pages.len() >= page_cap {
            break;
        }
        let key = page_url.as_str().to_string();
        if !visited_pages.insert(key) {
            continue;
        }

        let Ok(resp) = client.get(page_url.clone()).send().await else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_lowercase();
        if !ct.contains("text/html") && !ct.contains("application/xhtml") {
            continue;
        }

        let Ok(body) = resp.text().await else {
            continue;
        };

        for caps in attr_re.captures_iter(&body) {
            let raw_link = caps[1].trim();
            if raw_link.is_empty()
                || raw_link.starts_with("javascript:")
                || raw_link.starts_with("mailto:")
                || raw_link.starts_with("data:")
            {
                continue;
            }
            let Ok(mut resolved) = page_url.join(raw_link) else {
                continue;
            };
            resolved.set_fragment(None);

            if resolved.scheme() != "http" && resolved.scheme() != "https" {
                continue;
            }

            let target_host = resolved.host_str().unwrap_or("").to_lowercase();
            let path_segment = resolved
                .path_segments()
                .and_then(|mut s| s.next_back())
                .unwrap_or("");
            let ext = path_segment
                .rsplit_once('.')
                .map(|(_, e)| e.to_lowercase())
                .unwrap_or_default();

            let is_file_match = !ext.is_empty() && (ext_set.is_empty() || ext_set.contains(&ext));
            if is_file_match {
                let full_url = resolved.to_string();
                if seen_files.insert(full_url.clone()) {
                    let filename = if path_segment.is_empty() {
                        format!("file.{}", ext)
                    } else {
                        path_segment.to_string()
                    };
                    files.push(GrabbedFile {
                        url: full_url,
                        filename,
                        ext,
                    });
                }
            } else if depth + 1 < depth_cap {
                let same_ok = !same_domain || target_host == seed_host;
                let looks_like_page = ext.is_empty()
                    || matches!(ext.as_str(), "html" | "htm" | "php" | "asp" | "aspx" | "jsp");
                if same_ok && looks_like_page && !visited_pages.contains(resolved.as_str()) {
                    queue.push_back((resolved, depth + 1));
                }
            }
        }
    }

    Ok((files, visited_pages.len()))
}
