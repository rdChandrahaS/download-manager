# DM-Core — Cross-Platform IDM-Style Download Manager



A modular, IDM-inspired desktop download manager built with a **Rust** download engine and OS abstraction layer (`dm-core`), a **Python** plugin extraction microservice (`dm-extractor`), a **Tauri v2 + React/TypeScript** desktop client (`dm-desktop`), and a **Manifest V3** browser extension (`dm-extension`).



## Architecture & Module Layout



download-manager/

├── .github/workflows/   # Cross-platform CI/CD (Linux .deb + Windows .exe/.msi)

├── dm-core/

│   └── src/

│       ├── os/          # OS abstraction layer (mod.rs, unix.rs, windows.rs)

│       ├── tools/       # Batch wildcard generator (batch.rs) & BFS site grabber (grabber.rs)

│       ├── daemon.rs    # Unix socket & Windows Named Pipe RPC + live progress stream

│       ├── engine.rs    # Multi-connection segmented downloader & work-stealing splits

│       ├── manager.rs   # Queue scheduler, time windows, power actions & link refresh

│       ├── muxer.rs     # FFmpeg video/audio muxing & HLS capture

│       └── db.rs        # SQLite WAL persistence

├── dm-extractor/        # Local HTTP extractor service (:17890) with uv + yt-dlp & plugins/

├── dm-desktop/

│   ├── src/

│   │   ├── components/  # FileIcon, DownloadConfirmModal, SettingsModal, settingsStore

│   │   ├── App.tsx      # Main IDM-style UI, toolbar, categories, inspector & tools

│   │   └── App.css      # Dark & Light themes and layout styles

│   └── src-tauri/

│       └── src/

│           ├── os_platform/ # Tauri OS layer (mod.rs, unix.rs, windows.rs)

│           └── lib.rs       # Tauri commands, tray icon, sidecar lifecycle & IPC client

└── dm-extension/        # MV3 browser extension + native messaging bridge (dm-bridge)



## Key Features



- **Segmented & Work-Stealing Engine:** Splits large files across multiple concurrent connections with dynamic work-stealing, global/per-task speed limiting, and SQLite persistence.

- **OS Abstraction (`dm-core/src/os/` & `dm-desktop/src-tauri/src/os_platform/`):** Isolates platform-specific behavior—Unix domain sockets vs. Windows Named Pipes (`\\.\pipe\dm-core-daemon`), data/download directories, Windows Registry native messaging & autostart vs. Linux `.config` paths, and OS power actions (`suspend` / `power_off`).

- **IDM-Style Desktop UI:** Color-coded file-type icons, category & status filters, live segment/stream inspector, **Download File Info** confirmation dialog, multi-tab **Options** modal, Dark/Light theme toggle, **Batch** wildcard/URL generator, **Grabber** spider, **Scheduler**, and **Refresh Link** for expired URLs.

- **Media Extraction (`dm-extractor`):** Runs on `127.0.0.1:17890` with `uv` and `yt-dlp` plus priority-ordered site plugins (`plugins/youtube.py`, `plugins/generic.py`).



## Prerequisites



- **Rust** (`rustc`, `cargo`)

- **Node.js & npm**

- **`uv`** (Python environment & PyInstaller sidecar packaging)

- **`ffmpeg`** in `PATH` (for DASH/HLS muxing)

- **Linux only:** WebKitGTK & Tauri build dependencies (`libwebkit2gtk-4.1-dev`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `build-essential`)



## Building & Running (Linux)



### 1. Build Sidecars (`dm-core`, `dm-bridge`, `dm-extractor`)

cd ~/Desktop/download-manager/dm-core && cargo build --release

~/Desktop/download-manager/build-sidecars.sh



### 2. Run in Development Mode

cd ~/Desktop/download-manager/dm-desktop

npm run tauri dev



### 3. Build & Install `.deb` Package

cd ~/Desktop/download-manager/dm-desktop

npm run tauri build -- --bundles deb

sudo apt install -y ./src-tauri/target/release/bundle/deb/dm-desktop_*.deb



## Cross-Platform CI/CD



The workflow in `.github/workflows/release.yml` builds sidecars and Tauri bundles on both `ubuntu-22.04` (`.deb`) and `windows-latest` (`.exe` / `.msi`) on `v*` tags or manual `workflow_dispatch`.