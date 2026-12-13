import {
  CalendarClock,
  CheckCheck,
  FolderOpen,
  Gauge,
  Globe,
  Link2,
  ListPlus,
  Moon,
  OctagonX,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Settings,
  Sun,
  Trash2,
} from "lucide-react";
import type { TaskSummary } from "../types/download";

interface ToolbarProps {
  selectedTask: TaskSummary | null;
  downloadingCount: number;
  completedCount: number;
  queuedCount: number;
  queueRunning: boolean;
  globalLimit: string;
  search: string;
  theme: "dark" | "light";
  onGlobalLimitChange: (val: string) => void;
  onApplyGlobalLimit: () => void;
  onSearchChange: (val: string) => void;
  onToggleTheme: () => void;
  onOpenAdd: () => void;
  onResumeSelected: () => void;
  onPauseSelected: () => void;
  onStopAll: () => void;
  onRemoveSelected: () => void;
  onClearCompleted: () => void;
  onOpenBatch: () => void;
  onOpenGrab: () => void;
  onOpenQueue: () => void;
  onOpenRefreshUrl: () => void;
  onOpenFolder: () => void;
  onRefreshList: () => void;
  onOpenSettings: () => void;
}

export function Toolbar({
  selectedTask,
  downloadingCount,
  completedCount,
  queuedCount,
  queueRunning,
  globalLimit,
  search,
  theme,
  onGlobalLimitChange,
  onApplyGlobalLimit,
  onSearchChange,
  onToggleTheme,
  onOpenAdd,
  onResumeSelected,
  onPauseSelected,
  onStopAll,
  onRemoveSelected,
  onClearCompleted,
  onOpenBatch,
  onOpenGrab,
  onOpenQueue,
  onOpenRefreshUrl,
  onOpenFolder,
  onRefreshList,
  onOpenSettings,
}: ToolbarProps) {
  const canResume =
    !!selectedTask &&
    selectedTask.status !== "DOWNLOADING" &&
    selectedTask.status !== "COMPLETED";
  const canPause = !!selectedTask && selectedTask.status === "DOWNLOADING";

  return (
    <header className="toolbar">
      <div className="toolbar-left">
        <button className="btn primary" onClick={onOpenAdd}>
          <Plus size={15} /> Add URL
        </button>
        <button className="btn" disabled={!canResume} onClick={onResumeSelected}>
          <Play size={14} /> Resume
        </button>
        <button className="btn" disabled={!canPause} onClick={onPauseSelected}>
          <Pause size={14} /> Stop
        </button>
        <button
          className="btn"
          disabled={downloadingCount === 0}
          onClick={onStopAll}
          title="Stop All Active Downloads"
        >
          <OctagonX size={14} /> Stop All
        </button>
        <button
          className="btn danger icon-only"
          disabled={!selectedTask}
          onClick={onRemoveSelected}
          title="Delete Selected"
        >
          <Trash2 size={14} />
        </button>
        <button
          className="btn"
          disabled={completedCount === 0}
          onClick={onClearCompleted}
          title="Delete Completed From List"
        >
          <CheckCheck size={14} /> Clear Done
        </button>
        <span className="v-sep" />
        <button className="btn" onClick={onOpenBatch} title="Batch Wildcard / Multi-URL">
          <ListPlus size={14} /> Batch
        </button>
        <button className="btn" onClick={onOpenGrab} title="Site Grabber Spider">
          <Globe size={14} /> Grabber
        </button>
        <button
          className={`btn ${queueRunning ? "active-btn" : ""}`}
          onClick={onOpenQueue}
          title="Scheduler & Queue Settings"
        >
          <CalendarClock size={14} /> Scheduler
          {queuedCount > 0 && <span className="mini-badge">{queuedCount}</span>}
        </button>
        <button
          className="btn icon-only"
          disabled={!canResume}
          onClick={onOpenRefreshUrl}
          title="Refresh Expired Download Link"
        >
          <Link2 size={14} />
        </button>
        <button
          className="btn icon-only"
          disabled={!selectedTask}
          onClick={onOpenFolder}
          title="Open containing folder"
        >
          <FolderOpen size={14} />
        </button>
        <button className="btn icon-only" onClick={onRefreshList} title="Refresh">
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
            onChange={(e) => onGlobalLimitChange(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && onApplyGlobalLimit()}
            placeholder="0"
            title="Global speed limit in KB/s (0 = unlimited)"
          />
          <span className="unit">KB/s</span>
          <button className="btn small" onClick={onApplyGlobalLimit}>
            Set
          </button>
        </div>

        <input
          className="search-input"
          type="text"
          placeholder="Filter files..."
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />

        <button
          className="btn icon-only"
          onClick={onToggleTheme}
          title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
        >
          {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
        </button>

        <button className="btn" onClick={onOpenSettings} title="Options & Configuration">
          <Settings size={14} /> Options
        </button>
      </div>
    </header>
  );
}
