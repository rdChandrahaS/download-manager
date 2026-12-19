#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"

for cmd in rustc cargo node npm uv; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "[ERROR] Required tool '$cmd' not found in PATH." >&2
    exit 1
  fi
done

TRIPLE="$(rustc -vV | awk '/host:/ {print $2}')"
BIN_DIR="$ROOT/dm-desktop/src-tauri/binaries"

if [ ! -f "$BIN_DIR/dm-core-$TRIPLE" ] || [ ! -f "$BIN_DIR/dm-bridge-$TRIPLE" ] || [ ! -f "$BIN_DIR/dm-extractor-$TRIPLE" ]; then
  echo "==> Sidecars missing for $TRIPLE; building them first..."
  bash "$ROOT/build-sidecars.sh"
fi

cd "$ROOT/dm-desktop"
if [ ! -d "node_modules" ]; then
  echo "==> Installing frontend dependencies..."
  npm install
fi

echo "==> Starting Download Manager in development mode..."
npm run tauri dev
