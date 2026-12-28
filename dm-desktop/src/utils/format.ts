import type { CategoryKey } from "../types/download";

export function basename(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export function getFileCategory(filepath: string): CategoryKey {
  const ext = filepath.split(".").pop()?.toLowerCase() || "";
  if (["mp4", "mkv", "webm", "avi", "mov", "flv", "ts"].includes(ext)) return "video";
  if (["mp3", "m4a", "flac", "wav", "ogg", "aac", "opus"].includes(ext)) return "audio";
  if (["zip", "rar", "7z", "tar", "gz", "xz", "bz2"].includes(ext)) return "compressed";
  if (["deb", "rpm", "appimage", "exe", "msi", "dmg", "sh", "bin", "iso"].includes(ext)) {
    return "programs";
  }
  if (["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md", "csv"].includes(ext)) {
    return "documents";
  }
  if (["jpg", "jpeg", "png", "webp", "gif", "svg", "bmp"].includes(ext)) return "images";
  return "all";
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return "?";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

export function formatEta(secs: number | null | undefined, unknownTotal = false): string {
  if (!secs || secs <= 0) return unknownTotal ? "?" : "--";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}
