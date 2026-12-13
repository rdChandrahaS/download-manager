import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Download,
  Pause,
  Play,
  Trash2,
  Plus,
  FolderOpen,
  Gauge,
  RefreshCw,
  FileVideo,
  FileAudio,
  FileArchive,
  FileText,
  Image as ImageIcon,
  Cpu,
  Layers,
  CheckCircle2,
  AlertCircle,
  Clock,
  Wifi,
  WifiOff,
  Settings,
  X,
} from "lucide-react";
import "./App.css";

type DownloadStatus = "DOWNLOADING" | "PAUSED" | "COMPLETED" | "FAILED";
type CategoryKey =
  | "all"
  | "downloading"
  | "unfinished"
  | "completed"
  | "video"
  | "audio"
  | "compressed"
  | "programs"
  | "documents"
  | "images";

interface TaskSummary {
  id: number;
  url: string;
  filepath: string;
  total_size: number | null;
  downloaded_bytes: number;
  supports_range: boolean;
  etag: string | null;
  status: DownloadStatus;
}

interface SegmentSnapshot {
  id: number;
  start: number;
  current: number;
  end: number;
  state: "pending" | "connecting" | "downloading" | "done";
}

interface TaskProgress {
  download_id: number;
  filepath: string;
  status: DownloadStatus;
  downloaded_bytes: number;
  total_size: number | null;
  speed_bps: number;
  eta_secs: number | null;
  streaming_conns: number;
  connecting_conns: number;
  max_conns: number;
  segments: SegmentSnapshot[];
}

interface ServiceHealth {
  daemon: boolean;
  extractor: boolean;
}

function basename(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function getFileCategory(filepath: string): CategoryKey {
  const ext = filepath.split(".").pop()?.toLowerCase() || "";
  if (["mp4", "mkv", "webm", "avi", "mov", "flv", "ts"].includes(ext)) return "video";
  if (["mp3", "m4a", "flac", "wav", "ogg", "aac", "opus"].includes(ext)) return "audio";
  if (["zip", "rar", "7z", "tar", "gz", "xz", "bz2"].includes(ext)) return "compressed";
  if (["deb", "rpm", "appimage", "exe", "msi", "dmg", "sh", "bin"].includes(ext)) return "programs";
  if (["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md", "csv"].includes(ext)) return "documents";
  if (["jpg", "jpeg", "png", "webp", "gif", "svg", "bmp"].includes(ext)) return "images";
  return "all";
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "Unknown";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

function formatEta(secs: number | null | undefined): string {
  if (!secs || secs <= 0) return "--";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export default function App() {
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [liveMap, setLiveMap] = useState<Record<number, TaskProgress>>({});
  const [daemonOnline, setDaemonOnline] = useState<boolean>(false);
  const [extractorOnline, setExtractorOnline] = useState<boolean>(false);
  const [category, setCategory] = useState<CategoryKey>("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  // Add URL modal state
  const [addOpen, setAddOpen] = useState(false);
  const [newUrl, setNewUrl] = useState("");
  const [newFilename, setNewFilename] = useState("");
  const [newConns, setNewConns] = useState(8);
  const [newLimit, setNewLimit] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // Global speed limiter state
  const [globalLimit, setGlobalLimit] = useState("0");

  // Setup & Microservices modal state
  const [setupOpen, setSetupOpen] = useState(false);
  const [extIdInput, setExtIdInput] = useState("");
  const [autostart, setAutostart] = useState(false);

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    setTimeout(() => setToast(null), 3500);
  }, []);

  const refreshList = useCallback(async () => {
    const [listRes, healthRes] = await Promise.allSettled([
      invoke<TaskSummary[]>("list_downloads"),
      invoke<ServiceHealth>("get_service_health"),
    ]);

    if (healthRes.status === "fulfilled") {
      setDaemonOnline(healthRes.value.daemon);
      setExtractorOnline(healthRes.value.extractor);
    } else {
      setDaemonOnline(false);
      setExtractorOnline(false);
    }

    if (listRes.status === "fulfilled") {
      setTasks(listRes.value);
      setDaemonOnline(true);
    }
  }, []);

  useEffect(() => {
    invoke<boolean>("get_autostart").then(setAutostart).catch(() => {});
  }, []);

  useEffect(() => {
    refreshList();
    const poll = setInterval(refreshList, 4000);

    const unlistenStatus = listen<boolean>("dm-daemon-status", (ev) => {
      setDaemonOnline(ev.payload);
      if (ev.payload) refreshList();
    });

    const unlistenProgress = listen<TaskProgress>("dm-progress", (ev) => {
      const p = ev.payload;
      setDaemonOnline(true);
      setLiveMap((prev) => ({ ...prev, [p.download_id]: p }));

      if (p.status !== "DOWNLOADING") {
        refreshList();
      } else {
        setTasks((prev) => {
          const exists = prev.some((t) => t.id === p.download_id);
          if (!exists) {
            refreshList();
            return prev;
          }
          return prev.map((t) =>
            t.id === p.download_id
              ? {
                  ...t,
                  status: p.status,
                  downloaded_bytes: p.downloaded_bytes,
                  total_size: p.total_size ?? t.total_size,
                }
              : t
          );
        });
      }
    });

    return () => {
      clearInterval(poll);
      unlistenStatus.then((f) => f());
      unlistenProgress.then((f) => f());
    };
  }, [refreshList]);

  const visibleTasks = useMemo(() => {
    return tasks.filter((t) => {
      const name = basename(t.filepath);
      if (name.startsWith(".dm_")) return false;
      if (search.trim() && !name.toLowerCase().includes(search.toLowerCase())) return false;

      if (category === "all") return true;
      if (category === "downloading") return t.status === "DOWNLOADING";
      if (category === "unfinished") return t.status === "PAUSED" || t.status === "FAILED";
      if (category === "completed") return t.status === "COMPLETED";
      return getFileCategory(t.filepath) === category;
    });
  }, [tasks, category, search]);

  const counts = useMemo(() => {
    const clean = tasks.filter((t) => !basename(t.filepath).startsWith(".dm_"));
    const c: Record<CategoryKey, number> = {
      all: clean.length,
      downloading: 0,
      unfinished: 0,
      completed: 0,
      video: 0,
      audio: 0,
      compressed: 0,
      programs: 0,
      documents: 0,
      images: 0,
    };
    for (const t of clean) {
      if (t.status === "DOWNLOADING") c.downloading++;
      if (t.status === "PAUSED" || t.status === "FAILED") c.unfinished++;
      if (t.status === "COMPLETED") c.completed++;
      const fc = getFileCategory(t.filepath);
      if (fc !== "all") c[fc]++;
    }
    return c;
  }, [tasks]);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedId) || null,
    [tasks, selectedId]
  );
  const selectedLive = selectedId ? liveMap[selectedId] : undefined;

  const totalSpeedBps = useMemo(() => {
    return Object.values(liveMap)
      .filter((p) => p.status === "DOWNLOADING")
      .reduce((sum, p) => sum + p.speed_bps, 0);
  }, [liveMap]);

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!newUrl.trim()) return;
    setSubmitting(true);
    try {
      await invoke("add_download", {
        url: newUrl.trim(),
        filename: newFilename.trim() || null,
        connections: newConns,
        limitKbps: newLimit,
      });
      setAddOpen(false);
      setNewUrl("");
      setNewFilename("");
      showToast("Download queued in dm-core");
      refreshList();
    } catch (err) {
      showToast(String(err), true);
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePause(id: number) {
    try {
      await invoke("pause_download", { id });
      showToast(`Paused task #${id}`);
      refreshList();
    } catch (err) {
      showToast(String(err), true);
    }
  }

  async function handleResume(id: number) {
    try {
      await invoke("resume_download", { id, connections: 8, limitKbps: null });
      showToast(`Resumed task #${id}`);
      refreshList();
    } catch (err) {
      showToast(String(err), true);
    }
  }

  async function handleRemove(id: number, deleteFile: boolean) {
    try {
      await invoke("remove_download", { id, deleteFile });
      if (selectedId === id) setSelectedId(null);
      showToast(deleteFile ? `Deleted task #${id} & file` : `Removed task #${id}`);
      refreshList();
    } catch (err) {
      showToast(String(err), true);
    }
  }

  async function handleApplyGlobalLimit() {
    const kbps = Math.max(0, parseInt(globalLimit || "0", 10) || 0);
    try {
      await invoke("set_speed_limit", { id: null, limitKbps: kbps });
      showToast(kbps === 0 ? "Global speed unlimited" : `Global cap: ${kbps} KB/s`);
    } catch (err) {
      showToast(String(err), true);
    }
  }

  async function handleOpenPath(path: string, folderOnly: boolean) {
    try {
      await invoke("open_path", { path, folderOnly });
    } catch (err) {
      showToast(String(err), true);
    }
  }

  async function handleLinkBrowser(e: React.FormEvent) {
    e.preventDefault();
    try {
      const msg = await invoke<string>("install_browser_bridge", { extensionId: extIdInput });
      showToast(msg);
    } catch (err) {
      showToast(String(err), true);
    }
  }

  async function handleToggleAutostart(checked: boolean) {
    try {
      const res = await invoke<boolean>("set_autostart", { enabled: checked });
      setAutostart(res);
      showToast(res ? "Will start automatically on login" : "Autostart disabled");
    } catch (err) {
      showToast(String(err), true);
    }
  }

  function renderSegmentBar(live: TaskProgress) {
    const total = live.total_size || 0;
    if (total <= 0 || !live.segments.length) return null;
    const BUCKETS = 64;
    const cells: ("empty" | "done" | "active")[] = Array(BUCKETS).fill("empty");

    for (const seg of live.segments) {
      const sIdx = Math.floor((seg.start / total) * BUCKETS);
      const cIdx = Math.min(BUCKETS - 1, Math.floor((seg.current / total) * BUCKETS));
      for (let i = Math.max(0, sIdx); i < Math.min(BUCKETS, cIdx); i++) {
        cells[i] = "done";
      }
      if (seg.state === "downloading" || seg.state === "connecting") {
        if (cIdx >= 0 && cIdx < BUCKETS) cells[cIdx] = "active";
      } else if (seg.state === "done" && cIdx >= 0 && cIdx < BUCKETS) {
        cells[cIdx] = "done";
      }
    }

    return (
      <div className="seg-bar">
        {cells.map((st, idx) => (
          <div key={idx} className={`seg-cell seg-${st}`} />
        ))}
      </div>
    );
  }

  const navItems: { key: CategoryKey; label: string; icon: ReactNode; section?: string }[] = [
    { key: "all", label: "All Downloads", icon: <Layers size={15} />, section: "Status" },
    { key: "downloading", label: "Downloading", icon: <Download size={15} /> },
    { key: "unfinished", label: "Paused / Failed", icon: <Clock size={15} /> },
    { key: "completed", label: "Completed", icon: <CheckCircle2 size={15} /> },
    { key: "video", label: "Video", icon: <FileVideo size={15} />, section: "Categories" },
    { key: "audio", label: "Music & Audio", icon: <FileAudio size={15} /> },
    { key: "compressed", label: "Compressed", icon: <FileArchive size={15} /> },
    { key: "programs", label: "Programs", icon: <Cpu size={15} /> },
    { key: "documents", label: "Documents", icon: <FileText size={15} /> },
    { key: "images", label: "Images", icon: <ImageIcon size={15} /> },
  ];

  return (
    <div className="app-shell">
      {/* Top Toolbar */}
      <header className="toolbar">
        <div className="toolbar-left">
          <button className="btn primary" onClick={() => setAddOpen(true)}>
            <Plus size={15} /> Add URL
          </button>
          <button
            className="btn"
            disabled={!selectedTask || selectedTask.status === "DOWNLOADING" || selectedTask.status === "COMPLETED"}
            onClick={() => selectedTask && handleResume(selectedTask.id)}
          >
            <Play size={14} /> Resume
          </button>
          <button
            className="btn"
            disabled={!selectedTask || selectedTask.status !== "DOWNLOADING"}
            onClick={() => selectedTask && handlePause(selectedTask.id)}
          >
            <Pause size={14} /> Pause
          </button>
          <button
            className="btn danger"
            disabled={!selectedTask}
            onClick={() => selectedTask && handleRemove(selectedTask.id, false)}
            title="Remove from list"
          >
            <Trash2 size={14} /> Remove
          </button>
          <button
            className="btn"
            disabled={!selectedTask}
            onClick={() => selectedTask && handleOpenPath(selectedTask.filepath, true)}
            title="Open containing folder"
          >
            <FolderOpen size={14} /> Folder
          </button>
          <button className="btn icon-only" onClick={refreshList} title="Refresh">
            <RefreshCw size={14} />
          </button>
        </div>

        <div className="toolbar-right">
          <div className="limiter-box">
            <Gauge size={14} className="muted-icon" />
            <input
              type="number"
              min={0}
              value={globalLimit}
              onChange={(e) => setGlobalLimit(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleApplyGlobalLimit()}
              placeholder="0"
              title="Global speed limit in KB/s (0 = unlimited)"
            />
            <span className="unit">KB/s</span>
            <button className="btn small" onClick={handleApplyGlobalLimit}>
              Set
            </button>
          </div>

          <input
            className="search-input"
            type="text"
            placeholder="Filter files..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <button className="btn" onClick={() => setSetupOpen(true)} title="Services & Browser Setup">
            <Settings size={14} /> Setup
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="workspace">
        {/* Sidebar */}
        <aside className="sidebar">
          {navItems.map((item) => (
            <div key={item.key}>
              {item.section && <div className="nav-section">{item.section}</div>}
              <button
                className={`nav-item ${category === item.key ? "active" : ""}`}
                onClick={() => setCategory(item.key)}
              >
                <span className="nav-left">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                <span className="nav-count">{counts[item.key]}</span>
              </button>
            </div>
          ))}
        </aside>

        {/* Download List + Segment Inspector */}
        <main className="main-pane">
          <div className="table-wrap">
            <table className="dl-table">
              <thead>
                <tr>
                  <th style={{ width: "36%" }}>File Name</th>
                  <th style={{ width: "12%" }}>Size</th>
                  <th style={{ width: "20%" }}>Progress</th>
                  <th style={{ width: "11%" }}>Status</th>
                  <th style={{ width: "11%" }}>Speed</th>
                  <th style={{ width: "10%" }}>ETA</th>
                </tr>
              </thead>
              <tbody>
                {visibleTasks.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="empty-state">
                      {daemonOnline
                        ? "No downloads in this category. Click '+ Add URL' or capture a video in your browser."
                        : "dm-core daemon is starting up or offline..."}
                    </td>
                  </tr>
                ) : (
                  visibleTasks.map((t) => {
                    const live = liveMap[t.id];
                    const status = live?.status || t.status;
                    const total = live?.total_size ?? t.total_size;
                    const done =
                      status === "COMPLETED" && total ? total : live?.downloaded_bytes ?? t.downloaded_bytes;
                    const pct =
                      status === "COMPLETED"
                        ? 100
                        : total && total > 0
                        ? Math.min(100, (done / total) * 100)
                        : 0;

                    return (
                      <tr
                        key={t.id}
                        className={selectedId === t.id ? "selected" : ""}
                        onClick={() => setSelectedId(t.id)}
                        onDoubleClick={() =>
                          status === "COMPLETED" && handleOpenPath(t.filepath, false)
                        }
                      >
                        <td className="filename-cell" title={t.filepath}>
                          <span className="task-id">#{t.id}</span>
                          <span className="fname">{basename(t.filepath)}</span>
                        </td>
                        <td>{formatBytes(total)}</td>
                        <td>
                          <div className="prog-cell">
                            <div className="prog-track">
                              <div
                                className={`prog-fill status-${status.toLowerCase()}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="prog-pct">{pct.toFixed(1)}%</span>
                          </div>
                        </td>
                        <td>
                          <span className={`pill pill-${status.toLowerCase()}`}>{status}</span>
                        </td>
                        <td className="mono">
                          {status === "DOWNLOADING" && live
                            ? `${formatBytes(live.speed_bps)}/s`
                            : "--"}
                        </td>
                        <td className="mono">
                          {status === "DOWNLOADING" && live ? formatEta(live.eta_secs) : "--"}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Bottom IDM-Style Live Segment Inspector */}
          {selectedTask && (
            <section className="inspector">
              <div className="inspector-head">
                <div>
                  <strong>{basename(selectedTask.filepath)}</strong>
                  <span className="inspector-sub">{selectedTask.filepath}</span>
                </div>
                <div className="inspector-actions">
                  {selectedTask.status === "COMPLETED" && (
                    <button
                      className="btn small primary"
                      onClick={() => handleOpenPath(selectedTask.filepath, false)}
                    >
                      Open File
                    </button>
                  )}
                  <button
                    className="btn small danger"
                    onClick={() => handleRemove(selectedTask.id, true)}
                  >
                    Delete File
                  </button>
                </div>
              </div>

              {selectedLive && selectedLive.segments.length > 0 ? (
                <>
                  <div className="inspector-stats">
                    <span>
                      Streams:{" "}
                      <b>
                        {selectedLive.streaming_conns}/{selectedLive.max_conns}
                      </b>
                      {selectedLive.connecting_conns > 0 && ` (+${selectedLive.connecting_conns} conn)`}
                    </span>
                    <span>
                      Splits: <b>{selectedLive.segments.length}</b>
                    </span>
                    <span>
                      Downloaded:{" "}
                      <b>
                        {formatBytes(selectedLive.downloaded_bytes)} /{" "}
                        {formatBytes(selectedLive.total_size)}
                      </b>
                    </span>
                    <span>
                      Speed: <b>{formatBytes(selectedLive.speed_bps)}/s</b>
                    </span>
                  </div>

                  {renderSegmentBar(selectedLive)}

                  <div className="seg-chips">
                    {selectedLive.segments.map((seg, i) => {
                      const len = Math.max(1, seg.end - seg.start + 1);
                      const got = Math.min(len, Math.max(0, seg.current - seg.start));
                      const spct = ((got / len) * 100).toFixed(0);
                      return (
                        <div key={seg.id} className={`seg-chip state-${seg.state}`}>
                          <span>#{i + 1}</span>
                          <span>{spct}%</span>
                          <span className="seg-state-lbl">{seg.state}</span>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="inspector-empty">
                  URL: <span className="mono">{selectedTask.url}</span>
                </div>
              )}
            </section>
          )}
        </main>
      </div>

      {/* Status Bar */}
      <footer className="statusbar">
        <div className="status-left">
          <span className={`daemon-dot ${daemonOnline ? "online" : "offline"}`}>
            {daemonOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
            {daemonOnline ? "dm-core daemon connected" : "dm-core daemon offline"}
          </span>
          <span
            className={`daemon-dot ${extractorOnline ? "online" : "offline"}`}
            style={{ marginLeft: 14 }}
          >
            {extractorOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
            {extractorOnline ? "dm-extractor online" : "dm-extractor offline"}
          </span>
        </div>
        <div className="status-right">
          <span>Active: {counts.downloading}</span>
          <span>Total Speed: {formatBytes(totalSpeedBps)}/s</span>
        </div>
      </footer>

      {/* Add URL Modal */}
      {addOpen && (
        <div className="modal-backdrop" onClick={() => setAddOpen(false)}>
          <form
            className="modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleAddSubmit}
          >
            <div className="modal-head">
              <h3>Add New Download</h3>
              <button type="button" className="btn icon-only" onClick={() => setAddOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <label>
              Download URL
              <input
                type="url"
                required
                autoFocus
                placeholder="https://example.com/file.zip"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
              />
            </label>

            <label>
              Save Filename (optional)
              <input
                type="text"
                placeholder="Leave blank to auto-detect from server"
                value={newFilename}
                onChange={(e) => setNewFilename(e.target.value)}
              />
            </label>

            <div className="modal-row">
              <label>
                Connections (1-16)
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={newConns}
                  onChange={(e) => setNewConns(parseInt(e.target.value || "8", 10))}
                />
              </label>
              <label>
                Speed Limit (KB/s, 0 = max)
                <input
                  type="number"
                  min={0}
                  value={newLimit}
                  onChange={(e) => setNewLimit(parseInt(e.target.value || "0", 10))}
                />
              </label>
            </div>

            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setAddOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={submitting}>
                {submitting ? "Probing..." : "Start Download"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Setup & Microservices Modal */}
      {setupOpen && (
        <div className="modal-backdrop" onClick={() => setSetupOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>App Setup &amp; Microservices</h3>
              <button type="button" className="btn icon-only" onClick={() => setSetupOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <div className="setup-row">
              <span>Download Engine (dm-core)</span>
              <span className={`pill ${daemonOnline ? "pill-completed" : "pill-failed"}`}>
                {daemonOnline ? "RUNNING" : "OFFLINE"}
              </span>
            </div>
            <div className="setup-row">
              <span>Site Extractor (dm-extractor :17890)</span>
              <span className={`pill ${extractorOnline ? "pill-completed" : "pill-failed"}`}>
                {extractorOnline ? "RUNNING" : "OFFLINE"}
              </span>
            </div>

            <label className="setup-check">
              <input
                type="checkbox"
                checked={autostart}
                onChange={(e) => handleToggleAutostart(e.target.checked)}
              />
              <span>Start DM-Core automatically when Ubuntu logs in</span>
            </label>

            <form
              onSubmit={handleLinkBrowser}
              style={{ display: "flex", flexDirection: "column", gap: 8 }}
            >
              <label>
                Browser Extension ID (Chrome / Brave / Edge)
                <input
                  type="text"
                  placeholder="Paste 32-char ID from chrome://extensions"
                  value={extIdInput}
                  onChange={(e) => setExtIdInput(e.target.value)}
                />
              </label>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setSetupOpen(false)}>
                  Close
                </button>
                <button type="submit" className="btn primary">
                  Link Browser Bridge
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className={`toast ${toast.isError ? "error" : ""}`}>
          {toast.isError ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}