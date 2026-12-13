Markdown
# DM-Core — IDM-Class Download Manager

A modular, IDM-inspired desktop download manager built with a **Rust** download engine (`dm-core`), a **Python** plugin extraction microservice (`dm-extractor`), a **Tauri v2 + React** desktop GUI (`dm-desktop`), and a **Manifest V3** browser extension (`dm-extension`).

## Architecture

```text
download-manager/
├── dm-core/          # Rust engine, SQLite persistence, work-stealing segments, tools/, IPC & CLI
├── dm-extractor/     # Python microservice (port 17890) with uv + yt-dlp and pluggable site extractors
├── dm-desktop/       # Tauri v2 + React/TypeScript GUI, system tray, and bundled sidecars
└── dm-extension/     # Chrome/Chromium/Brave/Edge MV3 extension + native messaging bridge
dm-core (Rust): Handles HTTP probing, multi-connection segmented downloads with dynamic work-stealing splits, global/per-task rate limiting, SQLite WAL state persistence, lossless ffmpeg video/audio muxing and HLS capture, batch wildcard expansion (src/tools/batch.rs), BFS site grabbing (src/tools/grabber.rs), queue scheduling (HH:MM windows and power actions), and expired-link refresh.

dm-extractor (Python / uv): Runs a local threaded HTTP service on 127.0.0.1:17890 (GET /health, POST /resolve) with priority-ordered plugins under plugins/ (such as youtube.py and generic.py) that deduplicate format variants and audio tracks before returning structured media options.

dm-desktop (Tauri v2 + React): Launches and manages dm-core and dm-extractor sidecars, provides an IDM-style UI with category filters, color-coded file icons, live segment inspector, Download File Info confirmation modal, multi-tab configuration, and dark/light themes, and packages native installers (.deb, .rpm, .AppImage, and Windows targets).

dm-extension (MV3): Detects downloadable media and streams on web pages, injects video/asset overlays, and forwards requests through dm-bridge to dm-core.

Prerequisites (Ubuntu / Linux)
Rust toolchain (rustc, cargo)

Node.js & npm

uv (for Python dependencies and PyInstaller sidecar builds)

ffmpeg (sudo apt install ffmpeg)

WebKitGTK / Tauri Linux system dependencies (for building dm-desktop)

Build & Run
1. Stage Sidecars
Bash
./build-sidecars.sh
2. Run in Development
Start the Tauri app (which auto-starts dm-extractor and dm-core sidecars when available):

Bash
cd dm-desktop
npm run tauri dev
Or run dm-extractor and dm-core standalone during debugging:

Bash
# Terminal 1: extractor microservice
cd dm-extractor && uv run server.py

# Terminal 2: daemon (IPv4 forced)
cd dm-core && cargo run --release -- daemon -4
3. Build & Install .deb Package
Bash
cd dm-desktop
npm run tauri build -- --bundles deb
sudo apt install -y ./src-tauri/target/release/bundle/deb/dm-desktop_*.deb
Browser Extension Setup
Load dm-extension/ as an unpacked extension in chrome://extensions (or Brave/Edge) with Developer mode enabled and copy its Extension ID.

In DM-Core (dm-desktop), open Options, enter the Extension ID, and click Link Bridge (or run dm-core install-browser <EXTENSION_ID>).

Roadmap
Cross-platform Windows support (Named Pipes, cross-platform file positioning, Windows Registry native messaging) and GitHub Actions CI/CD for .deb and .exe/.msi releases.

Deeper wiring of category paths, proxy settings, saved site logins, and additional dm-extractor site plugins.


---

### Part 2: Steps 1 to 3

#### Step 1: Cross-Platform Windows Support + GitHub Actions CI/CD

To make `dm-core` and `dm-desktop` build and run on both Linux and Windows:

1. **Abstract OS-specific primitives behind `#[cfg(unix)]` / `#[cfg(windows)]` modules:**
   * **IPC transport:** Keep Unix Domain Sockets (`tokio::net::UnixStream` / `UnixListener`) on `#[cfg(unix)]` and add a Windows Named Pipe (`tokio::net::windows::named_pipe`) transport on `#[cfg(windows)]` in `dm-core/src/ipc.rs` and `dm-desktop/src-tauri/src/lib.rs`.
   * **Positioned writes:** Replace Unix-only `pwrite` calls in `dm-core/src/storage.rs` with a cross-platform helper (`seek` + `write_all` on `std::fs::File`, or `seek_write` on `std::os::windows::fs::FileExt` for Windows).
   * **Process shutdown & power actions:** Guard `libc::kill(..., SIGTERM)` behind `#[cfg(unix)]` (using `Child::kill()` / Windows process termination on `#[cfg(windows)]`), and guard `systemctl suspend` / `systemctl poweroff` behind `#[cfg(target_os = "linux")]` with Windows `shutdown` equivalents (`shutdown /h` or `shutdown /s /t 0`) under `#[cfg(target_os = "windows")]`.
   * **Browser bridge & autostart:** Write Native Messaging manifests to `HKCU\Software\Google\Chrome\NativeMessagingHosts\...` (and Edge/Brave keys) on Windows, and create a Startup shortcut/registry entry instead of `~/.config/autostart/dm-desktop.desktop`.

2. **Add a GitHub Actions workflow (`.github/workflows/release.yml`):**
   * Run a matrix across `ubuntu-22.04` and `windows-latest`.
   * Install Rust, Node, `uv`, and `ffmpeg` (plus Linux GTK/WebKit libs on Ubuntu).
   * Build `dm-core`, `dm-bridge`, and PyInstaller `dm-extractor` (`.exe` on Windows, binary on Linux) into `dm-desktop/src-tauri/binaries/` with the target triple (`x86_64-unknown-linux-gnu` and `x86_64-pc-windows-msvc`).
   * Run `npm run tauri build` and upload the `.deb` and `.exe`/`.msi` artifacts.

#### Step 2: Backend Polish & Extractor Plugins

To connect the GUI settings and expand site coverage:

1. **Wire settings into `dm-core` and `dm-extractor`:**
   * Pass the selected category save folder and duplicate handling mode (`rename`, `overwrite`, `skip`) from `dm-desktop` into `add_download` / `add_batch`.
   * Apply HTTP/SOCKS5 proxy settings (`proxyMode`, `proxyHost`, `proxyPort`, `proxyUser`, `proxyPass`) to `reqwest::Client` in `dm-core` and pass proxy/cookie/credential headers into `dm-extractor` (`yt_dlp` options).
   * Trigger completion/error/queue-finished audio cues in `dm-desktop` when `soundOnComplete`, `soundOnFail`, or `soundOnQueueDone` is enabled.

2. **Add site plugins and an "Update Extractors" action:**
   * Add dedicated modules under `dm-extractor/plugins/` (such as `bilibili.py` or `instagram.py`) and register them ahead of `generic.py` in `PLUGINS` in `server.py`.
   * Add a Tauri command + **Options** button to run `uv lock --upgrade-package yt-dlp && uv sync` (or rebuild the `dm-extractor` sidecar) so extractor updates don't require touching Rust or the frontend.

#### Step 3: Package & Commit Checkpoint

Before starting Step 1 or Step 2, lock in your current working state with a clean build, install, and Git commit:

```bash
cd ~/Desktop/download-manager/dm-core && cargo build --release \
  && ~/Desktop/download-manager/build-sidecars.sh \
  && cd ~/Desktop/download-manager/dm-desktop \
  && npm run tauri build -- --bundles deb \
  && sudo apt install -y ./src-tauri/target/release/bundle/deb/dm-desktop_*.deb
Then commit your README.md, App.tsx, App.css, and src/components/ changes (verify git status shows no .deb, target/, or binaries/ files tracked):