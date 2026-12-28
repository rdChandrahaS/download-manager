use crate::db::Database;
use crate::engine::DownloadEngine;
use crate::ipc::RpcResponse;
use crate::limiter::RateLimiter;
use crate::models::{
    DownloadStatus, QueueConfig, QueueState, SegmentSnapshot, TaskProgress,
    TaskSummary,
};
use crate::muxer;
use crate::storage::DiskWriter;
use crate::tools::batch;
use anyhow::{anyhow, Result};
use chrono::Local;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, watch, Mutex};
use tokio_util::sync::CancellationToken;

struct ActiveTask {
    cancel: CancellationToken,
    limiter: RateLimiter,
    done_rx: watch::Receiver<bool>,
}

#[derive(Clone)]
pub struct DownloadManager {
    db: Database,
    engine: DownloadEngine,
    global_limiter: RateLimiter,
    active: Arc<Mutex<HashMap<i64, ActiveTask>>>,
    progress_tx: broadcast::Sender<TaskProgress>,
    queue_cfg: Arc<Mutex<QueueConfig>>,
    queue_running: Arc<AtomicBool>,
    queue_did_work: Arc<AtomicBool>,
    proxy_url: Option<String>,
    queue_proxy: Arc<Mutex<Option<String>>>,
}

impl DownloadManager {
    pub fn new(db: Database, force_ipv4: bool, global_limit_kbps: u64) -> Result<Self> {
        db.reset_interrupted_downloads()?;
        Self::cleanup_orphaned_parts(&db);

        let engine = DownloadEngine::new(db.clone(), force_ipv4)?;
        let (progress_tx, _) = broadcast::channel(256);

        Ok(Self {
            db,
            engine,
            global_limiter: RateLimiter::new(global_limit_kbps * 1024),
            active: Arc::new(Mutex::new(HashMap::new())),
            progress_tx,
            queue_cfg: Arc::new(Mutex::new(QueueConfig::default())),
            queue_running: Arc::new(AtomicBool::new(false)),
            queue_did_work: Arc::new(AtomicBool::new(false)),
            proxy_url: None,
            queue_proxy: Arc::new(Mutex::new(None)),
        })
    }

    pub fn set_default_proxy(&mut self, proxy_url: Option<String>) {
        self.proxy_url = proxy_url.filter(|s| !s.trim().is_empty());
    }

    fn effective_proxy<'a>(&'a self, override_proxy: Option<&'a str>) -> Option<&'a str> {
        override_proxy
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| self.proxy_url.as_deref())
    }

    fn expand_user_path(raw: &str) -> PathBuf {
        let trimmed = raw.trim();
        if trimmed == "~" || trimmed.starts_with("~/") || trimmed.starts_with("~\\") {
            let home = std::env::var("HOME")
                .or_else(|_| std::env::var("USERPROFILE"))
                .unwrap_or_default();
            if !home.is_empty() {
                let rest = trimmed.trim_start_matches('~').trim_start_matches(['/', '\\']);
                return if rest.is_empty() {
                    PathBuf::from(home)
                } else {
                    PathBuf::from(home).join(rest)
                };
            }
        }
        PathBuf::from(trimmed)
    }

    fn temp_dir() -> Result<PathBuf> {
        let dir = crate::os::data_dir()?.join("tmp");
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    /// Avoids overwriting existing files by appending (1), (2), ... like IDM.
    fn unique_filepath(dir: &Path, filename: &str) -> PathBuf {
        let candidate = dir.join(filename);
        if !candidate.exists() {
            return candidate;
        }
        let stem = candidate
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("download");
        let ext = candidate.extension().and_then(|e| e.to_str());
        for i in 1..1000u32 {
            let alt_name = match ext {
                Some(e) => format!("{} ({}).{}", stem, i, e),
                None => format!("{} ({})", stem, i),
            };
            let alt = dir.join(alt_name);
            if !alt.exists() {
                return alt;
            }
        }
        candidate
    }

    fn cleanup_orphaned_parts(db: &Database) {
        if let Ok(orphans) = db.list_orphan_temp_rows() {
            for (id, path) in orphans {
                let _ = std::fs::remove_file(&path);
                let _ = db.delete_download(id);
            }
        }

        let tracked = db.tracked_filepaths().unwrap_or_default();
        if let Ok(dir) = Self::temp_dir() {
            if let Ok(entries) = std::fs::read_dir(dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.extension().and_then(|e| e.to_str()) == Some("part") {
                        let p_str = p.to_string_lossy().to_string();
                        if !tracked.contains(&p_str) {
                            let _ = std::fs::remove_file(p);
                        }
                    }
                }
            }
        }
    }

    /// Background IDM Queue Scheduler: checks HH:MM windows, fills concurrent slots,
    /// and executes Suspend/PowerOff on queue completion.
    pub fn start_scheduler_loop(&self) {
        let mgr = self.clone();
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_secs(2));
            let mut last_start_minute = String::new();
            let mut last_stop_minute = String::new();

            loop {
                ticker.tick().await;

                let now = Local::now();
                let hhmm = now.format("%H:%M").to_string();
                let stamp = now.format("%Y-%m-%d %H:%M").to_string();
                let cfg = mgr.queue_cfg.lock().await.clone();

                // 1. Check scheduled Start Time
                if let Some(ref st) = cfg.start_time {
                    if st.trim() == hhmm && last_start_minute != stamp {
                        last_start_minute = stamp.clone();
                        if mgr.db.count_queued().unwrap_or(0) > 0 {
                            println!("[Scheduler] Auto-starting queue at {}", hhmm);
                            mgr.queue_running.store(true, Ordering::SeqCst);
                        }
                    }
                }

                // 2. Check scheduled Stop Time
                if let Some(ref et) = cfg.stop_time {
                    if et.trim() == hhmm && last_stop_minute != stamp {
                        last_stop_minute = stamp.clone();
                        println!("[Scheduler] Auto-stopping queue at {}", hhmm);
                        let _ = mgr.stop_queue().await;
                        continue;
                    }
                }

                if !mgr.queue_running.load(Ordering::SeqCst) {
                    continue;
                }

                let active_count = mgr.active.lock().await.len();
                let max_conc = cfg.max_concurrent.max(1);

                if active_count < max_conc {
                    let slots = max_conc - active_count;
                    let queued_ids = mgr.db.list_queued_ids(slots).unwrap_or_default();
                    for qid in queued_ids {
                        mgr.queue_did_work.store(true, Ordering::SeqCst);
                        let m = mgr.clone();
                        tokio::spawn(async move {
                            if let Err(e) = m.start_queued_task(qid, 8).await {
                                eprintln!("[Scheduler] Queued task #{} failed: {:#}", qid, e);
                            }
                        });
                    }
                }

                // 3. Detect full queue completion -> trigger power action once
                let now_active = mgr.active.lock().await.len();
                let now_queued = mgr.db.count_queued().unwrap_or(0);
                if now_active == 0 && now_queued == 0 {
                    mgr.queue_running.store(false, Ordering::SeqCst);
                    if mgr.queue_did_work.swap(false, Ordering::SeqCst) {
                        println!("[Scheduler] Queue finished.");
                        crate::os::execute_power_action(cfg.power_action);
                    }
                }
            }
        });
    }

    async fn start_queued_task(&self, id: i64, connections: usize) -> Result<()> {
        {
            let active = self.active.lock().await;
            if active.contains_key(&id) {
                return Ok(());
            }
        }

        let task = self.db.get_download(id)?;
        if task.status != DownloadStatus::Queued {
            return Ok(());
        }

        // Deferred probe for batch / grabber items that haven't been probed yet
        let segs = self.db.get_segments(id)?;
        if segs.is_empty() && task.total_size.is_none() {
            let headers: HashMap<String, String> = task
                .headers_json
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_default();

            let q_proxy = self.queue_proxy.lock().await.clone();
            let eff_proxy = self.effective_proxy(q_proxy.as_deref());
            match self
                .engine
                .probe(&task.url, &headers, task.referer.as_deref(), eff_proxy).await
            {
                Ok(info) => {
                    let safe = muxer::sanitize_keep_ext(&info.filename);
                    let dl_dir = Self::resolve_target_dir(None, &safe);
                    let final_path = Self::unique_filepath(&dl_dir, &safe);
                    let final_str = final_path.to_string_lossy().to_string();

                    self.db.update_probed_metadata(
                        id,
                        &info.final_url,
                        &final_str,
                        info.total_size,
                        info.supports_range,
                        info.etag.as_deref(),
                    )?;

                    if info.supports_range {
                        let total = info.total_size.unwrap_or(0);
                        if total == 0 {
                            DiskWriter::open_or_create(&final_str, Some(0))?;
                            self.db.set_status(id, DownloadStatus::Completed)?;
                            return Ok(());
                        }
                        self.db.insert_segment(id, 0, 0, total - 1)?;
                    }
                }
                Err(e) => {
                    self.db.set_status(id, DownloadStatus::Failed)?;
                    return Err(e);
                }
            }
        }

        let q_proxy = self.queue_proxy.lock().await.clone();
        self.db.set_status(id, DownloadStatus::Downloading)?;
        let _ = self.spawn_single_task(id, connections.max(1), 0, q_proxy).await?;
        Ok(())
    }

    pub async fn get_queue_status(&self) -> Result<RpcResponse> {
        let cfg = self.queue_cfg.lock().await.clone();
        let active_count = self.active.lock().await.len();
        let queued_count = self.db.count_queued()?;
        Ok(RpcResponse::QueueStatus(QueueState {
            running: self.queue_running.load(Ordering::SeqCst),
            queued_count,
            active_count,
            config: cfg,
        }))
    }

    pub async fn set_queue_config(&self, mut config: QueueConfig) -> Result<RpcResponse> {
        config.max_concurrent = config.max_concurrent.clamp(1, 10);
        config.start_time = config.start_time.filter(|s| !s.trim().is_empty());
        config.stop_time = config.stop_time.filter(|s| !s.trim().is_empty());
        *self.queue_cfg.lock().await = config;
        self.get_queue_status().await
    }

    pub async fn start_queue(&self) -> Result<RpcResponse> {
        self.queue_running.store(true, Ordering::SeqCst);
        self.get_queue_status().await
    }

    pub async fn stop_queue(&self) -> Result<RpcResponse> {
        self.queue_running.store(false, Ordering::SeqCst);
        self.queue_did_work.store(false, Ordering::SeqCst);
        let active = self.active.lock().await;
        for h in active.values() {
            h.cancel.cancel();
        }
        drop(active);
        self.get_queue_status().await
    }

    /// Expands IDM wildcard patterns or multi-line URL lists into QUEUED tasks immediately.
    pub async fn add_batch(
        &self,
        pattern_or_urls: String,
        _connections: usize,
        start_immediately: bool,
        proxy_url: Option<String>,
    ) -> Result<RpcResponse> {
        if let Some(p) = proxy_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            *self.queue_proxy.lock().await = Some(p.to_string());
        }
        let urls = batch::expand_batch_pattern(&pattern_or_urls);
        if urls.is_empty() {
            return Err(anyhow!("No valid http/https URLs found in batch input"));
        }

        let dl_dir = crate::os::downloads_dir();
        let mut count = 0usize;

        for url in urls {
            let guess = url
                .split('?')
                .next()
                .and_then(|base| base.rsplit('/').next())
                .filter(|s| !s.is_empty())
                .unwrap_or("batch_file.bin");
            let safe = muxer::sanitize_keep_ext(guess);
            let placeholder = dl_dir.join(safe).to_string_lossy().to_string();

            let id = self.db.create_download(
                &url,
                &placeholder,
                None,
                false,
                None,
                None,
                None,
                false,
                None,
            )?;
            self.db.set_status(id, DownloadStatus::Queued)?;
            count += 1;
        }

        if start_immediately {
            self.queue_running.store(true, Ordering::SeqCst);
        }

        Ok(RpcResponse::Ok {
            message: if start_immediately {
                format!("Added {} files to queue and started scheduler", count)
            } else {
                format!("Added {} files to queue (click Start Queue when ready)", count)
            },
        })
    }

    /// Refreshes an expired CDN URL for a paused/failed task without losing partial bytes.
    #[allow(clippy::too_many_arguments)]
    pub async fn refresh_url(
        &self,
        id: i64,
        new_url: String,
        headers: HashMap<String, String>,
        referer: Option<String>,
        connections: usize,
        proxy_url: Option<String>,
    ) -> Result<RpcResponse> {
        let _active_proxy = self.effective_proxy(proxy_url.as_deref());
        {
            let active = self.active.lock().await;
            if active.contains_key(&id) {
                return Err(anyhow!("Pause task #{} before refreshing its address", id));
            }
        }

        let task = self.db.get_download(id)?;
        if task.status == DownloadStatus::Completed {
            return Err(anyhow!("Task #{} is already completed", id));
        }
        if !self.db.get_children(id)?.is_empty() {
            return Err(anyhow!(
                "Task #{} is a muxed DASH stream; re-capture it from the browser button",
                id
            ));
        }

        let effective_ref = referer.or(task.referer.clone());
        let effective_headers: HashMap<String, String> = if headers.is_empty() {
            task.headers_json
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_default()
        } else {
            headers
        };

        let info = self
            .engine
            .probe(&new_url, &effective_headers, effective_ref.as_deref(), self.effective_proxy(proxy_url.as_deref())).await?;

        if let (Some(old_sz), Some(new_sz)) = (task.total_size, info.total_size) {
            if old_sz != new_sz {
                return Err(anyhow!(
                    "Size mismatch: partial file is {} bytes, new link is {} bytes (aborted to prevent corruption)",
                    old_sz,
                    new_sz
                ));
            }
        }

        let headers_json = if effective_headers.is_empty() {
            None
        } else {
            Some(serde_json::to_string(&effective_headers)?)
        };

        self.db.update_refresh_link(
            id,
            &info.final_url,
            headers_json.as_deref(),
            effective_ref.as_deref(),
        )?;

        if info.supports_range && self.db.get_segments(id)?.is_empty() {
            if let Some(total) = info.total_size.filter(|&n| n > 0) {
                self.db.update_total_size(id, Some(total))?;
                self.db.insert_segment(id, 0, 0, total - 1)?;
            }
        }

        self.db.set_status(id, DownloadStatus::Downloading)?;
        let _ = self.spawn_single_task(id, connections.max(1), 0, proxy_url.clone()).await?;

        Ok(RpcResponse::Ok {
            message: format!("Link refreshed — resuming task #{} from saved offsets", id),
        })
    }

    pub fn subscribe(&self) -> broadcast::Receiver<TaskProgress> {
        self.progress_tx.subscribe()
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn add_download(
        &self,
        url: String,
        output: Option<String>,
        filename: Option<String>,
        connections: usize,
        limit_kbps: u64,
        headers: HashMap<String, String>,
        referer: Option<String>,
        proxy_url: Option<String>,
    ) -> Result<RpcResponse> {
        let _active_proxy = self.effective_proxy(proxy_url.as_deref());
        let info = self.engine.probe(&url, &headers, referer.as_deref(), self.effective_proxy(proxy_url.as_deref())).await?;

        let chosen_name = filename
            .filter(|s| !s.trim().is_empty())
            .map(|s| muxer::sanitize_keep_ext(&s))
            .unwrap_or_else(|| muxer::sanitize_keep_ext(&info.filename));

        let filepath = match output.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
            Some(raw_path) => {
                let expanded = Self::expand_user_path(&raw_path);
                let is_dir_hint = raw_path.ends_with('/')
                    || raw_path.ends_with('\\')
                    || expanded.is_dir()
                    || expanded.extension().is_none();
                if is_dir_hint {
                    let target_dir = Self::resolve_target_dir(Some(raw_path), &chosen_name);
                    Self::unique_filepath(&target_dir, &chosen_name)
                        .to_string_lossy()
                        .to_string()
                } else {
                    if let Some(parent) = expanded.parent() {
                        let _ = std::fs::create_dir_all(parent);
                    }
                    expanded.to_string_lossy().to_string()
                }
            }
            None => {
                let target_dir = Self::resolve_target_dir(None, &chosen_name);
                Self::unique_filepath(&target_dir, &chosen_name)
                    .to_string_lossy()
                    .to_string()
            }
        };

        let headers_json = if headers.is_empty() {
            None
        } else {
            Some(serde_json::to_string(&headers)?)
        };

        let download_id = self.db.create_download(
            &info.final_url,
            &filepath,
            info.total_size,
            info.supports_range,
            info.etag.as_deref(),
            referer.as_deref(),
            headers_json.as_deref(),
            false,
            None,
        )?;

        if info.supports_range {
            let total = info.total_size.unwrap();
            if total == 0 {
                DiskWriter::open_or_create(&filepath, Some(0))?;
                self.db.set_status(download_id, DownloadStatus::Completed)?;
                return Ok(RpcResponse::TaskCreated {
                    id: download_id,
                    filepath,
                    total_size: Some(0),
                    supports_range: true,
                });
            }
            self.db.insert_segment(download_id, 0, 0, total - 1)?;
        }

        let _done_rx = self
            .spawn_single_task(download_id, connections.max(1), limit_kbps, proxy_url.clone())
            .await?;

        Ok(RpcResponse::TaskCreated {
            id: download_id,
            filepath,
            total_size: info.total_size,
            supports_range: info.supports_range,
        })
    }

    fn categorize_subfolder(filename: &str) -> &'static str {
        let ext = Path::new(filename)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        match ext.as_str() {
            "mp4" | "mkv" | "webm" | "avi" | "mov" | "flv" | "wmv" | "m4v" | "ts" | "3gp" | "ogv" => "videos",
            "mp3" | "flac" | "wav" | "aac" | "ogg" | "m4a" | "opus" | "wma" => "audio",
            "zip" | "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" | "zst" | "tgz" | "tbz2" => "compressed",
            "exe" | "msi" | "dmg" | "deb" | "rpm" | "appimage" | "apk" | "iso" | "bin" | "sh" | "pkg" | "run" => "programs",
            "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "csv" | "epub" | "odt" | "rtf" => "documents",
            "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "ico" | "tiff" | "heic" | "avif" => "images",
            _ => "files",
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn resolve_target_dir(output: Option<String>, filename: &str) -> PathBuf {
        let category = Self::categorize_subfolder(filename);
        let resolved = if let Some(raw) = output.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
            let expanded = Self::expand_user_path(&raw);
            let is_playlist_dir = expanded.components().any(|c| {
                let s = c.as_os_str().to_string_lossy().to_ascii_lowercase();
                s == "playlist" || s == "playlists"
            });

            if is_playlist_dir {
                expanded
            } else {
                let last_comp = expanded
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let known_cats = [
                    "videos",
                    "audio",
                    "compressed",
                    "programs",
                    "documents",
                    "images",
                    "files",
                ];

                if known_cats.contains(&last_comp.as_str()) {
                    // If frontend guessed generic "files" before probing, upgrade to real detected type
                    if last_comp == "files" && category != "files" {
                        if let Some(parent) = expanded.parent() {
                            parent.join(category)
                        } else {
                            expanded
                        }
                    } else {
                        expanded
                    }
                } else if last_comp == "downloads" {
                    expanded.join(category)
                } else {
                    expanded.join("downloads").join(category)
                }
            }
        } else {
            crate::os::downloads_dir().join(category)
        };

        let _ = std::fs::create_dir_all(&resolved);
        resolved
    }

    pub async fn add_muxed(
        &self,
        video_url: String,
        audio_url: String,
        output: Option<String>,
        filename: String,
        connections: usize,
        headers: HashMap<String, String>,
        referer: Option<String>,
        proxy_url: Option<String>,
    ) -> Result<RpcResponse> {
        let _active_proxy = self.effective_proxy(proxy_url.as_deref());
        let tmp_dir = Self::temp_dir()?;

        let safe_base = muxer::sanitize_keep_ext(&filename);
        let safe_name = if safe_base.ends_with(".mp4") || safe_base.ends_with(".mkv") {
            safe_base
        } else {
            format!("{}.mp4", safe_base)
        };
        let dl_dir = Self::resolve_target_dir(output, &safe_name);
        let final_path = Self::unique_filepath(&dl_dir, &safe_name);

        let (v_info, a_info) = tokio::try_join!(
            self.engine.probe(&video_url, &headers, referer.as_deref(), self.effective_proxy(proxy_url.as_deref())),
            self.engine.probe(&audio_url, &headers, referer.as_deref(), self.effective_proxy(proxy_url.as_deref()))
        )?;

        let v_total = v_info.total_size.unwrap_or(0);
        let a_total = a_info.total_size.unwrap_or(0);
        let combined_total = match (v_info.total_size, a_info.total_size) {
            (Some(v), Some(a)) => Some(v + a),
            (Some(v), None) => Some(v),
            _ => None,
        };

        let headers_json = if headers.is_empty() {
            None
        } else {
            Some(serde_json::to_string(&headers)?)
        };

        let main_id = self.db.create_download(
            referer.as_deref().unwrap_or(&v_info.final_url),
            &final_path.to_string_lossy(),
            combined_total,
            v_info.supports_range,
            None,
            referer.as_deref(),
            headers_json.as_deref(),
            false,
            None,
        )?;

        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let v_path = tmp_dir.join(format!(".dm_v_{}.part", stamp));
        let a_path = tmp_dir.join(format!(".dm_a_{}.part", stamp));

        let v_id = self.db.create_download(
            &v_info.final_url,
            &v_path.to_string_lossy(),
            v_info.total_size,
            v_info.supports_range,
            v_info.etag.as_deref(),
            referer.as_deref(),
            headers_json.as_deref(),
            true,
            Some(main_id),
        )?;
        if v_info.supports_range && v_total > 0 {
            self.db.insert_segment(v_id, 0, 0, v_total - 1)?;
        }

        let a_id = self.db.create_download(
            &a_info.final_url,
            &a_path.to_string_lossy(),
            a_info.total_size,
            a_info.supports_range,
            a_info.etag.as_deref(),
            referer.as_deref(),
            headers_json.as_deref(),
            true,
            Some(main_id),
        )?;
        if a_info.supports_range && a_total > 0 {
            self.db.insert_segment(a_id, 0, 0, a_total - 1)?;
        }

        self.spawn_muxed_pair(
            main_id,
            final_path.clone(),
            v_id,
            v_path,
            v_total,
            a_id,
            a_path,
            a_total,
            connections.max(1),
            0,
                proxy_url.clone(),
            )
        .await?;

        Ok(RpcResponse::Ok {
            message: format!("Downloading #{} -> {}", main_id, safe_name),
        })
    }

    #[allow(clippy::too_many_arguments)]
    async fn spawn_muxed_pair(
        &self,
        main_id: i64,
        final_path: PathBuf,
        v_id: i64,
        v_path: PathBuf,
        v_total: u64,
        a_id: i64,
        a_path: PathBuf,
        a_total: u64,
        connections: usize,
        limit_kbps: u64,
        proxy_url: Option<String>,
    ) -> Result<()> {
        let effective_proxy = self.effective_proxy(proxy_url.as_deref()).map(str::to_string);
        let cancel = CancellationToken::new();
        let task_limiter = RateLimiter::new(limit_kbps * 1024);
        let (done_tx, done_rx) = watch::channel(false);

        {
            let mut active = self.active.lock().await;
            active.insert(
                main_id,
                ActiveTask {
                    cancel: cancel.clone(),
                    limiter: task_limiter.clone(),
                    done_rx,
                },
            );
        }

        let (child_tx, mut child_rx) = broadcast::channel::<TaskProgress>(128);
        let v_already_done = self
            .db
            .get_download(v_id)
            .map(|t| t.status == DownloadStatus::Completed)
            .unwrap_or(false);
        let a_already_done = self
            .db
            .get_download(a_id)
            .map(|t| t.status == DownloadStatus::Completed)
            .unwrap_or(false);

        let v_handle = if !v_already_done {
            let _ = self.db.set_status(v_id, DownloadStatus::Downloading);
            let eng = self.engine.clone();
            let tl = task_limiter.clone();
            let gl = self.global_limiter.clone();
            let c = cancel.clone();
            let tx = child_tx.clone();
            let px = effective_proxy.clone();
            Some(tokio::spawn(async move {
                if let Err(e) = eng
                    .run_task(v_id, connections.max(1), tl, gl, c, tx, px.as_deref())
                    .await
                {
                    eprintln!("[Task #{} video track] error: {}", main_id, e);
                }
            }))
        } else {
            None
        };

        let a_handle = if !a_already_done {
            let _ = self.db.set_status(a_id, DownloadStatus::Downloading);
            let eng = self.engine.clone();
            let tl = task_limiter.clone();
            let gl = self.global_limiter.clone();
            let c = cancel.clone();
            let tx = child_tx.clone();
            let px = effective_proxy.clone();
            Some(tokio::spawn(async move {
                if let Err(e) = eng
                    .run_task(a_id, connections.min(4).max(1), tl, gl, c, tx, px.as_deref())
                    .await
                {
                    eprintln!("[Task #{} audio track] error: {}", main_id, e);
                }
            }))
        } else {
            None
        };

        drop(child_tx);

        let db = self.db.clone();
        let active_map = self.active.clone();
        let event_tx = self.progress_tx.clone();
        let final_path_str = final_path.to_string_lossy().to_string();

        tokio::spawn(async move {
            let mut v_done_bytes = if v_already_done {
                v_total
            } else {
                db.get_downloaded_bytes(v_id).unwrap_or(0)
            };
            let mut a_done_bytes = if a_already_done {
                a_total
            } else {
                db.get_downloaded_bytes(a_id).unwrap_or(0)
            };
            let mut v_known_total = v_total;
            let mut a_known_total = a_total;
            let mut last_v: Option<TaskProgress> = None;
            let mut last_a: Option<TaskProgress> = None;

            let init_total = v_known_total + a_known_total;
            let _ = event_tx.send(TaskProgress {
                download_id: main_id,
                filepath: final_path_str.clone(),
                status: DownloadStatus::Downloading,
                downloaded_bytes: v_done_bytes + a_done_bytes,
                total_size: if init_total > 0 { Some(init_total) } else { None },
                speed_bps: 0,
                eta_secs: None,
                streaming_conns: 0,
                connecting_conns: 1,
                max_conns: connections,
                segments: vec![],
            });

            loop {
                match child_rx.recv().await {
                    Ok(p) => {
                        if p.download_id == v_id {
                            v_done_bytes = p.downloaded_bytes;
                            if let Some(t) = p.total_size {
                                v_known_total = t;
                            }
                            last_v = Some(p);
                        } else if p.download_id == a_id {
                            a_done_bytes = p.downloaded_bytes;
                            if let Some(t) = p.total_size {
                                a_known_total = t;
                            }
                            last_a = Some(p);
                        }

                        let combined_done = v_done_bytes + a_done_bytes;
                        let combined_total = v_known_total + a_known_total;
                        let speed = last_v.as_ref().map(|x| x.speed_bps).unwrap_or(0)
                            + last_a.as_ref().map(|x| x.speed_bps).unwrap_or(0);
                        let streaming = last_v.as_ref().map(|x| x.streaming_conns).unwrap_or(0)
                            + last_a.as_ref().map(|x| x.streaming_conns).unwrap_or(0);
                        let connecting = last_v.as_ref().map(|x| x.connecting_conns).unwrap_or(0)
                            + last_a.as_ref().map(|x| x.connecting_conns).unwrap_or(0);
                        let max_conns = last_v.as_ref().map(|x| x.max_conns).unwrap_or(0)
                            + last_a.as_ref().map(|x| x.max_conns).unwrap_or(0);

                        let eta_secs = if speed > 0 && combined_total > combined_done {
                            Some((combined_total - combined_done) / speed)
                        } else {
                            None
                        };

                        let mut segments: Vec<SegmentSnapshot> = last_v
                            .as_ref()
                            .map(|x| x.segments.clone())
                            .unwrap_or_default();
                        if let Some(ap) = &last_a {
                            for seg in &ap.segments {
                                segments.push(SegmentSnapshot {
                                    id: seg.id,
                                    start: seg.start + v_known_total,
                                    current: seg.current + v_known_total,
                                    end: seg.end + v_known_total,
                                    state: seg.state.clone(),
                                });
                            }
                        }

                        let _ = event_tx.send(TaskProgress {
                            download_id: main_id,
                            filepath: final_path_str.clone(),
                            status: DownloadStatus::Downloading,
                            downloaded_bytes: combined_done,
                            total_size: if combined_total > 0 {
                                Some(combined_total)
                            } else {
                                None
                            },
                            speed_bps: speed,
                            eta_secs,
                            streaming_conns: streaming,
                            connecting_conns: connecting,
                            max_conns: max_conns.max(1),
                            segments,
                        });
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }

            if let Some(h) = v_handle {
                let _ = h.await;
            }
            if let Some(h) = a_handle {
                let _ = h.await;
            }

            if cancel.is_cancelled() {
                let combined_done = db
                    .get_downloaded_bytes(main_id)
                    .unwrap_or(v_done_bytes + a_done_bytes);
                let combined_total = v_known_total + a_known_total;
                let _ = db.set_status(main_id, DownloadStatus::Paused);
                let _ = event_tx.send(TaskProgress {
                    download_id: main_id,
                    filepath: final_path_str,
                    status: DownloadStatus::Paused,
                    downloaded_bytes: combined_done,
                    total_size: if combined_total > 0 {
                        Some(combined_total)
                    } else {
                        None
                    },
                    speed_bps: 0,
                    eta_secs: None,
                    streaming_conns: 0,
                    connecting_conns: 0,
                    max_conns: connections,
                    segments: vec![],
                });
                active_map.lock().await.remove(&main_id);
                let _ = done_tx.send(true);
                return;
            }

            let v_ok = db
                .get_download(v_id)
                .map(|t| t.status == DownloadStatus::Completed)
                .unwrap_or(false);
            let a_ok = db
                .get_download(a_id)
                .map(|t| t.status == DownloadStatus::Completed)
                .unwrap_or(false);

            let v_bytes = std::fs::metadata(&v_path).map(|m| m.len()).unwrap_or(0);
            let a_bytes = std::fs::metadata(&a_path).map(|m| m.len()).unwrap_or(0);

            let mut final_status = DownloadStatus::Failed;
            let mut final_size = None;

            if v_ok && a_ok && v_bytes > 1024 && a_bytes > 1024 {
                match muxer::mux_video_audio(&v_path, &a_path, &final_path).await {
                    Ok(()) => {
                        final_size = std::fs::metadata(&final_path).ok().map(|m| m.len());
                        let _ = db.update_total_size(main_id, final_size);
                        final_status = DownloadStatus::Completed;
                        println!("Muxed & cleaned temp parts -> {}", final_path.display());
                    }
                    Err(e) => eprintln!("FFmpeg mux failed for task #{}: {:#}", main_id, e),
                }
            }

            let _ = std::fs::remove_file(&v_path);
            let _ = std::fs::remove_file(&a_path);
            let _ = db.delete_download(v_id);
            let _ = db.delete_download(a_id);

            let _ = db.set_status(main_id, final_status.clone());
            let _ = event_tx.send(TaskProgress {
                download_id: main_id,
                filepath: final_path_str,
                status: final_status,
                downloaded_bytes: final_size.unwrap_or(v_done_bytes + a_done_bytes),
                total_size: final_size.or(Some(v_known_total + a_known_total)),
                speed_bps: 0,
                eta_secs: None,
                streaming_conns: 0,
                connecting_conns: 0,
                max_conns: 0,
                segments: vec![],
            });

            active_map.lock().await.remove(&main_id);
            let _ = done_tx.send(true);
        });

        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn spawn_hls_task(
        &self,
        task_id: i64,
        url: String,
        final_path: PathBuf,
        headers: HashMap<String, String>,
        referer: Option<String>,
        proxy_url: Option<String>,
    ) -> Result<()> {
        let active_proxy = self.effective_proxy(proxy_url.as_deref()).map(str::to_string);
        let cancel = CancellationToken::new();
        let limiter = RateLimiter::new(0);
        let (done_tx, done_rx) = watch::channel(false);

        {
            let mut active = self.active.lock().await;
            active.insert(
                task_id,
                ActiveTask {
                    cancel: cancel.clone(),
                    limiter,
                    done_rx,
                },
            );
        }

        let db = self.db.clone();
        let event_tx = self.progress_tx.clone();
        let active_map = self.active.clone();

        tokio::spawn(async move {
            let path_str = final_path.to_string_lossy().to_string();
            match muxer::download_hls(
                task_id,
                &url,
                &final_path,
                &headers,
                referer.as_deref(),
                active_proxy.as_deref(),
                cancel.clone(),
                event_tx.clone(),
            )
            .await
            {
                Ok(muxer::HlsOutcome::Completed) => {
                    let size = std::fs::metadata(&final_path).ok().map(|m| m.len());
                    let _ = db.update_total_size(task_id, size);
                    let _ = db.set_status(task_id, DownloadStatus::Completed);
                    let _ = event_tx.send(TaskProgress {
                        download_id: task_id,
                        filepath: path_str,
                        status: DownloadStatus::Completed,
                        downloaded_bytes: size.unwrap_or(0),
                        total_size: size,
                        speed_bps: 0,
                        eta_secs: None,
                        streaming_conns: 0,
                        connecting_conns: 0,
                        max_conns: 0,
                        segments: vec![],
                    });
                    println!("HLS capture complete -> {}", final_path.display());
                }
                Ok(muxer::HlsOutcome::Cancelled) => {
                    let cur = std::fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
                    let _ = db.set_status(task_id, DownloadStatus::Paused);
                    let _ = event_tx.send(TaskProgress {
                        download_id: task_id,
                        filepath: path_str,
                        status: DownloadStatus::Paused,
                        downloaded_bytes: cur,
                        total_size: None,
                        speed_bps: 0,
                        eta_secs: None,
                        streaming_conns: 0,
                        connecting_conns: 0,
                        max_conns: 1,
                        segments: vec![],
                    });
                }
                Err(e) => {
                    let cur = std::fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
                    let _ = db.set_status(task_id, DownloadStatus::Failed);
                    let _ = event_tx.send(TaskProgress {
                        download_id: task_id,
                        filepath: path_str,
                        status: DownloadStatus::Failed,
                        downloaded_bytes: cur,
                        total_size: None,
                        speed_bps: 0,
                        eta_secs: None,
                        streaming_conns: 0,
                        connecting_conns: 0,
                        max_conns: 1,
                        segments: vec![],
                    });
                    eprintln!("HLS capture #{} failed: {:#}", task_id, e);
                }
            }

            active_map.lock().await.remove(&task_id);
            let _ = done_tx.send(true);
        });

        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn add_hls(
        &self,
        url: String,
        output: Option<String>,
        filename: String,
        headers: HashMap<String, String>,
        referer: Option<String>,
        proxy_url: Option<String>,
    ) -> Result<RpcResponse> {
        let safe_name = muxer::sanitize_filename(&filename, "mp4");
        let dl_dir = Self::resolve_target_dir(output, &safe_name);
        let final_path = Self::unique_filepath(&dl_dir, &safe_name);
        let headers_json = if headers.is_empty() {
            None
        } else {
            Some(serde_json::to_string(&headers)?)
        };
        let task_id = self.db.create_download(
            &url,
            &final_path.to_string_lossy(),
            None,
            false,
            None,
            referer.as_deref(),
            headers_json.as_deref(),
            false,
            None,
        )?;

        self.spawn_hls_task(task_id, url, final_path.clone(), headers, referer, proxy_url)
            .await?;

        Ok(RpcResponse::TaskCreated {
            id: task_id,
            filepath: final_path.to_string_lossy().to_string(),
            total_size: None,
            supports_range: false,
        })
    }

    pub async fn resume(
        &self,
        id: i64,
        connections: usize,
        limit_kbps: Option<u64>,
        proxy_url: Option<String>,
    ) -> Result<RpcResponse> {
        let _active_proxy = self.effective_proxy(proxy_url.as_deref());
        {
            let active = self.active.lock().await;
            if active.contains_key(&id) {
                return Err(anyhow!("Task #{} is already downloading", id));
            }
        }

        let task = self.db.get_download(id)?;
        if task.status == DownloadStatus::Completed {
            return Err(anyhow!("Task #{} is already completed", id));
        }
        if task.status == DownloadStatus::Queued {
            self.start_queued_task(id, connections.max(1)).await?;
            return Ok(RpcResponse::Ok {
                message: format!("Started queued task #{}", id),
            });
        }

        let children = self.db.get_children(id)?;
        if children.len() == 2 {
            let v_child = children
                .iter()
                .find(|c| c.filepath.contains(".dm_v_"))
                .unwrap_or(&children[0]);
            let a_child = children
                .iter()
                .find(|c| c.id != v_child.id)
                .unwrap_or(&children[1]);

            self.db.set_status(id, DownloadStatus::Downloading)?;
            self.spawn_muxed_pair(
                id,
                PathBuf::from(&task.filepath),
                v_child.id,
                PathBuf::from(&v_child.filepath),
                v_child.total_size.unwrap_or(0),
                a_child.id,
                PathBuf::from(&a_child.filepath),
                a_child.total_size.unwrap_or(0),
                connections.max(1),
                limit_kbps.unwrap_or(0),
                proxy_url.clone(),
            )
            .await?;

            return Ok(RpcResponse::Ok {
                message: format!("Resumed muxed task #{} ({})", id, task.filepath),
            });
        }

        let url_lower = task.url.to_lowercase();
        if url_lower.contains(".m3u8") || url_lower.contains(".mpd") {
            let headers: HashMap<String, String> = task
                .headers_json
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_default();
            self.db.set_status(id, DownloadStatus::Downloading)?;
            self.spawn_hls_task(
                id,
                task.url.clone(),
                PathBuf::from(&task.filepath),
                headers,
                task.referer.clone(),
                proxy_url.clone(),
            )
            .await?;
            return Ok(RpcResponse::Ok {
                message: format!("Resumed HLS/DASH task #{} ({})", id, task.filepath),
            });
        }

        self.db.set_status(id, DownloadStatus::Downloading)?;
        let _done_rx = self
            .spawn_single_task(id, connections.max(1), limit_kbps.unwrap_or(0), proxy_url.clone())
            .await?;

        Ok(RpcResponse::Ok {
            message: format!("Resumed task #{} ({})", id, task.filepath),
        })
    }

    pub async fn pause(&self, id: i64) -> Result<RpcResponse> {
        let active = self.active.lock().await;
        if let Some(handle) = active.get(&id) {
            handle.cancel.cancel();
            Ok(RpcResponse::Ok {
                message: format!("Pausing task #{}...", id),
            })
        } else {
            Err(anyhow!("Task #{} is not currently active", id))
        }
    }

    pub async fn set_limit(&self, id: Option<i64>, limit_kbps: u64) -> Result<RpcResponse> {
        let bps = limit_kbps * 1024;
        match id {
            None => {
                self.global_limiter.set_rate(bps);
                Ok(RpcResponse::Ok {
                    message: if limit_kbps == 0 {
                        "Global speed limit removed (unlimited)".into()
                    } else {
                        format!("Global speed limit set to {} KB/s", limit_kbps)
                    },
                })
            }
            Some(task_id) => {
                let active = self.active.lock().await;
                if let Some(handle) = active.get(&task_id) {
                    handle.limiter.set_rate(bps);
                    Ok(RpcResponse::Ok {
                        message: if limit_kbps == 0 {
                            format!("Task #{} speed limit removed", task_id)
                        } else {
                            format!("Task #{} speed limit set to {} KB/s", task_id, limit_kbps)
                        },
                    })
                } else {
                    Err(anyhow!("Task #{} is not currently active", task_id))
                }
            }
        }
    }

    pub async fn list(&self) -> Result<RpcResponse> {
        let tasks = self.db.list_downloads()?;
        let mut summaries = Vec::with_capacity(tasks.len());
        for t in tasks {
            let mut downloaded = self.db.get_downloaded_bytes(t.id)?;
            if downloaded == 0 && t.status == DownloadStatus::Completed {
                downloaded = t.total_size.unwrap_or(0);
            }
            summaries.push(TaskSummary {
                id: t.id,
                url: t.url,
                filepath: t.filepath,
                total_size: t.total_size,
                downloaded_bytes: downloaded,
                supports_range: t.supports_range,
                etag: t.etag,
                referer: t.referer,
                status: t.status,
            });
        }
        Ok(RpcResponse::TaskList { tasks: summaries })
    }

    pub async fn remove(&self, id: i64, delete_file: bool) -> Result<RpcResponse> {
        let maybe_done = {
            let active = self.active.lock().await;
            active.get(&id).map(|h| {
                h.cancel.cancel();
                h.done_rx.clone()
            })
        };

        if let Some(mut rx) = maybe_done {
            let _ = tokio::time::timeout(Duration::from_secs(5), rx.wait_for(|&done| done)).await;
        }

        let (main_path, child_paths) = self.db.delete_download(id)?;
        for p in child_paths {
            let _ = std::fs::remove_file(p);
        }
        if delete_file {
            if let Some(path) = main_path {
                let _ = std::fs::remove_file(path);
            }
        }

        Ok(RpcResponse::Ok {
            message: format!("Removed task #{}", id),
        })
    }

    pub async fn shutdown_all(&self) {
        self.queue_running.store(false, Ordering::SeqCst);
        let handles: Vec<watch::Receiver<bool>> = {
            let active = self.active.lock().await;
            active
                .values()
                .map(|h| {
                    h.cancel.cancel();
                    h.done_rx.clone()
                })
                .collect()
        };

        for mut rx in handles {
            let _ = tokio::time::timeout(Duration::from_secs(5), rx.wait_for(|&done| done)).await;
        }
    }

    async fn spawn_single_task(
        &self,
        id: i64,
        connections: usize,
        limit_kbps: u64,
        proxy_url: Option<String>,
    ) -> Result<watch::Receiver<bool>> {
        let effective_proxy = self.effective_proxy(proxy_url.as_deref()).map(str::to_string);
        let cancel = CancellationToken::new();
        let task_limiter = RateLimiter::new(limit_kbps * 1024);
        let (done_tx, done_rx) = watch::channel(false);

        {
            let mut active = self.active.lock().await;
            active.insert(
                id,
                ActiveTask {
                    cancel: cancel.clone(),
                    limiter: task_limiter.clone(),
                    done_rx: done_rx.clone(),
                },
            );
        }

        let engine = self.engine.clone();
        let global_limiter = self.global_limiter.clone();
        let active_map = self.active.clone();
        let event_tx = self.progress_tx.clone();

        tokio::spawn(async move {
            if let Err(e) = engine
                .run_task(
                    id,
                    connections,
                    task_limiter,
                    global_limiter,
                    cancel,
                    event_tx,
                    effective_proxy.as_deref(),
                )
                .await
            {
                eprintln!("[Task #{}] Worker exited with error: {}", id, e);
            }
            active_map.lock().await.remove(&id);
            let _ = done_tx.send(true);
        });

        Ok(done_rx)
    }
}