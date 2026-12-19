import { useState, type FormEvent } from "react";
import { CalendarClock, Play, Save, Square, X } from "lucide-react";
import type { QueueState } from "../../types/download";

interface QueueModalProps {
  queueState: QueueState | null;
  onSaveConfig: (cfg: {
    maxConcurrent: number;
    startTime: string | null;
    stopTime: string | null;
    powerAction: "none" | "suspend" | "power_off";
  }) => Promise<void>;
  onToggleRun: () => Promise<void>;
  onClose: () => void;
}

export function QueueModal({
  queueState,
  onSaveConfig,
  onToggleRun,
  onClose,
}: QueueModalProps) {
  const [qMaxConc, setQMaxConc] = useState(queueState?.config.max_concurrent ?? 2);
  const [qStartTime, setQStartTime] = useState(queueState?.config.start_time || "");
  const [qStopTime, setQStopTime] = useState(queueState?.config.stop_time || "");
  const [qPower, setQPower] = useState<"none" | "suspend" | "power_off">(
    queueState?.config.power_action ?? "none"
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await onSaveConfig({
      maxConcurrent: qMaxConc,
      startTime: qStartTime.trim() || null,
      stopTime: qStopTime.trim() || null,
      powerAction: qPower,
    });
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="modal-head">
          <div className="modal-title-group">
            <CalendarClock size={17} className="accent-icon" />
            <h3>Queue Scheduler &amp; Power Actions</h3>
          </div>
          <button type="button" className="btn icon-only" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="setup-row">
          <span>
            Queue Status ({queueState?.queued_count ?? 0} waiting, {queueState?.active_count ?? 0}{" "}
            active)
          </span>
          <button
            type="button"
            className={`btn small ${queueState?.running ? "danger" : "primary"}`}
            onClick={onToggleRun}
          >
            {queueState?.running ? <Square size={11} /> : <Play size={11} />}
            {queueState?.running ? "Stop Queue" : "Start Queue Now"}
          </button>
        </div>

        <label>
          Max Simultaneous Downloads (1–10)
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
            <option value="suspend">Suspend / Sleep Computer</option>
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
            <Save size={14} /> Save Schedule
          </button>
        </div>
      </form>
    </div>
  );
}
