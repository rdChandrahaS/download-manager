#!/usr/bin/env bash
# Download Manager — Local Verification & Smoke Test Script
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> 1/5 Checking shell script syntax..."
for s in build-sidecars.sh install-linux.sh run-dev.sh release.sh uninstall-linux.sh scripts/verify.sh; do
  if [ -f "$s" ]; then
    bash -n "$s"
    echo "  [OK] $s"
  fi
done

echo "==> 2/5 Validating JSON manifests..."
python3 - << 'EOF'
import json, pathlib, sys
files = [
    "dm-desktop/package.json",
    "dm-desktop/src-tauri/tauri.conf.json",
    "dm-desktop/src-tauri/capabilities/default.json",
    "dm-extension/manifest.json",
]
for f in files:
    json.loads(pathlib.Path(f).read_text(encoding="utf-8"))
    print(f"  [OK] {f}")
EOF

echo "==> 3/5 Checking Python extractor syntax..."
python3 -m py_compile dm-extractor/server.py dm-extractor/plugins/*.py
echo "  [OK] dm-extractor/*.py"

echo "==> 4/5 Checking TypeScript (tsc --noEmit)..."
if [ -d "dm-desktop/node_modules" ]; then
  (cd dm-desktop && npx tsc --noEmit)
  echo "  [OK] TypeScript check passed"
else
  echo "  [SKIP] dm-desktop/node_modules not installed yet"
fi

echo "==> 5/5 Checking Rust crates (cargo check)..."
if command -v cargo >/dev/null 2>&1; then
  (cd dm-core && cargo check --quiet)
  echo "  [OK] dm-core"
  (cd dm-desktop/src-tauri && cargo check --quiet)
  echo "  [OK] dm-desktop/src-tauri"
else
  echo "  [SKIP] cargo not installed"
fi

echo ""
echo "==> All checks completed successfully!"
