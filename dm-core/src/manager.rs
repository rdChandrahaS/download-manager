use crate::db::Database;
use crate::engine::DownloadEngine;
use crate::ipc::RpcResponse;
use crate::limiter::RateLimiter;
use crate::models::{DownloadStatus, TaskProgress, TaskSummary};
use crate::storage::DiskWriter;
use crate::muxer;
use anyhow::{anyhow, Result};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::{broadcast, Mutex, Notify};
use tokio_util::sync::CancellationToken;

struct ActiveTask {
    cancel: CancellationToken,
    limiter: RateLimiter,
    finished: Arc<Notify>,
}

#[derive(Clone)]
pub struct DownloadManager {
    db: Database,
    engine: DownloadEngine,
    global_limiter: RateLimiter,
    active: Arc<Mutex<HashMap<i64, ActiveTask>>>,
    progress_tx: broadcast::Sender<TaskProgress>,
}

impl DownloadManager {
    pub fn new(db: Database, force_ipv4: bool, global_limit_kbps: u64) -> Result<Self> {
        db.reset_interrupted_downloads()?;
        let engine = DownloadEngine::new(db.clone(), force_ipv4)?;
        let (progress_tx, _) = broadcast::channel(256);

        Ok(Self {
            db,
            engine,
            global_limiter: RateLimiter::new(global_limit_kbps * 1024),
            active: Arc::new(Mutex::new(HashMap::new())),
            progress_tx,
        })
    }

    pub fn subscribe(&self) -> broadcast::Receiver<TaskProgress> {
        self.progress_tx.subscribe()
    }

    pub async fn add_download(
        &self,
        url: String,
        output: Option<String>,
        filename: Option<String>,
        connections: usize,
        limit_kbps: u64,
        headers: HashMap<String, String>,
        referer: Option<String>,
    ) -> Result<RpcResponse> {
        let info = self.engine.probe(&url, &headers, referer.as_deref()).await?;

        let filepath = match output {
            Some(path) => path,
            None => {
                let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
                let dl_dir = PathBuf::from(home).join("Downloads");
                let _ = std::fs::create_dir_all(&dl_dir);
                let chosen_name = filename
                    .filter(|s| !s.trim().is_empty())
                    .map(|s| muxer::sanitize_keep_ext(&s))
                    .unwrap_or(info.filename);
                dl_dir.join(chosen_name).to_string_lossy().to_string()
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

        self.spawn_task(download_id, connections.max(1), limit_kbps)
            .await?;

        Ok(RpcResponse::TaskCreated {
            id: download_id,
            filepath,
            total_size: info.total_size,
            supports_range: info.supports_range,
        })
    }

    /// Downloads separated DASH video + audio tracks concurrently using the segmented engine,
    /// then losslessly muxes them into one MP4 via FFmpeg.
    pub async fn add_muxed(
        &self,
        video_url: String,
        audio_url: String,
        filename: String,
        connections: usize,
        headers: HashMap<String, String>,
        referer: Option<String>,
    ) -> Result<RpcResponse> {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
        let dl_dir = PathBuf::from(home).join("Downloads");
        let _ = std::fs::create_dir_all(&dl_dir);

        let safe_name = muxer::sanitize_filename(&filename, "mp4");
        let final_path = dl_dir.join(&safe_name);
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let v_path = dl_dir.join(format!(".dm_v_{}.part", stamp));
        let a_path = dl_dir.join(format!(".dm_a_{}.part", stamp));

        let v_resp = self
            .add_download(
                video_url,
                Some(v_path.to_string_lossy().to_string()),
                None,
                connections.max(1),
                0,
                headers.clone(),
                referer.clone(),
            )
            .await?;

        let a_resp = self
            .add_download(
                audio_url,
                Some(a_path.to_string_lossy().to_string()),
                None,
                connections.min(4).max(1),
                0,
                headers,
                referer,
            )
            .await?;

        let v_id = match v_resp {
            RpcResponse::TaskCreated { id, .. } => id,
            _ => return Err(anyhow!("Failed to queue video track")),
        };
        let a_id = match a_resp {
            RpcResponse::TaskCreated { id, .. } => id,
            _ => return Err(anyhow!("Failed to queue audio track")),
        };

        // Grab completion notifiers for both tracks
        let (v_notify, a_notify) = {
            let active = self.active.lock().await;
            (
                active.get(&v_id).map(|h| h.finished.clone()),
                active.get(&a_id).map(|h| h.finished.clone()),
            )
        };

        let db = self.db.clone();
        let final_path_clone = final_path.clone();
        tokio::spawn(async move {
            if let Some(n) = v_notify {
                n.notified().await;
            }
            if let Some(n) = a_notify {
                n.notified().await;
            }

            let v_ok = db
                .get_download(v_id)
                .map(|t| t.status == DownloadStatus::Completed)
                .unwrap_or(false);
            let a_ok = db
                .get_download(a_id)
                .map(|t| t.status == DownloadStatus::Completed)
                .unwrap_or(false);

            if v_ok && a_ok {
                match muxer::mux_video_audio(&v_path, &a_path, &final_path_clone).await {
                    Ok(()) => {
                        let _ = std::fs::remove_file(&v_path);
                        let _ = std::fs::remove_file(&a_path);
                        let _ = db.delete_download(v_id);
                        let _ = db.delete_download(a_id);
                        let size = std::fs::metadata(&final_path_clone).ok().map(|m| m.len());
                        if let Ok(id) = db.create_download(
                            "muxed://dash",
                            &final_path_clone.to_string_lossy(),
                            size,
                            false,
                            None,
                            None,
                            None,
                        ) {
                            let _ = db.set_status(id, DownloadStatus::Completed);
                        }
                        println!("Muxed DASH video -> {}", final_path_clone.display());
                    }
                    Err(e) => eprintln!("FFmpeg mux failed: {:#}", e),
                }
            } else {
                eprintln!(
                    "Skipping mux for {}: track(s) incomplete (v_ok={}, a_ok={})",
                    final_path_clone.display(),
                    v_ok,
                    a_ok
                );
            }
        });

        Ok(RpcResponse::Ok {
            message: format!(
                "Downloading DASH video (#{}) + audio (#{}) -> {}",
                v_id,
                a_id,
                final_path.display()
            ),
        })
    }

    /// Captures an HLS (.m3u8) playlist into ~/Downloads/<filename>.mp4 via FFmpeg.
    pub async fn add_hls(
        &self,
        url: String,
        filename: String,
        headers: HashMap<String, String>,
        referer: Option<String>,
    ) -> Result<RpcResponse> {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
        let dl_dir = PathBuf::from(home).join("Downloads");
        let _ = std::fs::create_dir_all(&dl_dir);

        let safe_name = muxer::sanitize_filename(&filename, "mp4");
        let final_path = dl_dir.join(&safe_name);
        let task_id = self.db.create_download(
            &url,
            &final_path.to_string_lossy(),
            None,
            false,
            None,
            referer.as_deref(),
            None,
        )?;

        let db = self.db.clone();
        let path_clone = final_path.clone();
        tokio::spawn(async move {
            match muxer::download_hls(&url, &path_clone, &headers, referer.as_deref()).await {
                Ok(()) => {
                    let _ = db.set_status(task_id, DownloadStatus::Completed);
                    println!("HLS capture complete -> {}", path_clone.display());
                }
                Err(e) => {
                    let _ = db.set_status(task_id, DownloadStatus::Failed);
                    eprintln!("HLS capture #{} failed: {:#}", task_id, e);
                }
            }
        });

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
    ) -> Result<RpcResponse> {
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

        self.db.set_status(id, DownloadStatus::Downloading)?;
        self.spawn_task(id, connections.max(1), limit_kbps.unwrap_or(0))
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
                message: format!("Pausing task #{} (saving exact byte offsets)...", id),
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
                status: t.status,
            });
        }
        Ok(RpcResponse::TaskList { tasks: summaries })
    }

    pub async fn remove(&self, id: i64, delete_file: bool) -> Result<RpcResponse> {
        let maybe_finished = {
            let active = self.active.lock().await;
            active.get(&id).map(|h| {
                h.cancel.cancel();
                h.finished.clone()
            })
        };

        if let Some(notify) = maybe_finished {
            let _ = tokio::time::timeout(std::time::Duration::from_secs(5), notify.notified()).await;
        }

        let filepath = self.db.delete_download(id)?;
        if delete_file {
            if let Some(path) = &filepath {
                let _ = std::fs::remove_file(path);
            }
        }

        Ok(RpcResponse::Ok {
            message: format!("Removed task #{}", id),
        })
    }

    pub async fn shutdown_all(&self) {
        let handles: Vec<Arc<Notify>> = {
            let active = self.active.lock().await;
            active
                .values()
                .map(|h| {
                    h.cancel.cancel();
                    h.finished.clone()
                })
                .collect()
        };

        for notify in handles {
            let _ = tokio::time::timeout(std::time::Duration::from_secs(5), notify.notified()).await;
        }
    }

    async fn spawn_task(&self, id: i64, connections: usize, limit_kbps: u64) -> Result<()> {
        let cancel = CancellationToken::new();
        let task_limiter = RateLimiter::new(limit_kbps * 1024);
        let finished = Arc::new(Notify::new());

        {
            let mut active = self.active.lock().await;
            active.insert(
                id,
                ActiveTask {
                    cancel: cancel.clone(),
                    limiter: task_limiter.clone(),
                    finished: finished.clone(),
                },
            );
        }

        let engine = self.engine.clone();
        let global_limiter = self.global_limiter.clone();
        let active_map = self.active.clone();
        let event_tx = self.progress_tx.clone();

        tokio::spawn(async move {
            if let Err(e) = engine
                .run_task(id, connections, task_limiter, global_limiter, cancel, event_tx)
                .await
            {
                eprintln!("[Task #{}] Worker exited with error: {}", id, e);
            }
            active_map.lock().await.remove(&id);
            finished.notify_waiters();
        });

        Ok(())
    }
}