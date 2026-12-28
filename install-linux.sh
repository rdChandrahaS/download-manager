#!/usr/bin/env bash
# Download Manager — Linux / macOS Setup, Build & Installer
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
CHECK_ONLY=0
NO_DEPS=0
SKIP_BUILD=0
BUILD_ONLY=0

usage() {
  cat <<'HELP'
Download Manager — Linux / macOS Installer & Builder
  ./install-linux.sh               Check tools, build sidecars & bundles, and install the app
  ./install-linux.sh --check       Check prerequisites without changing anything
  ./install-linux.sh --build-only  Build release bundles and SHA256SUMS without installing
  ./install-linux.sh --skip-build  Install already-built .deb / .rpm / AppImage bundle
  ./install-linux.sh --no-deps     Skip installing Linux system packages (WebKitGTK, etc.)
  ./install-linux.sh --help        Show this help

Run as your normal user (do not run with sudo). Sudo is requested only when installing
system packages or the .deb/.rpm bundle.
HELP
}

for arg in "$@"; do
  case "$arg" in
    --help|-h) usage; exit 0 ;;
    --check|--dry-run) CHECK_ONLY=1 ;;
    --no-deps) NO_DEPS=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    --build-only) BUILD_ONLY=1 ;;
    *) echo "[ERROR] Unknown option: $arg" >&2; usage; exit 2 ;;
  esac
done

if [ "${EUID:-$(id -u)}" -eq 0 ]; then
  echo "[ERROR] Do not run ./install-linux.sh with sudo. Run as your normal user." >&2
  exit 1
fi

echo "========================================================"
echo "  Download Manager - Linux / macOS Setup & Installer"
echo "========================================================"

MISSING=0
for cmd in rustc cargo node npm uv; do
  if command -v "$cmd" >/dev/null 2>&1; then
    echo "  [OK]      $cmd ($(command -v "$cmd"))"
  else
    echo "  [MISSING] $cmd"
    MISSING=1
  fi
done

if command -v ffmpeg >/dev/null 2>&1; then
  echo "  [OK]      ffmpeg ($(command -v ffmpeg))"
else
  echo "  [NOTE]    ffmpeg not found (optional; required for adaptive video+audio muxing)"
fi

if [ "$CHECK_ONLY" -eq 1 ]; then
  echo ""
  if [ "$MISSING" -eq 1 ]; then
    echo "Check finished: install the missing tools above before building."
    exit 1
  fi
  echo "Check passed: all required build tools are available."
  exit 0
fi

if [ "$MISSING" -eq 1 ]; then
  echo ""
  echo "Install the missing tools above and re-run ./install-linux.sh:"
  echo "  Rust:    https://rustup.rs/"
  echo "  Node.js: https://nodejs.org/"
  echo "  uv:      https://docs.astral.sh/uv/"
  exit 1
fi

# Auto-check Linux WebKitGTK / Tauri build dependencies when building
if [ "$SKIP_BUILD" -eq 0 ] && [ "$NO_DEPS" -eq 0 ] && [ "$(uname -s)" = "Linux" ]; then
  if ! pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
    echo "==> Installing missing Linux Tauri build dependencies..."
    if command -v apt-get >/dev/null 2>&1; then
      sudo apt-get update
      sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
        libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
    elif command -v dnf >/dev/null 2>&1; then
      sudo dnf install -y webkit2gtk4.1-devel openssl-devel curl wget file \
        libappindicator-gtk3-devel librsvg2-devel patchelf
    elif command -v pacman >/dev/null 2>&1; then
      sudo pacman -S --needed --noconfirm webkit2gtk-4.1 base-devel curl wget file \
        openssl appmenu-gtk-module libappindicator-gtk3 librsvg patchelf
    else
      echo "  [WARN] Unsupported package manager; ensure WebKitGTK 4.1 dev headers are installed."
    fi
  fi
fi

BUNDLE_DIR="$ROOT/dm-desktop/src-tauri/target/release/bundle"

if [ "$SKIP_BUILD" -eq 0 ]; then
  echo "==> Step 1/4: Building sidecars..."
  bash "$ROOT/build-sidecars.sh"

  echo "==> Step 2/4: Installing frontend dependencies..."
  (
    cd "$ROOT/dm-desktop"
    npm install
  )

  echo "==> Step 3/4: Building Download Manager release bundles..."
  (
    cd "$ROOT/dm-desktop"
    npm run tauri build
  )

  if [ -d "$BUNDLE_DIR" ] && command -v sha256sum >/dev/null 2>&1; then
    echo "==> Generating SHA256SUMS.txt..."
    (
      cd "$BUNDLE_DIR"
      find . -maxdepth 2 -type f \( -name "*.deb" -o -name "*.rpm" -o -name "*.AppImage" -o -name "*.dmg" -o -name "*.tar.gz" \) \
        -exec sha256sum {} + > SHA256SUMS.txt || true
    )
  fi
else
  echo "==> Skipping build (--skip-build); looking for existing bundles in $BUNDLE_DIR"
fi

if [ "$BUILD_ONLY" -eq 1 ]; then
  echo ""
  echo "========================================================"
  echo "  Build Complete! (--build-only, nothing installed)"
  echo "  Bundles directory: $BUNDLE_DIR"
  echo "========================================================"
  if [ -d "$BUNDLE_DIR" ]; then
    find "$BUNDLE_DIR" -maxdepth 2 -type f \( -name "*.deb" -o -name "*.rpm" -o -name "*.AppImage" -o -name "*.dmg" -o -name "*.tar.gz" -o -name "SHA256SUMS.txt" \) -exec ls -lh {} + || true
  fi
  exit 0
fi

echo "==> Step 4/4: Installing Download Manager..."
if [ "$(uname -s)" = "Linux" ]; then
  DEB_FILE="$(find "$BUNDLE_DIR/deb" -maxdepth 1 -name '*.deb' 2>/dev/null | head -n 1 || true)"
  RPM_FILE="$(find "$BUNDLE_DIR/rpm" -maxdepth 1 -name '*.rpm' 2>/dev/null | head -n 1 || true)"
  APPIMAGE_FILE="$(find "$BUNDLE_DIR/appimage" -maxdepth 1 -name '*.AppImage' 2>/dev/null | head -n 1 || true)"

  if [ -n "$DEB_FILE" ] && command -v apt >/dev/null 2>&1; then
    echo "  Installing .deb package: $DEB_FILE"
    sudo apt install -y "$DEB_FILE"
  elif [ -n "$RPM_FILE" ] && command -v dnf >/dev/null 2>&1; then
    echo "  Installing .rpm package: $RPM_FILE"
    sudo dnf install -y "$RPM_FILE"
  elif [ -n "$APPIMAGE_FILE" ]; then
    mkdir -p "$HOME/.local/bin"
    cp "$APPIMAGE_FILE" "$HOME/.local/bin/download-manager.AppImage"
    chmod +x "$HOME/.local/bin/download-manager.AppImage"
    echo "  Installed portable AppImage to $HOME/.local/bin/download-manager.AppImage"
  else
    echo "[WARN] No installable bundle found in $BUNDLE_DIR."
  fi
elif [ "$(uname -s)" = "Darwin" ]; then
  echo "  Open the .dmg in $BUNDLE_DIR/dmg/ and drag Download Manager into Applications."
fi

echo ""
echo "========================================================"
echo "  Download Manager is ready!"
echo "  Bundles & checksums: $BUNDLE_DIR"
echo "========================================================"
