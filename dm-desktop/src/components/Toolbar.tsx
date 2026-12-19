import type { RefObject } from "react";
import {
  ArrowDownToLine,
  CalendarClock,
  CheckCheck,
  Coffee,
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
  Search,
  Settings,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import type { TaskSummary } from "../types/download";
import { formatBytes } from "../utils/format";
import { UpdateBanner } from "./UpdateBanner";

interface ToolbarProps {
  selectedTask: TaskSummary | null;
  downloadingCount: number;
  completedCount: number;
  queuedCount: number;
  queueRunning: boolean;
  totalSpeedBps: number;
  globalLimit: string;
  search: string;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  theme: "dark" | "light";
  updateOwner: string;
  updateRepo: string;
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
  onOpenSupport: () => void;
  onNotify: (text: string, isError?: boolean) => void;
}

export function Toolbar({
  selectedTask,
  downloadingCount,
  completedCount,
  queuedCount,
  queueRunning,
  totalSpeedBps,
  globalLimit,
  search,
  searchInputRef,
  theme,
  updateOwner,
  updateRepo,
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
  onOpenSupport,
  onNotify,
}: ToolbarProps) {
  const canResume =
    !!selectedTask &&
    selectedTask.status !== "DOWNLOADING" &&
    selectedTask.status !== "COMPLETED";
  const canPause = !!selectedTask && selectedTask.status === "DOWNLOADING";

  return (
    <header className="topbar-shell">
      <div className="brand-bar">
        <div className="brand-left">
          <div className="brand-logo" aria-hidden="true">
            <ArrowDownToLine size={16} strokeWidth={2.4} />
          </div>
          <div className="brand-text">
            <span className="brand-title">Download Manager</span>
            <span className="brand-subtitle">Multi-Connection Engine</span>
          </div>
          {downloadingCount > 0 && (
            <div className="live-speed-chip">
              <span className="pulse-dot" />
              <span>{formatBytes(totalSpeedBps)}/s</span>
            </div>
          )}
        </div>

        <div className="brand-right">
          <UpdateBanner
            owner={updateOwner}
            repo={updateRepo}
            onNotify={onNotify}
          />
          <button
            type="button"
            className="btn coffee-outline-btn"
            onClick={onOpenSupport}
            title="Support development — Buy Developer a Coffee"
          >
            <Coffee size={13} />
            <span>Buy a Coffee</span>
          </button>
          <button
            type="button"
            className="btn icon-only"
            onClick={onToggleTheme}
            title={theme === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme"}
          >
            {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
          </button>
          <button
            type="button"
            className="btn"
            onClick={onOpenSettings}
            title="Options & Configuration (Ctrl+,)"
          >
            <Settings size={14} />
            <span>Options</span>
          </button>
        </div>
      </div>

      <div className="toolbar">
        <div className="toolbar-left">
          <button
            type="button"
            className="btn primary"
            onClick={onOpenAdd}
            title="Add new download URL (Ctrl+N)"
          >
            <Plus size={15} /> Add URL
          </button>

          <div className="btn-group">
            <button
              type="button"
              className="btn"
              disabled={!canResume}
              onClick={onResumeSelected}
              title="Resume selected download (Space)"
            >
              <Play size={14} /> Resume
            </button>
            <button
              type="button"
              className="btn"
              disabled={!canPause}
              onClick={onPauseSelected}
              title="Pause selected download (Space)"
            >
              <Pause size={14} /> Pause
            </button>
            <button
              type="button"
              className="btn"
              disabled={downloadingCount === 0}
              onClick={onStopAll}
              title="Stop all active downloads"
            >
              <OctagonX size={14} /> Stop All
            </button>
          </div>

          <span className="v-sep" />

          <div className="btn-group">
            <button
              type="button"
              className="btn"
              onClick={onOpenBatch}
              title="Batch Wildcard / Multi-URL Import (Ctrl+B)"
            >
              <ListPlus size={14} /> Batch
            </button>
            <button
              type="button"
              className="btn"
              onClick={onOpenGrab}
              title="Site Grabber Spider (Ctrl+G)"
            >
              <Globe size={14} /> Grabber
            </button>
            <button
              type="button"
              className={`btn ${queueRunning ? "active-btn" : ""}`}
              onClick={onOpenQueue}
              title="Queue Scheduler & Power Actions"
            >
              <CalendarClock size={14} /> Scheduler
              {queuedCount > 0 && <span className="mini-badge">{queuedCount}</span>}
            </button>
          </div>

          <span className="v-sep" />

          <div className="btn-group">
            <button
              type="button"
              className="btn icon-only"
              disabled={!canResume}
              onClick={onOpenRefreshUrl}
              title="Refresh Expired Download Link"
            >
              <Link2 size={14} />
            </button>
            <button
              type="button"
              className="btn icon-only"
              disabled={!selectedTask}
              onClick={onOpenFolder}
              title="Open Containing Folder"
            >
              <FolderOpen size={14} />
            </button>
            <button
              type="button"
              className="btn danger icon-only"
              disabled={!selectedTask}
              onClick={onRemoveSelected}
              title="Remove Selected From List (Delete)"
            >
              <Trash2 size={14} />
            </button>
            <button
              type="button"
              className="btn"
              disabled={completedCount === 0}
              onClick={onClearCompleted}
              title="Clear Completed Downloads From List"
            >
              <CheckCheck size={14} /> Clear Done
            </button>
            <button
              type="button"
              className="btn icon-only"
              onClick={onRefreshList}
              title="Sync & Refresh List"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        <div className="toolbar-right">
          <div className="limiter-box" title="Global speed limit in KB/s (0 = unlimited)">
            <Gauge size={14} className="muted-icon" />
            <input
              type="number"
              min={0}
              value={globalLimit}
              onChange={(e) => onGlobalLimitChange(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && onApplyGlobalLimit()}
              placeholder="0"
              aria-label="Global speed limit in KB/s"
            />
            <span className="unit">KB/s</span>
            <button type="button" className="btn small" onClick={onApplyGlobalLimit}>
              Set
            </button>
          </div>

          <div className="search-box">
            <Search size={13} className="search-icon" />
            <input
              ref={searchInputRef}
              className="search-input"
              type="text"
              placeholder="Filter files... (Ctrl+F)"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            {search && (
              <button
                type="button"
                className="search-clear"
                onClick={() => onSearchChange("")}
                title="Clear filter"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
