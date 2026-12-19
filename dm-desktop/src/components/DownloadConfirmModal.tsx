import { useEffect, useState } from "react";
import type { StartPlaylistJob } from "../hooks/usePlaylistPackages";
import {
  defaultMediaService,
  isHttpUrl,
  looksLikePlaylistUrl,
  type IMediaService,
  type PlaylistResponse,
  type ResolvedFormatItem,
} from "../services/mediaService";
import {
  CalendarClock,
  CheckSquare,
  Download,
  Film,
  Folder,
  FolderOpen,
  Link,
  ListVideo,
  Loader2,
  Square,
  X,
} from "lucide-react";
import { FileIcon, getExtension } from "./FileIcon";
import { buildCategorizedOutputDir, buildPlaylistOutputDir, normalizeProxyUrl, type AppSettings } from "./settingsStore";
import { formatBytes } from "../utils/format";

interface DownloadConfirmModalProps {
  settings: AppSettings;
  initialUrl?: string;
  mediaService?: IMediaService;
  onUpdateCategoryPath: (category: string, folder: string) => void;
  onStartNow: (payload: {
    url: string;
    output: string | null;
    filename: string | null;
    connections: number;
    limitKbps: number;
  }) => Promise<void>;
  onStartPlaylist?: (job: StartPlaylistJob) => void;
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

const RESOLUTION_CAPS = [
  { value: 0, label: "Best Available (Unlimited)" },
  { value: 2160, label: "2160p (4K UHD)" },
  { value: 1440, label: "1440p (2K QHD)" },
  { value: 1080, label: "1080p (Full HD)" },
  { value: 720, label: "720p (HD)" },
  { value: 480, label: "480p (SD)" },
  { value: 360, label: "360p" },
  { value: -1, label: "Audio Only" },
];

function sanitizeFilename(title: string, suffix: string, ext: string): string {
  const clean = (title || "download")
    .replace(/[^\w\s\u0900-\u097f\u4e00-\u9fff.-]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 95);
  const tag = suffix ? `_${suffix.replace(/\s+/g, "")}` : "";
  return `${clean || "video"}${tag}.${ext || "mp4"}`;
}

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
  return buildCategorizedOutputDir(settings.defaultDownloadDir, catKey);
}

export function DownloadConfirmModal({
  settings,
  initialUrl = "",
  mediaService = defaultMediaService,
  onUpdateCategoryPath,
  onStartNow,
  onStartPlaylist,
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

  // Playlist state
  const [playlistLoading, setPlaylistLoading] = useState(false);
  const [playlistError, setPlaylistError] = useState<string | null>(null);
  const [playlist, setPlaylist] = useState<PlaylistResponse | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [maxHeight, setMaxHeight] = useState<number>(1080);
  const [preferredCodec, setPreferredCodec] = useState<string>("auto");
  const [audioPref, setAudioPref] = useState<string>("best");
  const [queueProgress, setQueueProgress] = useState<string>("");

  // Single media format picker state
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaFormats, setMediaFormats] = useState<ResolvedFormatItem[]>([]);
  const [selectedFormatId, setSelectedFormatId] = useState<string>("");
  const [mediaError, setMediaError] = useState<string | null>(null);

  const proxyUrl = normalizeProxyUrl(settings.proxyUrl, settings);
  const urlIsHttp = isHttpUrl(url);

  useEffect(() => {
    const trimmed = url.trim();
    if (!trimmed) {
      setPlaylist(null);
      setMediaFormats([]);
      setSelectedFormatId("");
      setPlaylistError(null);
      setMediaError(null);
      return;
    }

    const guessedCat = guessCategoryFromUrl(trimmed);
    setCategory(guessedCat);
    setFolder(resolveFolderForCategory(guessedCat, settings));

    if (!looksLikePlaylistUrl(trimmed)) {
      setPlaylist(null);
      setPlaylistError(null);
      const guessedName = guessFilenameFromUrl(trimmed);
      if (guessedName) setFilename(guessedName);
    } else {
      // Auto-fetch playlist metadata when a playlist URL is pasted
      let cancelled = false;
      setPlaylistLoading(true);
      setPlaylistError(null);
      setMediaFormats([]);
      setSelectedFormatId("");

      mediaService.resolvePlaylist(trimmed, proxyUrl)
        .then((res) => {
          if (cancelled) return;
          setPlaylist(res);
          setSelectedIds(new Set(res.entries.map((e) => e.id)));
          const plCat = maxHeight === -1 ? "audio" : "video";
          setCategory(plCat);
          setFolder(buildPlaylistOutputDir(settings.defaultDownloadDir, res.title));
        })
        .catch((err) => {
          if (cancelled) return;
          setPlaylistError(String(err));
        })
        .finally(() => {
          if (!cancelled) setPlaylistLoading(false);
        });

      return () => {
        cancelled = true;
      };
    }
  }, [url, settings, proxyUrl, mediaService]);

  function handleCategoryChange(nextCat: string) {
    setCategory(nextCat);
    setFolder(resolveFolderForCategory(nextCat, settings));
  }

  async function handleDetectSingleMedia() {
    if (!url.trim()) return;
    setMediaLoading(true);
    setMediaError(null);
    try {
      const res = await mediaService.resolveMedia(url.trim(), proxyUrl);
      const items = res.items || [];
      setMediaFormats(items);
      if (items.length > 0) {
        setSelectedFormatId(items[0].id);
        setFilename(sanitizeFilename(res.title || items[0].title, items[0].resolution, items[0].ext));
        const mediaCat = items[0].height === 0 && items[0].kind === "audio" ? "audio" : "video";
        setCategory(mediaCat);
        setFolder(resolveFolderForCategory(mediaCat, settings));
      } else {
        setMediaError("No video formats returned for this link.");
      }
    } catch (err) {
      setMediaError(String(err));
    } finally {
      setMediaLoading(false);
    }
  }

  function toggleEntry(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllEntries() {
    if (!playlist) return;
    if (selectedIds.size === playlist.entries.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(playlist.entries.map((e) => e.id)));
    }
  }

  async function enqueueResolvedFormat(fmt: ResolvedFormatItem, refererUrl: string, customName?: string) {
    const outName =
      customName?.trim() || sanitizeFilename(fmt.title, fmt.resolution, fmt.ext);
    await mediaService.enqueueResolvedFormat({
      format: fmt,
      refererUrl,
      filename: outName,
      folder: folder.trim() || null,
      connections,
      limitKbps: settings.defaultSpeedLimit,
      proxyUrl,
      onDirectStart: onStartNow,
    });
  }

  const categoryLabel =
    CATEGORIES.find((c) => c.key === category)?.label || "General";

  async function handleStart(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setSubmitting(true);
    try {
      const trimmedFolder = folder.trim();
      if (rememberPath && trimmedFolder && category !== "general" && !playlist) {
        onUpdateCategoryPath(category, trimmedFolder);
      }

      // 1. Hand off playlist download to non-blocking background package queue & close modal immediately
      if (playlist && selectedIds.size > 0) {
        const chosen = playlist.entries.filter((entry) => selectedIds.has(entry.id));
        const playlistFolder =
          trimmedFolder || buildPlaylistOutputDir(settings.defaultDownloadDir, playlist.title);
        if (onStartPlaylist) {
          onStartPlaylist({
            title: playlist.title,
            entries: chosen,
            maxHeight,
            preferredCodec,
            audioPref,
            folder: playlistFolder,
            connections,
            limitKbps: settings.defaultSpeedLimit,
            proxyUrl,
          });
          onClose();
          return;
        }
      }

      // 2. Single video with chosen quality from Detect Qualities
      if (selectedFormatId) {
        const chosenFmt = mediaFormats.find((f) => f.id === selectedFormatId);
        if (chosenFmt) {
          await enqueueResolvedFormat(chosenFmt, url.trim(), filename);
          onClose();
          return;
        }
      }

      // 3. Direct URL download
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
      setQueueProgress("");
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

  const displayFilename = filename || guessFilenameFromUrl(url) || "new-download";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className={`modal ${playlist ? "modal-xl" : "modal-lg"}`}
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleStart}
      >
        <div className="modal-head">
          <div className="modal-title-group">
            {playlist ? (
              <ListVideo size={17} className="accent-icon" />
            ) : (
              <Download size={17} className="accent-icon" />
            )}
            <h3>{playlist ? "Download Playlist" : "Add New Download"}</h3>
          </div>
          <button type="button" className="btn icon-only" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="confirm-header">
          <FileIcon filename={displayFilename} size={36} />
          <div className="confirm-url-box">
            <label>
              <span className="label-inline">
                <Link size={12} /> Download URL (File, Video, or Playlist)
              </span>
              <div className="url-input-row">
                <input
                  type="url"
                  required
                  autoFocus
                  placeholder="https://example.com/file.zip or YouTube/Instagram/Playlist link"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  style={{ flex: 1 }}
                />
                {urlIsHttp && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      const trimmed = url.trim();
                      if (!trimmed) return;
                      setPlaylistLoading(true);
                      setPlaylistError(null);
                      mediaService.resolvePlaylist(trimmed, proxyUrl)
                        .then((res) => {
                          setPlaylist(res);
                          setSelectedIds(new Set(res.entries.map((e) => e.id)));
                          const plCat = maxHeight === -1 ? "audio" : "video";
                          setCategory(plCat);
                          setFolder(buildPlaylistOutputDir(settings.defaultDownloadDir, res.title));
                        })
                        .catch((err) => setPlaylistError(String(err)))
                        .finally(() => setPlaylistLoading(false));
                    }}
                    disabled={playlistLoading}
                  >
                    {playlistLoading ? <Loader2 size={13} className="spin" /> : <ListVideo size={13} />}
                    {playlistLoading ? "Loading..." : "Load Playlist"}
                  </button>
                )}
                {urlIsHttp && !playlist && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={handleDetectSingleMedia}
                    disabled={mediaLoading}
                  >
                    {mediaLoading ? <Loader2 size={13} className="spin" /> : <Film size={13} />}
                    {mediaLoading ? "Detecting..." : "Detect Qualities"}
                  </button>
                )}
              </div>
            </label>
          </div>
        </div>

        {/* Playlist Detection & Smart Ceiling Quality Picker */}
        {playlistLoading && (
          <div className="setup-row" style={{ marginBottom: 10 }}>
            <span className="label-inline">
              <Loader2 size={14} className="spin" /> Loading playlist entries...
            </span>
          </div>
        )}

        {playlistError && (
          <div className="inspector-sub" style={{ color: "var(--danger)", marginBottom: 8 }}>
            Playlist lookup failed: {playlistError}
          </div>
        )}

        {playlist && (
          <div className="settings-group" style={{ marginBottom: 10 }}>
            <div className="setup-row" style={{ marginBottom: 6 }}>
              <div>
                <strong>{playlist.title}</strong>
                <div className="inspector-sub">
                  {selectedIds.size} of {playlist.count} videos selected
                </div>
              </div>
              <button type="button" className="btn small" onClick={toggleAllEntries}>
                {selectedIds.size === playlist.entries.length ? (
                  <>
                    <Square size={12} /> Deselect All
                  </>
                ) : (
                  <>
                    <CheckSquare size={12} /> Select All
                  </>
                )}
              </button>
            </div>

            <div className="modal-row-3" style={{ marginBottom: 8 }}>
              <label style={{ flex: 1 }}>
                Max Resolution Cap
                <select
                  value={maxHeight}
                  onChange={(e) => {
                    const nextH = parseInt(e.target.value, 10);
                    setMaxHeight(nextH);
                    const nextCat = nextH === -1 ? "audio" : "video";
                    setCategory(nextCat);
                    if (playlist) {
                      setFolder(buildPlaylistOutputDir(settings.defaultDownloadDir, playlist.title));
                    } else {
                      setFolder(resolveFolderForCategory(nextCat, settings));
                    }
                  }}
                >
                  {RESOLUTION_CAPS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ flex: 1 }}>
                Preferred Codec
                <select
                  value={preferredCodec}
                  onChange={(e) => setPreferredCodec(e.target.value)}
                  disabled={maxHeight === -1}
                >
                  <option value="auto">Auto / Best</option>
                  <option value="H.264">H.264 (MP4)</option>
                  <option value="VP9">VP9 (MKV)</option>
                  <option value="AV1">AV1</option>
                </select>
              </label>

              <label style={{ flex: 1 }}>
                Audio Preference
                <select value={audioPref} onChange={(e) => setAudioPref(e.target.value)}>
                  <option value="best">Best Available</option>
                  <option value="AAC">AAC (M4A)</option>
                  <option value="Opus">Opus (WebM)</option>
                </select>
              </label>
            </div>

            <div className="inspector-sub" style={{ marginBottom: 8, whiteSpace: "normal", overflow: "visible" }}>
              Smart fallback: if a video is available higher than your cap (e.g. 4K), it downloads at your cap; if its max quality is lower (e.g. 640p), it automatically picks the highest available.
            </div>

            <div className="grab-list" style={{ maxHeight: 155, overflowY: "auto" }}>
              {playlist.entries.map((entry, idx) => (
                <label key={entry.id} className="setup-check" style={{ padding: "4px 6px" }}>
                  <input
                    type="checkbox"
                    checked={selectedIds.has(entry.id)}
                    onChange={() => toggleEntry(entry.id)}
                  />
                  <span style={{ fontSize: 12 }}>
                    <b>{idx + 1}.</b> {entry.title}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Single Video Quality Selector */}
        {mediaError && (
          <div className="inspector-sub" style={{ color: "var(--danger)", marginBottom: 8 }}>
            {mediaError}
          </div>
        )}

        {!playlist && mediaFormats.length > 0 && (
          <label style={{ marginBottom: 10 }}>
            Choose Video / Audio Quality (Highest First)
            <select
              value={selectedFormatId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedFormatId(nextId);
                const fmt = mediaFormats.find((f) => f.id === nextId);
                if (fmt) {
                  setFilename(sanitizeFilename(fmt.title, fmt.resolution, fmt.ext));
                }
              }}
            >
              {mediaFormats.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.resolution} ({f.codec} · {f.ext.toUpperCase()}) — {f.audioQuality}
                  {f.sizeBytes > 0 ? ` · ${formatBytes(f.sizeBytes)}` : ""}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="modal-row">
          <label style={{ flex: 1 }}>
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

          {!playlist && (
            <label style={{ flex: 1.5 }}>
              File Name (optional override)
              <input
                type="text"
                placeholder="Auto-detect from server"
                value={filename}
                onChange={(e) => {
                  const nextName = e.target.value;
                  setFilename(nextName);
                  const guessed = guessCategoryFromUrl(nextName);
                  if (guessed !== "general" && guessed !== category) {
                    setCategory(guessed);
                    setFolder(resolveFolderForCategory(guessed, settings));
                  }
                }}
              />
            </label>
          )}

          <label style={{ width: 92 }}>
            Streams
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
          <span className="label-inline">
            <Folder size={12} /> Save As Folder
          </span>
          <div className="url-input-row">
            <input
              type="text"
              placeholder="Default system Downloads folder (e.g. ~/Downloads)"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              style={{ flex: 1 }}
            />
            <button
              type="button"
              className="btn small"
              onClick={async () => {
                try {
                  const picked = await mediaService.pickFolder();
                  if (picked) setFolder(picked);
                } catch {
                  // Ignore dialog cancel
                }
              }}
            >
              <FolderOpen size={13} /> Browse...
            </button>
          </div>
        </label>

        {category !== "general" && (
          <label className="setup-check">
            <input
              type="checkbox"
              checked={rememberPath}
              onChange={(e) => setRememberPath(e.target.checked)}
            />
            <span>Remember this folder for "{categoryLabel}" category</span>
          </label>
        )}

        {queueProgress && (
          <div className="inspector-sub" style={{ color: "var(--accent)", marginTop: 6 }}>
            {queueProgress}
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          {!playlist && (
            <button
              type="button"
              className="btn"
              onClick={handleLater}
              disabled={submitting || !url.trim()}
            >
              <CalendarClock size={14} /> Download Later
            </button>
          )}
          <button
            type="submit"
            className="btn primary"
            disabled={
              submitting ||
              !url.trim() ||
              (Boolean(playlist) && selectedIds.size === 0)
            }
          >
            {submitting ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
            {submitting
              ? playlist
                ? "Queuing Playlist..."
                : "Starting..."
              : playlist
                ? `Download Playlist (${selectedIds.size})`
                : "Start Download"}
          </button>
        </div>
      </form>
    </div>
  );
}
