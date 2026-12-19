&lt;div align=&quot;center&quot;&gt;
  &lt;img src=&quot;dm-desktop/src-tauri/icons/128x128.png&quot; alt=&quot;Download Manager Logo&quot; width=&quot;88&quot; height=&quot;88&quot; /&gt;
  &lt;h1&gt;Download Manager&lt;/h1&gt;
  &lt;p&gt;
    A fast, cross-platform desktop download manager built with &lt;strong&gt;Rust&lt;/strong&gt;, &lt;strong&gt;Tauri v2&lt;/strong&gt;, &lt;strong&gt;React + TypeScript&lt;/strong&gt;, and a bundled &lt;strong&gt;yt-dlp / FastAPI&lt;/strong&gt; media extractor—complete with a Manifest V3 Chromium browser extension.
  &lt;/p&gt;

  &lt;p&gt;
    &lt;a href=&quot;https://github.com/rdChandrahaS/download-manager/releases/latest&quot;&gt;
      &lt;img src=&quot;https://img.shields.io/github/v/release/rdChandrahaS/download-manager?style=flat-square&amp;color=2563eb&amp;label=Release&quot; alt=&quot;Latest Release&quot; /&gt;
    &lt;/a&gt;
    &lt;a href=&quot;https://github.com/rdChandrahaS/download-manager/blob/main/LICENSE&quot;&gt;
      &lt;img src=&quot;https://img.shields.io/github/license/rdChandrahaS/download-manager?style=flat-square&amp;color=10b981&quot; alt=&quot;MIT License&quot; /&gt;
    &lt;/a&gt;
    &lt;img src=&quot;https://img.shields.io/badge/Platform-Linux%20%7C%20Windows%20%7C%20macOS-475569?style=flat-square&quot; alt=&quot;Platforms&quot; /&gt;
    &lt;img src=&quot;https://img.shields.io/badge/Stack-Rust%20%7C%20Tauri%20v2%20%7C%20React-f97316?style=flat-square&quot; alt=&quot;Tech Stack&quot; /&gt;
    &lt;a href=&quot;https://buymeacoffee.com/rdchandrahas&quot;&gt;
      &lt;img src=&quot;https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support-ffdd00?style=flat-square&amp;logo=buy-me-a-coffee&amp;logoColor=black&quot; alt=&quot;Buy Me a Coffee&quot; /&gt;
    &lt;/a&gt;
  &lt;/p&gt;

  &lt;p&gt;
    &lt;a href=&quot;https://github.com/rdChandrahaS/download-manager/releases/latest&quot;&gt;&lt;strong&gt;⬇ Download Installer&lt;/strong&gt;&lt;/a&gt; ·
    &lt;a href=&quot;https://rdchandrahas.github.io/download-manager/&quot;&gt;&lt;strong&gt;🌐 Website&lt;/strong&gt;&lt;/a&gt; ·
    &lt;a href=&quot;#key-features&quot;&gt;&lt;strong&gt;Features&lt;/strong&gt;&lt;/a&gt; ·
    &lt;a href=&quot;#browser-extension-setup&quot;&gt;&lt;strong&gt;Browser Extension&lt;/strong&gt;&lt;/a&gt; ·
    &lt;a href=&quot;#build-from-source&quot;&gt;&lt;strong&gt;Build from Source&lt;/strong&gt;&lt;/a&gt; ·
    &lt;a href=&quot;#keyboard-shortcuts&quot;&gt;&lt;strong&gt;Shortcuts&lt;/strong&gt;&lt;/a&gt;
  &lt;/p&gt;
&lt;/div&gt;

&lt;!-- Optional: uncomment and point to your screenshot filename inside docs/images/
&lt;p align=&quot;center&quot;&gt;
  &lt;img src=&quot;docs/images/screenshot.png&quot; alt=&quot;Download Manager Screenshot&quot; width=&quot;880&quot; /&gt;
&lt;/p&gt;
--&gt;

---

## Download Pre-Built Installers

Ready-to-run installers and standalone binaries (with SHA-256 checksums) are published on the [**Releases page**](https://github.com/rdChandrahaS/download-manager/releases/latest):

| Platform | Package | Notes |
| :--- | :--- | :--- |
| **Ubuntu / Debian / Mint / Pop!\_OS** | `Download Manager_*_amd64.deb` | Install via `sudo apt install ./Download\ Manager_*_amd64.deb` |
| **Windows (x64)** | `Download Manager_*_x64_en-US.msi` | Standard Windows installer |
| **Linux / Windows Standalone** | `dm-core-*`, `dm-desktop-*` | Portable binaries with SHA-256 verification |

> **Tip:** Install [`ffmpeg`](https://ffmpeg.org/) separately to enable automatic video + audio muxing for 1080p/4K adaptive streams.

---

## Key Features

- **Multi-Connection Accelerated Engine (`dm-core`)**: Parallel HTTP/HTTPS range chunking (1–32 streams per file), automatic pause/resume, SQLite persistence, and a resilient background daemon.
- **Automatic Categorized Folders & Playlist Subfolders**: Choose a default base directory once (paste a path or use the native **Browse...** picker). Downloads are automatically sorted by detected file type into `<folder>/downloads/<videos|audio|compressed|documents|programs|images|files>/`, and playlists are organized under `<folder>/downloads/playlist/<playlist_name>/`.
- **Background Playlist Packages & Smart Quality Ceiling**: Queue entire playlists in the background without blocking the UI, expand/collapse playlist groups JDownloader-style, and set a resolution ceiling (e.g. `1080p`) with automatic fallback to the highest available quality.
- **Media & Video Extraction (`dm-extractor`)**: Built-in `yt-dlp` / FastAPI microservice supporting adaptive DASH/HLS capture, parallel fragment downloads, and automatic `ffmpeg` muxing (MP4/MKV/M4A).
- **Browser Integration (`dm-extension` + `dm-bridge`)**: Manifest V3 extension for Chrome, Chromium, Brave, Edge, and Vivaldi with a pluggable `PAGE_EXTRACTORS` registry, native messaging bridge, floating video download button, and SPA media caching.
- **Clean Interface / DI Architecture**: Decoupled media extraction across all layers—Python `MediaExtractor` ABC, Rust `MediaProvider` trait, TypeScript `IMediaService`, and pluggable browser `MEDIA_RESOLVERS` / `PAGE_EXTRACTORS`.
- **Queue, Scheduler & Batch Tools**:
  - Multi-URL batch imports with wildcard range expansion (e.g. `file_[001..050].zip`)
  - Site Grabber for crawling and filtering links by file type
  - Scheduled download queues with optional post-completion sleep/shutdown
  - Refresh Expired URL support without losing partial progress
- **Bandwidth, Proxy & Modern UI**:
  - Global and per-task speed limiters, HTTP/HTTPS and SOCKS5 proxy support
  - High-contrast Light and Dark themes, single-instance system tray, sortable table, and drag-and-drop URLs
  - Live Inspector panel with SVG speed sparkline, per-stream progress bars, keyboard shortcuts, and built-in GitHub Releases update checker

---

## Browser Extension Setup

1. Open your Chromium-based browser (`chrome://extensions`, `edge://extensions`, `brave://extensions`, or `vivaldi://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `dm-extension/` directory.
4. Copy the generated 32-character Extension ID.
5. Open **Download Manager → Options → General**, paste the Extension ID, select your browser(s), and click **Link Bridge**.

---

## Project Architecture

```text
download-manager/
├── dm-core/               # Rust download engine daemon (dm-core) & native messaging bridge (dm-bridge)
├── dm-extractor/          # Python FastAPI + yt-dlp media resolver microservice (MediaExtractor interface)
├── dm-desktop/            # Tauri v2 + React + Vite + TypeScript desktop UI (MediaProvider & IMediaService)
├── dm-extension/          # Manifest V3 browser extension (pluggable PAGE_EXTRACTORS & MEDIA_RESOLVERS)
├── docs/                  # GitHub Pages landing page (index.html + images/)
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
├── release.sh / .bat      # Version bump + GitHub release tag push
├── LICENSE                # MIT License
└── README.md              # Documentation
```

---

## Build from Source

&lt;details&gt;
&lt;summary&gt;&lt;strong&gt;Prerequisites (Rust, Node.js, uv, FFmpeg, OS build tools)&lt;/strong&gt;&lt;/summary&gt;

- **Rust** (`rustup`, `rustc`, `cargo` 1.80+): https://rustup.rs/
- **Node.js** (v18+ / v20 LTS or newer) and **npm**: https://nodejs.org/
- **uv** (Python package & environment manager, Python 3.11+): https://docs.astral.sh/uv/
- **FFmpeg** (optional; required for muxing adaptive video+audio streams): https://ffmpeg.org/
- **Platform build tools**:
  - **Linux (Ubuntu/Debian)**: `install-linux.sh` installs these automatically if missing, or run:
    ```bash
    sudo apt update
    sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
      libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
    ```
  - **Windows**: Visual Studio C++ Build Tools (*Desktop development with C++*) and Microsoft Edge WebView2 Runtime.
  - **macOS**: Xcode Command Line Tools (`xcode-select --install`).

&lt;/details&gt;

### Linux & macOS

```bash
chmod +x build-sidecars.sh install-linux.sh uninstall-linux.sh run-dev.sh release.sh scripts/verify.sh
./install-linux.sh --check   # Verify prerequisites without making changes
./install-linux.sh           # Build sidecars, create packages + SHA256SUMS.txt, and install
```

- Build packages without installing: `./install-linux.sh --build-only`
- Skip Linux apt/dnf/pacman dependency check: `./install-linux.sh --no-deps`
- Run in development mode: `./run-dev.sh`
- Uninstall cleanly (preserves downloads & history): `./uninstall-linux.sh`

### Windows

```bat
run-dev-windows.bat          :: Development mode with hot reload
install-windows.bat          :: Full release build (.msi and .exe NSIS installers + SHA256SUMS.txt)
uninstall-windows.bat        :: Clean uninstall preserving downloads & history
```

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + N` | Add New URL / Playlist |
| `Ctrl + B` | Batch Download |
| `Ctrl + G` | Site Grabber |
| `Ctrl + F` | Focus Search Bar |
| `Ctrl + ,` | Open Options / Settings |
| `Space` | Pause / Resume Selected Download |
| `Delete` | Remove Selected Download |
| `Escape` | Close Active Modal or Context Menu |

You can also **drag and drop** any URL directly onto the Download Manager window to open the Add Download dialog pre-filled with that link.

---

## Utility & Release Scripts

| Script | Platform | Purpose |
| :--- | :--- | :--- |
| `install-linux.sh` | Linux / macOS | Check deps (`--check`), build bundles + `SHA256SUMS.txt` (`--build-only`), and install (`--skip-build` / `--no-deps`) |
| `uninstall-linux.sh` | Linux / macOS | Remove app, autostart, and browser bridge configs (`--check` dry-run; preserves downloads & history) |
| `install-windows.bat` / `build-windows.bat` | Windows | Check prerequisites, build sidecars + MSI/NSIS installers, and generate `SHA256SUMS.txt` |
| `uninstall-windows.bat` | Windows | Clean up autostart & browser bridge registry keys and launch Apps & Features (preserves downloads & history) |
| `run-dev.sh` / `run-dev-windows.bat` | All | Run Download Manager in development mode without installing |
| `release.sh` / `release.bat` | All | Bump all version files across the repo, commit, tag (`vX.Y.Z`), and push to GitHub |
| `scripts/verify.sh` | Linux / macOS | Run local smoke tests (shell syntax, JSON manifests, Python syntax, TypeScript, Rust `cargo check`) |

---

## Troubleshooting

- **App stays in the system tray when closed**: Closing the main window hides Download Manager to the system tray so active transfers continue. Click the tray icon (or reopen the app) to bring the window back, or right-click the tray icon → **Quit**.
- **Adaptive video/audio streams won't mux**: Ensure `ffmpeg` is installed and available in your system `PATH` (`ffmpeg -version`).
- **Linux AppImage won't start (missing FUSE)**: Run `./Download\ Manager_*.AppImage --appimage-extract-and-run`, or install the `.deb` package instead.
- **Browser extension not connecting**: Re-open **Options → General**, verify the 32-character Extension ID, click **Link Bridge**, reload the extension in `chrome://extensions`, and refresh your browser tab.

---

## Updates & Supporting Development

- **Automatic Update Check**: Download Manager checks GitHub Releases via the top-bar banner or **Options → About & Updates**.
- **Support Development**: If you find Download Manager helpful, you can support ongoing development at [**buymeacoffee.com/rdchandrahas**](https://buymeacoffee.com/rdchandrahas) or via the **Buy a Coffee** button inside the app.

---

## Legal Notice & Responsible Use

Download Manager is a general-purpose file and media download utility intended solely for lawful personal use—such as downloading open-source software, public-domain files, your own content, or media you have permission to save.

- This project does **not** endorse, encourage, or facilitate copyright infringement, piracy, or the circumvention of DRM, paywalls, or access controls.
- Users are solely responsible for ensuring that their use of Download Manager complies with applicable local copyright laws and the Terms of Service of any website they access.

## Third-Party Software & Trademarks

- Integrates open-source libraries including **Tauri** (MIT / Apache-2.0), **React** (MIT), **Lucide** (ISC), **FastAPI** (MIT), and **yt-dlp** (The Unlicense). Each component remains subject to its respective license.
- **FFmpeg** is not bundled in this repository or its installers; if installed separately on your system, it is governed by its own LGPL/GPL license.
- Chrome, Edge, Brave, Vivaldi, Windows, macOS, and Linux are trademarks of their respective owners; this project is not affiliated with or endorsed by them.

## License

Licensed under the **MIT License** — see the [LICENSE](https://www.google.com/search?q=LICENSE) file for details.
