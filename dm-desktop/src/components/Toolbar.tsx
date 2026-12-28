import { useEffect, useRef, useState, type RefObject } from "react";
import {
  CalendarClock,
  Check,
  CheckCheck,
  Coffee,
  FolderOpen,
  Gauge,
  Globe,
  Link2,
  ListPlus,
  OctagonX,
  Palette,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import type { TaskSummary } from "../types/download";
import { formatBytes } from "../utils/format";
import { THEME_OPTIONS, type AppTheme } from "./settingsStore";
import { FEATURE_PLUGINS } from "../features/registry";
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
  theme: AppTheme;
  updateOwner: string;
  updateRepo: string;
  onGlobalLimitChange: (val: string) => void;
  onApplyGlobalLimit: () => void;
  onSearchChange: (val: string) => void;
  onSelectTheme: (theme: AppTheme) => void;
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
  onOpenPlugin: (pluginId: string) => void;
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
  onSelectTheme,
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
  onOpenPlugin,
  onNotify,
}: ToolbarProps) {
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!themeMenuOpen) return;
    function handleOutside(e: MouseEvent) {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false);
      }
    }
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, [themeMenuOpen]);

  const currentThemeMeta = THEME_OPTIONS.find((t) => t.id === theme) ?? THEME_OPTIONS[0];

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
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 3v10.5m0 0l-4.2-4.2M12 13.5l4.2-4.2"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M4.5 16.5v1.8A2.2 2.2 0 0 0 6.7 20.5h10.6a2.2 2.2 0 0 0 2.2-2.2v-1.8"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <circle cx="19" cy="5" r="2.2" fill="#38bdf8" />
            </svg>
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
          <div className="theme-picker-wrap" ref={themeMenuRef}>
            <button
              type="button"
              className="btn theme-trigger-btn"
              onClick={() => setThemeMenuOpen((o) => !o)}
              title={`Theme: ${currentThemeMeta.label} — Click to switch`}
            >
              <Palette size={14} />
              <span
                className="theme-dot-badge"
                style={{ background: currentThemeMeta.accent }}
              />
              <span>{currentThemeMeta.label}</span>
            </button>

            {themeMenuOpen && (
              <div className="theme-popover" role="menu">
                <div className="theme-popover-head">Appearance Theme</div>
                {THEME_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`theme-option ${opt.id === theme ? "active" : ""}`}
                    onClick={() => {
                      onSelectTheme(opt.id);
                      setThemeMenuOpen(false);
                    }}
                  >
                    <span className="theme-swatch-dots" aria-hidden="true">
                      <span style={{ background: opt.bg }} />
                      <span style={{ background: opt.panel }} />
                      <span style={{ background: opt.accent }} />
                    </span>
                    <span className="theme-opt-label">{opt.label}</span>
                    {opt.id === theme && <Check size={13} className="theme-check" />}
                  </button>
                ))}
              </div>
            )}
          </div>
          {FEATURE_PLUGINS.filter((p) => p.slot === "brand").map((plugin) => {
            const Icon = plugin.icon;
            return (
              <button
                key={plugin.id}
                type="button"
                className="btn"
                onClick={() => onOpenPlugin(plugin.id)}
                title={plugin.tooltip}
              >
                <Icon size={14} />
                <span>{plugin.label}</span>
              </button>
            );
          })}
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

          {FEATURE_PLUGINS.some((p) => p.slot === "toolbar") && (
            <>
              <span className="v-sep" />
              <div className="btn-group">
                {FEATURE_PLUGINS.filter((p) => p.slot === "toolbar").map((plugin) => {
                  const Icon = plugin.icon;
                  return (
                    <button
                      key={plugin.id}
                      type="button"
                      className="btn"
                      onClick={() => onOpenPlugin(plugin.id)}
                      title={plugin.tooltip}
                    >
                      <Icon size={14} /> {plugin.label}
                    </button>
                  );
                })}
              </div>
            </>
          )}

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
