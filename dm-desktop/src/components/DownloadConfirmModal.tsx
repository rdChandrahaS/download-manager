import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CalendarClock,
  CheckSquare,
  Download,
  Film,
  Folder,
  Link,
  ListVideo,
  Loader2,
  Square,
  X,
} from "lucide-react";
import { FileIcon, getExtension } from "./FileIcon";
import { normalizeProxyUrl, type AppSettings } from "./settingsStore";
import { formatBytes } from "../utils/format";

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

interface PlaylistEntry {
  id: string;
  title: string;
  url: string;
  duration?: number | null;
}

interface PlaylistResponse {
  title: string;
  count: number;
  entries: PlaylistEntry[];
}

interface ResolvedFormatItem {
  id: string;
  kind: string;
  resolution: string;
  audioQuality: string;
  codec: string;
  height: number;
  sizeBytes: number;
  videoUrl: string;
  audioUrl?: string | null;
  ext: string;
  title: string;
  headers: Record<string, string>;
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

function isPlaylistUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.toLowerCase();
    if (host.includes("youtube.com") || host.includes("youtu.be")) {
      return u.pathname.includes("/playlist") || u.searchParams.has("list");
    }
    return u.pathname.toLowerCase().includes("/playlist");
  } catch {
    return false;
  }
}

function isMediaSiteUrl(raw: string): boolean {
  try {
    const host = new URL(raw.trim()).hostname.toLowerCase();
    return (
      host.includes("youtube.com") ||
      host.includes("youtu.be") ||
      host.includes("instagram.com") ||
      host.includes("vimeo.com") ||
      host.includes("tiktok.com") ||
      host.includes("x.com") ||
      host.includes("twitter.com") ||
      host.includes("dailymotion.com") ||
      host.includes("twitch.tv")
    );
  } catch {
    return false;
  }
}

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
  if (isMediaSiteUrl(url)) return "video";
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
  const urlLooksPlaylist = isPlaylistUrl(url);
  const urlLooksMedia = isMediaSiteUrl(url);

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

    if (!isPlaylistUrl(trimmed)) {
      setPlaylist(null);
      setPlaylistError(null);
      const guessedName = guessFilenameFromUrl(trimmed);
      if (guessedName && !isMediaSiteUrl(trimmed)) setFilename(guessedName);
    } else {
      // Auto-fetch playlist metadata when a playlist URL is pasted
      let cancelled = false;
      setPlaylistLoading(true);
      setPlaylistError(null);
      setMediaFormats([]);
      setSelectedFormatId("");

      invoke<PlaylistResponse>("resolve_playlist", {
        url: trimmed,
        proxyUrl,
      })
        .then((res) => {
          if (cancelled) return;
          setPlaylist(res);
          setSelectedIds(new Set(res.entries.map((e) => e.id)));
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
  }, [url, settings, proxyUrl]);

  function handleCategoryChange(nextCat: string) {
    setCategory(nextCat);
    setFolder(resolveFolderForCategory(nextCat, settings));
  }

  async function handleDetectSingleMedia() {
    if (!url.trim()) return;
    setMediaLoading(true);
    setMediaError(null);
    try {
      const res = await invoke<{ title: string; items: ResolvedFormatItem[] }>("resolve_media", {
        url: url.trim(),
        proxyUrl,
      });
      const items = res.items || [];
      setMediaFormats(items);
      if (items.length > 0) {
        setSelectedFormatId(items[0].id);
        setFilename(sanitizeFilename(res.title || items[0].title, items[0].resolution, items[0].ext));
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
    if (fmt.kind === "muxed" && fmt.audioUrl) {
      await invoke("add_muxed_download", {
        videoUrl: fmt.videoUrl,
        audioUrl: fmt.audioUrl,
        filename: outName,
        connections,
        headers: fmt.headers || {},
        referer: refererUrl,
        proxyUrl,
      });
    } else if (fmt.kind === "hls") {
      await invoke("add_hls_download", {
        url: fmt.videoUrl,
        filename: outName,
        headers: fmt.headers || {},
        referer: refererUrl,
        proxyUrl,
      });
    } else {
      await onStartNow({
        url: fmt.videoUrl,
        output: folder.trim() || null,
        filename: outName,
        connections,
        limitKbps: settings.defaultSpeedLimit,
      });
    }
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

      // 1. Playlist download with smart quality ceiling fallback
      if (playlist && selectedIds.size > 0) {
        const chosen = playlist.entries.filter((entry) => selectedIds.has(entry.id));
        const audioOnly = maxHeight === -1;
        const effectiveMaxHeight = audioOnly ? 0 : maxHeight;
        let queued = 0;
        let lastErr = "";

        for (let i = 0; i < chosen.length; i++) {
          const entry = chosen[i];
          setQueueProgress(`Resolving & queuing ${i + 1} / ${chosen.length}: ${entry.title.slice(0, 42)}...`);
          try {
            const fmt = await invoke<ResolvedFormatItem>("select_media_format", {
              url: entry.url,
              maxHeight: effectiveMaxHeight,
              preferredCodec,
              audioPref,
              audioOnly,
              proxyUrl,
            });
            await enqueueResolvedFormat(fmt, entry.url);
            queued++;
          } catch (err) {
            lastErr = String(err);
            console.warn(`Skipped playlist item ${entry.title}:`, err);
          }
        }
        if (queued === 0) {
          setPlaylistError(lastErr || "Could not queue any videos from this playlist.");
          return;
        }
        setQueueProgress(`Queued ${queued} of ${chosen.length} videos.`);
        onClose();
        return;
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
              <div className="modal-row" style={{ gap: 6 }}>
                <input
                  type="url"
                  required
                  autoFocus
                  placeholder="https://example.com/file.zip or YouTube/Instagram/Playlist link"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  style={{ flex: 1 }}
                />
                {urlLooksPlaylist && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      const trimmed = url.trim();
                      if (!trimmed) return;
                      setPlaylistLoading(true);
                      setPlaylistError(null);
                      invoke<PlaylistResponse>("resolve_playlist", { url: trimmed, proxyUrl })
                        .then((res) => {
                          setPlaylist(res);
                          setSelectedIds(new Set(res.entries.map((e) => e.id)));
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
                {urlLooksMedia && !urlLooksPlaylist && (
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

            <div className="modal-row" style={{ marginBottom: 6 }}>
              <label style={{ flex: 1 }}>
                Max Resolution Cap
                <select
                  value={maxHeight}
                  onChange={(e) => setMaxHeight(parseInt(e.target.value, 10))}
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

            <div className="inspector-sub" style={{ marginBottom: 8 }}>
              Smart fallback: if a video is available higher than your cap (e.g. 4K), it downloads at your cap; if its max quality is lower (e.g. 640p), it automatically picks the highest available.
            </div>

            <div className="grab-list" style={{ maxHeight: 190, overflowY: "auto" }}>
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
                onChange={(e) => setFilename(e.target.value)}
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
          <input
            type="text"
            placeholder="Default system Downloads folder (e.g. ~/Downloads)"
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
          />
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
