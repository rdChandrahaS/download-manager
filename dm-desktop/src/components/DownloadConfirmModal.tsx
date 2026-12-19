import { useEffect, useState } from "react";
import { CalendarClock, Download, Folder, Link, X } from "lucide-react";
import { FileIcon, getExtension } from "./FileIcon";
import type { AppSettings } from "./settingsStore";

interface DownloadConfirmModalProps {
  settings: AppSettings;
  initialUrl?: string;
  onUpdateCategoryPath: (category: string, folder: string) => void;
  onStartNow: (payload: {
    url: string;
    output: string | null;
    filename: string | null;
    connections: number;
    limitKbps: number;
  }) => Promise<void>;
  onDownloadLater: (url: string) => Promise<void>;
  onClose: () => void;
}

const CATEGORIES: { key: string; label: string }[] = [
  { key: "general", label: "General" },
  { key: "compressed", label: "Compressed" },
  { key: "documents", label: "Documents" },
  { key: "audio", label: "Music & Audio" },
  { key: "programs", label: "Programs" },
  { key: "video", label: "Video" },
  { key: "images", label: "Images" },
];

function guessCategoryFromUrl(url: string): string {
  const ext = getExtension(url);
  if (["mp4", "mkv", "webm", "flv", "avi", "mov"].includes(ext)) return "video";
  if (["mp3", "m4a", "flac", "wav", "ogg", "aac", "opus"].includes(ext)) return "audio";
  if (["zip", "rar", "7z", "tar", "gz", "xz", "bz2"].includes(ext)) return "compressed";
  if (["deb", "rpm", "appimage", "exe", "msi", "dmg", "iso"].includes(ext)) return "programs";
  if (["pdf", "doc", "docx", "xls", "xlsx", "txt", "md", "csv"].includes(ext)) return "documents";
  if (["jpg", "jpeg", "png", "webp", "gif", "svg", "bmp"].includes(ext)) return "images";
  return "general";
}

function guessFilenameFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const seg = u.pathname.split("/").filter(Boolean).pop();
    return seg ? decodeURIComponent(seg) : "";
  } catch {
    return "";
  }
}

function resolveFolderForCategory(catKey: string, settings: AppSettings): string {
  if (catKey !== "general" && settings.categoryPaths[catKey]?.trim()) {
    return settings.categoryPaths[catKey].trim();
  }
  return settings.defaultDownloadDir.trim() || "";
}

export function DownloadConfirmModal({
  settings,
  initialUrl = "",
  onUpdateCategoryPath,
  onStartNow,
  onDownloadLater,
  onClose,
}: DownloadConfirmModalProps) {
  const [url, setUrl] = useState(initialUrl);
  const [category, setCategory] = useState("general");
  const [filename, setFilename] = useState("");
  const [folder, setFolder] = useState(() => resolveFolderForCategory("general", settings));
  const [rememberPath, setRememberPath] = useState(true);
  const [connections, setConnections] = useState(settings.defaultConnections);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!url.trim()) return;
    const guessedCat = guessCategoryFromUrl(url);
    setCategory(guessedCat);
    setFolder(resolveFolderForCategory(guessedCat, settings));
    const guessedName = guessFilenameFromUrl(url);
    if (guessedName) setFilename(guessedName);
  }, [url, settings]);

  function handleCategoryChange(nextCat: string) {
    setCategory(nextCat);
    setFolder(resolveFolderForCategory(nextCat, settings));
  }

  const categoryLabel =
    CATEGORIES.find((c) => c.key === category)?.label || "General";

  async function handleStart(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setSubmitting(true);
    try {
      const trimmedFolder = folder.trim();
      if (rememberPath && trimmedFolder && category !== "general") {
        onUpdateCategoryPath(category, trimmedFolder);
      }
      await onStartNow({
        url: url.trim(),
        output: trimmedFolder || null,
        filename: filename.trim() || null,
        connections,
        limitKbps: settings.defaultSpeedLimit,
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLater() {
    if (!url.trim()) return;
    setSubmitting(true);
    try {
      await onDownloadLater(url.trim());
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal modal-wide"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleStart}
      >
        <div className="modal-head">
          <div className="modal-title-group">
            <Link size={17} className="accent-icon" />
            <h3>New Download</h3>
          </div>
          <button type="button" className="btn icon-only" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="confirm-grid">
          <div className="confirm-fields">
            <label>
              Download URL
              <input
                type="url"
                required
                autoFocus
                placeholder="https://example.com/file.zip"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>

            <div className="modal-row">
              <label>
                Category
                <select
                  value={category}
                  onChange={(e) => handleCategoryChange(e.target.value)}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Connections (1–16)
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={connections}
                  onChange={(e) =>
                    setConnections(
                      Math.min(16, Math.max(1, parseInt(e.target.value || "8", 10)))
                    )
                  }
                />
              </label>
            </div>

            <label>
              Save As (filename)
              <input
                type="text"
                placeholder="Auto-detect from server"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
              />
            </label>

            <div className="remember-box">
              <div className="setup-row-plain">
                <Folder size={13} className="muted-icon" />
                <span className="settings-group-title">Destination Folder (blank = system Downloads)</span>
              </div>
              <input
                type="text"
                placeholder="Default system Downloads folder"
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
              />
              {category !== "general" && (
                <label className="setup-check">
                  <input
                    type="checkbox"
                    checked={rememberPath}
                    onChange={(e) => setRememberPath(e.target.checked)}
                  />
                  <span>Remember this folder for "{categoryLabel}"</span>
                </label>
              )}
            </div>
          </div>

          <div className="confirm-preview">
            <div className="confirm-icon-box">
              <FileIcon filename={filename || url || "file"} size={44} />
            </div>
            <div className="confirm-cat-lbl">{categoryLabel}</div>
            <div className="confirm-ext-lbl">
              {getExtension(filename || url).toUpperCase() || "FILE"}
            </div>
          </div>
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className="btn"
            disabled={submitting || !url.trim()}
            onClick={handleLater}
          >
            <CalendarClock size={14} /> Download Later
          </button>
          <button type="submit" className="btn primary" disabled={submitting}>
            <Download size={14} /> {submitting ? "Probing..." : "Start Download"}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
