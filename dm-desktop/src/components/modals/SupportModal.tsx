import { useState } from "react";
import { Check, Coffee, Copy, ExternalLink, Heart, Sparkles, X } from "lucide-react";

interface SupportModalProps {
  coffeeUrl: string;
  repoUrl: string;
  onOpenExternalUrl: (url: string) => void;
  onClose: () => void;
}

export function SupportModal({
  coffeeUrl,
  repoUrl,
  onOpenExternalUrl,
  onClose,
}: SupportModalProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(coffeeUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may not be permitted in restricted contexts
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal support-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title-group">
            <Coffee size={18} className="coffee-icon" />
            <h3>Support Download Manager</h3>
          </div>
          <button type="button" className="btn icon-only" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="support-hero">
          <div className="support-badge">
            <Heart size={22} />
          </div>
          <h4>Buy the Developer a Coffee</h4>
          <p>
            Download Manager is free, fast, and open-source. If it saves you time every day,
            consider fueling future updates, media extractors, and platform installers.
          </p>
        </div>

        <div className="support-perks">
          <div className="support-perk">
            <Sparkles size={14} className="coffee-icon" />
            <span>Funds ongoing Rust engine &amp; extractor maintenance</span>
          </div>
          <div className="support-perk">
            <Sparkles size={14} className="coffee-icon" />
            <span>Keeps Download Manager 100% ad-free &amp; tracker-free</span>
          </div>
        </div>

        <div className="setup-row">
          <span className="truncate-url">{coffeeUrl}</span>
          <button type="button" className="btn small" onClick={handleCopy}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className="btn"
            onClick={() => onOpenExternalUrl(repoUrl)}
          >
            <ExternalLink size={13} /> Star on GitHub
          </button>
          <button
            type="button"
            className="btn coffee-btn"
            onClick={() => onOpenExternalUrl(coffeeUrl)}
          >
            <Coffee size={14} /> Buy Developer a Coffee
          </button>
        </div>
      </div>
    </div>
  );
}
