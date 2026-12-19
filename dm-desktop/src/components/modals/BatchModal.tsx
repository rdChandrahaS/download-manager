import { useState, type FormEvent } from "react";
import { ListPlus, X } from "lucide-react";

interface BatchModalProps {
  onSubmit: (patternOrUrls: string, startImmediately: boolean) => Promise<void>;
  onClose: () => void;
}

export function BatchModal({ onSubmit, onClose }: BatchModalProps) {
  const [batchText, setBatchText] = useState("");
  const [batchStartNow, setBatchStartNow] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!batchText.trim()) return;
    setSubmitting(true);
    try {
      await onSubmit(batchText, batchStartNow);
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
            <ListPlus size={17} className="accent-icon" />
            <h3>Batch Download Generator</h3>
          </div>
          <button type="button" className="btn icon-only" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <label>
          URLs or Wildcard Patterns (one per line)
          <textarea
            rows={6}
            required
            autoFocus
            placeholder={
              "https://example.com/chapter_[001-050].jpg\nhttps://example.com/archive_[a-f].zip"
            }
            value={batchText}
            onChange={(e) => setBatchText(e.target.value)}
          />
        </label>
        <label className="setup-check">
          <input
            type="checkbox"
            checked={batchStartNow}
            onChange={(e) => setBatchStartNow(e.target.checked)}
          />
          <span>Start queue scheduler immediately after adding</span>
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={submitting}>
            <ListPlus size={14} /> {submitting ? "Adding..." : "Add to Queue"}
          </button>
        </div>
      </form>
    </div>
  );
}
