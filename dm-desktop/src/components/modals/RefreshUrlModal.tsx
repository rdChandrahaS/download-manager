import { useState, type FormEvent } from "react";
import { ExternalLink, Link2, RefreshCw, X } from "lucide-react";
import type { TaskSummary } from "../../types/download";
import { basename, formatBytes } from "../../utils/format";

interface RefreshUrlModalProps {
  task: TaskSummary;
  onOpenExternalUrl: (url: string) => void;
  onSubmit: (newUrl: string) => Promise<void>;
  onClose: () => void;
}

export function RefreshUrlModal({
  task,
  onOpenExternalUrl,
  onSubmit,
  onClose,
}: RefreshUrlModalProps) {
  const [newUrl, setNewUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!newUrl.trim()) return;
    setSubmitting(true);
    try {
      await onSubmit(newUrl.trim());
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal modal-wide"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="modal-head">
          <div className="modal-title-group">
            <Link2 size={17} className="accent-icon" />
            <h3>Refresh Expired Download Link (#{task.id})</h3>
          </div>
          <button type="button" className="btn icon-only" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="inspector-sub">
          File: <b>{basename(task.filepath)}</b> ({formatBytes(task.downloaded_bytes)} /{" "}
          {formatBytes(task.total_size)} saved)
        </div>
        {task.referer && (
          <div className="setup-row">
            <span className="truncate-url">Source page: {task.referer}</span>
            <button
              type="button"
              className="btn small"
              onClick={() => task.referer && onOpenExternalUrl(task.referer)}
            >
              <ExternalLink size={12} /> Open Page
            </button>
          </div>
        )}
        <label>
          Fresh Download URL (size will be verified before resuming)
          <input
            type="url"
            required
            autoFocus
            placeholder="Paste the new signed download URL here..."
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
          />
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={submitting}>
            <RefreshCw size={14} className={submitting ? "spin" : ""} />
            {submitting ? "Verifying..." : "Verify & Resume"}
          </button>
        </div>
      </form>
    </div>
  );
}
