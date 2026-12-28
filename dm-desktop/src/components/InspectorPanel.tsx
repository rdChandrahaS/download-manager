import { useState } from "react";
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FolderOpen,
  Gauge,
  Info,
  Link2,
  Trash2,
} from "lucide-react";
import type { TaskProgress, TaskSummary } from "../types/download";
import { basename, formatBytes, formatEta } from "../utils/format";
import { FileIcon } from "./FileIcon";

interface InspectorPanelProps {
  task: TaskSummary;
  live: TaskProgress | undefined;
  speedHistory: number[];
  onOpenRefreshUrl: () => void;
  onOpenFile: (filepath: string) => void;
  onOpenFolder: (filepath: string) => void;
  onDeleteFile: (id: number) => void;
  onCopyUrl: (url: string) => void;
  onSetTaskLimit: (id: number, limitKbps: number) => void;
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
    <div className="seg-bar" title="64-bucket parallel segment progress map">
      {cells.map((st, idx) => (
        <div key={idx} className={`seg-cell seg-${st}`} />
      ))}
    </div>
  );
}

function SpeedSparkline({ samples }: { samples: number[] }) {
  if (samples.length < 2) return null;
  const maxVal = Math.max(...samples, 1024);
  const w = 180;
  const h = 34;
  const step = w / Math.max(1, samples.length - 1);
  const pts = samples
    .map((v, i) => {
      const x = i * step;
      const y = h - 3 - (v / maxVal) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const area = `0,${h} ${pts} ${w},${h}`;

  return (
    <div className="sparkline-box" title={`Peak: ${formatBytes(maxVal)}/s`}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
        <defs>
          <linearGradient id="dmSparkGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.4" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <polygon points={area} fill="url(#dmSparkGrad)" />
        <polyline
          points={pts}
          fill="none"
          stroke="var(--accent-light)"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function InspectorPanel({
  task,
  live,
  speedHistory,
  onOpenRefreshUrl,
  onOpenFile,
  onOpenFolder,
  onDeleteFile,
  onCopyUrl,
  onSetTaskLimit,
}: InspectorPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [tab, setTab] = useState<"streams" | "details">("streams");
  const [taskLimit, setTaskLimit] = useState("0");
  const [copied, setCopied] = useState(false);

  const name = basename(task.filepath);
  const canRefresh = task.status === "PAUSED" || task.status === "FAILED";
  const isDownloading = (live?.status || task.status) === "DOWNLOADING";

  function handleCopy() {
    onCopyUrl(task.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <section className={`inspector ${collapsed ? "collapsed" : ""}`}>
      <div className="inspector-head">
        <div className="inspector-title-wrap">
          <FileIcon filename={name} size={18} />
          <div className="inspector-name-block">
            <div className="inspector-name-row">
              <strong>{name}</strong>
              <span className={`pill pill-${(live?.status || task.status).toLowerCase()}`}>
                {live?.status || task.status}
              </span>
            </div>
            <span className="inspector-sub">{task.filepath}</span>
          </div>
        </div>

        <div className="inspector-actions">
          {!collapsed && (
            <div className="inspector-tabs">
              <button
                type="button"
                className={`insp-tab ${tab === "streams" ? "active" : ""}`}
                onClick={() => setTab("streams")}
              >
                <Activity size={12} /> Streams
              </button>
              <button
                type="button"
                className={`insp-tab ${tab === "details" ? "active" : ""}`}
                onClick={() => setTab("details")}
              >
                <Info size={12} /> Details
              </button>
            </div>
          )}

          {canRefresh && (
            <button type="button" className="btn small" onClick={onOpenRefreshUrl}>
              <Link2 size={12} /> Refresh Link
            </button>
          )}
          {task.status === "COMPLETED" && (
            <button
              type="button"
              className="btn small primary"
              onClick={() => onOpenFile(task.filepath)}
            >
              <ExternalLink size={12} /> Open File
            </button>
          )}
          <button
            type="button"
            className="btn small"
            onClick={() => onOpenFolder(task.filepath)}
            title="Open Folder"
          >
            <FolderOpen size={12} />
          </button>
          <button
            type="button"
            className="btn small danger"
            onClick={() => onDeleteFile(task.id)}
            title="Delete task and file from disk"
          >
            <Trash2 size={12} /> Delete File
          </button>
          <button
            type="button"
            className="btn small icon-only"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? "Expand inspector" : "Collapse inspector"}
          >
            {collapsed ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>
      </div>

      {!collapsed && tab === "streams" && (
        <>
          {live || isDownloading ? (
            <>
              <div className="inspector-metrics-row">
                <div className="inspector-stats">
                  <span>
                    Streams:{" "}
                    <b>
                      {live ? `${live.streaming_conns}/${live.max_conns}` : "1/1"}
                    </b>
                    {live && live.connecting_conns > 0 && ` (+${live.connecting_conns} conn)`}
                  </span>
                  <span>
                    Mode:{" "}
                    <b>
                      {live && live.segments.length > 0
                        ? `${live.segments.length} Splits`
                        : "Live Stream"}
                    </b>
                  </span>
                  <span>
                    Transferred:{" "}
                    <b>
                      {formatBytes(live?.downloaded_bytes ?? task.downloaded_bytes)} /{" "}
                      {(live?.total_size ?? task.total_size) && (live?.total_size ?? task.total_size)! > 0
                        ? formatBytes(live?.total_size ?? task.total_size)
                        : "?"}
                    </b>
                  </span>
                  <span>
                    Speed: <b className="speed-live-val">{formatBytes(live?.speed_bps ?? 0)}/s</b>
                  </span>
                  <span>
                    ETA:{" "}
                    <b>
                      {formatEta(
                        live?.eta_secs,
                        !((live?.total_size ?? task.total_size) && (live?.total_size ?? task.total_size)! > 0)
                      )}
                    </b>
                  </span>
                </div>

                <div className="inspector-right-tools">
                  {speedHistory.length >= 2 && <SpeedSparkline samples={speedHistory} />}
                  {isDownloading && (
                    <div className="limiter-box compact" title="Per-task speed limit (KB/s, 0 = unlimited)">
                      <Gauge size={12} className="muted-icon" />
                      <input
                        type="number"
                        min={0}
                        value={taskLimit}
                        onChange={(e) => setTaskLimit(e.target.value)}
                        onKeyDown={(e) =>
                          e.key === "Enter" &&
                          onSetTaskLimit(task.id, Math.max(0, parseInt(taskLimit || "0", 10) || 0))
                        }
                      />
                      <span className="unit">KB/s</span>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() =>
                          onSetTaskLimit(task.id, Math.max(0, parseInt(taskLimit || "0", 10) || 0))
                        }
                      >
                        Cap
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {live && live.segments.length > 0 ? (
                <>
                  {renderSegmentBar(live)}

                  <div className="seg-chips">
                    {live.segments.map((seg, i) => {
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
                <div className="inspector-url-row">
                  <span className="inspector-empty">
                    Stream URL: <span className="mono">{task.url}</span>
                  </span>
                  <button type="button" className="btn small" onClick={handleCopy}>
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                    {copied ? "Copied" : "Copy URL"}
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="inspector-url-row">
              <span className="inspector-empty">
                URL: <span className="mono">{task.url}</span>
              </span>
              <button type="button" className="btn small" onClick={handleCopy}>
                {copied ? <Check size={12} /> : <Copy size={12} />}
                {copied ? "Copied" : "Copy URL"}
              </button>
            </div>
          )}
        </>
      )}

      {!collapsed && tab === "details" && (
        <div className="details-grid">
          <div className="detail-item">
            <span className="detail-label">Source URL</span>
            <div className="detail-val-row">
              <span className="mono truncate-url">{task.url}</span>
              <button type="button" className="btn small" onClick={handleCopy}>
                {copied ? <Check size={12} /> : <Copy size={12} />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
          <div className="detail-item">
            <span className="detail-label">Resumable (HTTP Range)</span>
            <span>{task.supports_range ? "Yes (Multi-Segment)" : "No (Single Stream)"}</span>
          </div>
          <div className="detail-item">
            <span className="detail-label">Downloaded / Total</span>
            <span className="mono">
              {formatBytes(live?.downloaded_bytes ?? task.downloaded_bytes)} /{" "}
              {(live?.total_size ?? task.total_size) && (live?.total_size ?? task.total_size)! > 0
                ? formatBytes(live?.total_size ?? task.total_size)
                : "?"}
            </span>
          </div>
          {task.referer && (
            <div className="detail-item">
              <span className="detail-label">Referer</span>
              <span className="mono truncate-url">{task.referer}</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
