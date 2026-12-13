use crate::db::Database;
use crate::tools::grabber;
use crate::ipc::{default_socket_path, RpcRequest, RpcResponse};
use crate::manager::DownloadManager;
use anyhow::Result;
use std::os::unix::fs::PermissionsExt;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};
use tokio::signal::unix::{signal, SignalKind};

pub async fn run_daemon(force_ipv4: bool, global_limit_kbps: u64) -> Result<()> {
    let db = Database::open_default()?;
    let manager = DownloadManager::new(db, force_ipv4, global_limit_kbps)?;
    manager.start_scheduler_loop();

    let sock_path = default_socket_path()?;
    if sock_path.exists() {
        std::fs::remove_file(&sock_path)?;
    }

    let listener = UnixListener::bind(&sock_path)?;
    std::fs::set_permissions(&sock_path, std::fs::Permissions::from_mode(0o600))?;

    println!("dm-core daemon listening on {}", sock_path.display());

    let mut sigterm = signal(SignalKind::terminate())?;

    loop {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {
                println!("\nSIGINT received — checkpointing active downloads...");
                break;
            }
            _ = sigterm.recv() => {
                println!("\nSIGTERM received — checkpointing active downloads...");
                break;
            }
            accepted = listener.accept() => {
                match accepted {
                    Ok((stream, _)) => {
                        let mgr = manager.clone();
                        tokio::spawn(async move {
                            if let Err(e) = handle_client(stream, mgr).await {
                                eprintln!("IPC client error: {}", e);
                            }
                        });
                    }
                    Err(e) => eprintln!("Socket accept error: {}", e),
                }
            }
        }
    }

    manager.shutdown_all().await;
    let _ = std::fs::remove_file(&sock_path);
    println!("dm-core daemon stopped cleanly.");
    Ok(())
}

async fn handle_client(stream: UnixStream, manager: DownloadManager) -> Result<()> {
    let (read_half, mut write_half) = stream.into_split();
    let mut reader = BufReader::new(read_half);
    let mut line = String::new();

    if reader.read_line(&mut line).await? == 0 {
        return Ok(());
    }

    let req: RpcRequest = match serde_json::from_str(&line) {
        Ok(r) => r,
        Err(e) => {
            send_json(
                &mut write_half,
                &RpcResponse::Error {
                    message: format!("Invalid JSON request: {}", e),
                },
            )
            .await?;
            return Ok(());
        }
    };

    if matches!(req, RpcRequest::Subscribe) {
        let mut rx = manager.subscribe();
        loop {
            match rx.recv().await {
                Ok(progress) => {
                    if send_json(&mut write_half, &RpcResponse::Progress(progress))
                        .await
                        .is_err()
                    {
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            }
        }
        return Ok(());
    }

    let resp = match req {
        RpcRequest::Ping => RpcResponse::Ok {
            message: "pong".into(),
        },
        RpcRequest::Add {
            url,
            output,
            filename,
            connections,
            limit_kbps,
            headers,
            referer,
        } => match manager
            .add_download(url, output, filename, connections, limit_kbps, headers, referer)
            .await
        {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::AddMuxed {
            video_url,
            audio_url,
            filename,
            connections,
            headers,
            referer,
        } => match manager
            .add_muxed(video_url, audio_url, filename, connections, headers, referer)
            .await
        {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::AddHls {
            url,
            filename,
            headers,
            referer,
        } => match manager.add_hls(url, filename, headers, referer).await {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::AddBatch {
            pattern_or_urls,
            connections,
            start_immediately,
        } => match manager
            .add_batch(pattern_or_urls, connections, start_immediately)
            .await
        {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::RefreshUrl {
            id,
            new_url,
            headers,
            referer,
            connections,
        } => match manager
            .refresh_url(id, new_url, headers, referer, connections)
            .await
        {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::GetQueueStatus => match manager.get_queue_status().await {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::SetQueueConfig { config } => match manager.set_queue_config(config).await {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::StartQueue => match manager.start_queue().await {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::StopQueue => match manager.stop_queue().await {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::SiteGrab {
            url,
            max_depth,
            same_domain,
            extensions,
            max_pages,
        } => match grabber::crawl_site(&url, max_depth, same_domain, &extensions, max_pages).await {
            Ok((files, pages_scanned)) => RpcResponse::GrabResult {
                files,
                pages_scanned,
            },
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::ResolveMedia { url } => match crate::muxer::resolve_media(&url).await {
            Ok((title, items)) => RpcResponse::ResolvedMedia { title, items },
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::Pause { id } => match manager.pause(id).await {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::Resume {
            id,
            connections,
            limit_kbps,
        } => match manager.resume(id, connections, limit_kbps).await {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::SetLimit { id, limit_kbps } => match manager.set_limit(id, limit_kbps).await {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::List => match manager.list().await {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::Remove { id, delete_file } => match manager.remove(id, delete_file).await {
            Ok(r) => r,
            Err(e) => RpcResponse::Error {
                message: format!("{:#}", e),
            },
        },
        RpcRequest::Subscribe => unreachable!(),
    };

    send_json(&mut write_half, &resp).await?;
    Ok(())
}

async fn send_json(
    write_half: &mut tokio::net::unix::OwnedWriteHalf,
    resp: &RpcResponse,
) -> Result<()> {
    let mut payload = serde_json::to_string(resp)?;
    payload.push('\n');
    write_half.write_all(payload.as_bytes()).await?;
    write_half.flush().await?;
    Ok(())
}
