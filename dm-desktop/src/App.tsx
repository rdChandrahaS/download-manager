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
  ListPlus,
  Globe,
  CalendarClock,
  Link2,
  ExternalLink,
  X,
} from "lucide-react";
import "./App.css";

type DownloadStatus = "QUEUED" | "DOWNLOADING" | "PAUSED" | "COMPLETED" | "FAILED";
type CategoryKey =
  | "all"
  | "downloading"
  | "queued"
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
  referer: string | null;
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

interface QueueState {
  running: boolean;
  queued_count: number;
  active_count: number;
  config: {
    max_concurrent: number;
    start_time: string | null;
    stop_time: string | null;
    power_action: "none" | "suspend" | "power_off";
  };
}

interface GrabbedFile {
  url: string;
  filename: string;
  ext: string;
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
  const [queueState, setQueueState] = useState<QueueState | null>(null);
  const [category, setCategory] = useState<CategoryKey>("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  // Add URL modal
  const [addOpen, setAddOpen] = useState(false);
  const [newUrl, setNewUrl] = useState("");
  const [newFilename, setNewFilename] = useState("");
  const [newConns, setNewConns] = useState(8);
  const [newLimit, setNewLimit] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // Batch modal
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchText, setBatchText] = useState("");
  const [batchStartNow, setBatchStartNow] = useState(true);

  // Queue Scheduler modal
  const [queueOpen, setQueueOpen] = useState(false);
  const [qMaxConc, setQMaxConc] = useState(2);
  const [qStartTime, setQStartTime] = useState("");
  const [qStopTime, setQStopTime] = useState("");
  const [qPower, setQPower] = useState<"none" | "suspend" | "power_off">("none");

  // Expired-Link Refresh modal
  const [refreshOpen, setRefreshOpen] = useState(false);
  const [refreshUrlInput, setRefreshUrlInput] = useState("");

  // Site Grabber modal
  const [grabOpen, setGrabOpen] = useState(false);
  const [grabUrl, setGrabUrl] = useState("");
  const [grabDepth, setGrabDepth] = useState(2);
  const [grabExts, setGrabExts] = useState("pdf, zip, jpg, png, mp4, mp3");
  const [grabSameDomain, setGrabSameDomain] = useState(true);
  const [grabbing, setGrabbing] = useState(false);
  const [grabbedFiles, setGrabbedFiles] = useState<GrabbedFile[]>([]);
  const [grabSelected, setGrabSelected] = useState<Record<string, boolean>>({});
  const [grabPagesScanned, setGrabPagesScanned] = useState(0);

  // Global speed limiter
  const [globalLimit, setGlobalLimit] = useState("0");

  // Setup modal
  const [setupOpen, setSetupOpen] = useState(false);
  const [extIdInput, setExtIdInput] = useState("");
  const [autostart, setAutostart] = useState(false);

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    setTimeout(() => setToast(null), 3500);
  }, []);

  const refreshList = useCallback(async () => {
    const [listRes, healthRes, queueRes] = await Promise.allSettled([
      invoke<TaskSummary[]>("list_downloads"),
      invoke<ServiceHealth>("get_service_health"),
      invoke<QueueState>("get_queue_status"),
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

    if (queueRes.status === "fulfilled") {
      setQueueState(queueRes.value);
    }
  }, []);

  useEffect(() => {
    invoke<boolean>("get_autostart").then(setAutostart).catch(() => {});
  }, []);

  useEffect(() => {
    refreshList();
    const poll = setInterval(refreshList, 3500);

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
      if (category === "queued") return t.status === "QUEUED";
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
      queued: 0,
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
      if (t.status === "QUEUED") c.queued++;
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

  function openQueueModal() {
    if (queueState) {
      setQMaxConc(queueState.config.max_concurrent);
      setQStartTime(queueState.config.start_time || "");
      setQStopTime(queueState.config.stop_time || "");
      setQPower(queueState.config.power_action);
    }
    setQueueOpen(true);
  }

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

  async function handleBatchSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!batchText.trim()) return;
    setSubmitting(true);
    try {
      const resp = await invoke<{ message?: string }>("add_batch", {
        patternOrUrls: batchText,
        connections: 8,
        startImmediately: batchStartNow,
      });
      setBatchOpen(false);
      setBatchText("");
      showToast(resp.message || "Batch queued");
      refreshList();
    } catch (err) {
      showToast(String(err), true);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveQueueConfig(e: React.FormEvent) {
    e.preventDefault();
    try {
      const qs = await invoke<QueueState>("set_queue_config", {
        maxConcurrent: qMaxConc,
        startTime: qStartTime.trim() || null,
        stopTime: qStopTime.trim() || null,
        powerAction: qPower,
      });
      setQueueState(qs);
      showToast("Queue schedule saved");
    } catch (err) {
      showToast(String(err), true);
    }
  }

  async function handleToggleQueueRun() {
    try {
      const cmd = queueState?.running ? "stop_queue" : "start_queue";
      const qs = await invoke<QueueState>(cmd);
      setQueueState(qs);
      showToast(qs.running ? "Queue started" : "Queue stopped");
      refreshList();
    } catch (err) {
      showToast(String(err), true);
    }
  }

  async function handleRefreshUrlSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTask || !refreshUrlInput.trim()) return;
    setSubmitting(true);
    try {
      const resp = await invoke<{ message?: string }>("refresh_download_url", {
        id: selectedTask.id,
        newUrl: refreshUrlInput.trim(),
        referer: selectedTask.referer,
        connections: 8,
      });
      setRefreshOpen(false);
      setRefreshUrlInput("");
      showToast(resp.message || "Link refreshed & resuming");
      refreshList();
    } catch (err) {
      showToast(String(err), true);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSiteGrabScan(e: React.FormEvent) {
    e.preventDefault();
    if (!grabUrl.trim()) return;
    setGrabbing(true);
    setGrabbedFiles([]);
    setGrabSelected({});
    try {
      const exts = grabExts
        .split(/[\s,;]+/)
        .map((s) => s.trim().replace(/^\.+/, "").toLowerCase())
        .filter(Boolean);
      const res = await invoke<{ files: GrabbedFile[]; pages_scanned: number }>("site_grab", {
        url: grabUrl.trim(),
        maxDepth: grabDepth,
        sameDomain: grabSameDomain,
        extensions: exts,
        maxPages: 30,
      });
      setGrabbedFiles(res.files || []);
      setGrabPagesScanned(res.pages_scanned || 0);
      const allSel: Record<string, boolean> = {};
      for (const f of res.files || []) allSel[f.url] = true;
      setGrabSelected(allSel);
      if (!(res.files || []).length) {
        showToast(`Scanned ${res.pages_scanned} pages — no matching files found`);
      }
    } catch (err) {
      showToast(String(err), true);
    } finally {
      setGrabbing(false);
    }
  }

  async function handleQueueGrabbedFiles() {
    const urls = grabbedFiles.filter((f) => grabSelected[f.url]).map((f) => f.url);
    if (!urls.length) return;
    try {
      const resp = await invoke<{ message?: string }>("add_batch", {
        patternOrUrls: urls.join("\n"),
        connections: 8,
        startImmediately: true,
      });
      setGrabOpen(false);
      showToast(resp.message || `Queued ${urls.length} files`);
      refreshList();
    } catch (err) {
      showToast(String(err), true);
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

  async function handleOpenExternalUrl(url: string) {
    try {
      await invoke("open_external_url", { url });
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
    { key: "queued", label: "Queued", icon: <CalendarClock size={15} /> },
    { key: "unfinished", label: "Paused / Failed", icon: <Clock size={15} /> },
    { key: "completed", label: "Completed", icon: <CheckCircle2 size={15} /> },
    { key: "video", label: "Video", icon: <FileVideo size={15} />, section: "Categories" },
    { key: "audio", label: "Music & Audio", icon: <FileAudio size={15} /> },
    { key: "compressed", label: "Compressed", icon: <FileArchive size={15} /> },
    { key: "programs", label: "Programs", icon: <Cpu size={15} /> },
    { key: "documents", label: "Documents", icon: <FileText size={15} /> },
    { key: "images", label: "Images", icon: <ImageIcon size={15} /> },
  ];

  const selectedGrabCount = grabbedFiles.filter((f) => grabSelected[f.url]).length;

  return (
    <div className="app-shell">
      {/* Top Toolbar */}
      <header className="toolbar">
        <div className="toolbar-left">
          <button className="btn primary" onClick={() => setAddOpen(true)}>
            <Plus size={15} /> Add URL
          </button>
          <button className="btn" onClick={() => setBatchOpen(true)} title="Batch Wildcard / Multi-URL">
            <ListPlus size={14} /> Batch
          </button>
          <button className="btn" onClick={() => setGrabOpen(true)} title="Site Grabber Spider">
            <Globe size={14} /> Grabber
          </button>
          <button
            className={`btn ${queueState?.running ? "active-btn" : ""}`}
            onClick={openQueueModal}
            title="Queue Scheduler & Power Actions"
          >
            <CalendarClock size={14} /> Queue
            {counts.queued > 0 && <span className="mini-badge">{counts.queued}</span>}
          </button>
          <span className="v-sep" />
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
            className="btn"
            disabled={!selectedTask || selectedTask.status === "DOWNLOADING" || selectedTask.status === "COMPLETED"}
            onClick={() => {
              setRefreshUrlInput("");
              setRefreshOpen(true);
            }}
            title="Refresh Expired Download Link"
          >
            <Link2 size={14} /> Refresh Link
          </button>
          <button
            className="btn danger icon-only"
            disabled={!selectedTask}
            onClick={() => selectedTask && handleRemove(selectedTask.id, false)}
            title="Remove from list"
          >
            <Trash2 size={14} />
          </button>
          <button
            className="btn icon-only"
            disabled={!selectedTask}
            onClick={() => selectedTask && handleOpenPath(selectedTask.filepath, true)}
            title="Open containing folder"
          >
            <FolderOpen size={14} />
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

          <button className="btn icon-only" onClick={() => setSetupOpen(true)} title="Services & Browser Setup">
            <Settings size={14} />
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="workspace">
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
                        ? "No downloads in this category. Use Add URL, Batch, Grabber, or the browser catcher."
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

          {selectedTask && (
            <section className="inspector">
              <div className="inspector-head">
                <div>
                  <strong>{basename(selectedTask.filepath)}</strong>
                  <span className="inspector-sub">{selectedTask.filepath}</span>
                </div>
                <div className="inspector-actions">
                  {(selectedTask.status === "PAUSED" || selectedTask.status === "FAILED") && (
                    <button
                      className="btn small"
                      onClick={() => {
                        setRefreshUrlInput("");
                        setRefreshOpen(true);
                      }}
                    >
                      <Link2 size={12} /> Refresh Address
                    </button>
                  )}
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
            {daemonOnline ? "dm-core connected" : "dm-core offline"}
          </span>
          <span
            className={`daemon-dot ${extractorOnline ? "online" : "offline"}`}
            style={{ marginLeft: 14 }}
          >
            {extractorOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
            {extractorOnline ? "dm-extractor online" : "dm-extractor offline"}
          </span>
          {queueState?.running && (
            <span className="queue-pill-live" style={{ marginLeft: 14 }}>
              Queue Active ({queueState.queued_count} waiting)
            </span>
          )}
        </div>
        <div className="status-right">
          <span>Active: {counts.downloading}</span>
          <span>Total Speed: {formatBytes(totalSpeedBps)}/s</span>
        </div>
      </footer>

      {/* 1. Add URL Modal */}
      {addOpen && (
        <div className="modal-backdrop" onClick={() => setAddOpen(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleAddSubmit}>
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
                placeholder="[https://example.com/file.zip](https://example.com/file.zip)"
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

      {/* 2. Batch Wildcard & Multi-URL Modal */}
      {batchOpen && (
        <div className="modal-backdrop" onClick={() => setBatchOpen(false)}>
          <form className="modal modal-wide" onClick={(e) => e.stopPropagation()} onSubmit={handleBatchSubmit}>
            <div className="modal-head">
              <h3>Batch Download Generator</h3>
              <button type="button" className="btn icon-only" onClick={() => setBatchOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <label>
              URLs or Wildcard Patterns (one per line)
              <textarea
                rows={6}
                required
                autoFocus
                placeholder={"[https://example.com/chapter](https://example.com/chapter)_[001-050].jpg\n[https://example.com/archive](https://example.com/archive)_[a-f].zip"}
                value={batchText}
                onChange={(e) => setBatchText(e.target.value)}
              />
            </label>
            <label className="setup-check">
              <input
                type="checkbox"
                checked={batchStartNow}
                onChange={(e) => setBatchStartNow(e.target.checked)}
              />
              <span>Start queue scheduler immediately after adding</span>
            </label>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setBatchOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={submitting}>
                {submitting ? "Adding..." : "Add to Queue"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 3. Queue Scheduler & Power Actions Modal */}
      {queueOpen && (
        <div className="modal-backdrop" onClick={() => setQueueOpen(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleSaveQueueConfig}>
            <div className="modal-head">
              <h3>Queue Scheduler &amp; Power Actions</h3>
              <button type="button" className="btn icon-only" onClick={() => setQueueOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <div className="setup-row">
              <span>
                Queue Status ({queueState?.queued_count ?? 0} waiting, {queueState?.active_count ?? 0} active)
              </span>
              <button
                type="button"
                className={`btn small ${queueState?.running ? "danger" : "primary"}`}
                onClick={handleToggleQueueRun}
              >
                {queueState?.running ? "Stop Queue" : "Start Queue Now"}
              </button>
            </div>

            <label>
              Max Simultaneous Downloads (1-10)
              <input
                type="number"
                min={1}
                max={10}
                value={qMaxConc}
                onChange={(e) => setQMaxConc(parseInt(e.target.value || "2", 10))}
              />
            </label>

            <div className="modal-row">
              <label>
                Auto-Start Time (24h HH:MM)
                <input
                  type="time"
                  value={qStartTime}
                  onChange={(e) => setQStartTime(e.target.value)}
                />
              </label>
              <label>
                Auto-Stop Time (24h HH:MM)
                <input
                  type="time"
                  value={qStopTime}
                  onChange={(e) => setQStopTime(e.target.value)}
                />
              </label>
            </div>

            <label>
              When Queue Finishes
              <select
                value={qPower}
                onChange={(e) => setQPower(e.target.value as "none" | "suspend" | "power_off")}
              >
                <option value="none">Do Nothing</option>
                <option value="suspend">Suspend Ubuntu (Sleep)</option>
                <option value="power_off">Power Off Computer</option>
              </select>
            </label>

            <div className="modal-actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setQStartTime("");
                  setQStopTime("");
                }}
              >
                Clear Times
              </button>
              <button type="submit" className="btn primary">
                Save Schedule
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 4. Expired-Link Refresh Modal */}
      {refreshOpen && selectedTask && (
        <div className="modal-backdrop" onClick={() => setRefreshOpen(false)}>
          <form className="modal modal-wide" onClick={(e) => e.stopPropagation()} onSubmit={handleRefreshUrlSubmit}>
            <div className="modal-head">
              <h3>Refresh Expired Download Link (#{selectedTask.id})</h3>
              <button type="button" className="btn icon-only" onClick={() => setRefreshOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="inspector-sub">
              File: <b>{basename(selectedTask.filepath)}</b> ({formatBytes(selectedTask.downloaded_bytes)} /{" "}
              {formatBytes(selectedTask.total_size)} saved)
            </div>
            {selectedTask.referer && (
              <div className="setup-row">
                <span className="truncate-url">Source page: {selectedTask.referer}</span>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => selectedTask.referer && handleOpenExternalUrl(selectedTask.referer)}
                >
                  <ExternalLink size={12} /> Open Page
                </button>
              </div>
            )}
            <label>
              Fresh Download URL (size will be verified before resuming)
              <input
                type="url"
                required
                autoFocus
                placeholder="Paste the new signed download URL here..."
                value={refreshUrlInput}
                onChange={(e) => setRefreshUrlInput(e.target.value)}
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setRefreshOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={submitting}>
                {submitting ? "Verifying..." : "Verify & Resume"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 5. Site Grabber Modal */}
      {grabOpen && (
        <div className="modal-backdrop" onClick={() => setGrabOpen(false)}>
          <div className="modal modal-xl" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Site Grabber (Website Spider)</h3>
              <button type="button" className="btn icon-only" onClick={() => setGrabOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSiteGrabScan} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <label>
                Start Webpage URL
                <input
                  type="url"
                  required
                  autoFocus
                  placeholder="[https://example.com/gallery/](https://example.com/gallery/)"
                  value={grabUrl}
                  onChange={(e) => setGrabUrl(e.target.value)}
                />
              </label>

              <div className="modal-row">
                <label>
                  File Extensions (comma-separated)
                  <input
                    type="text"
                    value={grabExts}
                    onChange={(e) => setGrabExts(e.target.value)}
                  />
                </label>
                <label>
                  Crawl Depth (1-3)
                  <input
                    type="number"
                    min={1}
                    max={3}
                    value={grabDepth}
                    onChange={(e) => setGrabDepth(parseInt(e.target.value || "2", 10))}
                  />
                </label>
              </div>

              <div className="setup-row">
                <label className="setup-check">
                  <input
                    type="checkbox"
                    checked={grabSameDomain}
                    onChange={(e) => setGrabSameDomain(e.target.checked)}
                  />
                  <span>Stay on same domain only</span>
                </label>
                <button type="submit" className="btn primary small" disabled={grabbing}>
                  {grabbing ? "Crawling..." : "Scan Site"}
                </button>
              </div>
            </form>

            {grabbedFiles.length > 0 && (
              <>
                <div className="setup-row">
                  <span>
                    Found <b>{grabbedFiles.length}</b> files across {grabPagesScanned} pages ({selectedGrabCount}{" "}
                    selected)
                  </span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        const next: Record<string, boolean> = {};
                        const selectAll = selectedGrabCount < grabbedFiles.length;
                        for (const f of grabbedFiles) next[f.url] = selectAll;
                        setGrabSelected(next);
                      }}
                    >
                      {selectedGrabCount < grabbedFiles.length ? "Select All" : "Unselect All"}
                    </button>
                    <button
                      type="button"
                      className="btn small primary"
                      disabled={selectedGrabCount === 0}
                      onClick={handleQueueGrabbedFiles}
                    >
                      Queue Selected ({selectedGrabCount})
                    </button>
                  </div>
                </div>

                <div className="grab-list">
                  {grabbedFiles.map((f) => (
                    <label key={f.url} className="grab-row">
                      <input
                        type="checkbox"
                        checked={!!grabSelected[f.url]}
                        onChange={(e) =>
                          setGrabSelected((prev) => ({ ...prev, [f.url]: e.target.checked }))
                        }
                      />
                      <span className="pill pill-queued">{f.ext.toUpperCase()}</span>
                      <span className="fname" title={f.url}>
                        {f.filename}
                      </span>
                    </label>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* 6. Setup & Microservices Modal */}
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

            <form onSubmit={handleLinkBrowser} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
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

      {toast && (
        <div className={`toast ${toast.isError ? "error" : ""}`}>
          {toast.isError ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
