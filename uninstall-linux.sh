#!/usr/bin/env bash
# Download Manager — Clean Linux / macOS Uninstaller
# Removes the installed app, autostart shortcut, and browser native messaging host entries.
# Your downloaded files and SQLite download history are preserved.
set -euo pipefail

CHECK_ONLY=0
case "${1:-}" in
  --help|-h)
    echo "Usage: ./uninstall-linux.sh [--check]"
    echo "Removes Download Manager, autostart entry, and browser bridge configs."
    echo "Your downloaded files and history database are preserved."
    exit 0
    ;;
  --check|--dry-run) CHECK_ONLY=1 ;;
  '') ;;
  *) echo "Unknown option: $1" >&2; exit 2 ;;
esac

if [ "${EUID:-$(id -u)}" -eq 0 ]; then
  echo "[ERROR] Run without sudo. Sudo is only requested if removing a system package." >&2
  exit 1
fi

CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}"

if [ "$CHECK_ONLY" -eq 1 ]; then
  echo "Dry run — would remove:"
  echo "  - Installed package (download-manager / dm-desktop) or ~/.local/bin/download-manager.AppImage"
  echo "  - Autostart entry: $CONFIG_DIR/autostart/download-manager.desktop"
  echo "  - Browser NativeMessagingHosts: com.dmcore.bridge.json (Chrome, Chromium, Brave, Edge, Vivaldi)"
  echo "Preserved:"
  echo "  - Downloaded files and history in $DATA_DIR/idm-core"
  exit 0
fi

echo "==> Removing Download Manager..."

if command -v dpkg >/dev/null 2>&1 && dpkg -s download-manager >/dev/null 2>&1; then
  sudo apt remove -y download-manager
elif command -v dpkg >/dev/null 2>&1 && dpkg -s dm-desktop >/dev/null 2>&1; then
  sudo apt remove -y dm-desktop
elif command -v rpm >/dev/null 2>&1 && rpm -q download-manager >/dev/null 2>&1; then
  sudo dnf remove -y download-manager
fi

rm -f -- "$HOME/.local/bin/download-manager.AppImage"
rm -f -- "$CONFIG_DIR/autostart/download-manager.desktop"
rm -f -- "$CONFIG_DIR/autostart/dm-desktop.desktop"

for browser in \
  google-chrome \
  chromium \
  BraveSoftware/Brave-Browser \
  microsoft-edge \
  microsoft-edge-dev \
  vivaldi; do
  rm -f -- "$CONFIG_DIR/$browser/NativeMessagingHosts/com.dmcore.bridge.json"
done

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$DATA_DIR/applications" 2>/dev/null || true
fi

echo "==> Download Manager uninstalled."
echo "    Your downloaded files and history ($DATA_DIR/idm-core) were preserved."
