mod daemon;
mod db;
mod di;
mod handlers;
mod proto;
mod engine;
mod http_client;
mod ipc;
mod limiter;
mod manager;
mod models;
mod muxer;
mod os;
mod storage;
mod tools;

use anyhow::{anyhow, Context, Result};
use clap::{Parser, Subcommand};
use engine::format_bytes;
use ipc::{RpcRequest, RpcResponse};
use models::{DownloadStatus, SegmentState, TaskProgress};
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};

#[cfg(unix)]
use ipc::default_socket_path;
#[cfg(unix)]
use tokio::net::UnixStream;

#[cfg(windows)]
use ipc::default_pipe_name;
#[cfg(windows)]
use tokio::net::windows::named_pipe::ClientOptions;

#[derive(Parser)]
#[command(name = "dm-core", about = "IDM-Class Download Manager Daemon & CLI")]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    Daemon {
        #[arg(short = '4', long)]
        ipv4: bool,
        #[arg(short = 'l', long, default_value_t = 0)]
        limit: u64,
    },
    Add {
        url: String,
        #[arg(short, long)]
        output: Option<String>,
        #[arg(short = 'c', long, default_value_t = 8)]
        connections: usize,
        #[arg(short = 'l', long, default_value_t = 0)]
        limit: u64,
        #[arg(long)]
        referer: Option<String>,
        #[arg(short = 'H', long = "header")]
        headers: Vec<String>,
    },
    Batch {
        pattern: String,
        #[arg(short = 'c', long, default_value_t = 8)]
        connections: usize,
        #[arg(long)]
        start: bool,
    },
    Pause {
        id: i64,
    },
    Resume {
        id: i64,
        #[arg(short = 'c', long, default_value_t = 8)]
        connections: usize,
        #[arg(short = 'l', long)]
        limit: Option<u64>,
    },
    Limit {
        kbps: u64,
        #[arg(long)]
        id: Option<i64>,
    },
    List,
    Remove {
        id: i64,
        #[arg(long)]
        delete_file: bool,
    },
    Watch,
    InstallBrowser {
        extension_id: String,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();

    match cli.command {
        Commands::Daemon { ipv4, limit } => {
            daemon::run_daemon(ipv4, limit).await?;
        }
        Commands::Add {
            url,
            output,
            connections,
            limit,
            referer,
            headers,
        } => {
            let abs_output = match output {
                Some(p) => {
                    let pb = PathBuf::from(&p);
                    if pb.is_absolute() {
                        Some(p)
                    } else {
                        Some(std::env::current_dir()?.join(pb).to_string_lossy().to_string())
                    }
                }
                None => None,
            };

            let mut header_map = HashMap::new();
            for h in headers {
                if let Some((k, v)) = h.split_once(':') {
                    header_map.insert(k.trim().to_string(), v.trim().to_string());
                }
            }

            let resp = send_rpc(&RpcRequest::Add {
                url,
                output: abs_output,
                filename: None,
                connections,
                limit_kbps: limit,
                headers: header_map,
                referer,
                proxy_url: None,
            })
            .await?;
            print_response(resp)?;
        }
        Commands::Batch {
            pattern,
            connections,
            start,
        } => {
            let resp = send_rpc(&RpcRequest::AddBatch {
                pattern_or_urls: pattern,
                connections,
                start_immediately: start,
                proxy_url: None,
            })
            .await?;
            print_response(resp)?;
        }
        Commands::Pause { id } => {
            print_response(send_rpc(&RpcRequest::Pause { id }).await?)?;
        }
        Commands::Resume {
            id,
            connections,
            limit,
        } => {
            print_response(
                send_rpc(&RpcRequest::Resume {
                    id,
                    connections,
                    limit_kbps: limit,
                    proxy_url: None,
                })
                .await?,
            )?;
        }
        Commands::Limit { kbps, id } => {
            print_response(
                send_rpc(&RpcRequest::SetLimit {
                    id,
                    limit_kbps: kbps,
                })
                .await?,
            )?;
        }
        Commands::List => {
            print_response(send_rpc(&RpcRequest::List).await?)?;
        }
        Commands::Remove { id, delete_file } => {
            print_response(send_rpc(&RpcRequest::Remove { id, delete_file }).await?)?;
        }
        Commands::Watch => {
            watch_stream().await?;
        }
        Commands::InstallBrowser { extension_id } => {
            install_native_host(&extension_id)?;
        }
    }

    Ok(())
}

async fn send_rpc_over_stream<IO>(mut stream: IO, req: &RpcRequest) -> Result<RpcResponse>
where
    IO: AsyncRead + AsyncWrite + Unpin,
{
    let mut payload = serde_json::to_string(req)?;
    payload.push('\n');
    stream.write_all(payload.as_bytes()).await?;
    stream.flush().await?;

    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).await?;
    Ok(serde_json::from_str(&line)?)
}

async fn send_rpc(req: &RpcRequest) -> Result<RpcResponse> {
    #[cfg(unix)]
    {
        let sock_path = default_socket_path()?;
        let stream = UnixStream::connect(&sock_path).await.with_context(|| {
            format!(
                "Cannot connect to dm-core daemon at {}. Start it with: dm-core daemon -4",
                sock_path.display()
            )
        })?;
        send_rpc_over_stream(stream, req).await
    }

    #[cfg(windows)]
    {
        let pipe = default_pipe_name();
        let client = ClientOptions::new().open(pipe).with_context(|| {
            format!(
                "Cannot connect to dm-core daemon at {}. Start it with: dm-core daemon -4",
                pipe
            )
        })?;
        send_rpc_over_stream(client, req).await
    }
}

async fn watch_over_stream<IO>(mut stream: IO) -> Result<()>
where
    IO: AsyncRead + AsyncWrite + Unpin,
{
    let mut payload = serde_json::to_string(&RpcRequest::Subscribe)?;
    payload.push('\n');
    stream.write_all(payload.as_bytes()).await?;
    stream.flush().await?;

    println!("Connected to dm-core daemon. Waiting for active downloads (Ctrl+C to exit)...");

    let mut reader = BufReader::new(stream);
    let mut tasks: BTreeMap<i64, TaskProgress> = BTreeMap::new();
    let mut line = String::new();

    loop {
        line.clear();
        let n = tokio::select! {
            _ = tokio::signal::ctrl_c() => break,
            res = reader.read_line(&mut line) => res?,
        };
        if n == 0 {
            println!("Daemon disconnected.");
            break;
        }
        if let Ok(RpcResponse::Progress(p)) = serde_json::from_str(&line) {
            tasks.insert(p.download_id, p);
            render_dashboard(&tasks);
        }
    }

    Ok(())
}

async fn watch_stream() -> Result<()> {
    #[cfg(unix)]
    {
        let sock_path = default_socket_path()?;
        let stream = UnixStream::connect(&sock_path).await.with_context(|| {
            format!(
                "Cannot connect to dm-core daemon at {}. Start it with: dm-core daemon -4",
                sock_path.display()
            )
        })?;
        watch_over_stream(stream).await
    }

    #[cfg(windows)]
    {
        let pipe = default_pipe_name();
        let client = ClientOptions::new().open(pipe).with_context(|| {
            format!(
                "Cannot connect to dm-core daemon at {}. Start it with: dm-core daemon -4",
                pipe
            )
        })?;
        watch_over_stream(client).await
    }
}

fn render_dashboard(tasks: &BTreeMap<i64, TaskProgress>) {
    print!("\x1B[2J\x1B[H");
    println!("=== dm-core Live Segmented Monitor (Ctrl+C to detach) ===\n");

    for p in tasks.values() {
        let total_str = p
            .total_size
            .map(format_bytes)
            .unwrap_or_else(|| "Unknown".into());
        let pct = p
            .total_size
            .map(|t| {
                if t > 0 {
                    (p.downloaded_bytes as f64 / t as f64) * 100.0
                } else {
                    100.0
                }
            })
            .unwrap_or(0.0);
        let eta = p
            .eta_secs
            .map(|s| format!("{}m{:02}s", s / 60, s % 60))
            .unwrap_or_else(|| "--".into());

        println!(
            "Task #{:<3} [{}]  {}",
            p.download_id,
            p.status.as_str(),
            p.filepath
        );
        println!(
            "  Progress: {:5.1}% ({} / {}) | Speed: {}/s | Streams: {}/{} (+{}) | ETA: {}",
            pct,
            format_bytes(p.downloaded_bytes),
            total_str,
            format_bytes(p.speed_bps),
            p.streaming_conns,
            p.max_conns,
            p.connecting_conns,
            eta
        );

        if let Some(total) = p.total_size {
            if total > 0 && !p.segments.is_empty() {
                const WIDTH: usize = 60;
                let mut bar = vec!['.'; WIDTH];
                for seg in &p.segments {
                    let s_idx = ((seg.start as f64 / total as f64) * WIDTH as f64) as usize;
                    let c_idx = ((seg.current as f64 / total as f64) * WIDTH as f64) as usize;
                    for slot in bar.iter_mut().take(c_idx.min(WIDTH)).skip(s_idx.min(WIDTH)) {
                        *slot = '#';
                    }
                    if matches!(seg.state, SegmentState::Downloading) && c_idx < WIDTH {
                        bar[c_idx] = '>';
                    }
                }
                let bar_str: String = bar.into_iter().collect();
                println!("  Segments [{}] ({} splits)", bar_str, p.segments.len());
            }
        }
        println!();
    }
}

fn print_response(resp: RpcResponse) -> Result<()> {
    match resp {
        RpcResponse::Ok { message } => println!("{}", message),
        RpcResponse::TaskCreated {
            id,
            filepath,
            total_size,
            supports_range,
        } => {
            println!(
                "Queued task #{} -> {} | Size: {} | Segmented: {}",
                id,
                filepath,
                total_size
                    .map(format_bytes)
                    .unwrap_or_else(|| "Unknown".into()),
                if supports_range { "Yes" } else { "No" }
            );
        }
        RpcResponse::TaskList { tasks } => {
            if tasks.is_empty() {
                println!("No downloads recorded yet.");
                return Ok(());
            }
            println!(
                "{:<4} {:<12} {:<8} {:<12} {}",
                "ID", "STATUS", "PROG", "SIZE", "FILE"
            );
            println!("{}", "-".repeat(72));
            for t in tasks {
                let size_str = t
                    .total_size
                    .map(format_bytes)
                    .unwrap_or_else(|| "Unknown".into());
                let pct = match (t.total_size, t.status == DownloadStatus::Completed) {
                    (_, true) => "100.0%".to_string(),
                    (Some(total), false) if total > 0 => {
                        format!("{:5.1}%", (t.downloaded_bytes as f64 / total as f64) * 100.0)
                    }
                    _ => "--".to_string(),
                };
                println!(
                    "{:<4} {:<12} {:<8} {:<12} {}",
                    t.id,
                    t.status.as_str(),
                    pct,
                    size_str,
                    t.filepath
                );
            }
        }
        RpcResponse::QueueStatus(qs) => {
            println!(
                "Queue: {} | Active: {} | Queued: {} | Max Concurrent: {}",
                if qs.running { "RUNNING" } else { "STOPPED" },
                qs.active_count,
                qs.queued_count,
                qs.config.max_concurrent
            );
        }
        RpcResponse::GrabResult {
            files,
            pages_scanned,
        } => {
            println!("Found {} files across {} pages", files.len(), pages_scanned);
        }
        RpcResponse::Data { data } => println!("{}", serde_json::to_string_pretty(&data)?),
        RpcResponse::Error { message } => return Err(anyhow!("{}", message)),
        RpcResponse::Progress(_) | RpcResponse::ResolvedMedia { .. } => {}
    }
    Ok(())
}

fn install_native_host(extension_id: &str) -> Result<()> {
    let exe = std::env::current_exe()?;
    let bridge_name = if cfg!(windows) {
        "dm-bridge.exe"
    } else {
        "dm-bridge"
    };
    let bridge_path = exe
        .parent()
        .ok_or_else(|| anyhow!("Cannot resolve binary directory"))?
        .join(bridge_name);

    if !bridge_path.exists() {
        return Err(anyhow!(
            "{} binary not found at {}. Run `cargo build --release` first.",
            bridge_name,
            bridge_path.display()
        ));
    }

    let manifest = serde_json::json!({
        "name": "com.dmcore.bridge",
        "description": "DM-Core Native Messaging Bridge",
        "path": bridge_path.to_string_lossy(),
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{}/", extension_id.trim())]
    });
    let json_bytes = serde_json::to_string_pretty(&manifest)?;

    #[cfg(unix)]
    {
        let home = std::env::var("HOME")?;
        let targets = [
            ".config/google-chrome/NativeMessagingHosts",
            ".config/chromium/NativeMessagingHosts",
            ".config/BraveSoftware/Brave-Browser/NativeMessagingHosts",
            ".config/microsoft-edge/NativeMessagingHosts",
            ".config/vivaldi/NativeMessagingHosts",
        ];

        for rel in targets {
            let dir = PathBuf::from(&home).join(rel);
            std::fs::create_dir_all(&dir)?;
            let file = dir.join("com.dmcore.bridge.json");
            std::fs::write(&file, &json_bytes)?;
            println!("Installed manifest -> {}", file.display());
        }
    }

    #[cfg(windows)]
    {
        let local_app_data = std::env::var("LOCALAPPDATA")
            .context("LOCALAPPDATA environment variable not set")?;
        let dir = PathBuf::from(local_app_data).join("dm-core");
        std::fs::create_dir_all(&dir)?;
        let file = dir.join("com.dmcore.bridge.json");
        std::fs::write(&file, &json_bytes)?;

        let reg_keys = [
            r"HKCU\Software\Google\Chrome\NativeMessagingHosts\com.dmcore.bridge",
            r"HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.dmcore.bridge",
            r"HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.dmcore.bridge",
            r"HKCU\Software\Vivaldi\NativeMessagingHosts\com.dmcore.bridge",
        ];

        let manifest_path = file.to_string_lossy().to_string();
        for key in reg_keys {
            let _ = std::process::Command::new("reg")
                .args(["add", key, "/ve", "/t", "REG_SZ", "/d", &manifest_path, "/f"])
                .status();
        }
        println!("Installed manifest -> {}", file.display());
    }

    Ok(())
}