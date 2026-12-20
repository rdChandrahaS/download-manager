import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowUpCircle, CheckCircle2, ExternalLink, RefreshCw, X } from "lucide-react";

export interface ReleaseUpdateInfo {
  current_version: string;
  latest_version: string;
  release_url: string;
  asset_url: string | null;
  update_available: boolean;
  is_major_or_minor: boolean;
  notes: string;
}

interface UpdateBannerProps {
  owner: string;
  repo: string;
  compact?: boolean;
  onNotify?: (text: string, isError?: boolean) => void;
}

export function UpdateBanner({ owner, repo, compact = false, onNotify }: UpdateBannerProps) {
  const [info, setInfo] = useState<ReleaseUpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const checkUpdates = useCallback(
    async (manual = false) => {
      if (!owner.trim() || !repo.trim()) return;
      setChecking(true);
      setError(null);
      try {
        const res = await invoke<ReleaseUpdateInfo>("check_for_update", {
          owner: owner.trim(),
          repo: repo.trim(),
        });
        setInfo(res);
        if (manual) {
          if (res.update_available) {
            setModalOpen(true);
            onNotify?.(`Update v${res.latest_version} is available!`);
          } else {
            onNotify?.(`Download Manager v${res.current_version} is up to date.`);
          }
        }
      } catch (err) {
        const msg = String(err);
        setError(msg);
        if (manual) {
          onNotify?.(`Update check failed: ${msg}`, true);
        }
      } finally {
        setChecking(false);
      }
    },
    [owner, repo, onNotify]
  );

  useEffect(() => {
    checkUpdates(false);
  }, [checkUpdates]);

  const handleOpenLink = async (url: string) => {
    try {
      await invoke("open_external_url", { url });
    } catch (err) {
      onNotify?.(String(err), true);
    }
  };

  return (
    <>
      <div className="update-banner">
        {info?.update_available ? (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            title={info.notes || `Release v${info.latest_version}`}
            className="update-pill update-pill-available"
          >
            <ArrowUpCircle size={13} />
            <span>
              {compact
                ? `v${info.latest_version}`
                : `Update v${info.latest_version}`}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => checkUpdates(true)}
            disabled={checking}
            title={error ? `Update check failed: ${error}` : "Check GitHub Releases for updates"}
            className="update-pill"
          >
            <RefreshCw size={12} className={checking ? "spin" : ""} />
            <span>
              {checking
                ? "Checking..."
                : compact
                ? `v${info?.current_version ?? "4.0.2"}`
                : `v${info?.current_version ?? "4.0.2"} · Check Updates`}
            </span>
          </button>
        )}
      </div>

      {modalOpen && info && (
        <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title-group">
                <ArrowUpCircle size={18} className="accent-icon" />
                <h3>Update Available — v{info.latest_version}</h3>
              </div>
              <button
                type="button"
                className="btn icon-only"
                onClick={() => setModalOpen(false)}
              >
                <X size={16} />
              </button>
            </div>

            <div className="update-meta-row">
              <span className="pill pill-queued">Current: v{info.current_version}</span>
              <span className="pill pill-completed">
                <CheckCircle2 size={11} /> Latest: v{info.latest_version}
              </span>
              {info.is_major_or_minor && (
                <span className="pill pill-downloading">Feature Release</span>
              )}
            </div>

            {info.notes ? (
              <div className="release-notes-box">{info.notes}</div>
            ) : (
              <p className="modal-hint">
                A newer release of Download Manager is ready on GitHub Releases.
              </p>
            )}

            <div className="modal-actions">
              <button
                type="button"
                className="btn"
                onClick={() => handleOpenLink(info.release_url)}
              >
                <ExternalLink size={13} /> Release Page
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => handleOpenLink(info.asset_url || info.release_url)}
              >
                <ArrowUpCircle size={14} /> Download Installer
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}