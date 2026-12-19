# Download Manager

A fast, cross-platform desktop download manager built with **Tauri v2**, **React + TypeScript**, **Rust**, and a bundled **yt-dlp / FastAPI** media extractor, complete with a Chromium browser extension.

## Key Features

- **Multi-Connection Accelerated Engine (`dm-core`)**: Parallel HTTP/HTTPS range chunking (1–32 streams per file), automatic resume, SQLite state persistence, and background daemon architecture.
- **Media & Video Extraction (`dm-extractor`)**: Built-in `yt-dlp` microservice supporting adaptive video+audio pairing and automatic `ffmpeg` muxing (MP4/MKV/MP3).
- **Browser Integration (`dm-extension` + `dm-bridge`)**: Native Messaging bridge for Chrome, Chromium, Brave, Edge, and Vivaldi that intercepts downloads and detects streaming media.
- **Queue, Scheduler & Batch Tools**:
  - Multi-URL batch imports with range expansion (e.g., `file_[001..050].zip`)
  - Site Grabber for crawling and filtering links by file type
  - Scheduled download queues with optional post-completion sleep/shutdown
  - Refresh Expired URL support without losing downloaded progress
- **Bandwidth & Proxy Controls**: Global and per-task speed limiters, HTTP/HTTPS and SOCKS5 proxy support (including media extraction), and custom request headers/cookies.
- **Modern Desktop UI**:
  - Light and Dark themes with Lucide icon system
  - Sortable downloads table, hover quick actions, and right-click context menu
  - Collapsible Inspector panel with live SVG speed sparkline, per-stream progress bars, and per-task bandwidth control
  - Drag-and-drop URL support, global keyboard shortcuts, Web Audio notification chimes, and URL export
  - Built-in GitHub Release update checker and "Buy Developer a Coffee" support modal

## Project Architecture

```text
Download-Manager/
├── dm-core/               # Rust download engine daemon (dm-core) & native messaging bridge (dm-bridge)
├── dm-extractor/          # Python FastAPI + yt-dlp media resolver microservice (dm-extractor)
├── dm-desktop/            # Tauri v2 + React 19 + Vite + TypeScript desktop UI
├── dm-extension/          # Manifest V3 browser extension (Chrome / Edge / Brave / Vivaldi)
├── build-sidecars.sh      # Build & stage Rust + Python sidecars (Linux / macOS)
├── install-linux.sh       # Full setup & release build script (Linux / macOS)
├── run-dev.sh             # Development mode launcher (Linux / macOS)
├── build-windows.bat      # Full Windows sidecar + MSI/NSIS release builder
├── install-windows.bat    # Guided Windows setup & build script
├── run-dev-windows.bat    # Development mode launcher (Windows)
├── LICENSE                # MIT License
└── README.md              # Documentation
```

## Prerequisites

Install the following before building from source:

- **Rust** (`rustup`, `rustc`, `cargo` 1.80+): https://rustup.rs/
- **Node.js** (v18+ / v20 LTS) and **npm**: https://nodejs.org/
- **uv** (Python package & environment manager, Python 3.11+): https://docs.astral.sh/uv/
- **FFmpeg** (optional, required for muxing adaptive video/audio streams): https://ffmpeg.org/
- **Platform build tools**:
  - **Windows**: Visual Studio C++ Build Tools (Desktop development with C++) and Microsoft Edge WebView2 Runtime.
  - **Linux (Ubuntu/Debian)**:
    ```bash
    sudo apt update
    sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
      libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
    ```
  - **macOS**: Xcode Command Line Tools (`xcode-select --install`).

## Quick Start

### Windows

1. **Development Mode** (runs the app immediately with hot reload):
   ```bat
   run-dev-windows.bat
   ```
2. **Full Release Build** (produces `.msi` and `.exe` NSIS installers):
   ```bat
   install-windows.bat
   ```
   Or bump the version and build directly:
   ```bat
   build-windows.bat 3.0.0
   ```
   Installers are created in `dm-desktop\src-tauri\target\release\bundle\`.

### Linux & macOS

1. Make the scripts executable:
   ```bash
   chmod +x build-sidecars.sh install-linux.sh run-dev.sh
   ```
2. **Development Mode**:
   ```bash
   ./run-dev.sh
   ```
3. **Full Release Build**:
   ```bash
   ./install-linux.sh
   ```
   Installers/bundles (`.deb`, `.rpm`, `.AppImage`, or `.dmg`) are created in `dm-desktop/src-tauri/target/release/bundle/`.

## Browser Extension Setup

1. Open your Chromium-based browser (`chrome://extensions`, `edge://extensions`, `brave://extensions`, or `vivaldi://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `dm-extension/` directory.
4. Copy the generated Extension ID.
5. Open **Download Manager → Options → Browser Integration**, paste the Extension ID if prompted, select your browser(s), and click **Install / Repair Bridge**.

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + N` | Add New URL |
| `Ctrl + B` | Batch Download |
| `Ctrl + G` | Site Grabber |
| `Ctrl + F` | Focus Search Bar |
| `Ctrl + ,` | Open Options / Settings |
| `Space` | Pause / Resume Selected Download |
| `Delete` | Remove Selected Download |
| `Escape` | Close Active Modal or Context Menu |

You can also **drag and drop** any URL directly onto the Download Manager window to open the Add Download dialog pre-filled with that link.

## Checking for Updates & Supporting Development

- **Updates**: Download Manager checks GitHub Releases automatically via the top-bar update banner or manually under **Options → About & Updates**. You can customize the GitHub repository owner/name in **About & Updates** if you maintain a fork.
- **Buy Developer a Coffee**: Click the **Buy a Coffee** button in the top bar, sidebar footer, or **Options → About & Updates** to support continued development (`https://buymeacoffee.com/rdchandrahas`).

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

## Utility & Release Scripts

| Script | Platform | Purpose |
| :--- | :--- | :--- |
| `install-linux.sh` | Linux / macOS | Check deps (`--check`), build bundles + `SHA256SUMS.txt` (`--build-only`), and install (`--skip-build` supported) |
| `uninstall-linux.sh` | Linux / macOS | Remove app, autostart, and browser bridge configs (`--check` dry-run; preserves downloads & history) |
| `install-windows.bat` / `build-windows.bat` | Windows | Check prerequisites, build sidecars + MSI/NSIS installers, and generate `SHA256SUMS.txt` |
| `uninstall-windows.bat` | Windows | Clean up autostart & browser bridge registry keys and launch Windows Apps & Features (preserves downloads & history) |
| `run-dev.sh` / `run-dev-windows.bat` | All | Run Download Manager in development mode without installing |
| `release.sh` / `release.bat` | All | Bump all version files across the repo, commit, tag (`vX.Y.Z`), and push to GitHub |
| `scripts/verify.sh` | Linux / macOS | Run local smoke tests (shell syntax, JSON manifests, Python syntax, TypeScript, Rust `cargo check`) |
