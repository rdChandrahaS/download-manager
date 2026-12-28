import { useState, type ReactNode } from "react";
import {
  Coffee,
  Download,
  FileCode2,
  FolderOpen,
  Info,
  KeyRound,
  Link2,
  Network,
  Plus,
  Shield,
  Sliders,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { THEME_OPTIONS, type AppSettings } from "./settingsStore";
import { UpdateBanner } from "./UpdateBanner";
import { defaultMediaService } from "../services/mediaService";

type SettingsTab =
  | "general"
  | "file_types"
  | "save_to"
  | "downloads"
  | "connection"
  | "proxy"
  | "logins"
  | "sounds"
  | "about";

interface SettingsModalProps {
  settings: AppSettings;
  daemonOnline: boolean;
  extractorOnline: boolean;
  autostart: boolean;
  onSave: (next: AppSettings) => void;
  onToggleAutostart: (enabled: boolean) => void;
  onLinkBrowser: (extId: string) => Promise<void>;
  onOpenSupport: () => void;
  onExportUrls: () => void;
  onNotify: (text: string, isError?: boolean) => void;
  onClose: () => void;
}

const TABS: { key: SettingsTab; label: string; icon: ReactNode }[] = [
  { key: "general", label: "General", icon: <Sliders size={13} /> },
  { key: "file_types", label: "File Types", icon: <FileCode2 size={13} /> },
  { key: "save_to", label: "Save To", icon: <FolderOpen size={13} /> },
  { key: "downloads", label: "Downloads", icon: <Download size={13} /> },
  { key: "connection", label: "Connection", icon: <Network size={13} /> },
  { key: "proxy", label: "Proxy / SOCKS", icon: <Shield size={13} /> },
  { key: "logins", label: "Site Logins", icon: <KeyRound size={13} /> },
  { key: "sounds", label: "Sounds", icon: <Volume2 size={13} /> },
  { key: "about", label: "About & Updates", icon: <Info size={13} /> },
];

export function SettingsModal({
  settings,
  daemonOnline,
  extractorOnline,
  autostart,
  onSave,
  onToggleAutostart,
  onLinkBrowser,
  onOpenSupport,
  onExportUrls,
  onNotify,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("general");
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [extId, setExtId] = useState("");
  const [newSite, setNewSite] = useState("");
  const [newUser, setNewUser] = useState("");
  const [newPass, setNewPass] = useState("");

  function handleSaveAll() {
    onSave(draft);
    onClose();
  }

  function addLogin() {
    if (!newSite.trim() || !newUser.trim()) return;
    setDraft((prev) => ({
      ...prev,
      siteLogins: [
        ...prev.siteLogins,
        { site: newSite.trim(), username: newUser.trim(), password: newPass },
      ],
    }));
    setNewSite("");
    setNewUser("");
    setNewPass("");
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-xl" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title-group">
            <Sliders size={17} className="accent-icon" />
            <h3>Download Manager Options</h3>
          </div>
          <button type="button" className="btn icon-only" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="settings-tabs">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              className={`settings-tab ${tab === t.key ? "active" : ""}`}
              onClick={() => setTab(t.key)}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        <div className="settings-body">
          {tab === "general" && (
            <>
              <div className="setup-row">
                <span>Engine (dm-core) &amp; Media Extractor (:17890)</span>
                <div style={{ display: "flex", gap: 6 }}>
                  <span className={`pill ${daemonOnline ? "pill-completed" : "pill-failed"}`}>
                    CORE: {daemonOnline ? "ONLINE" : "OFFLINE"}
                  </span>
                  <span className={`pill ${extractorOnline ? "pill-completed" : "pill-failed"}`}>
                    EXTRACTOR: {extractorOnline ? "ONLINE" : "OFFLINE"}
                  </span>
                </div>
              </div>

              <label className="setup-check">
                <input
                  type="checkbox"
                  checked={autostart}
                  onChange={(e) => onToggleAutostart(e.target.checked)}
                />
                <span>Launch Download Manager automatically on system startup</span>
              </label>

              <label className="setup-check">
                <input
                  type="checkbox"
                  checked={draft.autoClipboard}
                  onChange={(e) => setDraft({ ...draft, autoClipboard: e.target.checked })}
                />
                <span>Monitor clipboard for downloadable URLs</span>
              </label>

              <div className="settings-group">
                <div className="settings-group-title">Appearance Theme:</div>
                <div className="theme-cards-grid">
                  {THEME_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`theme-card ${draft.theme === opt.id ? "active" : ""}`}
                      onClick={() => setDraft({ ...draft, theme: opt.id })}
                    >
                      <span className="theme-card-preview" style={{ background: opt.bg }}>
                        <span className="theme-card-bar" style={{ background: opt.panel }} />
                        <span className="theme-card-accent" style={{ background: opt.accent }} />
                      </span>
                      <span className="theme-card-name">{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-group-title">Capture downloads from browsers:</div>
                <div className="browser-grid">
                  {Object.entries(draft.browsers).map(([name, enabled]) => (
                    <label key={name} className="setup-check">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            browsers: { ...draft.browsers, [name]: e.target.checked },
                          })
                        }
                      />
                      <span>{name}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="modal-row" style={{ alignItems: "flex-end" }}>
                <label style={{ flex: 1 }}>
                  Browser Extension ID (Chrome / Brave / Edge / Vivaldi)
                  <input
                    type="text"
                    placeholder="Paste 32-char ID from browser://extensions"
                    value={extId}
                    onChange={(e) => setExtId(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => onLinkBrowser(extId)}
                >
                  <Link2 size={14} /> Link Bridge
                </button>
              </div>
            </>
          )}

          {tab === "file_types" && (
            <>
              <label>
                Automatically capture the following file extensions:
                <textarea
                  rows={4}
                  value={draft.fileTypes}
                  onChange={(e) => setDraft({ ...draft, fileTypes: e.target.value })}
                />
              </label>
              <label>
                Exclude automatic capture on these domains (space-separated):
                <textarea
                  rows={3}
                  placeholder="example.com intranet.local"
                  value={draft.excludeSites}
                  onChange={(e) => setDraft({ ...draft, excludeSites: e.target.value })}
                />
              </label>
            </>
          )}

          {tab === "save_to" && (
            <>
              <label>
                Default Download Directory (paste path or Browse — auto-sorts into /downloads/&lt;type&gt;/)
                <div className="url-input-row">
                  <input
                    type="text"
                    placeholder="e.g. /home/you/Media or D:\Media"
                    value={draft.defaultDownloadDir}
                    onChange={(e) => setDraft({ ...draft, defaultDownloadDir: e.target.value })}
                  />
                  <button
                    type="button"
                    className="btn small"
                    onClick={async () => {
                      try {
                        const picked = await defaultMediaService.pickFolder();
                        if (picked) setDraft({ ...draft, defaultDownloadDir: picked });
                      } catch {}
                    }}
                  >
                    Browse...
                  </button>
                </div>
              </label>
              <div className="inspector-sub" style={{ whiteSpace: "normal", overflow: "visible" }}>
                Downloads automatically organize into <code>&lt;directory&gt;/downloads/videos</code>, <code>audio</code>, <code>compressed</code>, <code>documents</code>, <code>programs</code>, <code>images</code>, or <code>files</code> (created automatically).
              </div>

              <div className="settings-group-title" style={{ marginTop: 4 }}>
                Per-category download folders:
              </div>
              {Object.entries(draft.categoryPaths).map(([cat, path]) => (
                <div key={cat} className="setup-row" style={{ gap: 10 }}>
                  <span style={{ width: 100, fontWeight: 600, textTransform: "capitalize" }}>
                    {cat}
                  </span>
                  <input
                    style={{ flex: 1 }}
                    type="text"
                    placeholder="Use default folder"
                    value={path}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        categoryPaths: { ...draft.categoryPaths, [cat]: e.target.value },
                      })
                    }
                  />
                </div>
              ))}
              <div className="inspector-sub">
                Temporary partial files are stored inside your local application data folder (idm-core/tmp).
              </div>
            </>
          )}

          {tab === "downloads" && (
            <>
              <label className="setup-check">
                <input
                  type="checkbox"
                  checked={draft.showConfirmDialog}
                  onChange={(e) => setDraft({ ...draft, showConfirmDialog: e.target.checked })}
                />
                <span>Show "New Download" confirmation dialog before starting</span>
              </label>
              <label>
                When a file with the same name already exists:
                <select
                  value={draft.duplicateAction}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      duplicateAction: e.target.value as AppSettings["duplicateAction"],
                    })
                  }
                >
                  <option value="rename">Auto-rename (e.g. file (1).zip)</option>
                  <option value="overwrite">Overwrite existing file</option>
                  <option value="skip">Skip download</option>
                </select>
              </label>

              <div className="setup-row" style={{ marginTop: 6 }}>
                <span>Export all tracked download URLs to a text file</span>
                <button type="button" className="btn small" onClick={onExportUrls}>
                  <Download size={12} /> Export URLs
                </button>
              </div>
            </>
          )}

          {tab === "connection" && (
            <>
              <div className="modal-row">
                <label>
                  Default max connections (1–16)
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={draft.defaultConnections}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        defaultConnections: Math.min(
                          16,
                          Math.max(1, parseInt(e.target.value || "8", 10))
                        ),
                      })
                    }
                  />
                </label>
                <label>
                  Default speed limit (KB/s, 0 = unlimited)
                  <input
                    type="number"
                    min={0}
                    value={draft.defaultSpeedLimit}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        defaultSpeedLimit: Math.max(0, parseInt(e.target.value || "0", 10)),
                      })
                    }
                  />
                </label>
              </div>
              <label className="setup-check">
                <input
                  type="checkbox"
                  checked={draft.forceIpv4}
                  onChange={(e) => setDraft({ ...draft, forceIpv4: e.target.checked })}
                />
                <span>Force IPv4 (-4) for faster CDN and YouTube resolution</span>
              </label>
            </>
          )}

          {tab === "proxy" && (
            <>
              <label>
                Proxy Mode
                <select
                  value={draft.proxyMode}
                  onChange={(e) =>
                    setDraft({ ...draft, proxyMode: e.target.value as AppSettings["proxyMode"] })
                  }
                >
                  <option value="none">No Proxy (Direct Connection)</option>
                  <option value="http">HTTP / HTTPS Proxy</option>
                  <option value="socks5">SOCKS5 Proxy</option>
                </select>
              </label>
              {draft.proxyMode !== "none" && (
                <>
                  <div className="modal-row">
                    <label>
                      Host / IP
                      <input
                        type="text"
                        placeholder="127.0.0.1"
                        value={draft.proxyHost}
                        onChange={(e) => setDraft({ ...draft, proxyHost: e.target.value })}
                      />
                    </label>
                    <label>
                      Port
                      <input
                        type="text"
                        placeholder="1080"
                        value={draft.proxyPort}
                        onChange={(e) => setDraft({ ...draft, proxyPort: e.target.value })}
                      />
                    </label>
                  </div>
                  <div className="modal-row">
                    <label>
                      Username (optional)
                      <input
                        type="text"
                        value={draft.proxyUser}
                        onChange={(e) => setDraft({ ...draft, proxyUser: e.target.value })}
                      />
                    </label>
                    <label>
                      Password (optional)
                      <input
                        type="password"
                        value={draft.proxyPass}
                        onChange={(e) => setDraft({ ...draft, proxyPass: e.target.value })}
                      />
                    </label>
                  </div>
                </>
              )}
              <div className="inspector-sub" style={{ whiteSpace: "normal", overflow: "visible", marginTop: 8 }}>
                Manual HTTP/HTTPS and SOCKS5 proxies route Direct files, Muxed streams, Batch/Queued downloads, HLS/DASH streams, and Media Extractor lookups.
              </div>
            </>
          )}

          {tab === "logins" && (
            <>
              <div className="modal-row">
                <input
                  type="text"
                  placeholder="Site (e.g. files.example.com)"
                  value={newSite}
                  onChange={(e) => setNewSite(e.target.value)}
                />
                <input
                  type="text"
                  placeholder="Username"
                  value={newUser}
                  onChange={(e) => setNewUser(e.target.value)}
                />
                <input
                  type="password"
                  placeholder="Password"
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                />
                <button type="button" className="btn primary small" onClick={addLogin}>
                  <Plus size={13} /> Add
                </button>
              </div>
              <div className="grab-list">
                {draft.siteLogins.length === 0 ? (
                  <div className="inspector-empty">No saved site logins yet.</div>
                ) : (
                  draft.siteLogins.map((l, idx) => (
                    <div key={idx} className="setup-row">
                      <span>
                        <b>{l.site}</b> — {l.username}
                      </span>
                      <button
                        type="button"
                        className="btn danger small icon-only"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            siteLogins: draft.siteLogins.filter((_, i) => i !== idx),
                          })
                        }
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {tab === "sounds" && (
            <>
              <label className="setup-check">
                <input
                  type="checkbox"
                  checked={draft.soundOnComplete}
                  onChange={(e) => setDraft({ ...draft, soundOnComplete: e.target.checked })}
                />
                <span>Play chime when a download completes</span>
              </label>
              <label className="setup-check">
                <input
                  type="checkbox"
                  checked={draft.soundOnFail}
                  onChange={(e) => setDraft({ ...draft, soundOnFail: e.target.checked })}
                />
                <span>Play alert when a download fails</span>
              </label>
              <label className="setup-check">
                <input
                  type="checkbox"
                  checked={draft.soundOnQueueDone}
                  onChange={(e) => setDraft({ ...draft, soundOnQueueDone: e.target.checked })}
                />
                <span>Play chime when a scheduled queue finishes</span>
              </label>
            </>
          )}

          {tab === "about" && (
            <>
              <div className="setup-row">
                <div>
                  <strong>Download Manager v5.0.0</strong>
                  <div className="inspector-sub">
                    Licensed under MIT License · Powered by Rust, Tauri v2, React &amp; yt-dlp
                  </div>
                </div>
                <UpdateBanner
                  owner={settings.updateOwner}
                  repo={settings.updateRepo}
                  onNotify={onNotify}
                />
              </div>

              <div className="setup-row">
                <div>
                  <strong>GitHub Repository</strong>
                  <div className="inspector-sub">
                    github.com/{settings.updateOwner}/{settings.updateRepo}
                  </div>
                </div>
              </div>

              <div className="setup-row">
                <div>
                  <strong>Support Page</strong>
                  <div className="inspector-sub">{settings.coffeeUrl}</div>
                </div>
              </div>

              <div className="setup-row">
                <span>Enjoying Download Manager? Support ongoing development!</span>
                <button type="button" className="btn coffee-btn small" onClick={onOpenSupport}>
                  <Coffee size={13} /> Buy Developer a Coffee
                </button>
              </div>
            </>
          )}
        </div>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={handleSaveAll}>
            Save Changes
          </button>
        </div>
      </div>
    </div>
  );
}
