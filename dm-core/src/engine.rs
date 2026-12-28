use crate::db::Database;
use crate::limiter::RateLimiter;
use crate::models::{
    DownloadStatus, LiveSegment, ProbeInfo, SegmentSnapshot, SegmentState, TaskProgress,
};
use crate::storage::DiskWriter;
use anyhow::{anyhow, Context, Result};
use futures_util::StreamExt;
use reqwest::header::{
    HeaderMap, HeaderName, HeaderValue, ACCEPT_RANGES, CONNECTION, CONTENT_DISPOSITION,
    CONTENT_LENGTH, CONTENT_RANGE, ETAG, RANGE, REFERER, RETRY_AFTER,
};
use reqwest::{Client, Proxy, StatusCode};
use std::collections::{HashMap, HashSet, VecDeque};
use std::net::{IpAddr, Ipv4Addr};
use std::path::Path;
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, mpsc};
use tokio_util::sync::CancellationToken;

const MIN_SPLIT_SIZE: u64 = 512 * 1024; // 512 KB
const MAX_WORKER_RETRIES: u32 = 3;
const READ_TIMEOUT_SECS: u64 = 20;

#[derive(Copy, Clone, Debug)]
enum ProbeMode {
    RangeGet,
    Head,
    PlainGet,
}

enum AttemptError {
    RateLimited(u64),
    Transient(String),
    Fatal(String),
}

enum WorkerEvent {
    Connected(i64),
    Finished(i64),
    RateLimited(i64, u64),
    TransientExhausted(i64, String),
    Failed(i64, String),
}

#[derive(Clone)]
pub struct DownloadEngine {
    client: Client,
    db: Database,
    force_ipv4: bool,
}

impl DownloadEngine {
    pub fn new(db: Database, force_ipv4: bool) -> Result<Self> {
        let client = Self::build_client(force_ipv4, None)?;
        Ok(Self {
            client,
            db,
            force_ipv4,
        })
    }

    pub fn build_client(force_ipv4: bool, proxy_url: Option<&str>) -> Result<Client> {
        let mut builder = Client::builder()
            .user_agent(
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            )
            .http1_only() // Forces separate TCP sockets per worker (true IDM behavior)
            .pool_idle_timeout(Duration::from_secs(15))
            .connect_timeout(Duration::from_secs(15))
            .tcp_keepalive(Duration::from_secs(30));

        if force_ipv4 {
            builder = builder.local_address(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
        }

        if let Some(raw_proxy) = proxy_url.map(str::trim).filter(|s| !s.is_empty()) {
            let proxy =
                Proxy::all(raw_proxy).with_context(|| format!("Invalid proxy URL: {}", raw_proxy))?;
            builder = builder.proxy(proxy);
        }

        builder.build().context("Failed to build HTTP client")
    }

    fn client_for(&self, proxy_url: Option<&str>) -> Result<Client> {
        match proxy_url.map(str::trim).filter(|s| !s.is_empty()) {
            Some(raw) => Self::build_client(self.force_ipv4, Some(raw)),
            None => Ok(self.client.clone()),
        }
    }

    pub async fn probe(
        &self,
        url: &str,
        custom_headers: &HashMap<String, String>,
        referer: Option<&str>,
        proxy_url: Option<&str>,
    ) -> Result<ProbeInfo> {
        let client = self.client_for(proxy_url)?;
        let extra = build_header_map(custom_headers, referer);
        let mut last_err = None;
        let modes = [ProbeMode::RangeGet, ProbeMode::Head, ProbeMode::PlainGet];

        for (idx, mode) in modes.iter().enumerate() {
            let req = match mode {
                ProbeMode::RangeGet => client
                    .get(url)
                    .headers(extra.clone())
                    .header(RANGE, "bytes=0-0")
                    .header(CONNECTION, "close"),
                ProbeMode::Head => client
                    .head(url)
                    .headers(extra.clone())
                    .header(CONNECTION, "close"),
                ProbeMode::PlainGet => client
                    .get(url)
                    .headers(extra.clone())
                    .header(CONNECTION, "close"),
            };

            match req.send().await {
                Ok(resp) => {
                    let status = resp.status();

                    if status == StatusCode::TOO_MANY_REQUESTS
                        || status == StatusCode::SERVICE_UNAVAILABLE
                    {
                        let wait = parse_retry_after(resp.headers()).unwrap_or(3 * (idx as u64 + 1));
                        tokio::time::sleep(Duration::from_secs(wait)).await;
                        last_err = Some(anyhow!("Server returned HTTP {}", status));
                        continue;
                    }

                    if matches!(
                        status,
                        StatusCode::FORBIDDEN
                            | StatusCode::METHOD_NOT_ALLOWED
                            | StatusCode::RANGE_NOT_SATISFIABLE
                    ) {
                        last_err = Some(anyhow!("Server returned HTTP {}", status));
                        continue;
                    }

                    if !status.is_success() && status != StatusCode::PARTIAL_CONTENT {
                        return Err(anyhow!("Server returned HTTP {}", status));
                    }

                    let final_url = resp.url().to_string();
                    let headers = resp.headers();

                    let etag = headers
                        .get(ETAG)
                        .and_then(|v| v.to_str().ok())
                        .map(|s| s.to_string());

                    let (total_size, supports_range) = if status == StatusCode::PARTIAL_CONTENT {
                        let total = headers
                            .get(CONTENT_RANGE)
                            .and_then(|v| v.to_str().ok())
                            .and_then(|s| s.rsplit('/').next())
                            .and_then(|n| n.parse::<u64>().ok());
                        (total, total.is_some())
                    } else {
                        let total = headers
                            .get(CONTENT_LENGTH)
                            .and_then(|v| v.to_str().ok())
                            .and_then(|n| n.parse::<u64>().ok());
                        let accepts = headers
                            .get(ACCEPT_RANGES)
                            .and_then(|v| v.to_str().ok())
                            .map(|v| v.eq_ignore_ascii_case("bytes"))
                            .unwrap_or(false);
                        (total, accepts && total.is_some())
                    };

                    let filename = extract_filename(headers, &final_url);

                    return Ok(ProbeInfo {
                        final_url,
                        filename,
                        total_size,
                        supports_range,
                        etag,
                    });
                }
                Err(e) => {
                    last_err =
                        Some(anyhow::Error::new(e).context(format!("Probe ({:?}) failed", mode)));
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
            }
        }

        Err(last_err.unwrap_or_else(|| anyhow!("Probe request failed")))
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn run_task(
        &self,
        download_id: i64,
        max_connections: usize,
        task_limiter: RateLimiter,
        global_limiter: RateLimiter,
        cancel: CancellationToken,
        event_tx: broadcast::Sender<TaskProgress>,
        proxy_url: Option<&str>,
    ) -> Result<()> {
        let task = self.db.get_download(download_id)?;
        let client = self.client_for(proxy_url)?;
        let custom_headers: HashMap<String, String> = task
            .headers_json
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_default();
        let extra_headers = build_header_map(&custom_headers, task.referer.as_deref());

        if task.supports_range {
            self.run_segmented(
                client,
                download_id,
                max_connections.max(1),
                extra_headers,
                task_limiter,
                global_limiter,
                cancel,
                event_tx,
            )
            .await
        } else {
            self.run_single_stream(
                client,
                download_id,
                &task.url,
                &task.filepath,
                task.total_size,
                extra_headers,
                task_limiter,
                global_limiter,
                cancel,
                event_tx,
            )
            .await
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn run_segmented(
        &self,
        client: Client,
        download_id: i64,
        max_connections: usize,
        extra_headers: HeaderMap,
        task_limiter: RateLimiter,
        global_limiter: RateLimiter,
        cancel: CancellationToken,
        event_tx: broadcast::Sender<TaskProgress>,
    ) -> Result<()> {
        let task = self.db.get_download(download_id)?;
        let total_size = task.total_size.ok_or_else(|| anyhow!("Missing total_size"))?;
        let writer = DiskWriter::open_or_create(&task.filepath, Some(total_size))?;

        let records = self.db.get_segments(download_id)?;
        let mut all_segments: HashMap<i64, LiveSegment> = HashMap::new();
        let mut pending_to_spawn: VecDeque<LiveSegment> = VecDeque::new();

        for rec in &records {
            let live = LiveSegment::new(rec);
            let unfinished = live.remaining() > 0;
            all_segments.insert(rec.id, live.clone());
            if unfinished {
                pending_to_spawn.push_back(live);
            }
        }

        let (tx, mut rx) = mpsc::channel::<WorkerEvent>(64);
        let mut connecting_ids: HashSet<i64> = HashSet::new();
        let mut connected_ids: HashSet<i64> = HashSet::new();

        let mut effective_max_conns = max_connections.max(1);
        let mut cooldown_until = Instant::now();
        let mut consecutive_global_failures = 0u32;

        if let Some(first_seg) = pending_to_spawn.pop_front() {
            connecting_ids.insert(first_seg.id);
            spawn_worker(
                client.clone(),
                task.url.clone(),
                extra_headers.clone(),
                writer.clone(),
                task_limiter.clone(),
                global_limiter.clone(),
                first_seg,
                cancel.clone(),
                tx.clone(),
            );
        }

        let mut last_tick = Instant::now();
        let mut last_done = calc_downloaded(&all_segments);
        let mut ema_speed = 0.0f64;

        let mut ui_ticker = tokio::time::interval(Duration::from_millis(500));
        let mut ramp_ticker = tokio::time::interval(Duration::from_millis(350));
        let mut failed = false;
        let mut paused = false;

        loop {
            let active_total = connecting_ids.len() + connected_ids.len();
            if active_total == 0 && pending_to_spawn.is_empty() {
                break;
            }

            tokio::select! {
                _ = cancel.cancelled() => {
                    paused = true;
                    break;
                }
                _ = ramp_ticker.tick() => {
                    let active_total = connecting_ids.len() + connected_ids.len();
                    if !cancel.is_cancelled()
                        && connecting_ids.is_empty()
                        && active_total < effective_max_conns
                        && Instant::now() >= cooldown_until
                    {
                        if let Some(next_seg) = pending_to_spawn.pop_front() {
                            connecting_ids.insert(next_seg.id);
                            spawn_worker(
                                client.clone(),
                                task.url.clone(),
                                extra_headers.clone(),
                                writer.clone(),
                                task_limiter.clone(),
                                global_limiter.clone(),
                                next_seg,
                                cancel.clone(),
                                tx.clone(),
                            );
                        } else if !connected_ids.is_empty() {
                            if let Some(stolen) = self.try_steal_segment(
                                download_id,
                                &mut all_segments,
                                &connected_ids,
                            )? {
                                connecting_ids.insert(stolen.id);
                                spawn_worker(
                                    client.clone(),
                                    task.url.clone(),
                                    extra_headers.clone(),
                                    writer.clone(),
                                    task_limiter.clone(),
                                    global_limiter.clone(),
                                    stolen,
                                    cancel.clone(),
                                    tx.clone(),
                                );
                            }
                        }
                    }
                }
                _ = ui_ticker.tick() => {
                    let snapshots = collect_snapshots(&all_segments);
                    let _ = self.db.checkpoint_segments(&snapshots);

                    let now = Instant::now();
                    let dt = now.duration_since(last_tick).as_secs_f64().max(0.05);
                    let done = calc_downloaded(&all_segments);
                    let instant_speed = done.saturating_sub(last_done) as f64 / dt;
                    ema_speed = if ema_speed == 0.0 {
                        instant_speed
                    } else {
                        0.4 * instant_speed + 0.6 * ema_speed
                    };
                    last_tick = now;
                    last_done = done;

                    let _ = event_tx.send(build_progress(
                        download_id,
                        &task.filepath,
                        DownloadStatus::Downloading,
                        &all_segments,
                        &connected_ids,
                        &connecting_ids,
                        Some(total_size),
                        ema_speed as u64,
                        effective_max_conns,
                    ));
                }
                Some(event) = rx.recv() => {
                    match event {
                        WorkerEvent::Connected(seg_id) => {
                            connecting_ids.remove(&seg_id);
                            connected_ids.insert(seg_id);
                            consecutive_global_failures = 0;
                        }
                        WorkerEvent::Finished(seg_id) => {
                            connecting_ids.remove(&seg_id);
                            connected_ids.remove(&seg_id);
                            consecutive_global_failures = 0;

                            if cancel.is_cancelled() {
                                continue;
                            }

                            let active_total = connecting_ids.len() + connected_ids.len();
                            if connecting_ids.is_empty()
                                && active_total < effective_max_conns
                                && Instant::now() >= cooldown_until
                            {
                                if let Some(next_seg) = pending_to_spawn.pop_front() {
                                    connecting_ids.insert(next_seg.id);
                                    spawn_worker(
                                        client.clone(),
                                        task.url.clone(),
                                        extra_headers.clone(),
                                        writer.clone(),
                                        task_limiter.clone(),
                                        global_limiter.clone(),
                                        next_seg,
                                        cancel.clone(),
                                        tx.clone(),
                                    );
                                } else if !connected_ids.is_empty() {
                                    if let Some(stolen) = self.try_steal_segment(
                                        download_id,
                                        &mut all_segments,
                                        &connected_ids,
                                    )? {
                                        connecting_ids.insert(stolen.id);
                                        spawn_worker(
                                            client.clone(),
                                            task.url.clone(),
                                            extra_headers.clone(),
                                            writer.clone(),
                                            task_limiter.clone(),
                                            global_limiter.clone(),
                                            stolen,
                                            cancel.clone(),
                                            tx.clone(),
                                        );
                                    }
                                }
                            }
                        }
                        WorkerEvent::RateLimited(seg_id, retry_after) => {
                            connecting_ids.remove(&seg_id);
                            connected_ids.remove(&seg_id);
                            if cancel.is_cancelled() {
                                continue;
                            }

                            if let Some(seg) = all_segments.get(&seg_id) {
                                if seg.remaining() > 0 {
                                    pending_to_spawn.push_back(seg.clone());
                                }
                            }

                            let healthy = connected_ids.len();
                            if Instant::now() >= cooldown_until {
                                effective_max_conns = if healthy > 0 {
                                    healthy.min(effective_max_conns)
                                } else {
                                    1
                                };
                            }

                            let wait_secs = retry_after.clamp(5, 30);
                            cooldown_until = Instant::now() + Duration::from_secs(wait_secs);

                            if healthy == 0 && connecting_ids.is_empty() {
                                consecutive_global_failures += 1;
                                if consecutive_global_failures >= 6 {
                                    paused = true;
                                    cancel.cancel();
                                    break;
                                }
                            }

                            eprintln!(
                                "[Task #{}] 429 on seg #{} -> cap={}, cooldown={}s, healthy={}",
                                download_id, seg_id, effective_max_conns, wait_secs, healthy
                            );
                        }
                        WorkerEvent::TransientExhausted(seg_id, err) => {
                            connecting_ids.remove(&seg_id);
                            connected_ids.remove(&seg_id);
                            if cancel.is_cancelled() {
                                continue;
                            }

                            if let Some(seg) = all_segments.get(&seg_id) {
                                if seg.remaining() > 0 {
                                    pending_to_spawn.push_back(seg.clone());
                                }
                            }

                            let healthy = connected_ids.len();
                            effective_max_conns = if healthy > 0 {
                                healthy.min(effective_max_conns)
                            } else {
                                (effective_max_conns / 2).max(1)
                            };
                            cooldown_until = Instant::now() + Duration::from_secs(8);

                            if healthy == 0 && connecting_ids.is_empty() {
                                consecutive_global_failures += 1;
                                if consecutive_global_failures >= 5 {
                                    eprintln!("[Task #{}] Pausing after repeated network drops: {}", download_id, err);
                                    paused = true;
                                    cancel.cancel();
                                    break;
                                }
                            }
                        }
                        WorkerEvent::Failed(seg_id, err) => {
                            connecting_ids.remove(&seg_id);
                            connected_ids.remove(&seg_id);
                            eprintln!("[Task #{}] Fatal error on seg #{}: {}", download_id, seg_id, err);
                            failed = true;
                            cancel.cancel();
                            break;
                        }
                    }
                }
            }
        }

        while !(connecting_ids.is_empty() && connected_ids.is_empty()) {
            match rx.recv().await {
                Some(
                    WorkerEvent::Finished(id)
                    | WorkerEvent::RateLimited(id, _)
                    | WorkerEvent::TransientExhausted(id, _)
                    | WorkerEvent::Failed(id, _),
                ) => {
                    connecting_ids.remove(&id);
                    connected_ids.remove(&id);
                }
                Some(WorkerEvent::Connected(_)) => {}
                None => break,
            }
        }

        let final_snapshots = collect_snapshots(&all_segments);
        self.db.checkpoint_segments(&final_snapshots)?;
        writer.sync()?;

        let final_status = if paused {
            DownloadStatus::Paused
        } else if failed {
            DownloadStatus::Failed
        } else {
            DownloadStatus::Completed
        };

        self.db.set_status(download_id, final_status.clone())?;
        let _ = event_tx.send(build_progress(
            download_id,
            &task.filepath,
            final_status,
            &all_segments,
            &connected_ids,
            &connecting_ids,
            Some(total_size),
            0,
            effective_max_conns,
        ));

        Ok(())
    }

    fn try_steal_segment(
        &self,
        download_id: i64,
        all_segments: &mut HashMap<i64, LiveSegment>,
        connected_ids: &HashSet<i64>,
    ) -> Result<Option<LiveSegment>> {
        let victim_id = all_segments
            .values()
            .filter(|seg| connected_ids.contains(&seg.id))
            .filter_map(|seg| {
                let rem = seg.remaining();
                if rem >= MIN_SPLIT_SIZE {
                    Some((seg.id, rem))
                } else {
                    None
                }
            })
            .max_by_key(|&(_, rem)| rem)
            .map(|(id, _)| id);

        let Some(vid) = victim_id else {
            return Ok(None);
        };

        let victim = all_segments.get(&vid).unwrap().clone();
        let split_result = {
            let mut b = victim.bounds.lock().unwrap();
            if b.current > b.end {
                None
            } else {
                let remaining = b.end - b.current + 1;
                if remaining < MIN_SPLIT_SIZE {
                    None
                } else {
                    let half = remaining / 2;
                    let victim_new_end = b.current + half - 1;
                    let stolen_start = victim_new_end + 1;
                    let stolen_end = b.end;
                    b.end = victim_new_end;
                    Some((b.current, victim_new_end, stolen_start, stolen_end))
                }
            }
        };

        if let Some((victim_cur, victim_new_end, stolen_start, stolen_end)) = split_result {
            let new_rec = self.db.record_split(
                download_id,
                vid,
                victim_cur,
                victim_new_end,
                stolen_start,
                stolen_end,
            )?;
            let new_live = LiveSegment::new(&new_rec);
            all_segments.insert(new_live.id, new_live.clone());
            Ok(Some(new_live))
        } else {
            Ok(None)
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn run_single_stream(
        &self,
        client: Client,
        download_id: i64,
        url: &str,
        filepath: &str,
        total_size: Option<u64>,
        extra_headers: HeaderMap,
        task_limiter: RateLimiter,
        global_limiter: RateLimiter,
        cancel: CancellationToken,
        event_tx: broadcast::Sender<TaskProgress>,
    ) -> Result<()> {
        let writer = DiskWriter::open_or_create(filepath, total_size)?;
        let resp = client
            .get(url)
            .headers(extra_headers)
            .send()
            .await?
            .error_for_status()?;
        let mut stream = resp.bytes_stream();
        let mut offset = 0u64;
        let mut last_tick = Instant::now();
        let mut last_offset = 0u64;
        let mut paused = false;

        let _ = event_tx.send(TaskProgress {
            download_id,
            filepath: filepath.to_string(),
            status: DownloadStatus::Downloading,
            downloaded_bytes: 0,
            total_size,
            speed_bps: 0,
            eta_secs: None,
            streaming_conns: 1,
            connecting_conns: 0,
            max_conns: 1,
            segments: vec![],
        });

        loop {
            let item = tokio::select! {
                _ = cancel.cancelled() => {
                    paused = true;
                    break;
                }
                chunk = stream.next() => chunk,
            };

            let Some(chunk_res) = item else {
                break;
            };
            let data = chunk_res?;
            task_limiter.acquire(data.len()).await;
            global_limiter.acquire(data.len()).await;
            writer.write_at(offset, &data)?;
            offset += data.len() as u64;

            if last_tick.elapsed() >= Duration::from_millis(500) {
                let dt = last_tick.elapsed().as_secs_f64().max(0.05);
                let speed = (offset.saturating_sub(last_offset) as f64 / dt) as u64;
                last_tick = Instant::now();
                last_offset = offset;
                let eta_secs = total_size.and_then(|t| {
                    if speed > 0 && t > offset {
                        Some((t - offset) / speed)
                    } else {
                        None
                    }
                });
                let _ = event_tx.send(TaskProgress {
                    download_id,
                    filepath: filepath.to_string(),
                    status: DownloadStatus::Downloading,
                    downloaded_bytes: offset,
                    total_size,
                    speed_bps: speed,
                    eta_secs,
                    streaming_conns: 1,
                    connecting_conns: 0,
                    max_conns: 1,
                    segments: vec![],
                });
            }
        }

        writer.sync()?;
        let status = if paused {
            DownloadStatus::Paused
        } else {
            DownloadStatus::Completed
        };
        let final_total = if status == DownloadStatus::Completed {
            let sz = total_size.or(Some(offset));
            let _ = self.db.update_total_size(download_id, sz);
            sz
        } else {
            total_size
        };
        self.db.set_status(download_id, status.clone())?;
        let _ = event_tx.send(TaskProgress {
            download_id,
            filepath: filepath.to_string(),
            status,
            downloaded_bytes: offset,
            total_size: final_total,
            speed_bps: 0,
            eta_secs: None,
            streaming_conns: 0,
            connecting_conns: 0,
            max_conns: 1,
            segments: vec![],
        });
        Ok(())
    }
}

#[allow(clippy::too_many_arguments)]
fn spawn_worker(
    client: Client,
    url: String,
    extra_headers: HeaderMap,
    writer: DiskWriter,
    task_limiter: RateLimiter,
    global_limiter: RateLimiter,
    seg: LiveSegment,
    cancel: CancellationToken,
    tx: mpsc::Sender<WorkerEvent>,
) {
    tokio::spawn(async move {
        let mut attempt = 0u32;
        loop {
            if cancel.is_cancelled() || seg.remaining() == 0 {
                let _ = tx.send(WorkerEvent::Finished(seg.id)).await;
                return;
            }

            match download_segment_once(
                &client,
                &url,
                &extra_headers,
                &writer,
                &task_limiter,
                &global_limiter,
                &seg,
                &cancel,
                &tx,
            )
            .await
            {
                Ok(()) => {
                    let _ = tx.send(WorkerEvent::Finished(seg.id)).await;
                    return;
                }
                Err(AttemptError::RateLimited(retry_after)) => {
                    let _ = tx.send(WorkerEvent::RateLimited(seg.id, retry_after)).await;
                    return;
                }
                Err(AttemptError::Fatal(msg)) => {
                    let _ = tx.send(WorkerEvent::Failed(seg.id, msg)).await;
                    return;
                }
                Err(AttemptError::Transient(msg)) => {
                    if cancel.is_cancelled() {
                        let _ = tx.send(WorkerEvent::Finished(seg.id)).await;
                        return;
                    }
                    attempt += 1;
                    if attempt > MAX_WORKER_RETRIES {
                        let _ = tx.send(WorkerEvent::TransientExhausted(seg.id, msg)).await;
                        return;
                    }
                    let backoff = Duration::from_secs(1 << attempt.min(3));
                    tokio::select! {
                        _ = cancel.cancelled() => {
                            let _ = tx.send(WorkerEvent::Finished(seg.id)).await;
                            return;
                        }
                        _ = tokio::time::sleep(backoff) => {}
                    }
                }
            }
        }
    });
}

#[allow(clippy::too_many_arguments)]
async fn download_segment_once(
    client: &Client,
    url: &str,
    extra_headers: &HeaderMap,
    writer: &DiskWriter,
    task_limiter: &RateLimiter,
    global_limiter: &RateLimiter,
    seg: &LiveSegment,
    cancel: &CancellationToken,
    tx: &mpsc::Sender<WorkerEvent>,
) -> std::result::Result<(), AttemptError> {
    let (start_req, end_req) = seg.snapshot();
    if start_req > end_req {
        return Ok(());
    }

    let range_header = format!("bytes={}-{}", start_req, end_req);
    let resp = tokio::select! {
        _ = cancel.cancelled() => return Ok(()),
        res = client.get(url).headers(extra_headers.clone()).header(RANGE, range_header).send() => {
            res.map_err(|e| AttemptError::Transient(format!("{:#}", anyhow::Error::new(e))))?
        }
    };

    let status = resp.status();
    if status == StatusCode::TOO_MANY_REQUESTS || status == StatusCode::SERVICE_UNAVAILABLE {
        let retry_after = parse_retry_after(resp.headers()).unwrap_or(10);
        return Err(AttemptError::RateLimited(retry_after));
    }
    if status == StatusCode::FORBIDDEN
        || status == StatusCode::NOT_FOUND
        || status == StatusCode::GONE
    {
        return Err(AttemptError::Fatal(format!("HTTP {}", status)));
    }
    if status != StatusCode::PARTIAL_CONTENT && status != StatusCode::OK {
        return Err(AttemptError::Transient(format!("Unexpected HTTP {}", status)));
    }

    let _ = tx.send(WorkerEvent::Connected(seg.id)).await;
    let mut stream = resp.bytes_stream();

    loop {
        let next_chunk = tokio::select! {
            _ = cancel.cancelled() => return Ok(()),
            res = tokio::time::timeout(Duration::from_secs(READ_TIMEOUT_SECS), stream.next()) => {
                match res {
                    Ok(item) => item,
                    Err(_) => return Err(AttemptError::Transient("Socket read timed out".into())),
                }
            }
        };

        let Some(chunk_res) = next_chunk else {
            break;
        };
        let chunk = chunk_res
            .map_err(|e| AttemptError::Transient(format!("{:#}", anyhow::Error::new(e))))?;

        task_limiter.acquire(chunk.len()).await;
        global_limiter.acquire(chunk.len()).await;

        let finished = {
            let mut b = seg.bounds.lock().unwrap();
            if b.current > b.end {
                true
            } else {
                let remaining = (b.end - b.current + 1) as usize;
                let write_len = chunk.len().min(remaining);
                writer
                    .write_at(b.current, &chunk[..write_len])
                    .map_err(|e| AttemptError::Fatal(format!("Disk write error: {}", e)))?;
                b.current += write_len as u64;
                b.current > b.end
            }
        };

        if finished {
            return Ok(());
        }
    }

    if seg.remaining() > 0 {
        return Err(AttemptError::Transient(format!(
            "Connection closed early ({} bytes remaining)",
            seg.remaining()
        )));
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn build_progress(
    download_id: i64,
    filepath: &str,
    status: DownloadStatus,
    all_segments: &HashMap<i64, LiveSegment>,
    connected_ids: &HashSet<i64>,
    connecting_ids: &HashSet<i64>,
    total_size: Option<u64>,
    speed_bps: u64,
    max_conns: usize,
) -> TaskProgress {
    let mut seg_snaps: Vec<SegmentSnapshot> = all_segments
        .values()
        .map(|seg| {
            let (cur, end) = seg.snapshot();
            let state = if cur > end {
                SegmentState::Done
            } else if connected_ids.contains(&seg.id) {
                SegmentState::Downloading
            } else if connecting_ids.contains(&seg.id) {
                SegmentState::Connecting
            } else {
                SegmentState::Pending
            };
            SegmentSnapshot {
                id: seg.id,
                start: seg.start,
                current: cur,
                end,
                state,
            }
        })
        .collect();
    seg_snaps.sort_by_key(|s| s.start);

    let done = calc_downloaded(all_segments);
    let eta_secs = total_size.and_then(|t| {
        if speed_bps > 0 && t > done {
            Some((t - done) / speed_bps)
        } else {
            None
        }
    });

    TaskProgress {
        download_id,
        filepath: filepath.to_string(),
        status,
        downloaded_bytes: done,
        total_size,
        speed_bps,
        eta_secs,
        streaming_conns: connected_ids.len(),
        connecting_conns: connecting_ids.len(),
        max_conns,
        segments: seg_snaps,
    }
}

fn build_header_map(custom: &HashMap<String, String>, referer: Option<&str>) -> HeaderMap {
    let mut hm = HeaderMap::new();
    for (k, v) in custom {
        if let (Ok(name), Ok(val)) = (
            HeaderName::from_bytes(k.as_bytes()),
            HeaderValue::from_str(v),
        ) {
            hm.insert(name, val);
        }
    }
    if let Some(ref_url) = referer {
        if let Ok(val) = HeaderValue::from_str(ref_url) {
            hm.insert(REFERER, val);
        }
    }
    hm
}

fn parse_retry_after(headers: &HeaderMap) -> Option<u64> {
    headers
        .get(RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
}

fn collect_snapshots(segments: &HashMap<i64, LiveSegment>) -> Vec<(i64, u64, u64)> {
    segments
        .values()
        .map(|s| {
            let (cur, end) = s.snapshot();
            (s.id, cur, end)
        })
        .collect()
}

fn calc_downloaded(segments: &HashMap<i64, LiveSegment>) -> u64 {
    segments
        .values()
        .map(|s| {
            let (cur, _) = s.snapshot();
            cur.saturating_sub(s.start)
        })
        .sum()
}

fn extract_filename(headers: &HeaderMap, url: &str) -> String {
    if let Some(cd) = headers.get(CONTENT_DISPOSITION).and_then(|v| v.to_str().ok()) {
        if let Some(pos) = cd.find("filename=") {
            let raw = &cd[pos + 9..];
            let cleaned = raw
                .split(';')
                .next()
                .unwrap_or("")
                .trim()
                .trim_matches('"')
                .trim_matches('\'');
            if !cleaned.is_empty() {
                return Path::new(cleaned)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("download.bin")
                    .to_string();
            }
        }
    }

    url.split('?')
        .next()
        .and_then(|base| base.rsplit('/').next())
        .filter(|s| !s.is_empty())
        .unwrap_or("download.bin")
        .to_string()
}

pub fn format_bytes(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut val = bytes as f64;
    let mut idx = 0;
    while val >= 1024.0 && idx < UNITS.len() - 1 {
        val /= 1024.0;
        idx += 1;
    }
    format!("{:.2} {}", val, UNITS[idx])
}

pub fn apply_request_headers(
    mut req: reqwest::RequestBuilder,
    headers: &HashMap<String, String>,
    referer: Option<&str>,
) -> Result<reqwest::RequestBuilder> {
    let mut map = HeaderMap::new();
    for (k, v) in headers {
        if k.eq_ignore_ascii_case("referer") || k.eq_ignore_ascii_case("host") {
            continue;
        }
        if let (Ok(name), Ok(val)) = (
            HeaderName::from_bytes(k.as_bytes()),
            HeaderValue::from_str(v),
        ) {
            map.insert(name, val);
        }
    }
    if let Some(ref_url) = referer.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(val) = HeaderValue::from_str(ref_url) {
            map.insert(REFERER, val);
        }
    }
    if !map.is_empty() {
        req = req.headers(map);
    }
    Ok(req)
}

pub async fn head_or_get_probe(
    client: &Client,
    url: &str,
    headers: &HashMap<String, String>,
    referer: Option<&str>,
) -> Result<reqwest::Response> {
    let req = apply_request_headers(client.get(url), headers, referer)?;
    Ok(req.send().await?)
}