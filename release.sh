#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: ./release.sh <version> [commit/tag message]"
  echo "Example: ./release.sh 3.1.0 \"UI overhaul and bug fixes\""
  exit 1
fi

RAW_VER="$1"
NEW_VER="${RAW_VER#v}"
MSG="${2:-Release Download Manager v${NEW_VER}}"
TAG="v${NEW_VER}"

if ! [[ "$NEW_VER" =~ ^[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z.]+)?$ ]]; then
  echo "[ERROR] Invalid version '$RAW_VER'. Expected semver like 3.1.0" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "[ERROR] Not inside a Git repository. Run 'git init' and add your 'origin' remote first." >&2
  exit 1
fi

if git rev-parse "$TAG" >/dev/null 2>&1; then
  echo "[ERROR] Git tag '$TAG' already exists locally. Choose a newer version." >&2
  exit 1
fi

echo "==> Updating version to ${NEW_VER} across project files..."

python3 - "$NEW_VER" << 'EOF'
import pathlib, re, sys

ver = sys.argv[1]

def sub_file(path_str: str, pattern: str, repl: str, count: int = 0) -> None:
    p = pathlib.Path(path_str)
    if not p.exists():
        return
    text = p.read_text(encoding="utf-8")
    updated = re.sub(pattern, repl, text, count=count, flags=re.MULTILINE)
    if updated != text:
        p.write_text(updated, encoding="utf-8")
        print(f"  updated {path_str}")

for jf in [
    "dm-desktop/package.json",
    "dm-desktop/src-tauri/tauri.conf.json",
    "dm-extension/manifest.json",
]:
    sub_file(jf, r'("version"\s*:\s*)"[^"]+"', rf'\g<1>"{ver}"', count=1)

for tf in [
    "dm-core/Cargo.toml",
    "dm-desktop/src-tauri/Cargo.toml",
]:
    sub_file(tf, r'^(version\s*=\s*)"[^"]+"', rf'\g<1>"{ver}"', count=1)

sub_file(
    "dm-desktop/src/components/SettingsModal.tsx",
    r'Download Manager v[0-9]+\.[0-9]+\.[0-9]+(?:[-.][0-9A-Za-z.]+)?',
    f'Download Manager v{ver}',
)
sub_file(
    "dm-desktop/src/components/UpdateBanner.tsx",
    r'\?\?\s*"[0-9]+\.[0-9]+\.[0-9]+(?:[-.][0-9A-Za-z.]+)?"',
    f'?? "{ver}"',
)
sub_file(
    "dm-extractor/server.py",
    r'(version\s*=\s*)"[^"]+"',
    rf'\g<1>"{ver}"',
    count=1,
)
EOF

echo ""
echo "==> Changes to be committed:"
git status -s
echo ""
read -r -p "Commit and push branch + tag '${TAG}' to GitHub? [y/N] " CONFIRM
if [[ ! "$CONFIRM" =~ ^[Yy]$ ]]; then
  echo "Aborted. Files were updated locally; nothing was committed or pushed."
  exit 0
fi

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
git add .
git commit -m "$MSG"
git push -u origin "$BRANCH"
git tag -a "$TAG" -m "$MSG"
git push origin "$TAG"

echo ""
echo "==> Done! Pushed '${BRANCH}' and tag '${TAG}' to origin."
