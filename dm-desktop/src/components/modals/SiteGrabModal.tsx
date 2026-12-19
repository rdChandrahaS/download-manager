import { useState, type FormEvent } from "react";
import { Download, Globe, Search, X } from "lucide-react";
import type { GrabbedFile } from "../../types/download";
import { FileIcon } from "../FileIcon";

interface SiteGrabModalProps {
  onScan: (params: {
    url: string;
    maxDepth: number;
    sameDomain: boolean;
    extensions: string[];
    maxPages: number;
  }) => Promise<{ files: GrabbedFile[]; pagesScanned: number }>;
  onQueueUrls: (urls: string[]) => Promise<void>;
  onEmptyScan: (pagesScanned: number) => void;
  onClose: () => void;
}

export function SiteGrabModal({
  onScan,
  onQueueUrls,
  onEmptyScan,
  onClose,
}: SiteGrabModalProps) {
  const [grabUrl, setGrabUrl] = useState("");
  const [grabDepth, setGrabDepth] = useState(2);
  const [grabExts, setGrabExts] = useState("pdf, zip, jpg, png, mp4, mp3");
  const [grabSameDomain, setGrabSameDomain] = useState(true);
  const [grabbing, setGrabbing] = useState(false);
  const [grabbedFiles, setGrabbedFiles] = useState<GrabbedFile[]>([]);
  const [grabSelected, setGrabSelected] = useState<Record<string, boolean>>({});
  const [grabPagesScanned, setGrabPagesScanned] = useState(0);

  async function handleScan(e: FormEvent) {
    e.preventDefault();
    if (!grabUrl.trim()) return;
    setGrabbing(true);
    setGrabbedFiles([]);
    setGrabSelected({});
    try {
      const exts = grabExts
        .split(/[\s,;]+/)
        .map((s) => s.trim().replace(/^\.+/, "").toLowerCase())
        .filter(Boolean);
      const res = await onScan({
        url: grabUrl.trim(),
        maxDepth: grabDepth,
        sameDomain: grabSameDomain,
        extensions: exts,
        maxPages: 30,
      });
      setGrabbedFiles(res.files);
      setGrabPagesScanned(res.pagesScanned);
      const allSel: Record<string, boolean> = {};
      for (const f of res.files) allSel[f.url] = true;
      setGrabSelected(allSel);
      if (!res.files.length) {
        onEmptyScan(res.pagesScanned);
      }
    } finally {
      setGrabbing(false);
    }
  }

  async function handleQueueSelected() {
    const urls = grabbedFiles.filter((f) => grabSelected[f.url]).map((f) => f.url);
    if (!urls.length) return;
    await onQueueUrls(urls);
    onClose();
  }

  const selectedGrabCount = grabbedFiles.filter((f) => grabSelected[f.url]).length;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-xl" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title-group">
            <Globe size={17} className="accent-icon" />
            <h3>Site Grabber (Website Spider)</h3>
          </div>
          <button type="button" className="btn icon-only" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form
          onSubmit={handleScan}
          style={{ display: "flex", flexDirection: "column", gap: 10 }}
        >
          <label>
            Start Webpage URL
            <input
              type="url"
              required
              autoFocus
              placeholder="https://example.com/gallery/"
              value={grabUrl}
              onChange={(e) => setGrabUrl(e.target.value)}
            />
          </label>

          <div className="modal-row">
            <label>
              File Extensions (comma-separated)
              <input
                type="text"
                value={grabExts}
                onChange={(e) => setGrabExts(e.target.value)}
              />
            </label>
            <label>
              Crawl Depth (1–3)
              <input
                type="number"
                min={1}
                max={3}
                value={grabDepth}
                onChange={(e) => setGrabDepth(parseInt(e.target.value || "2", 10))}
              />
            </label>
          </div>

          <div className="setup-row">
            <label className="setup-check">
              <input
                type="checkbox"
                checked={grabSameDomain}
                onChange={(e) => setGrabSameDomain(e.target.checked)}
              />
              <span>Stay on same domain only</span>
            </label>
            <button type="submit" className="btn primary small" disabled={grabbing}>
              <Search size={12} /> {grabbing ? "Crawling..." : "Scan Site"}
            </button>
          </div>
        </form>

        {grabbedFiles.length > 0 && (
          <>
            <div className="setup-row">
              <span>
                Found <b>{grabbedFiles.length}</b> files across {grabPagesScanned} pages (
                {selectedGrabCount} selected)
              </span>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    const next: Record<string, boolean> = {};
                    const selectAll = selectedGrabCount < grabbedFiles.length;
                    for (const f of grabbedFiles) next[f.url] = selectAll;
                    setGrabSelected(next);
                  }}
                >
                  {selectedGrabCount < grabbedFiles.length ? "Select All" : "Unselect All"}
                </button>
                <button
                  type="button"
                  className="btn small primary"
                  disabled={selectedGrabCount === 0}
                  onClick={handleQueueSelected}
                >
                  <Download size={12} /> Queue Selected ({selectedGrabCount})
                </button>
              </div>
            </div>

            <div className="grab-list">
              {grabbedFiles.map((f) => (
                <label key={f.url} className="grab-row">
                  <input
                    type="checkbox"
                    checked={!!grabSelected[f.url]}
                    onChange={(e) =>
                      setGrabSelected((prev) => ({ ...prev, [f.url]: e.target.checked }))
                    }
                  />
                  <FileIcon filename={f.filename} size={15} />
                  <span className="pill pill-queued">{f.ext.toUpperCase()}</span>
                  <span className="fname" title={f.url}>
                    {f.filename}
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
