import type { TaskProgress, TaskSummary } from "../types/download";
import { basename, formatBytes, formatEta } from "../utils/format";
import { FileIcon } from "./FileIcon";

interface DownloadsTableProps {
  tasks: TaskSummary[];
  liveMap: Record<number, TaskProgress>;
  selectedId: number | null;
  daemonOnline: boolean;
  onSelectTask: (id: number) => void;
  onOpenCompletedFile: (filepath: string) => void;
}

export function DownloadsTable({
  tasks,
  liveMap,
  selectedId,
  daemonOnline,
  onSelectTask,
  onOpenCompletedFile,
}: DownloadsTableProps) {
  return (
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
          {tasks.length === 0 ? (
            <tr>
              <td colSpan={6} className="empty-state">
                {daemonOnline
                  ? "No downloads in this category. Use Add URL, Batch, Grabber, or the browser catcher."
                  : "dm-core daemon is starting up or offline..."}
              </td>
            </tr>
          ) : (
            tasks.map((t) => {
              const live = liveMap[t.id];
              const status = live?.status || t.status;
              const total = live?.total_size ?? t.total_size;
              const done =
                status === "COMPLETED" && total
                  ? total
                  : live?.downloaded_bytes ?? t.downloaded_bytes;
              const pct =
                status === "COMPLETED"
                  ? 100
                  : total && total > 0
                  ? Math.min(100, (done / total) * 100)
                  : 0;
              const name = basename(t.filepath);

              return (
                <tr
                  key={t.id}
                  className={selectedId === t.id ? "selected" : ""}
                  onClick={() => onSelectTask(t.id)}
                  onDoubleClick={() =>
                    status === "COMPLETED" && onOpenCompletedFile(t.filepath)
                  }
                >
                  <td className="filename-cell" title={t.filepath}>
                    <FileIcon filename={name} size={16} />
                    <span className="task-id">#{t.id}</span>
                    <span className="fname">{name}</span>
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
  );
}
