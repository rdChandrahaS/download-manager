import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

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
}

export function UpdateBanner({ owner, repo }: UpdateBannerProps) {
  const [info, setInfo] = useState<ReleaseUpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkUpdates = async () => {
    setChecking(true);
    setError(null);
    try {
      const res = await invoke<ReleaseUpdateInfo>("check_for_update", {
        owner,
        repo,
      });
      setInfo(res);
    } catch (err) {
      setError(String(err));
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    checkUpdates();
  }, [owner, repo]);

  const handleUpdateClick = async () => {
    if (!info) return;
    const targetUrl = info.asset_url || info.release_url;
    await invoke("open_url", { url: targetUrl });
  };

  return (
    <div className="flex items-center gap-2 text-sm">
      {info?.update_available ? (
        <button
          type="button"
          onClick={handleUpdateClick}
          title={info.notes || `Release v${info.latest_version}`}
          className="px-3 py-1 rounded bg-blue-600 text-white font-medium hover:bg-blue-700 transition-colors"
        >
          {info.is_major_or_minor
            ? `Update to v${info.latest_version} (Major/Minor)`
            : `Update to v${info.latest_version}`}
        </button>
      ) : (
        <button
          type="button"
          onClick={checkUpdates}
          disabled={checking}
          title={error ? `Update check failed: ${error}` : "Check GitHub for updates"}
          className="px-2.5 py-1 rounded border text-xs opacity-85 hover:opacity-100 disabled:opacity-50"
        >
          {checking ? "Checking..." : `v${info?.current_version ?? "3.0.0"}`}
        </button>
      )}
    </div>
  );
}