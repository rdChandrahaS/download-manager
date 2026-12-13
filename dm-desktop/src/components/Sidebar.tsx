import type { ReactNode } from "react";
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  FileArchive,
  FileAudio,
  FileText,
  FileVideo,
  Image as ImageIcon,
  Layers,
} from "lucide-react";
import type { CategoryKey } from "../types/download";

interface SidebarProps {
  activeCategory: CategoryKey;
  counts: Record<CategoryKey, number>;
  onSelectCategory: (category: CategoryKey) => void;
}

const NAV_ITEMS: { key: CategoryKey; label: string; icon: ReactNode; section?: string }[] = [
  { key: "all", label: "All Downloads", icon: <Layers size={15} />, section: "Status" },
  { key: "downloading", label: "Downloading", icon: <Download size={15} /> },
  { key: "queued", label: "Queued", icon: <CalendarClock size={15} /> },
  { key: "unfinished", label: "Paused / Failed", icon: <Clock size={15} /> },
  { key: "completed", label: "Completed", icon: <CheckCircle2 size={15} /> },
  { key: "video", label: "Video", icon: <FileVideo size={15} />, section: "Categories" },
  { key: "audio", label: "Music & Audio", icon: <FileAudio size={15} /> },
  { key: "compressed", label: "Compressed", icon: <FileArchive size={15} /> },
  { key: "programs", label: "Programs", icon: <Cpu size={15} /> },
  { key: "documents", label: "Documents", icon: <FileText size={15} /> },
  { key: "images", label: "Images", icon: <ImageIcon size={15} /> },
];

export function Sidebar({ activeCategory, counts, onSelectCategory }: SidebarProps) {
  return (
    <aside className="sidebar">
      {NAV_ITEMS.map((item) => (
        <div key={item.key}>
          {item.section && <div className="nav-section">{item.section}</div>}
          <button
            className={`nav-item ${activeCategory === item.key ? "active" : ""}`}
            onClick={() => onSelectCategory(item.key)}
          >
            <span className="nav-left">
              {item.icon}
              <span>{item.label}</span>
            </span>
            <span className="nav-count">{counts[item.key]}</span>
          </button>
        </div>
      ))}
    </aside>
  );
}
