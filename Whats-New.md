# What's New in Download Manager

## v5.0.0 — 2026-12-28

### Architecture & Performance
- **Binary Protobuf v3 IPC (`prost`)**: Upgraded `dm-core` ↔ `dm-desktop` RPC calls and 500ms live progress telemetry (`TaskProgressProto`) to length-prefixed binary Protocol Buffers v3 (`proto/dm_rpc.proto`), with automatic magic-byte fallback to NDJSON for `dm-bridge` and CLI compatibility.
- **Backend Dependency Injection & Handler Registry**: Replaced monolithic RPC routing in `dm-core/src/daemon.rs` with `AppContext` + `ServiceRegistry` (`dm-core/src/handlers/`). Add new backend features by dropping in a single `.rs` file implementing `RpcHandler` and adding 1 line in `handlers/mod.rs`.
- **Frontend DI Container & Feature Plugin Registry**: Added `ServiceProvider`, a generic Protobuf `call_service` gateway, and a drop-in `FEATURE_PLUGINS` registry (`dm-desktop/src/features/`), including a live **Services** inspector plugin. See `docs/ARCHITECTURE.md`.

### Download Engine & Proxy Fixes
- **Live HLS / DASH Telemetry & Cancellation**: Fixed chunked HLS/DASH downloads jumping from 0% → 100% without speed or byte progress. `dm-core` now streams smoothed download speed and transferred bytes every 500ms and supports Pause, Resume, and Stop All on HLS tasks.
- **Unknown File Size Handling**: Downloads without a `Content-Length` header now show `<downloaded> / ?`, `?` for ETA, and an animated indeterminate progress bar instead of `0.0%`.
- **End-to-End Manual Proxy**: Fixed manual HTTP/HTTPS and SOCKS5 proxy forwarding for HLS/DASH streams (`ffmpeg` HTTP proxy + automatic `yt-dlp --proxy` for SOCKS5) and Batch/Queued tasks.

### UI & Themes
- **6 Custom Themes**: Added **Midnight**, **Daylight**, **AMOLED Pitch**, **Cyber Neon**, **Nord Arctic**, and **Emerald** with a 1-click Toolbar theme picker and visual swatch cards in Options.
- **Always-On Live Network Speed**: Live transfer speed is now visible across the Downloads Table, Toolbar speed chip, Status Bar, and Inspector Panel (including SVG speed sparklines for single-stream and HLS tasks), alongside a refreshed SVG brand emblem and tactile button animations.

## v4.0.2
- Multi-connection segmented HTTP/HTTPS downloader, adaptive video+audio lossless muxing, browser extension media sniffer, playlist/batch/site-grabber tools, and cross-platform Tauri v2 desktop app.