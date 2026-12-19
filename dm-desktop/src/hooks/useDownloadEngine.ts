import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  normalizeProxyUrl,
  resolveCategoryOutputDir,
  type AppSettings,
} from "../components/settingsStore";
import type {
  GrabbedFile,
  QueueState,
  ServiceHealth,
  TaskProgress,
  TaskSummary,
} from "../types/download";
import { playNotificationSound } from "../utils/sound";

const MAX_SPEED_SAMPLES = 40;

export function useDownloadEngine(
  settings: AppSettings,
  selectedId: number | null,
  onClearSelection: () => void,
  showToast: (text: string, isError?: boolean) => void
) {
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [liveMap, setLiveMap] = useState<Record<number, TaskProgress>>({});
  const [speedHistoryMap, setSpeedHistoryMap] = useState<Record<number, number[]>>({});
  const [daemonOnline, setDaemonOnline] = useState<boolean>(false);
  const [extractorOnline, setExtractorOnline] = useState<boolean>(false);
  const [queueState, setQueueState] = useState<QueueState | null>(null);
  const [autostart, setAutostart] = useState<boolean>(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const lastStatusRef = useRef<Record<number, string>>({});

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

      if (p.status === "DOWNLOADING") {
        setSpeedHistoryMap((prev) => {
          const cur = prev[p.download_id] || [];
          const next = [...cur, p.speed_bps].slice(-MAX_SPEED_SAMPLES);
          return { ...prev, [p.download_id]: next };
        });
      }

      const prevSt = lastStatusRef.current[p.download_id];
      if (prevSt && prevSt !== p.status) {
        if (p.status === "COMPLETED" && settingsRef.current.soundOnComplete) {
          playNotificationSound("complete");
        } else if (p.status === "FAILED" && settingsRef.current.soundOnFail) {
          playNotificationSound("fail");
        }
      }
      lastStatusRef.current[p.download_id] = p.status;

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

  const startNow = useCallback(
    async (payload: {
      url: string;
      output: string | null;
      filename: string | null;
      connections: number;
      limitKbps: number;
    }) => {
      const targetName = payload.filename || payload.url;
      const resolvedOutput = resolveCategoryOutputDir(targetName, settings, payload.output);
      const proxyUrl = normalizeProxyUrl(settings.proxyUrl, settings);

      try {
        await invoke("add_download", {
          url: payload.url,
          output: resolvedOutput ?? null,
          filename: payload.filename,
          connections: payload.connections,
          limitKbps: payload.limitKbps,
          proxyUrl,
        });
        showToast("Download started");
        refreshList();
      } catch (err) {
        showToast(String(err), true);
        throw err;
      }
    },
    [refreshList, settings, showToast]
  );

  const downloadLater = useCallback(
    async (url: string) => {
      const proxyUrl = normalizeProxyUrl(settings.proxyUrl, settings);
      try {
        await invoke("add_batch", {
          patternOrUrls: url,
          connections: settings.defaultConnections,
          startImmediately: false,
          proxyUrl,
        });
        showToast("Added to Queue (Download Later)");
        refreshList();
      } catch (err) {
        showToast(String(err), true);
        throw err;
      }
    },
    [refreshList, settings, showToast]
  );

  const addBatch = useCallback(
    async (patternOrUrls: string, startImmediately: boolean) => {
      const proxyUrl = normalizeProxyUrl(settings.proxyUrl, settings);
      const resp = await invoke<{ message?: string }>("add_batch", {
        patternOrUrls,
        connections: settings.defaultConnections,
        startImmediately,
        proxyUrl,
      });
      showToast(resp.message || "Batch queued");
      refreshList();
    },
    [refreshList, settings, showToast]
  );

  const saveQueueConfig = useCallback(
    async (cfg: {
      maxConcurrent: number;
      startTime: string | null;
      stopTime: string | null;
      powerAction: "none" | "suspend" | "power_off";
    }) => {
      try {
        const qs = await invoke<QueueState>("set_queue_config", cfg);
        setQueueState(qs);
        showToast("Queue schedule saved");
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [showToast]
  );

  const toggleQueueRun = useCallback(async () => {
    try {
      const cmd = queueState?.running ? "stop_queue" : "start_queue";
      const qs = await invoke<QueueState>(cmd);
      setQueueState(qs);
      showToast(qs.running ? "Queue started" : "Queue stopped");
      refreshList();
    } catch (err) {
      showToast(String(err), true);
    }
  }, [queueState?.running, refreshList, showToast]);

  const refreshUrl = useCallback(
    async (id: number, newUrl: string, referer: string | null) => {
      const proxyUrl = normalizeProxyUrl(settings.proxyUrl, settings);
      const resp = await invoke<{ message?: string }>("refresh_download_url", {
        id,
        newUrl,
        referer,
        connections: settings.defaultConnections,
        proxyUrl,
      });
      showToast(resp.message || "Link refreshed & resuming");
      refreshList();
    },
    [refreshList, settings, showToast]
  );

  const scanSite = useCallback(
    async (params: {
      url: string;
      maxDepth: number;
      sameDomain: boolean;
      extensions: string[];
      maxPages: number;
    }) => {
      const proxyUrl = normalizeProxyUrl(settings.proxyUrl, settings);
      const res = await invoke<{ files: GrabbedFile[]; pages_scanned: number }>(
        "site_grab",
        { ...params, proxyUrl }
      );
      return {
        files: res.files || [],
        pagesScanned: res.pages_scanned || 0,
      };
    },
    [settings]
  );

  const queueGrabbedUrls = useCallback(
    async (urls: string[]) => {
      const proxyUrl = normalizeProxyUrl(settings.proxyUrl, settings);
      const resp = await invoke<{ message?: string }>("add_batch", {
        patternOrUrls: urls.join("\n"),
        connections: settings.defaultConnections,
        startImmediately: true,
        proxyUrl,
      });
      showToast(resp.message || `Queued ${urls.length} files`);
      refreshList();
    },
    [refreshList, settings, showToast]
  );

  const pauseTask = useCallback(
    async (id: number) => {
      try {
        await invoke("pause_download", { id });
        showToast(`Paused task #${id}`);
        refreshList();
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [refreshList, showToast]
  );

  const stopAllTasks = useCallback(async () => {
    const active = tasks.filter((t) => t.status === "DOWNLOADING");
    if (!active.length) return;
    await Promise.allSettled(active.map((t) => invoke("pause_download", { id: t.id })));
    showToast(`Stopped ${active.length} active download(s)`);
    refreshList();
  }, [refreshList, showToast, tasks]);

  const deleteCompletedTasks = useCallback(async () => {
    const done = tasks.filter((t) => t.status === "COMPLETED");
    if (!done.length) return;
    await Promise.allSettled(
      done.map((t) => invoke("remove_download", { id: t.id, deleteFile: false }))
    );
    showToast(`Cleared ${done.length} completed item(s)`);
    refreshList();
  }, [refreshList, showToast, tasks]);

  const resumeTask = useCallback(
    async (id: number) => {
      const proxyUrl = normalizeProxyUrl(settings.proxyUrl, settings);
      try {
        await invoke("resume_download", {
          id,
          connections: settings.defaultConnections,
          limitKbps: null,
          proxyUrl,
        });
        showToast(`Resumed task #${id}`);
        refreshList();
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [refreshList, settings, showToast]
  );

  const removeTask = useCallback(
    async (id: number, deleteFile: boolean) => {
      try {
        await invoke("remove_download", { id, deleteFile });
        if (selectedId === id) onClearSelection();
        showToast(deleteFile ? `Deleted task #${id} & file` : `Removed task #${id}`);
        refreshList();
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [onClearSelection, refreshList, selectedId, showToast]
  );

  const applyGlobalLimit = useCallback(
    async (kbpsInput: string) => {
      const kbps = Math.max(0, parseInt(kbpsInput || "0", 10) || 0);
      try {
        await invoke("set_speed_limit", { id: null, limitKbps: kbps });
        showToast(kbps === 0 ? "Global speed unlimited" : `Global cap: ${kbps} KB/s`);
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [showToast]
  );

  const setTaskLimit = useCallback(
    async (id: number, limitKbps: number) => {
      try {
        await invoke("set_speed_limit", { id, limitKbps });
        showToast(
          limitKbps === 0
            ? `Task #${id} speed unlimited`
            : `Task #${id} capped at ${limitKbps} KB/s`
        );
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [showToast]
  );

  const openPath = useCallback(
    async (path: string, folderOnly: boolean) => {
      try {
        await invoke("open_path", { path, folderOnly });
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [showToast]
  );

  const openExternalUrl = useCallback(
    async (url: string) => {
      try {
        await invoke("open_external_url", { url });
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [showToast]
  );

  const linkBrowser = useCallback(
    async (extId: string) => {
      try {
        const msg = await invoke<string>("install_browser_bridge", { extensionId: extId });
        showToast(msg);
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [showToast]
  );

  const toggleAutostart = useCallback(
    async (checked: boolean) => {
      try {
        const res = await invoke<boolean>("set_autostart", { enabled: checked });
        setAutostart(res);
        showToast(res ? "Will start automatically on login" : "Autostart disabled");
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [showToast]
  );

  return {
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
  };
}
