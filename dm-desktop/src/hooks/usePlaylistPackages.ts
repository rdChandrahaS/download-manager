import { useCallback, useEffect, useState } from "react";
import {
  defaultMediaService,
  type IMediaService,
  type PlaylistEntry,
} from "../services/mediaService";
import { buildPlaylistOutputDir } from "../components/settingsStore";

export interface PlaylistPackage {
  id: string;
  title: string;
  totalCount: number;
  queuedCount: number;
  failedCount: number;
  status: "queuing" | "ready" | "error";
  currentItem: string;
  taskIds: number[];
  filenames: string[];
  expanded: boolean;
  createdAt: number;
}

export interface StartPlaylistJob {
  title: string;
  entries: PlaylistEntry[];
  maxHeight: number;
  preferredCodec: string;
  audioPref: string;
  folder: string | null;
  connections: number;
  limitKbps: number;
  proxyUrl: string | null;
}

const STORAGE_KEY = "dm_playlist_packages_v1";

function loadPackages(): PlaylistPackage[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Any package that was mid-queuing before an app restart becomes ready
    return parsed.map((p: PlaylistPackage) => ({
      ...p,
      status: p.status === "queuing" ? "ready" : p.status,
      currentItem: "",
    }));
  } catch {
    return [];
  }
}

function sanitizePlaylistFilename(title: string, suffix: string, ext: string): string {
  const clean = (title || "video")
    .replace(/[^\w\s\u0900-\u097f\u4e00-\u9fff.-]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 95);
  const tag = suffix ? `_${suffix.replace(/\s+/g, "")}` : "";
  return `${clean || "video"}${tag}.${ext || "mp4"}`;
}

export function usePlaylistPackages(
  refreshList: () => Promise<void>,
  startNow: (payload: {
    url: string;
    output: string | null;
    filename: string | null;
    connections: number;
    limitKbps: number;
  }) => Promise<void>,
  showToast: (text: string, isError?: boolean) => void,
  mediaService: IMediaService = defaultMediaService
) {
  const [packages, setPackages] = useState<PlaylistPackage[]>(() => loadPackages());

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(packages));
    } catch {}
  }, [packages]);

  const togglePackage = useCallback((pkgId: string) => {
    setPackages((prev) =>
      prev.map((p) => (p.id === pkgId ? { ...p, expanded: !p.expanded } : p))
    );
  }, []);

  const dropPackage = useCallback((pkgId: string) => {
    setPackages((prev) => prev.filter((p) => p.id !== pkgId));
  }, []);

  const startPlaylistDownload = useCallback(
    (job: StartPlaylistJob) => {
      const pkgId = `pl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const audioOnly = job.maxHeight === -1;
      const effectiveMaxHeight = audioOnly ? 0 : job.maxHeight;

      const initialPkg: PlaylistPackage = {
        id: pkgId,
        title: job.title || "Playlist",
        totalCount: job.entries.length,
        queuedCount: 0,
        failedCount: 0,
        status: "queuing",
        currentItem: job.entries[0]?.title || "",
        taskIds: [],
        filenames: [],
        expanded: false,
        createdAt: Date.now(),
      };

      setPackages((prev) => [initialPkg, ...prev]);
      showToast(`Queuing "${initialPkg.title}" (${job.entries.length} items) in background`);

      // Run asynchronously without blocking the UI
      (async () => {
        let queued = 0;
        let failed = 0;

        for (let i = 0; i < job.entries.length; i++) {
          const entry = job.entries[i];
          setPackages((prev) =>
            prev.map((p) =>
              p.id === pkgId ? { ...p, currentItem: entry.title } : p
            )
          );

          try {
            const fmt = await mediaService.selectFormat({
              url: entry.url,
              maxHeight: effectiveMaxHeight,
              preferredCodec: job.preferredCodec,
              audioPref: job.audioPref,
              audioOnly,
              proxyUrl: job.proxyUrl,
            });
            const outName = sanitizePlaylistFilename(
              fmt.title || entry.title,
              fmt.resolution,
              fmt.ext
            );
            const targetFolder =
              job.folder?.trim() || buildPlaylistOutputDir("", initialPkg.title);
            const taskId = await mediaService.enqueueResolvedFormat({
              format: fmt,
              refererUrl: entry.url,
              filename: outName,
              folder: targetFolder,
              connections: job.connections,
              limitKbps: job.limitKbps,
              proxyUrl: job.proxyUrl,
              onDirectStart: startNow,
            });

            queued++;
            setPackages((prev) =>
              prev.map((p) =>
                p.id === pkgId
                  ? {
                      ...p,
                      queuedCount: queued,
                      taskIds:
                        taskId !== null && !p.taskIds.includes(taskId)
                          ? [...p.taskIds, taskId]
                          : p.taskIds,
                      filenames: !p.filenames.includes(outName)
                        ? [...p.filenames, outName]
                        : p.filenames,
                    }
                  : p
              )
            );
            await refreshList();
          } catch (err) {
            failed++;
            console.warn(`Skipped playlist item "${entry.title}":`, err);
            setPackages((prev) =>
              prev.map((p) =>
                p.id === pkgId ? { ...p, failedCount: failed } : p
              )
            );
          }
        }

        setPackages((prev) =>
          prev.map((p) =>
            p.id === pkgId
              ? {
                  ...p,
                  status: queued > 0 ? "ready" : "error",
                  currentItem: "",
                }
              : p
          )
        );
        await refreshList();
        if (queued > 0) {
          showToast(`Playlist "${initialPkg.title}": queued ${queued} of ${job.entries.length} videos`);
        } else {
          showToast(`Playlist "${initialPkg.title}" failed to queue videos`, true);
        }
      })();
    },
    [mediaService, refreshList, showToast, startNow]
  );

  return {
    packages,
    togglePackage,
    dropPackage,
    startPlaylistDownload,
  };
}
