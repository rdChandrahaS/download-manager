use crate::db::Database;
use crate::di::AppContext;
use crate::handlers;
use crate::ipc::RpcResponse;
use crate::manager::DownloadManager;
use crate::proto::{
    read_proto_frame, write_proto_frame, RpcEnvelope, RpcReply, TaskProgressProto, PROTO_MAGIC,
};
use anyhow::Result;
use serde_json::Value;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};

#[cfg(unix)]
use crate::ipc::default_socket_path;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
#[cfg(unix)]
use tokio::net::UnixListener;
#[cfg(unix)]
use tokio::signal::unix::{signal, SignalKind};

#[cfg(windows)]
use crate::ipc::default_pipe_name;
#[cfg(windows)]
use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};

pub async fn run_daemon(force_ipv4: bool, global_limit_kbps: u64) -> Result<()> {
    let db = Database::open_default()?;
    let manager = DownloadManager::new(db, force_ipv4, global_limit_kbps)?;
    manager.start_scheduler_loop();

    let services = Arc::new(handlers::build_default_registry());
    let ctx = AppContext {
        manager: manager.clone(),
        force_ipv4,
        services,
    };

    #[cfg(unix)]
    run_unix_daemon(ctx).await?;

    #[cfg(windows)]
    run_windows_daemon(ctx).await?;

    Ok(())
}

#[cfg(unix)]
async fn run_unix_daemon(ctx: AppContext) -> Result<()> {
    let sock_path = default_socket_path()?;
    if sock_path.exists() {
        std::fs::remove_file(&sock_path)?;
    }

    let listener = UnixListener::bind(&sock_path)?;
    std::fs::set_permissions(&sock_path, std::fs::Permissions::from_mode(0o600))?;

    println!(
        "dm-core microservice daemon listening on {} (Protobuf v3 + NDJSON, {} handlers)",
        sock_path.display(),
        ctx.services.list_capabilities().len()
    );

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
                        let c = ctx.clone();
                        tokio::spawn(async move {
                            if let Err(e) = handle_client(stream, c).await {
                                eprintln!("IPC client error: {}", e);
                            }
                        });
                    }
                    Err(e) => eprintln!("Socket accept error: {}", e),
                }
            }
        }
    }

    ctx.manager.shutdown_all().await;
    let _ = std::fs::remove_file(&sock_path);
    println!("dm-core daemon stopped cleanly.");
    Ok(())
}

#[cfg(windows)]
async fn run_windows_daemon(ctx: AppContext) -> Result<()> {
    let pipe_name = default_pipe_name();
    let mut server: NamedPipeServer = ServerOptions::new()
        .first_pipe_instance(true)
        .create(pipe_name)?;

    println!(
        "dm-core microservice daemon listening on {} (Protobuf v3 + NDJSON)",
        pipe_name
    );

    loop {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {
                println!("\nCtrl+C received — checkpointing active downloads...");
                break;
            }
            connected = server.connect() => {
                match connected {
                    Ok(()) => {
                        let client_pipe = server;
                        server = ServerOptions::new().create(pipe_name)?;
                        let c = ctx.clone();
                        tokio::spawn(async move {
                            if let Err(e) = handle_client(client_pipe, c).await {
                                eprintln!("IPC client error: {}", e);
                            }
                        });
                    }
                    Err(e) => {
                        eprintln!("Named pipe connect error: {}", e);
                        server = ServerOptions::new().create(pipe_name)?;
                    }
                }
            }
        }
    }

    ctx.manager.shutdown_all().await;
    println!("dm-core daemon stopped cleanly.");
    Ok(())
}

async fn handle_client<IO>(stream: IO, ctx: AppContext) -> Result<()>
where
    IO: AsyncRead + AsyncWrite + Unpin,
{
    let (mut read_half, mut write_half) = tokio::io::split(stream);

    // Sniff first byte: 0x50 ('P') = Binary Protobuf v3 frame, otherwise NDJSON
    let mut first = [0u8; 1];
    if read_half.read_exact(&mut first).await.is_err() {
        return Ok(());
    }

    if first[0] == PROTO_MAGIC {
        handle_proto_client(&mut read_half, &mut write_half, ctx).await
    } else {
        handle_json_client(first[0], read_half, &mut write_half, ctx).await
    }
}

async fn handle_proto_client<R, W>(
    read_half: &mut R,
    write_half: &mut W,
    ctx: AppContext,
) -> Result<()>
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
{
    let env: RpcEnvelope = read_proto_frame(read_half).await?;

    if env.method == "subscribe" {
        let mut rx = ctx.manager.subscribe();
        loop {
            match rx.recv().await {
                Ok(progress) => {
                    let proto_msg = TaskProgressProto::from(&progress);
                    if write_proto_frame(write_half, &proto_msg).await.is_err() {
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            }
        }
        return Ok(());
    }

    let payload: Value = if env.payload_json.is_empty() {
        Value::Object(serde_json::Map::new())
    } else {
        serde_json::from_slice(&env.payload_json).unwrap_or_else(|_| Value::Object(serde_json::Map::new()))
    };

    let reply = match ctx.services.dispatch(&env.method, &ctx, payload).await {
        Ok(resp) => RpcReply {
            ok: true,
            payload_json: serde_json::to_vec(&resp).unwrap_or_default(),
            error: String::new(),
            request_id: env.request_id,
        },
        Err(e) => RpcReply {
            ok: false,
            payload_json: Vec::new(),
            error: format!("{:#}", e),
            request_id: env.request_id,
        },
    };

    write_proto_frame(write_half, &reply).await?;
    Ok(())
}

async fn handle_json_client<R, W>(
    first_byte: u8,
    read_half: R,
    write_half: &mut W,
    ctx: AppContext,
) -> Result<()>
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
{
    let mut reader = BufReader::new(read_half);
    let mut rest = String::new();
    let _ = reader.read_line(&mut rest).await?;
    let mut line = String::with_capacity(rest.len() + 1);
    line.push(first_byte as char);
    line.push_str(&rest);

    let val: Value = match serde_json::from_str(&line) {
        Ok(v) => v,
        Err(e) => {
            send_json(
                write_half,
                &RpcResponse::Error {
                    message: format!("Invalid JSON request: {}", e),
                },
            )
            .await?;
            return Ok(());
        }
    };

    let method = val
        .get("method")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    if method == "subscribe" {
        let mut rx = ctx.manager.subscribe();
        loop {
            match rx.recv().await {
                Ok(progress) => {
                    if send_json(write_half, &RpcResponse::Progress(progress))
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

    let resp = match ctx.services.dispatch(&method, &ctx, val).await {
        Ok(r) => r,
        Err(e) => RpcResponse::Error {
            message: format!("{:#}", e),
        },
    };

    send_json(write_half, &resp).await?;
    Ok(())
}

async fn send_json<W>(write_half: &mut W, resp: &RpcResponse) -> Result<()>
where
    W: AsyncWrite + Unpin,
{
    let mut payload = serde_json::to_string(resp)?;
    payload.push('\n');
    write_half.write_all(payload.as_bytes()).await?;
    write_half.flush().await?;
    Ok(())
}
