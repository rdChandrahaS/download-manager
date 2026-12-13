import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { FileIcon, getExtension } from "./FileIcon";
import type { AppSettings } from "./settingsStore";

interface DownloadConfirmModalProps {
  settings: AppSettings;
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

const CATEGORIES = ["General", "Compressed", "Documents", "Music", "Programs", "Video", "Images"];

function guessCategoryFromUrl(url: string): string {
  const ext = getExtension(url);
  if (["mp4", "mkv", "webm", "flv", "avi", "mov"].includes(ext)) return "Video";
  if (["mp3", "m4a", "flac", "wav", "ogg", "aac"].includes(ext)) return "Music";
  if (["zip", "rar", "7z", "tar", "gz", "xz"].includes(ext)) return "Compressed";
  if (["deb", "rpm", "appimage", "exe", "msi", "iso"].includes(ext)) return "Programs";
  if (["pdf", "doc", "docx", "xls", "xlsx", "txt", "md"].includes(ext)) return "Documents";
  if (["jpg", "jpeg", "png", "webp", "gif", "svg"].includes(ext)) return "Images";
  return "General";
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

export function DownloadConfirmModal({
  settings,
  onUpdateCategoryPath,
  onStartNow,
  onDownloadLater,
  onClose,
}: DownloadConfirmModalProps) {
  const [url, setUrl] = useState("");
  const [category, setCategory] = useState("General");
  const [filename, setFilename] = useState("");
  const [folder, setFolder] = useState(settings.categoryPaths.General || "~/Downloads");
  const [rememberPath, setRememberPath] = useState(true);
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!url.trim()) return;
    const guessedCat = guessCategoryFromUrl(url);
    setCategory(guessedCat);
    setFolder(settings.categoryPaths[guessedCat] || "~/Downloads");
    const guessedName = guessFilenameFromUrl(url);
    if (guessedName) setFilename(guessedName);
  }, [url, settings.categoryPaths]);

  function handleCategoryChange(nextCat: string) {
    setCategory(nextCat);
    setFolder(settings.categoryPaths[nextCat] || "~/Downloads");
  }

  const saveAsPreview = filename
    ? `${folder.replace(/\/+$/, "")}/${filename}`
    : `${folder.replace(/\/+$/, "")}/`;

  async function handleStart(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setSubmitting(true);
    try {
      if (rememberPath && folder.trim()) {
        onUpdateCategoryPath(category, folder.trim());
      }
      await onStartNow({
        url: url.trim(),
        output: null,
        filename: filename.trim() || null,
        connections: settings.defaultConnections,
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
      <form className="modal modal-wide" onClick={(e) => e.stopPropagation()} onSubmit={handleStart}>
        <div className="modal-head">
          <h3>Download File Info</h3>
          <button type="button" className="btn icon-only" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="confirm-grid">
          <div className="confirm-fields">
            <label>
              URL
              <input
                type="url"
                required
                autoFocus
                placeholder="https://example.com/file.zip"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>

            <label>
              Category
              <select value={category} onChange={(e) => handleCategoryChange(e.target.value)}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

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
              <label className="setup-check">
                <input
                  type="checkbox"
                  checked={rememberPath}
                  onChange={(e) => setRememberPath(e.target.checked)}
                />
                <span>Remember this path for "{category}" category</span>
              </label>
              <input
                type="text"
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                title={saveAsPreview}
              />
            </div>

            <label>
              Description (optional)
              <input
                type="text"
                placeholder="Notes about this download..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
          </div>

          <div className="confirm-preview">
            <div className="confirm-icon-box">
              <FileIcon filename={filename || url || "file"} size={44} />
            </div>
            <div className="confirm-cat-lbl">{category}</div>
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
            Download Later
          </button>
          <button type="submit" className="btn primary" disabled={submitting}>
            {submitting ? "Probing..." : "Start Download"}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
