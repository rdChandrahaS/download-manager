import { Fragment, useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Copy,
  DownloadCloud,
  ExternalLink,
  FolderOpen,
  Globe,
  Link2,
  ListPlus,
  ListVideo,
  Loader2,
  Pause,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
import type { PlaylistPackage } from "../hooks/usePlaylistPackages";
import type { TaskProgress, TaskSummary } from "../types/download";
import { basename, formatBytes, formatEta } from "../utils/format";
import { FileIcon } from "./FileIcon";

type SortKey = "name" | "size" | "progress" | "status" | "speed" | "eta";
type SortDir = "asc" | "desc";

interface DownloadsTableProps {
  tasks: TaskSummary[];
  packages?: PlaylistPackage[];
  liveMap: Record<number, TaskProgress>;
  selectedId: number | null;
  daemonOnline: boolean;
  onSelectTask: (id: number) => void;
  onResumeTask: (id: number) => void;
  onPauseTask: (id: number) => void;
  onRemoveTask: (id: number, deleteFile: boolean) => void;
  onOpenRefreshUrl: (id: number) => void;
  onOpenCompletedFile: (filepath: string) => void;
  onOpenFolder: (filepath: string) => void;
  onCopyUrl: (url: string) => void;
  onTogglePackage?: (pkgId: string) => void;
  onPausePackage?: (pkgId: string) => void;
  onResumePackage?: (pkgId: string) => void;
  onRemovePackage?: (pkgId: string) => void;
  onOpenAdd: () => void;
  onOpenBatch: () => void;
  onOpenGrab: () => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  task: TaskSummary;
}

export function DownloadsTable({
  tasks,
  packages = [],
  liveMap,
  selectedId,
  daemonOnline,
  onSelectTask,
  onResumeTask,
  onPauseTask,
  onRemoveTask,
  onOpenRefreshUrl,
  onOpenCompletedFile,
  onOpenFolder,
  onCopyUrl,
  onTogglePackage,
  onPausePackage,
  onResumePackage,
  onRemovePackage,
  onOpenAdd,
  onOpenBatch,
  onOpenGrab,
}: DownloadsTableProps) {
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [ctxMenu]);

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "name" || key === "status" ? "asc" : "desc");
    }
  }

  const sortedTasks = useMemo(() => {
    if (!sortKey) return tasks;
    const copy = [...tasks];
    const mult = sortDir === "asc" ? 1 : -1;
    copy.sort((a, b) => {
      const la = liveMap[a.id];
      const lb = liveMap[b.id];
      const stA = la?.status || a.status;
      const stB = lb?.status || b.status;

      switch (sortKey) {
        case "name":
          return basename(a.filepath).localeCompare(basename(b.filepath)) * mult;
        case "size":
          return ((la?.total_size ?? a.total_size ?? 0) - (lb?.total_size ?? b.total_size ?? 0)) * mult;
        case "progress": {
          const pctA = stA === "COMPLETED" ? 100 : (la?.total_size ?? a.total_size) ? ((la?.downloaded_bytes ?? a.downloaded_bytes) / (la?.total_size ?? a.total_size ?? 1)) * 100 : 0;
          const pctB = stB === "COMPLETED" ? 100 : (lb?.total_size ?? b.total_size) ? ((lb?.downloaded_bytes ?? b.downloaded_bytes) / (lb?.total_size ?? b.total_size ?? 1)) * 100 : 0;
          return (pctA - pctB) * mult;
        }
        case "status":
          return stA.localeCompare(stB) * mult;
        case "speed": {
          const spA = stA === "DOWNLOADING" ? la?.speed_bps ?? 0 : 0;
          const spB = stB === "DOWNLOADING" ? lb?.speed_bps ?? 0 : 0;
          return (spA - spB) * mult;
        }
        case "eta": {
          const etaA = stA === "DOWNLOADING" ? la?.eta_secs ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
          const etaB = stB === "DOWNLOADING" ? lb?.eta_secs ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
          return (etaA - etaB) * mult;
        }
      }
    });
    return copy;
  }, [tasks, liveMap, sortKey, sortDir]);

  function renderSortIcon(key: SortKey) {
    if (sortKey !== key) return <ArrowUpDown size={11} className="sort-icon muted" />;
    return sortDir === "asc" ? (
      <ArrowUp size={11} className="sort-icon active" />
    ) : (
      <ArrowDown size={11} className="sort-icon active" />
    );
  }

  const { activePackages, standaloneTasks } = useMemo(() => {
    const claimedTaskIds = new Set<number>();
    const grouped = packages
      .map((pkg) => {
        const children = sortedTasks.filter((t) => {
          const matched =
            pkg.taskIds.includes(t.id) || pkg.filenames.includes(basename(t.filepath));
          if (matched) claimedTaskIds.add(t.id);
          return matched;
        });
        return { pkg, children };
      })
      .filter(({ pkg, children }) => pkg.status === "queuing" || children.length > 0);

    const standalone = sortedTasks.filter((t) => !claimedTaskIds.has(t.id));
    return { activePackages: grouped, standaloneTasks: standalone };
  }, [packages, sortedTasks]);

  function renderTaskRow(t: TaskSummary, isChild = false) {
    const live = liveMap[t.id];
    const status = live?.status || t.status;
    const total = live?.total_size ?? t.total_size;
    const hasKnownTotal = !!total && total > 0;
    const done =
      status === "COMPLETED" && hasKnownTotal
        ? total
        : live?.downloaded_bytes ?? t.downloaded_bytes;
    const pct =
      status === "COMPLETED"
        ? 100
        : hasKnownTotal
        ? Math.min(100, (done / total) * 100)
        : 0;
    const name = basename(t.filepath);
    const isDownloading = status === "DOWNLOADING";
    const isCompleted = status === "COMPLETED";
    const isUnknownLive = !isCompleted && !hasKnownTotal;

    return (
      <tr
        key={t.id}
        className={`${selectedId === t.id ? "selected" : ""} ${isChild ? "playlist-child-row" : ""}`}
        onClick={() => onSelectTask(t.id)}
        onDoubleClick={() => isCompleted && onOpenCompletedFile(t.filepath)}
        onContextMenu={(e) => {
          e.preventDefault();
          onSelectTask(t.id);
          const menuW = 210;
          const menuH = 260;
          const x = Math.min(e.clientX, window.innerWidth - menuW - 10);
          const y = Math.min(e.clientY, window.innerHeight - menuH - 10);
          setCtxMenu({ x: Math.max(8, x), y: Math.max(8, y), task: { ...t, status } });
        }}
      >
        <td className={`filename-cell ${isChild ? "child-indent" : ""}`} title={t.filepath}>
          <FileIcon filename={name} size={16} />
          <span className="task-id">#{t.id}</span>
          <span className="fname">{name}</span>
        </td>
        <td className="mono">
          {isCompleted
            ? formatBytes(hasKnownTotal ? total : done)
            : hasKnownTotal
            ? formatBytes(total)
            : done > 0
            ? `${formatBytes(done)} / ?`
            : "?"}
        </td>
        <td>
          <div className="prog-cell">
            <div className="prog-track">
              <div
                className={`prog-fill status-${status.toLowerCase()} ${
                  isDownloading ? (isUnknownLive ? "indeterminate" : "animated") : ""
                }`}
                style={isDownloading && isUnknownLive ? undefined : { width: `${pct}%` }}
              />
            </div>
            <span className="prog-pct">{isUnknownLive ? "?" : `${pct.toFixed(1)}%`}</span>
          </div>
        </td>
        <td>
          <span className={`pill pill-${status.toLowerCase()}`}>{status}</span>
        </td>
        <td className="mono">
          {isDownloading ? (
            <span className="speed-live-val">{`${formatBytes(live?.speed_bps ?? 0)}/s`}</span>
          ) : (
            "--"
          )}
        </td>
        <td className="eta-action-cell">
          <span className="mono eta-text">
            {isDownloading ? formatEta(live?.eta_secs, isUnknownLive) : "--"}
          </span>
          <div className="row-quick-actions" onClick={(e) => e.stopPropagation()}>
            {isDownloading ? (
              <button
                type="button"
                className="row-act-btn"
                title="Pause"
                onClick={() => onPauseTask(t.id)}
              >
                <Pause size={12} />
              </button>
            ) : !isCompleted ? (
              <button
                type="button"
                className="row-act-btn"
                title="Resume"
                onClick={() => onResumeTask(t.id)}
              >
                <Play size={12} />
              </button>
            ) : (
              <button
                type="button"
                className="row-act-btn"
                title="Open File"
                onClick={() => onOpenCompletedFile(t.filepath)}
              >
                <ExternalLink size={12} />
              </button>
            )}
            <button
              type="button"
              className="row-act-btn"
              title="Open Folder"
              onClick={() => onOpenFolder(t.filepath)}
            >
              <FolderOpen size={12} />
            </button>
          </div>
        </td>
      </tr>
    );
  }

  return (
    <div className="table-wrap">
      <table className="dl-table">
        <thead>
          <tr>
            <th style={{ width: "35%" }} className="sortable" onClick={() => handleSort("name")}>
              <span className="th-inner">File Name {renderSortIcon("name")}</span>
            </th>
            <th style={{ width: "11%" }} className="sortable" onClick={() => handleSort("size")}>
              <span className="th-inner">Size {renderSortIcon("size")}</span>
            </th>
            <th style={{ width: "20%" }} className="sortable" onClick={() => handleSort("progress")}>
              <span className="th-inner">Progress {renderSortIcon("progress")}</span>
            </th>
            <th style={{ width: "11%" }} className="sortable" onClick={() => handleSort("status")}>
              <span className="th-inner">Status {renderSortIcon("status")}</span>
            </th>
            <th style={{ width: "11%" }} className="sortable" onClick={() => handleSort("speed")}>
              <span className="th-inner">Speed {renderSortIcon("speed")}</span>
            </th>
            <th style={{ width: "12%" }} className="sortable" onClick={() => handleSort("eta")}>
              <span className="th-inner">ETA / Actions {renderSortIcon("eta")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {sortedTasks.length === 0 && activePackages.length === 0 ? (
            <tr>
              <td colSpan={6} className="empty-state-cell">
                <div className="empty-state-card">
                  <div className="empty-icon-wrap">
                    <DownloadCloud size={30} />
                  </div>
                  <h4>
                    {daemonOnline
                      ? "No downloads in this view"
                      : "Connecting to Download Manager engine..."}
                  </h4>
                  <p>
                    {daemonOnline
                      ? "Paste a link, drag & drop a URL anywhere on this window, or use Batch Import and Site Grabber."
                      : "Starting background services (dm-core & dm-extractor). This usually takes a moment."}
                  </p>
                  {daemonOnline && (
                    <div className="empty-actions">
                      <button type="button" className="btn primary" onClick={onOpenAdd}>
                        <Plus size={14} /> Add URL
                      </button>
                      <button type="button" className="btn" onClick={onOpenBatch}>
                        <ListPlus size={14} /> Batch Import
                      </button>
                      <button type="button" className="btn" onClick={onOpenGrab}>
                        <Globe size={14} /> Site Grabber
                      </button>
                    </div>
                  )}
                </div>
              </td>
            </tr>
          ) : (
            <>
              {activePackages.map(({ pkg, children }) => {
                let totalSize = 0;
                let totalDone = 0;
                let totalSpeed = 0;
                let downloadingCount = 0;
                let completedCount = 0;
                for (const c of children) {
                  const l = liveMap[c.id];
                  const st = l?.status || c.status;
                  const tot = l?.total_size ?? c.total_size ?? 0;
                  const dn = st === "COMPLETED" && tot ? tot : l?.downloaded_bytes ?? c.downloaded_bytes;
                  totalSize += tot;
                  totalDone += dn;
                  if (st === "DOWNLOADING") {
                    downloadingCount++;
                    totalSpeed += l?.speed_bps ?? 0;
                  }
                  if (st === "COMPLETED") completedCount++;
                }
                const pct =
                  pkg.status !== "queuing" && children.length > 0 && completedCount === children.length
                    ? 100
                    : totalSize > 0
                    ? Math.min(100, (totalDone / totalSize) * 100)
                    : pkg.totalCount > 0
                    ? Math.min(100, (completedCount / pkg.totalCount) * 100)
                    : 0;
                const pkgStatus =
                  pkg.status === "queuing"
                    ? `QUEUING ${pkg.queuedCount}/${pkg.totalCount}`
                    : downloadingCount > 0
                    ? "DOWNLOADING"
                    : children.length > 0 && completedCount === children.length
                    ? "COMPLETED"
                    : "PAUSED";
                const pillKey =
                  pkg.status === "queuing" || downloadingCount > 0
                    ? "downloading"
                    : pkgStatus === "COMPLETED"
                    ? "completed"
                    : "paused";

                return (
                  <Fragment key={pkg.id}>
                    <tr
                      className="playlist-pkg-row"
                      onClick={() => onTogglePackage?.(pkg.id)}
                    >
                      <td className="filename-cell" title={pkg.title}>
                        <span className="pkg-chevron">
                          {pkg.expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </span>
                        <ListVideo size={16} className="pkg-icon" />
                        <span className="fname">{pkg.title}</span>
                        <span className="pkg-badge">
                          {pkg.status === "queuing" ? (
                            <>
                              <Loader2 size={10} className="spin" /> {pkg.queuedCount}/{pkg.totalCount}
                            </>
                          ) : (
                            `${completedCount}/${children.length} done`
                          )}
                        </span>
                      </td>
                      <td className="mono">{totalSize > 0 ? formatBytes(totalSize) : "--"}</td>
                      <td>
                        <div className="prog-cell">
                          <div className="prog-track">
                            <div
                              className={`prog-fill status-${pillKey} ${
                                pillKey === "downloading" ? "animated" : ""
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="prog-pct">{pct.toFixed(1)}%</span>
                        </div>
                      </td>
                      <td>
                        <span className={`pill pill-${pillKey}`}>{pkgStatus}</span>
                      </td>
                      <td className="mono">
                        {totalSpeed > 0 ? `${formatBytes(totalSpeed)}/s` : "--"}
                      </td>
                      <td className="eta-action-cell">
                        <span className="mono eta-text">
                          {pkg.status === "queuing" ? "Queuing" : `${children.length} files`}
                        </span>
                        <div className="row-quick-actions" onClick={(e) => e.stopPropagation()}>
                          {downloadingCount > 0 ? (
                            <button
                              type="button"
                              className="row-act-btn"
                              title="Pause Playlist"
                              onClick={() => onPausePackage?.(pkg.id)}
                            >
                              <Pause size={12} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="row-act-btn"
                              title="Resume Playlist"
                              onClick={() => onResumePackage?.(pkg.id)}
                            >
                              <Play size={12} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="row-act-btn"
                            title="Remove Playlist Package"
                            onClick={() => onRemovePackage?.(pkg.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {pkg.expanded && children.map((child) => renderTaskRow(child, true))}
                  </Fragment>
                );
              })}
              {standaloneTasks.map((t) => renderTaskRow(t, false))}
            </>
          )}
        </tbody>
      </table>

      {ctxMenu && (
        <div
          className="context-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {ctxMenu.task.status === "DOWNLOADING" ? (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onPauseTask(ctxMenu.task.id);
                setCtxMenu(null);
              }}
            >
              <Pause size={13} /> Pause Download
            </button>
          ) : ctxMenu.task.status !== "COMPLETED" ? (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onResumeTask(ctxMenu.task.id);
                setCtxMenu(null);
              }}
            >
              <Play size={13} /> Resume Download
            </button>
          ) : (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onOpenCompletedFile(ctxMenu.task.filepath);
                setCtxMenu(null);
              }}
            >
              <ExternalLink size={13} /> Open File
            </button>
          )}

          <button
            type="button"
            className="ctx-item"
            onClick={() => {
              onOpenFolder(ctxMenu.task.filepath);
              setCtxMenu(null);
            }}
          >
            <FolderOpen size={13} /> Open Folder
          </button>

          <button
            type="button"
            className="ctx-item"
            onClick={() => {
              onCopyUrl(ctxMenu.task.url);
              setCtxMenu(null);
            }}
          >
            <Copy size={13} /> Copy Download URL
          </button>

          {(ctxMenu.task.status === "PAUSED" || ctxMenu.task.status === "FAILED") && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onOpenRefreshUrl(ctxMenu.task.id);
                setCtxMenu(null);
              }}
            >
              <Link2 size={13} /> Refresh Expired URL
            </button>
          )}

          <div className="ctx-sep" />

          <button
            type="button"
            className="ctx-item"
            onClick={() => {
              onRemoveTask(ctxMenu.task.id, false);
              setCtxMenu(null);
            }}
          >
            <Trash2 size={13} /> Remove From List
          </button>
          <button
            type="button"
            className="ctx-item danger"
            onClick={() => {
              onRemoveTask(ctxMenu.task.id, true);
              setCtxMenu(null);
            }}
          >
            <Trash2 size={13} /> Delete Task &amp; File
          </button>
        </div>
      )}
    </div>
  );
}
