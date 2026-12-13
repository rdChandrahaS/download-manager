use crate::db::Database;
use crate::engine::DownloadEngine;
use crate::ipc::RpcResponse;
use crate::limiter::RateLimiter;
use crate::models::{DownloadStatus, SegmentSnapshot, TaskProgress, TaskSummary};
use crate::muxer;
use crate::storage::DiskWriter;
use anyhow::{anyhow, Result};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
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
        })
    }

    fn temp_dir() -> Result<PathBuf> {
        let dir = Database::data_dir()?.join("tmp");
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    /// Sweeps orphaned .part rows & files while preserving temp tracks of PAUSED muxed tasks.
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
            .spawn_single_task(download_id, connections.max(1), limit_kbps)
            .await?;

        Ok(RpcResponse::TaskCreated {
            id: download_id,
            filepath,
            total_size: info.total_size,
            supports_range: info.supports_range,
        })
    }

    /// Creates ONE visible main task in SQLite/GUI and downloads hidden video+audio .part tracks
    /// in ~/.local/share/idm-core/tmp/, streaming combined progress under the main file's ID.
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
        let tmp_dir = Self::temp_dir()?;

        let safe_base = muxer::sanitize_keep_ext(&filename);
        let safe_name = if safe_base.ends_with(".mp4") || safe_base.ends_with(".mkv") {
            safe_base
        } else {
            format!("{}.mp4", safe_base)
        };
        let final_path = dl_dir.join(&safe_name);

        // Probe both video and audio streams in parallel
        let (v_info, a_info) = tokio::try_join!(
            self.engine.probe(&video_url, &headers, referer.as_deref()),
            self.engine.probe(&audio_url, &headers, referer.as_deref())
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

        // 1. Create the single visible main file record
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

        // 2. Create hidden child track records linked to main_id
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
    ) -> Result<()> {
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
            Some(tokio::spawn(async move {
                if let Err(e) = eng.run_task(v_id, connections.max(1), tl, gl, c, tx).await {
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
            Some(tokio::spawn(async move {
                if let Err(e) = eng
                    .run_task(a_id, connections.min(4).max(1), tl, gl, c, tx)
                    .await
                {
                    eprintln!("[Task #{} audio track] error: {}", main_id, e);
                }
            }))
        } else {
            None
        };

        // Drop original sender so child_rx closes automatically once both workers finish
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

            // Emit initial visible frame right away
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

                        // Combine video segments + offset audio segments onto one unified bar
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

            // If user paused, keep hidden .part tracks & offsets for seamless Resume
            if cancel.is_cancelled() {
                let combined_done = db.get_downloaded_bytes(main_id).unwrap_or(v_done_bytes + a_done_bytes);
                let combined_total = v_known_total + a_known_total;
                let _ = db.set_status(main_id, DownloadStatus::Paused);
                let _ = event_tx.send(TaskProgress {
                    download_id: main_id,
                    filepath: final_path_str,
                    status: DownloadStatus::Paused,
                    downloaded_bytes: combined_done,
                    total_size: if combined_total > 0 { Some(combined_total) } else { None },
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
            } else {
                eprintln!(
                    "Mux skipped for task #{}: v_ok={} ({}B), a_ok={} ({}B)",
                    main_id, v_ok, v_bytes, a_ok, a_bytes
                );
            }

            // Always remove hidden .part files & child DB rows after merge or failure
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
            false,
            None,
        )?;

        let db = self.db.clone();
        let event_tx = self.progress_tx.clone();
        let path_clone = final_path.clone();

        tokio::spawn(async move {
            match muxer::download_hls(&url, &path_clone, &headers, referer.as_deref()).await {
                Ok(()) => {
                    let size = std::fs::metadata(&path_clone).ok().map(|m| m.len());
                    let _ = db.update_total_size(task_id, size);
                    let _ = db.set_status(task_id, DownloadStatus::Completed);
                    let _ = event_tx.send(TaskProgress {
                        download_id: task_id,
                        filepath: path_clone.to_string_lossy().to_string(),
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

        // Check if this is a paused muxed parent task with hidden child tracks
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
            )
            .await?;

            return Ok(RpcResponse::Ok {
                message: format!("Resumed muxed task #{} ({})", id, task.filepath),
            });
        }

        self.db.set_status(id, DownloadStatus::Downloading)?;
        let _done_rx = self
            .spawn_single_task(id, connections.max(1), limit_kbps.unwrap_or(0))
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
            let _ = tokio::time::timeout(
                std::time::Duration::from_secs(5),
                rx.wait_for(|&done| done),
            )
            .await;
        }

        let (main_path, child_paths) = self.db.delete_download(id)?;
        // Always clean up hidden temp .part files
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
            let _ = tokio::time::timeout(
                std::time::Duration::from_secs(5),
                rx.wait_for(|&done| done),
            )
            .await;
        }
    }

    async fn spawn_single_task(
        &self,
        id: i64,
        connections: usize,
        limit_kbps: u64,
    ) -> Result<watch::Receiver<bool>> {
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
                .run_task(id, connections, task_limiter, global_limiter, cancel, event_tx)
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
