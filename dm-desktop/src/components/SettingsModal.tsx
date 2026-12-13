import { useState } from "react";
import { X, Plus, Trash2 } from "lucide-react";
import type { AppSettings } from "./settingsStore";

type SettingsTab =
  | "general"
  | "file_types"
  | "save_to"
  | "downloads"
  | "connection"
  | "proxy"
  | "logins"
  | "sounds";

interface SettingsModalProps {
  settings: AppSettings;
  daemonOnline: boolean;
  extractorOnline: boolean;
  autostart: boolean;
  onSave: (next: AppSettings) => void;
  onToggleAutostart: (enabled: boolean) => void;
  onLinkBrowser: (extId: string) => Promise<void>;
  onClose: () => void;
}

const TABS: { key: SettingsTab; label: string }[] = [
  { key: "general", label: "General" },
  { key: "file_types", label: "File Types" },
  { key: "save_to", label: "Save to" },
  { key: "downloads", label: "Downloads" },
  { key: "connection", label: "Connection" },
  { key: "proxy", label: "Proxy / Socks" },
  { key: "logins", label: "Sites Logins" },
  { key: "sounds", label: "Sounds" },
];

export function SettingsModal({
  settings,
  daemonOnline,
  extractorOnline,
  autostart,
  onSave,
  onToggleAutostart,
  onLinkBrowser,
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
          <h3>DM-Core Configuration</h3>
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
              {t.label}
            </button>
          ))}
        </div>

        <div className="settings-body">
          {tab === "general" && (
            <>
              <div className="setup-row">
                <span>Engine (dm-core) &amp; Extractor (:17890)</span>
                <div style={{ display: "flex", gap: 6 }}>
                  <span className={`pill ${daemonOnline ? "pill-completed" : "pill-failed"}`}>
                    CORE: {daemonOnline ? "ON" : "OFF"}
                  </span>
                  <span className={`pill ${extractorOnline ? "pill-completed" : "pill-failed"}`}>
                    EXTRACTOR: {extractorOnline ? "ON" : "OFF"}
                  </span>
                </div>
              </div>

              <label className="setup-check">
                <input
                  type="checkbox"
                  checked={autostart}
                  onChange={(e) => onToggleAutostart(e.target.checked)}
                />
                <span>Launch DM-Core on startup</span>
              </label>

              <label className="setup-check">
                <input
                  type="checkbox"
                  checked={draft.autoClipboard}
                  onChange={(e) => setDraft({ ...draft, autoClipboard: e.target.checked })}
                />
                <span>Automatically start downloading URLs placed to clipboard</span>
              </label>

              <div className="settings-group">
                <div className="settings-group-title">Capture downloads from browsers:</div>
                <div className="browser-list">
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
                  Chrome / Brave / Edge Extension ID
                  <input
                    type="text"
                    placeholder="Paste 32-char ID from chrome://extensions"
                    value={extId}
                    onChange={(e) => setExtId(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => onLinkBrowser(extId)}
                >
                  Link Bridge
                </button>
              </div>
            </>
          )}

          {tab === "file_types" && (
            <>
              <label>
                Automatically start downloading the following file types:
                <textarea
                  rows={4}
                  value={draft.fileTypes}
                  onChange={(e) => setDraft({ ...draft, fileTypes: e.target.value })}
                />
              </label>
              <label>
                Don't start downloading automatically from these sites (space-separated):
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
              <div className="settings-group-title">Default download folder per category:</div>
              {Object.entries(draft.categoryPaths).map(([cat, path]) => (
                <div key={cat} className="setup-row" style={{ gap: 10 }}>
                  <span style={{ width: 100, fontWeight: 600 }}>{cat}</span>
                  <input
                    style={{ flex: 1 }}
                    type="text"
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
                Temporary .part directory: ~/.local/share/idm-core/tmp/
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
                <span>Show "Download File Info" confirmation dialog before starting</span>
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
                        defaultConnections: Math.min(16, Math.max(1, parseInt(e.target.value || "8", 10))),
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
                <span>Force IPv4 (-4) for faster YouTube &amp; CDN resolution</span>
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
        </div>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={handleSaveAll}>
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
