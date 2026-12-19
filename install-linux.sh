#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"

echo "========================================================"
echo "  Download Manager - Linux / macOS Setup & Build"
echo "========================================================"

MISSING=0
for cmd in rustc cargo node npm uv; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "  [MISSING] $cmd"
    MISSING=1
  fi
done

if [ "$MISSING" -eq 1 ]; then
  echo ""
  echo "Install the missing tools above and re-run ./install-linux.sh."
  echo "  Rust:    https://rustup.rs/"
  echo "  Node.js: https://nodejs.org/"
  echo "  uv:      https://docs.astral.sh/uv/"
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "  [NOTE] ffmpeg not found. Adaptive video+audio muxing requires ffmpeg."
fi

echo "==> Step 1/3: Building sidecars..."
bash "$ROOT/build-sidecars.sh"

echo "==> Step 2/3: Installing frontend dependencies..."
(
  cd "$ROOT/dm-desktop"
  npm install
)

echo "==> Step 3/3: Building Download Manager release bundles..."
(
  cd "$ROOT/dm-desktop"
  npm run tauri build
)

echo ""
echo "========================================================"
echo "  Build Complete!"
echo "  Bundles: $ROOT/dm-desktop/src-tauri/target/release/bundle/"
echo "========================================================"
