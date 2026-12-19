<h1 align="center">Download Manager</h1>

<p align="center">
  A fast, cross-platform desktop download manager built with <strong>Tauri v2</strong>, <strong>React + TypeScript</strong>, <strong>Rust</strong>, and a bundled <strong>yt-dlp / FastAPI</strong> media extractor, complete with a Chromium browser extension.
</p>

<p align="center">
  <a href="#key-features"><strong>Features</strong></a> ·
  <a href="#quick-start"><strong>Install & Build</strong></a> ·
  <a href="#browser-extension-setup"><strong>Browser Extension</strong></a> ·
  <a href="#keyboard-shortcuts"><strong>Shortcuts</strong></a> ·
  <a href="#troubleshooting"><strong>Troubleshooting</strong></a> ·
  <a href="https://buymeacoffee.com/rdchandrahas"><strong>☕ Buy Developer a Coffee</strong></a>
</p>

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
  - Single-instance tray behavior (reopening focuses the existing window instead of spawning duplicates)
  - Sortable downloads table, hover quick actions, and right-click context menu
  - Collapsible Inspector panel with live SVG speed sparkline, per-stream progress bars, and per-task bandwidth control
  - Drag-and-drop URL support, global keyboard shortcuts, Web Audio notification chimes, and URL export
  - Built-in GitHub Releases update checker and developer support modal

## Project Architecture

```text
Download-Manager/
├── dm-core/               # Rust download engine daemon (dm-core) & native messaging bridge (dm-bridge)
├── dm-extractor/          # Python FastAPI + yt-dlp media resolver microservice (dm-extractor)
├── dm-desktop/            # Tauri v2 + React 19 + Vite + TypeScript desktop UI
├── dm-extension/          # Manifest V3 browser extension (Chrome / Edge / Brave / Vivaldi)
├── scripts/
│   └── verify.sh          # Local smoke-test script (shell, JSON, Python, TypeScript, Rust)
├── build-sidecars.sh      # Build & stage Rust + Python sidecars (Linux / macOS)
├── install-linux.sh       # Prerequisite check, release builder, checksums & installer (Linux / macOS)
├── uninstall-linux.sh     # Clean uninstaller preserving downloads & history (Linux / macOS)
├── run-dev.sh             # Development mode launcher (Linux / macOS)
├── build-windows.bat      # Windows sidecar + MSI/NSIS release builder & checksums
├── install-windows.bat    # Guided Windows setup & build script
├── uninstall-windows.bat  # Clean Windows uninstaller preserving downloads & history
├── run-dev-windows.bat    # Development mode launcher (Windows)
├── release.sh             # Version bump + GitHub release tag push (Linux / macOS)
├── release.bat            # Version bump + GitHub release tag push (Windows)
├── LICENSE                # MIT License
└── README.md              # Documentation
```

## Prerequisites

Install the following before building from source:

- **Rust** (`rustup`, `rustc`, `cargo` 1.80+): https://rustup.rs/
- **Node.js** (v18+ / v20 LTS or newer) and **npm**: https://nodejs.org/
- **uv** (Python package & environment manager, Python 3.11+): https://docs.astral.sh/uv/
- **FFmpeg** (optional, installed separately; required for muxing adaptive video+audio streams): https://ffmpeg.org/
- **Platform build tools**:
  - **Windows**: Visual Studio C++ Build Tools (*Desktop development with C++*) and Microsoft Edge WebView2 Runtime.
  - **Linux (Ubuntu/Debian)**: `install-linux.sh` installs these automatically if missing, or run:
    ```bash
    sudo apt update
    sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
      libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
    ```
  - **macOS**: Xcode Command Line Tools (`xcode-select --install`).

## Quick Start

### Linux & macOS

1. Make the scripts executable:
   ```bash
   chmod +x build-sidecars.sh install-linux.sh uninstall-linux.sh run-dev.sh release.sh scripts/verify.sh
   ```
2. **Check prerequisites without making changes**:
   ```bash
   ./install-linux.sh --check
   ```
3. **Build and install** (auto-builds sidecars, creates `.deb`/`.rpm`/`.AppImage`/`.dmg` + `SHA256SUMS.txt`, and installs the app):
   ```bash
   ./install-linux.sh
   ```
   - To only build packages without installing: `./install-linux.sh --build-only`
   - To run in development mode without installing: `./run-dev.sh`
   - To uninstall cleanly (keeps your downloads and history): `./uninstall-linux.sh`

### Windows

1. **Development Mode** (runs the app immediately with hot reload, no install):
   ```bat
   run-dev-windows.bat
   ```
2. **Full Release Build** (produces `.msi` and `.exe` NSIS installers + `SHA256SUMS.txt`):
   ```bat
   install-windows.bat
   ```
   Or bump the version and build directly:
   ```bat
   build-windows.bat 3.1.0
   ```
   Installers are created in `dm-desktop\src-tauri\target\release\bundle\`.
3. **Uninstall cleanly** (preserves downloads and history):
   ```bat
   uninstall-windows.bat
   ```

## Browser Extension Setup

1. Open your Chromium-based browser (`chrome://extensions`, `edge://extensions`, `brave://extensions`, or `vivaldi://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `dm-extension/` directory.
4. Copy the generated 32-character Extension ID.
5. Open **Download Manager → Options → General**, paste the Extension ID, select your browser(s), and click **Link Bridge**.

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

## Updates & Supporting Development

- **Updates**: Download Manager checks GitHub Releases (`github.com/rdchandrahas/download-manager`) via the top-bar update banner or under **Options → About & Updates**. If you maintain a fork, update `DEFAULT_SETTINGS` in `dm-desktop/src/components/settingsStore.ts` before building.
- **Buy Developer a Coffee**: If you find Download Manager useful, you can support ongoing development at [buymeacoffee.com/rdchandrahas](https://buymeacoffee.com/rdchandrahas) or from the **Buy a Coffee** button inside the app.

## Troubleshooting

- **App stays in the system tray when closed**: Closing the main window hides Download Manager to the system tray so active transfers continue. Click the tray icon (or reopen the app) to bring the window back, or right-click the tray icon → **Quit** to exit completely.
- **Adaptive video/audio streams won't mux**: Ensure `ffmpeg` is installed and available in your system `PATH` (`ffmpeg -version`).
- **Linux AppImage won't start (missing FUSE)**: Run it with `./Download\ Manager_*.AppImage --appimage-extract-and-run`, or install the `.deb`/`.rpm` package instead.
- **Browser extension not connecting**: Re-open **Options → General**, verify the 32-character Extension ID, and click **Link Bridge** again, then restart your browser.

## Legal Notice & Responsible Use

Download Manager is a general-purpose file and media download utility intended solely for lawful personal use—such as downloading open-source software, public-domain files, your own content, or media you have permission to save.

- This project does **not** endorse, encourage, or facilitate copyright infringement, piracy, or the circumvention of DRM, paywalls, or access controls.
- Users are solely responsible for ensuring that their use of Download Manager complies with applicable local copyright laws and the Terms of Service of any website they access.

## Third-Party Software & Trademarks

- Download Manager integrates open-source libraries including **Tauri** (MIT / Apache-2.0), **React** (MIT), **Lucide** (ISC), **FastAPI** (MIT), and **yt-dlp** (The Unlicense). Each component remains subject to its respective license.
- **FFmpeg** is not bundled in this repository or its installers; if you install it separately on your system, it is governed by its own LGPL/GPL license.
- Chrome, Edge, Brave, Vivaldi, Windows, macOS, and Linux are trademarks of their respective owners; this project is not affiliated with or endorsed by them.

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.
