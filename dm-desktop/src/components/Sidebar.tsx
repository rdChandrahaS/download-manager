import type { ReactNode } from "react";
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Coffee,
  Cpu,
  Download,
  FileArchive,
  FileAudio,
  FileText,
  FileVideo,
  HardDrive,
  Image as ImageIcon,
  Layers,
} from "lucide-react";
import type { CategoryKey } from "../types/download";
import { formatBytes } from "../utils/format";

interface SidebarProps {
  activeCategory: CategoryKey;
  counts: Record<CategoryKey, number>;
  totalDownloadedBytes: number;
  onSelectCategory: (category: CategoryKey) => void;
  onOpenSupport: () => void;
}

const NAV_ITEMS: {
  key: CategoryKey;
  label: string;
  icon: ReactNode;
  accent?: string;
  section?: string;
}[] = [
  { key: "all", label: "All Downloads", icon: <Layers size={15} />, accent: "#60a5fa", section: "Status" },
  { key: "downloading", label: "Downloading", icon: <Download size={15} />, accent: "#3b82f6" },
  { key: "queued", label: "Queued", icon: <CalendarClock size={15} />, accent: "#94a3b8" },
  { key: "unfinished", label: "Paused / Failed", icon: <Clock size={15} />, accent: "#f59e0b" },
  { key: "completed", label: "Completed", icon: <CheckCircle2 size={15} />, accent: "#22c55e" },
  { key: "video", label: "Video", icon: <FileVideo size={15} />, accent: "#8b5cf6", section: "Categories" },
  { key: "audio", label: "Music & Audio", icon: <FileAudio size={15} />, accent: "#0ea5e9" },
  { key: "compressed", label: "Compressed", icon: <FileArchive size={15} />, accent: "#f59e0b" },
  { key: "programs", label: "Programs", icon: <Cpu size={15} />, accent: "#10b981" },
  { key: "documents", label: "Documents", icon: <FileText size={15} />, accent: "#3b82f6" },
  { key: "images", label: "Images", icon: <ImageIcon size={15} />, accent: "#ec4899" },
];

export function Sidebar({
  activeCategory,
  counts,
  totalDownloadedBytes,
  onSelectCategory,
  onOpenSupport,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="sidebar-nav">
        {NAV_ITEMS.map((item) => {
          const isActive = activeCategory === item.key;
          const count = counts[item.key];
          return (
            <div key={item.key}>
              {item.section && <div className="nav-section">{item.section}</div>}
              <button
                type="button"
                className={`nav-item ${isActive ? "active" : ""}`}
                onClick={() => onSelectCategory(item.key)}
              >
                <span className="nav-left">
                  <span
                    className="nav-icon"
                    style={{ color: isActive ? "var(--accent-light)" : item.accent }}
                  >
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </span>
                {count > 0 && (
                  <span className={`nav-count ${isActive ? "active" : ""}`}>{count}</span>
                )}
              </button>
            </div>
          );
        })}
      </div>

      <div className="sidebar-footer">
        <div className="sidebar-stat-card">
          <div className="stat-card-row">
            <HardDrive size={13} className="muted-icon" />
            <span>Total Tracked</span>
          </div>
          <div className="stat-card-val">{formatBytes(totalDownloadedBytes)}</div>
        </div>

        <button
          type="button"
          className="sidebar-coffee-card"
          onClick={onOpenSupport}
        >
          <Coffee size={15} className="coffee-icon" />
          <div className="sidebar-coffee-text">
            <strong>Buy a Coffee</strong>
            <span>Support development</span>
          </div>
        </button>
      </div>
    </aside>
  );
}
