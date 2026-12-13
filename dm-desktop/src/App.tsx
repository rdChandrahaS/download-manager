import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Wifi, WifiOff } from "lucide-react";
import { DownloadConfirmModal } from "./components/DownloadConfirmModal";
import { DownloadsTable } from "./components/DownloadsTable";
import { InspectorPanel } from "./components/InspectorPanel";
import { BatchModal } from "./components/modals/BatchModal";
import { QueueModal } from "./components/modals/QueueModal";
import { RefreshUrlModal } from "./components/modals/RefreshUrlModal";
import { SiteGrabModal } from "./components/modals/SiteGrabModal";
import { SettingsModal } from "./components/SettingsModal";
import { loadSettings, saveSettings, type AppSettings } from "./components/settingsStore";
import { Sidebar } from "./components/Sidebar";
import { Toolbar } from "./components/Toolbar";
import { UpdateBanner } from "./components/UpdateBanner";
import { useDownloadEngine } from "./hooks/useDownloadEngine";
import type { CategoryKey } from "./types/download";
import { basename, formatBytes, getFileCategory } from "./utils/format";
import "./App.css";

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [category, setCategory] = useState<CategoryKey>("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [refreshOpen, setRefreshOpen] = useState(false);
  const [grabOpen, setGrabOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [globalLimit, setGlobalLimit] = useState("0");

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    setTimeout(() => setToast(null), 3500);
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedId(null);
  }, []);

  const {
    tasks,
    liveMap,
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
    openPath,
    openExternalUrl,
    linkBrowser,
    toggleAutostart,
  } = useDownloadEngine(settings, selectedId, clearSelection, showToast);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", settings.theme);
    saveSettings(settings);
  }, [settings]);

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

  function toggleTheme() {
    setSettings((prev) => ({ ...prev, theme: prev.theme === "dark" ? "light" : "dark" }));
  }

  function handleUpdateCategoryPath(cat: string, folder: string) {
    setSettings((prev) => ({
      ...prev,
      categoryPaths: { ...prev.categoryPaths, [cat]: folder },
    }));
  }

  return (
    <div className="app-shell">
      <Toolbar
        selectedTask={selectedTask}
        downloadingCount={counts.downloading}
        completedCount={counts.completed}
        queuedCount={counts.queued}
        queueRunning={!!queueState?.running}
        globalLimit={globalLimit}
        search={search}
        theme={settings.theme}
        onGlobalLimitChange={setGlobalLimit}
        onApplyGlobalLimit={() => applyGlobalLimit(globalLimit)}
        onSearchChange={setSearch}
        onToggleTheme={toggleTheme}
        onOpenAdd={() => setAddOpen(true)}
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
      />

      <div className="workspace">
        <Sidebar
          activeCategory={category}
          counts={counts}
          onSelectCategory={setCategory}
        />

        <main className="main-pane">
          <DownloadsTable
            tasks={visibleTasks}
            liveMap={liveMap}
            selectedId={selectedId}
            daemonOnline={daemonOnline}
            onSelectTask={setSelectedId}
            onOpenCompletedFile={(filepath) => openPath(filepath, false)}
          />

          {selectedTask && (
            <InspectorPanel
              task={selectedTask}
              live={selectedLive}
              onOpenRefreshUrl={() => setRefreshOpen(true)}
              onOpenFile={(filepath) => openPath(filepath, false)}
              onDeleteFile={(id) => removeTask(id, true)}
            />
          )}
        </main>
      </div>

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
          <UpdateBanner owner="YOUR_GITHUB_OWNER" repo="YOUR_GITHUB_REPO" />
          <span>Active: {counts.downloading}</span>
          <span>Total Speed: {formatBytes(totalSpeedBps)}/s</span>
        </div>
      </footer>

      {addOpen && (
        <DownloadConfirmModal
          settings={settings}
          onUpdateCategoryPath={handleUpdateCategoryPath}
          onStartNow={startNow}
          onDownloadLater={downloadLater}
          onClose={() => setAddOpen(false)}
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
          onClose={() => setSetupOpen(false)}
        />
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