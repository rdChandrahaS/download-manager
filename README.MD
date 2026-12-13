# DM-Core / DM-Desktop (Download Manager)



- **Version:** `0.0.4`

- **Author:** rdchandrahas

- **License / Copyright:** Copyright (c) 2026 rdchandrahas. All rights reserved.



---



## Disclaimer



This software ("DM-Core" / "DM-Desktop") is provided **"AS IS"**, without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose, and non-infringement.



- Users are solely responsible for ensuring that their use of this download manager, site grabber, and media extractor complies with applicable local laws, copyright regulations, and the Terms of Service of any website or platform accessed.

- The author assumes no liability for misuse, data loss, bandwidth consumption, IP blocks, or copyright infringement resulting from the use of this software.



---



## Overview & Key Features



**DM-Desktop** is a cross-platform, multi-threaded desktop download manager powered by a high-performance Rust background daemon (**`dm-core`**), a Tauri v2 + React/TypeScript interface, a media/stream extractor (**`dm-extractor`**), and a Chromium/Vivaldi browser extension bridge.



- **Multi-Connection Segmented Downloads:** Splits files into parallel byte-range streams (`HTTP Range`) for maximum throughput, with pause/resume support and URL refresh for expired links.

- **Queue & Scheduler Management:** Configure concurrent download limits, scheduled start/stop windows, and post-queue power actions.

- **Batch Downloads & Site Grabber:** Expand numeric/wildcard URL patterns or crawl pages with depth, same-domain, and file-extension filters.

- **Proxy & Bandwidth Control:** Supports global and per-task speed limits (`KB/s`) as well as `HTTP` and `SOCKS5` proxies (including authentication).

- **Browser Integration:** Captures downloads and media links directly from Chromium-based browsers (Chrome, Brave, Edge, Vivaldi) via Native Messaging.

- **In-App Update Checker:** Automatically checks GitHub Releases for new major, minor, or patch versions (`vX.Y.Z`) and lets you download updates directly from the status bar.



---



## How It Works



1. **Desktop UI (`dm-desktop`):**

   - Built with Tauri v2 (Rust backend) and React + TypeScript (Vite frontend).

   - On startup, it checks whether `dm-core` and `dm-extractor` are running; if not, it automatically launches them as background sidecar processes and creates a system tray icon.

   - Communicates with `dm-core` over local IPC (Unix Domain Sockets on Linux/macOS; Named Pipes on Windows) using newline-delimited JSON-RPC, and subscribes to live progress events (`dm-progress`).



2. **Core Engine Daemon (`dm-core`):**

   - Manages task persistence, SQLite state (`*.db` with WAL journaling), segmented HTTP workers, retry/backoff logic, bandwidth throttling, and queue scheduling.



3. **Media & Page Extractor (`dm-extractor`):**

   - Runs locally on `127.0.0.1:17890` to resolve stream manifests and extract downloadable media/file links from web pages.



4. **Browser Extension & Native Messaging Bridge:**

   - The browser extension intercepts download events and sends metadata to the native messaging host, which forwards the task to `dm-core` and opens the confirmation dialog in `dm-desktop`.



---



## Project Structure



```text

download-manager/

├── .github/

│   └── workflows/

│       └── release.yml          # GitHub Actions CI/CD workflow for building & publishing releases

├── dm-core/                     # Rust download engine & IPC daemon

│   ├── Cargo.toml

│   └── src/

│       ├── main.rs              # CLI & daemon entry point

│       ├── manager.rs           # Task lifecycle, queues, and proxy configuration

│       ├── engine.rs            # Multi-segment HTTP download workers & throttling

│       ├── models.rs            # Task & segment data structures

│       └── os/                  # Platform-specific IPC (Unix sockets / Windows pipes)

├── dm-desktop/                  # Tauri v2 + React desktop application

│   ├── package.json

│   ├── src/                     # React + TypeScript UI

│   │   ├── App.tsx              # Main workspace, status bar, and modal orchestration

│   │   └── components/

│   │       ├── Toolbar.tsx      # Action bar & global speed limit controls

│   │       ├── Sidebar.tsx      # Status & file-category filters

│   │       ├── DownloadsTable.tsx

│   │       ├── InspectorPanel.tsx

│   │       ├── SettingsModal.tsx

│   │       ├── UpdateBanner.tsx # GitHub Releases version checker & update button

│   │       └── settingsStore.ts # Persistent local settings & proxy/category helpers

│   └── src-tauri/               # Tauri Rust host & packaging config

│       ├── Cargo.toml

│       ├── tauri.conf.json      # Bundle identifiers, window config, and externalBin sidecars

│       ├── binaries/            # Platform-suffixed sidecar binaries (dm-core, dm-extractor)

│       └── src/

│           ├── lib.rs           # Tauri commands, tray icon, sidecar lifecycle, IPC bridge

│           ├── updater.rs       # GitHub API release checker (check_for_update)

│           └── os_platform/     # Autostart, browser native messaging host, file opener

├── dm-extractor/                # Media & stream extraction service

└── dm-extension/                # Chromium / Vivaldi browser extension

    └── manifest.json

```



---



## Local Build & Installation (Ubuntu / Debian)



1. **Build `dm-core`:**

   ```bash

   cd dm-core

   cargo build --release

   ```



2. **Build `dm-desktop` `.deb` installer:**

   ```bash

   cd ../dm-desktop

   npm ci

   npm run tauri build -- --bundles deb

   ```



3. **Install the `.deb` package:**

   ```bash

   sudo dpkg -i src-tauri/target/release/bundle/deb/dm-desktop_0.0.4_amd64.deb

   sudo apt-get install -f -y

   ```



---



## Connecting the Extension in any browser



1. Open `browser://extensions` in the browser and enable **Developer mode**.

2. Click **Load unpacked** and select the `dm-extension/` directory.

3. Copy the generated 32-character **Extension ID**.

4. Open **DM-Desktop -> Settings**, paste the Extension ID, and link the browser bridge (on Linux, ensure the native messaging manifest is present in `~/.config/browser/NativeMessagingHosts/`).



---



## Copyright



Copyright (c) 2026 **rdchandrahas**.  

All rights reserved. Unauthorized redistribution or commercial resale without permission of the author is prohibited.
