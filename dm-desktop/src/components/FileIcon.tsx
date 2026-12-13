import {
  FileVideo,
  FileAudio,
  FileArchive,
  FileText,
  Image as ImageIcon,
  Cpu,
  FileCode,
  FileSpreadsheet,
  File,
} from "lucide-react";

interface FileIconProps {
  filename: string;
  size?: number;
}

export function getExtension(filename: string): string {
  const clean = filename.split(/[?#]/)[0];
  const parts = clean.split(".");
  return parts.length > 1 ? parts.pop()!.toLowerCase() : "";
}

export function FileIcon({ filename, size = 16 }: FileIconProps) {
  const ext = getExtension(filename);

  if (["mp4", "mkv", "webm", "flv", "avi", "mov", "ts", "wmv"].includes(ext)) {
    return <FileVideo size={size} style={{ color: "#8b5cf6", flexShrink: 0 }} />;
  }
  if (["mp3", "m4a", "flac", "wav", "ogg", "aac", "opus", "wma"].includes(ext)) {
    return <FileAudio size={size} style={{ color: "#0ea5e9", flexShrink: 0 }} />;
  }
  if (["zip", "rar", "7z", "tar", "gz", "xz", "bz2"].includes(ext)) {
    return <FileArchive size={size} style={{ color: "#f59e0b", flexShrink: 0 }} />;
  }
  if (["pdf"].includes(ext)) {
    return <FileText size={size} style={{ color: "#ef4444", flexShrink: 0 }} />;
  }
  if (["xls", "xlsx", "csv"].includes(ext)) {
    return <FileSpreadsheet size={size} style={{ color: "#22c55e", flexShrink: 0 }} />;
  }
  if (["doc", "docx", "txt", "md", "rtf", "ppt", "pptx"].includes(ext)) {
    return <FileText size={size} style={{ color: "#3b82f6", flexShrink: 0 }} />;
  }
  if (["deb", "rpm", "appimage", "exe", "msi", "dmg", "sh", "bin", "iso"].includes(ext)) {
    return <Cpu size={size} style={{ color: "#10b981", flexShrink: 0 }} />;
  }
  if (["jpg", "jpeg", "png", "webp", "gif", "svg", "bmp", "ico"].includes(ext)) {
    return <ImageIcon size={size} style={{ color: "#ec4899", flexShrink: 0 }} />;
  }
  if (["js", "ts", "py", "rs", "html", "css", "json", "xml"].includes(ext)) {
    return <FileCode size={size} style={{ color: "#14b8a6", flexShrink: 0 }} />;
  }
  return <File size={size} style={{ color: "var(--muted)", flexShrink: 0 }} />;
}
