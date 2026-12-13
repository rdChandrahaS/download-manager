import { Link2 } from "lucide-react";
import type { TaskProgress, TaskSummary } from "../types/download";
import { basename, formatBytes } from "../utils/format";
import { FileIcon } from "./FileIcon";

interface InspectorPanelProps {
  task: TaskSummary;
  live: TaskProgress | undefined;
  onOpenRefreshUrl: () => void;
  onOpenFile: (filepath: string) => void;
  onDeleteFile: (id: number) => void;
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

export function InspectorPanel({
  task,
  live,
  onOpenRefreshUrl,
  onOpenFile,
  onDeleteFile,
}: InspectorPanelProps) {
  const name = basename(task.filepath);
  const canRefresh = task.status === "PAUSED" || task.status === "FAILED";

  return (
    <section className="inspector">
      <div className="inspector-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <FileIcon filename={name} size={18} />
          <div>
            <strong>{name}</strong>
            <span className="inspector-sub">{task.filepath}</span>
          </div>
        </div>
        <div className="inspector-actions">
          {canRefresh && (
            <button className="btn small" onClick={onOpenRefreshUrl}>
              <Link2 size={12} /> Refresh Address
            </button>
          )}
          {task.status === "COMPLETED" && (
            <button className="btn small primary" onClick={() => onOpenFile(task.filepath)}>
              Open File
            </button>
          )}
          <button className="btn small danger" onClick={() => onDeleteFile(task.id)}>
            Delete File
          </button>
        </div>
      </div>

      {live && live.segments.length > 0 ? (
        <>
          <div className="inspector-stats">
            <span>
              Streams:{" "}
              <b>
                {live.streaming_conns}/{live.max_conns}
              </b>
              {live.connecting_conns > 0 && ` (+${live.connecting_conns} conn)`}
            </span>
            <span>
              Splits: <b>{live.segments.length}</b>
            </span>
            <span>
              Downloaded:{" "}
              <b>
                {formatBytes(live.downloaded_bytes)} / {formatBytes(live.total_size)}
              </b>
            </span>
            <span>
              Speed: <b>{formatBytes(live.speed_bps)}/s</b>
            </span>
          </div>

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
        <div className="inspector-empty">
          URL: <span className="mono">{task.url}</span>
        </div>
      )}
    </section>
  );
}
