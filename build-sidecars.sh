#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"

for cmd in rustc cargo uv; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "[ERROR] Required tool '$cmd' not found in PATH." >&2
    exit 1
  fi
done

TRIPLE="$(rustc -vV | awk '/host:/ {print $2}')"
BIN_DIR="$ROOT/dm-desktop/src-tauri/binaries"

echo "==> Target triple: $TRIPLE"
mkdir -p "$BIN_DIR"

echo "==> 1/3 Building dm-core & dm-bridge (Rust release)..."
(
  cd "$ROOT/dm-core"
  cargo build --release
)
cp "$ROOT/dm-core/target/release/dm-core" "$BIN_DIR/dm-core-$TRIPLE"
cp "$ROOT/dm-core/target/release/dm-bridge" "$BIN_DIR/dm-bridge-$TRIPLE"

echo "==> 2/3 Building standalone dm-extractor microservice (PyInstaller + yt-dlp)..."
(
  cd "$ROOT/dm-extractor"
  uv sync
  uv run pyinstaller \
    --onefile \
    --clean \
    --noconfirm \
    --name dm-extractor \
    --paths . \
    --hidden-import=plugins.youtube \
    --hidden-import=plugins.generic \
    --collect-all yt_dlp \
    server.py
)
cp "$ROOT/dm-extractor/dist/dm-extractor" "$BIN_DIR/dm-extractor-$TRIPLE"

chmod +x "$BIN_DIR/dm-core-$TRIPLE" "$BIN_DIR/dm-bridge-$TRIPLE" "$BIN_DIR/dm-extractor-$TRIPLE"

echo "==> 3/3 Sidecars staged in $BIN_DIR:"
ls -lh "$BIN_DIR"
