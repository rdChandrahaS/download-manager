import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, DownloadCloud, FolderOpen, Wifi, WifiOff, X } from "lucide-react";
import { DownloadConfirmModal } from "./components/DownloadConfirmModal";
import { DownloadsTable } from "./components/DownloadsTable";
import { InspectorPanel } from "./components/InspectorPanel";
import { BatchModal } from "./components/modals/BatchModal";
import { QueueModal } from "./components/modals/QueueModal";
import { RefreshUrlModal } from "./components/modals/RefreshUrlModal";
import { SiteGrabModal } from "./components/modals/SiteGrabModal";
import { SupportModal } from "./components/modals/SupportModal";
import { SettingsModal } from "./components/SettingsModal";
import { loadSettings, saveSettings, type AppSettings } from "./components/settingsStore";
import { useServices } from "./core/serviceContainer";
import { FEATURE_PLUGINS } from "./features/registry";
import { Sidebar } from "./components/Sidebar";
import { Toolbar } from "./components/Toolbar";
import { useDownloadEngine } from "./hooks/useDownloadEngine";
import { usePlaylistPackages } from "./hooks/usePlaylistPackages";
import type { CategoryKey } from "./types/download";
import { basename, formatBytes, getFileCategory } from "./utils/format";
import "./App.css";

export default function App() {
  const services = useServices();
  const [activePluginId, setActivePluginId] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [category, setCategory] = useState<CategoryKey>("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [droppedUrl, setDroppedUrl] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [refreshOpen, setRefreshOpen] = useState(false);
  const [grabOpen, setGrabOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [dirPromptOpen, setDirPromptOpen] = useState(() => {
    const initial = loadSettings();
    return !initial.defaultDownloadDir.trim() && localStorage.getItem("dm_dir_prompt_done") !== "1";
  });
  const [dirDraft, setDirDraft] = useState("");
  const [globalLimit, setGlobalLimit] = useState("0");

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3500);
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedId(null);
  }, []);

  const {
    tasks,
    liveMap,
    speedHistoryMap,
    daemonOnline,
    extractorOnline,
    queueState,
    autostart,
    refreshList,
    startNow,
    downloadLater,
    addBatch,
    saveQueueConfig,
    toggleQueueRun,
    refreshUrl,
    scanSite,
    queueGrabbedUrls,
    pauseTask,
    stopAllTasks,
    deleteCompletedTasks,
    resumeTask,
    removeTask,
    applyGlobalLimit,
    setTaskLimit,
    openPath,
    openExternalUrl,
    linkBrowser,
    toggleAutostart,
  } = useDownloadEngine(settings, selectedId, clearSelection, showToast);

  const {
    packages: playlistPackages,
    togglePackage,
    dropPackage,
    startPlaylistDownload,
  } = usePlaylistPackages(refreshList, startNow, showToast);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", settings.theme);
    saveSettings(settings);
  }, [settings]);

  const cleanTasks = useMemo(
    () => tasks.filter((t) => !basename(t.filepath).startsWith(".dm_")),
    [tasks]
  );

  const handlePausePackage = useCallback(
    (pkgId: string) => {
      const pkg = playlistPackages.find((p) => p.id === pkgId);
      if (!pkg) return;
      for (const t of cleanTasks) {
        if (pkg.taskIds.includes(t.id) || pkg.filenames.includes(basename(t.filepath))) {
          pauseTask(t.id);
        }
      }
    },
    [cleanTasks, pauseTask, playlistPackages]
  );

  const handleResumePackage = useCallback(
    (pkgId: string) => {
      const pkg = playlistPackages.find((p) => p.id === pkgId);
      if (!pkg) return;
      for (const t of cleanTasks) {
        if (pkg.taskIds.includes(t.id) || pkg.filenames.includes(basename(t.filepath))) {
          resumeTask(t.id);
        }
      }
    },
    [cleanTasks, playlistPackages, resumeTask]
  );

  const handleRemovePackage = useCallback(
    async (pkgId: string) => {
      const pkg = playlistPackages.find((p) => p.id === pkgId);
      if (pkg) {
        for (const t of cleanTasks) {
          if (pkg.taskIds.includes(t.id) || pkg.filenames.includes(basename(t.filepath))) {
            await removeTask(t.id, false);
          }
        }
      }
      dropPackage(pkgId);
    },
    [cleanTasks, dropPackage, playlistPackages, removeTask]
  );

  const visibleTasks = useMemo(() => {
    return cleanTasks.filter((t) => {
      const name = basename(t.filepath);
      if (search.trim() && !name.toLowerCase().includes(search.toLowerCase())) return false;

      if (category === "all") return true;
      if (category === "downloading") return t.status === "DOWNLOADING";
      if (category === "queued") return t.status === "QUEUED";
      if (category === "unfinished") return t.status === "PAUSED" || t.status === "FAILED";
      if (category === "completed") return t.status === "COMPLETED";
      return getFileCategory(t.filepath) === category;
    });
  }, [cleanTasks, category, search]);

  const counts = useMemo(() => {
    const c: Record<CategoryKey, number> = {
      all: cleanTasks.length,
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
    for (const t of cleanTasks) {
      if (t.status === "DOWNLOADING") c.downloading++;
      if (t.status === "QUEUED") c.queued++;
      if (t.status === "PAUSED" || t.status === "FAILED") c.unfinished++;
      if (t.status === "COMPLETED") c.completed++;
      const fc = getFileCategory(t.filepath);
      if (fc !== "all") c[fc]++;
    }
    return c;
  }, [cleanTasks]);

  const totalDownloadedBytes = useMemo(() => {
    return cleanTasks.reduce((sum, t) => {
      const live = liveMap[t.id];
      const done =
        t.status === "COMPLETED" && (live?.total_size ?? t.total_size)
          ? live?.total_size ?? t.total_size ?? 0
          : live?.downloaded_bytes ?? t.downloaded_bytes;
      return sum + done;
    }, 0);
  }, [cleanTasks, liveMap]);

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

  const anyModalOpen =
    addOpen ||
    batchOpen ||
    queueOpen ||
    refreshOpen ||
    grabOpen ||
    setupOpen ||
    supportOpen ||
    dirPromptOpen ||
    activePluginId !== null;

  // Global keyboard shortcuts
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (e.key === "Escape" && anyModalOpen) {
        setAddOpen(false);
        setBatchOpen(false);
        setQueueOpen(false);
        setRefreshOpen(false);
        setGrabOpen(false);
        setSetupOpen(false);
        setSupportOpen(false);
        setActivePluginId(null);
        if (dirPromptOpen) {
          localStorage.setItem("dm_dir_prompt_done", "1");
          setDirPromptOpen(false);
        }
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === "n") {
          e.preventDefault();
          setDroppedUrl("");
          setAddOpen(true);
        } else if (k === "b") {
          e.preventDefault();
          setBatchOpen(true);
        } else if (k === "g") {
          e.preventDefault();
          setGrabOpen(true);
        } else if (k === "f") {
          e.preventDefault();
          searchInputRef.current?.focus();
        } else if (k === ",") {
          e.preventDefault();
          setSetupOpen(true);
        }
        return;
      }

      if (inInput || anyModalOpen || !selectedTask) return;

      if (e.key === " ") {
        e.preventDefault();
        if (selectedTask.status === "DOWNLOADING") {
          pauseTask(selectedTask.id);
        } else if (selectedTask.status !== "COMPLETED") {
          resumeTask(selectedTask.id);
        }
      } else if (e.key === "Delete") {
        e.preventDefault();
        removeTask(selectedTask.id, false);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [anyModalOpen, selectedTask, pauseTask, resumeTask, removeTask]);

  function handleSelectTheme(nextTheme: AppSettings["theme"]) {
    setSettings((prev) => ({ ...prev, theme: nextTheme }));
  }

  function handleUpdateCategoryPath(cat: string, folder: string) {
    setSettings((prev) => ({
      ...prev,
      categoryPaths: { ...prev.categoryPaths, [cat]: folder },
    }));
  }

  const handleCopyUrl = useCallback(
    async (url: string) => {
      try {
        await navigator.clipboard.writeText(url);
        showToast("Download URL copied to clipboard");
      } catch {
        showToast("Unable to access clipboard", true);
      }
    },
    [showToast]
  );

  const handleExportUrls = useCallback(() => {
    const urls = cleanTasks.map((t) => t.url).filter(Boolean);
    if (!urls.length) {
      showToast("No download URLs to export", true);
      return;
    }
    const blob = new Blob([urls.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "download-manager-urls.txt";
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${urls.length} URL(s)`);
  }, [cleanTasks, showToast]);

  const repoUrl = `https://github.com/${settings.updateOwner}/${settings.updateRepo}`;

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const text = (
          e.dataTransfer.getData("text/uri-list") ||
          e.dataTransfer.getData("text/plain") ||
          ""
        ).trim();
        const firstUrl = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find((l) => l.startsWith("http://") || l.startsWith("https://"));
        if (firstUrl) {
          setDroppedUrl(firstUrl);
          setAddOpen(true);
        }
      }}
    >
      <Toolbar
        selectedTask={selectedTask}
        downloadingCount={counts.downloading}
        completedCount={counts.completed}
        queuedCount={counts.queued}
        queueRunning={!!queueState?.running}
        totalSpeedBps={totalSpeedBps}
        globalLimit={globalLimit}
        search={search}
        searchInputRef={searchInputRef}
        theme={settings.theme}
        updateOwner={settings.updateOwner}
        updateRepo={settings.updateRepo}
        onGlobalLimitChange={setGlobalLimit}
        onApplyGlobalLimit={() => applyGlobalLimit(globalLimit)}
        onSearchChange={setSearch}
        onSelectTheme={handleSelectTheme}
        onOpenAdd={() => {
          setDroppedUrl("");
          setAddOpen(true);
        }}
        onResumeSelected={() => selectedTask && resumeTask(selectedTask.id)}
        onPauseSelected={() => selectedTask && pauseTask(selectedTask.id)}
        onStopAll={stopAllTasks}
        onRemoveSelected={() => selectedTask && removeTask(selectedTask.id, false)}
        onClearCompleted={deleteCompletedTasks}
        onOpenBatch={() => setBatchOpen(true)}
        onOpenGrab={() => setGrabOpen(true)}
        onOpenQueue={() => setQueueOpen(true)}
        onOpenRefreshUrl={() => setRefreshOpen(true)}
        onOpenFolder={() => selectedTask && openPath(selectedTask.filepath, true)}
        onRefreshList={refreshList}
        onOpenSettings={() => setSetupOpen(true)}
        onOpenSupport={() => setSupportOpen(true)}
        onOpenPlugin={(id) => setActivePluginId(id)}
        onNotify={showToast}
      />

      <div className="workspace">
        <Sidebar
          activeCategory={category}
          counts={counts}
          totalDownloadedBytes={totalDownloadedBytes}
          onSelectCategory={setCategory}
          onOpenSupport={() => setSupportOpen(true)}
        />

        <main className="main-pane">
          <DownloadsTable
            tasks={visibleTasks}
            packages={playlistPackages}
            liveMap={liveMap}
            selectedId={selectedId}
            daemonOnline={daemonOnline}
            onSelectTask={setSelectedId}
            onResumeTask={resumeTask}
            onPauseTask={pauseTask}
            onRemoveTask={removeTask}
            onOpenRefreshUrl={(id) => {
              setSelectedId(id);
              setRefreshOpen(true);
            }}
            onOpenCompletedFile={(filepath) => openPath(filepath, false)}
            onOpenFolder={(filepath) => openPath(filepath, true)}
            onCopyUrl={handleCopyUrl}
            onTogglePackage={togglePackage}
            onPausePackage={handlePausePackage}
            onResumePackage={handleResumePackage}
            onRemovePackage={handleRemovePackage}
            onOpenAdd={() => {
              setDroppedUrl("");
              setAddOpen(true);
            }}
            onOpenBatch={() => setBatchOpen(true)}
            onOpenGrab={() => setGrabOpen(true)}
          />

          {selectedTask && (
            <InspectorPanel
              task={selectedTask}
              live={selectedLive}
              speedHistory={speedHistoryMap[selectedTask.id] || []}
              onOpenRefreshUrl={() => setRefreshOpen(true)}
              onOpenFile={(filepath) => openPath(filepath, false)}
              onOpenFolder={(filepath) => openPath(filepath, true)}
              onDeleteFile={(id) => removeTask(id, true)}
              onCopyUrl={handleCopyUrl}
              onSetTaskLimit={setTaskLimit}
            />
          )}
        </main>
      </div>

      <footer className="statusbar">
        <div className="status-left">
          <span className={`daemon-dot ${daemonOnline ? "online" : "offline"}`}>
            {daemonOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
            {daemonOnline ? "Engine Connected" : "Engine Offline"}
          </span>
          <span className={`daemon-dot ${extractorOnline ? "online" : "offline"}`}>
            {extractorOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
            {extractorOnline ? "Media Extractor Online" : "Media Extractor Offline"}
          </span>
          {queueState?.running && (
            <span className="queue-pill-live">
              Queue Active ({queueState.queued_count} waiting)
            </span>
          )}
        </div>
        <div className="status-right">
          <span>Active: {counts.downloading}</span>
          <span>Completed: {counts.completed}</span>
          <span className={`mono ${counts.downloading > 0 ? "status-speed-live" : ""}`}>
            Speed: {formatBytes(totalSpeedBps)}/s
          </span>
        </div>
      </footer>

      {dragActive && (
        <div className="drop-overlay">
          <div className="drop-overlay-card">
            <DownloadCloud size={36} />
            <strong>Drop URL to Download</strong>
            <span>Release anywhere to open the New Download dialog</span>
          </div>
        </div>
      )}

      {addOpen && (
        <DownloadConfirmModal
          settings={settings}
          initialUrl={droppedUrl}
          onUpdateCategoryPath={handleUpdateCategoryPath}
          onStartNow={startNow}
          onStartPlaylist={startPlaylistDownload}
          onDownloadLater={downloadLater}
          onClose={() => {
            setAddOpen(false);
            setDroppedUrl("");
          }}
        />
      )}

      {batchOpen && (
        <BatchModal
          onSubmit={async (patternOrUrls, startImmediately) => {
            try {
              await addBatch(patternOrUrls, startImmediately);
            } catch (err) {
              showToast(String(err), true);
              throw err;
            }
          }}
          onClose={() => setBatchOpen(false)}
        />
      )}

      {queueOpen && (
        <QueueModal
          queueState={queueState}
          onSaveConfig={saveQueueConfig}
          onToggleRun={toggleQueueRun}
          onClose={() => setQueueOpen(false)}
        />
      )}

      {refreshOpen && selectedTask && (
        <RefreshUrlModal
          task={selectedTask}
          onOpenExternalUrl={openExternalUrl}
          onSubmit={async (newUrl) => {
            try {
              await refreshUrl(selectedTask.id, newUrl, selectedTask.referer);
            } catch (err) {
              showToast(String(err), true);
              throw err;
            }
          }}
          onClose={() => setRefreshOpen(false)}
        />
      )}

      {grabOpen && (
        <SiteGrabModal
          onScan={async (params) => {
            try {
              return await scanSite(params);
            } catch (err) {
              showToast(String(err), true);
              throw err;
            }
          }}
          onQueueUrls={async (urls) => {
            try {
              await queueGrabbedUrls(urls);
            } catch (err) {
              showToast(String(err), true);
              throw err;
            }
          }}
          onEmptyScan={(pagesScanned) =>
            showToast(`Scanned ${pagesScanned} pages — no matching files found`)
          }
          onClose={() => setGrabOpen(false)}
        />
      )}

      {setupOpen && (
        <SettingsModal
          settings={settings}
          daemonOnline={daemonOnline}
          extractorOnline={extractorOnline}
          autostart={autostart}
          onSave={(next) => {
            setSettings(next);
            showToast("Configuration saved");
          }}
          onToggleAutostart={toggleAutostart}
          onLinkBrowser={linkBrowser}
          onOpenSupport={() => {
            setSetupOpen(false);
            setSupportOpen(true);
          }}
          onExportUrls={handleExportUrls}
          onNotify={showToast}
          onClose={() => setSetupOpen(false)}
        />
      )}

      {supportOpen && (
        <SupportModal
          coffeeUrl={settings.coffeeUrl}
          repoUrl={repoUrl}
          onOpenExternalUrl={openExternalUrl}
          onClose={() => setSupportOpen(false)}
        />
      )}

      {dirPromptOpen && (
        <div
          className="modal-backdrop"
          onClick={() => {
            localStorage.setItem("dm_dir_prompt_done", "1");
            setDirPromptOpen(false);
          }}
        >
          <form
            className="modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const chosen = dirDraft.trim();
              localStorage.setItem("dm_dir_prompt_done", "1");
              if (chosen) {
                setSettings((prev) => ({ ...prev, defaultDownloadDir: chosen }));
                showToast(`Default download folder set to ${chosen}`);
              }
              setDirPromptOpen(false);
            }}
          >
            <div className="modal-head">
              <div className="modal-title-group">
                <FolderOpen size={17} className="accent-icon" />
                <h3>Choose Default Download Directory</h3>
              </div>
              <button
                type="button"
                className="btn icon-only"
                onClick={() => {
                  localStorage.setItem("dm_dir_prompt_done", "1");
                  setDirPromptOpen(false);
                }}
              >
                <X size={16} />
              </button>
            </div>

            <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>
              Paste a folder path or click <strong>Browse...</strong> to pick your base download directory.
              Downloads will be organized automatically into subfolders under{" "}
              <code>&lt;folder&gt;/downloads/</code> (<code>videos</code>, <code>audio</code>,{" "}
              <code>compressed</code>, <code>documents</code>, <code>programs</code>,{" "}
              <code>images</code>, <code>files</code>).
            </p>

            <label>
              Default Download Directory
              <div className="url-input-row">
                <input
                  type="text"
                  autoFocus
                  placeholder="e.g. /home/user/Media or D:\Media"
                  value={dirDraft}
                  onChange={(e) => setDirDraft(e.target.value)}
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className="btn small"
                  onClick={async () => {
                    try {
                      const picked = await services.media.pickFolder();
                      if (picked) setDirDraft(picked);
                    } catch {
                      showToast("Could not open folder picker — paste a path manually", true);
                    }
                  }}
                >
                  <FolderOpen size={13} /> Browse...
                </button>
              </div>
            </label>

            <div className="modal-actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  localStorage.setItem("dm_dir_prompt_done", "1");
                  setDirPromptOpen(false);
                }}
              >
                Use System Downloads
              </button>
              <button type="submit" className="btn primary" disabled={!dirDraft.trim()}>
                Save Directory
              </button>
            </div>
          </form>
        </div>
      )}

      {activePluginId &&
        (() => {
          const plugin = FEATURE_PLUGINS.find((p) => p.id === activePluginId);
          return plugin
            ? plugin.renderModal({
                settings,
                gateway: services.gateway,
                media: services.media,
                notify: showToast,
                refreshList,
                close: () => setActivePluginId(null),
              })
            : null;
        })()}

      {toast && (
        <div className={`toast ${toast.isError ? "error" : ""}`}>
          {toast.isError ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}