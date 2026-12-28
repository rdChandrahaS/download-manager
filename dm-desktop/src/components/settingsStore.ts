import { getFileCategory } from "../utils/format";

export interface SiteLogin {
  site: string;
  username: string;
  password: string;
}

export type AppTheme = "dark" | "light" | "amoled" | "cyber" | "nord" | "emerald";

export interface ThemeOption {
  id: AppTheme;
  label: string;
  bg: string;
  panel: string;
  accent: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
  { id: "dark", label: "Midnight", bg: "#0b0f17", panel: "#182233", accent: "#3b82f6" },
  { id: "light", label: "Daylight", bg: "#f3f6fb", panel: "#ffffff", accent: "#2563eb" },
  { id: "amoled", label: "AMOLED Pitch", bg: "#000000", panel: "#0d1117", accent: "#38bdf8" },
  { id: "cyber", label: "Cyber Neon", bg: "#0d0618", panel: "#1a0e2e", accent: "#e879f9" },
  { id: "nord", label: "Nord Arctic", bg: "#2e3440", panel: "#3b4252", accent: "#88c0d0" },
  { id: "emerald", label: "Emerald", bg: "#06140f", panel: "#0d2119", accent: "#10b981" },
];

const VALID_THEMES = new Set<string>(THEME_OPTIONS.map((t) => t.id));

export interface AppSettings {
  theme: AppTheme;
  defaultConnections: number;
  defaultSpeedLimit: number;
  defaultDownloadDir: string;
  categoryPaths: Record<string, string>;
  autoClipboard: boolean;
  browsers: Record<string, boolean>;
  fileTypes: string;
  excludeSites: string;
  showConfirmDialog: boolean;
  duplicateAction: "ask" | "overwrite" | "rename" | "skip";
  forceIpv4: boolean;
  proxyMode: "none" | "http" | "socks5";
  proxyHost: string;
  proxyPort: string;
  proxyUser: string;
  proxyPass: string;
  proxyUrl: string;
  siteLogins: SiteLogin[];
  soundOnComplete: boolean;
  soundOnFail: boolean;
  soundOnQueueDone: boolean;
  updateOwner: string;
  updateRepo: string;
  coffeeUrl: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  defaultConnections: 8,
  defaultSpeedLimit: 0,
  defaultDownloadDir: "",
  categoryPaths: {
    video: "",
    audio: "",
    compressed: "",
    programs: "",
    documents: "",
    images: "",
  },
  autoClipboard: false,
  browsers: {
    Chrome: true,
    Edge: true,
    Brave: true,
    Vivaldi: true,
    Firefox: false,
  },
  fileTypes: "ZIP RAR 7Z EXE MSI DEB APPIMAGE MP4 MKV MP3 FLAC PDF ISO",
  excludeSites: "",
  showConfirmDialog: true,
  duplicateAction: "rename",
  forceIpv4: true,
  proxyMode: "none",
  proxyHost: "",
  proxyPort: "",
  proxyUser: "",
  proxyPass: "",
  proxyUrl: "",
  siteLogins: [],
  soundOnComplete: false,
  soundOnFail: false,
  soundOnQueueDone: false,
  updateOwner: "rdchandrahas",
  updateRepo: "download-manager",
  coffeeUrl: "https://buymeacoffee.com/rdchandrahas",
};

const LEGACY_CATEGORY_KEY_MAP: Record<string, string> = {
  Video: "video",
  Music: "audio",
  Audio: "audio",
  Compressed: "compressed",
  Programs: "programs",
  Documents: "documents",
  Images: "images",
};

function normalizeCategoryPaths(raw: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = { ...DEFAULT_SETTINGS.categoryPaths };
  if (!raw) return out;
  for (const [k, v] of Object.entries(raw)) {
    const mapped = LEGACY_CATEGORY_KEY_MAP[k] ?? k.toLowerCase();
    if (mapped in out && typeof v === "string" && v.trim()) {
      out[mapped] = v.trim();
    }
  }
  return out;
}

function computeProxyFromFields(s: AppSettings): string {
  if (s.proxyMode === "none" || !s.proxyHost.trim()) {
    return "";
  }
  const scheme = s.proxyMode === "socks5" ? "socks5h" : "http";
  const auth =
    s.proxyUser.trim() !== ""
      ? `${encodeURIComponent(s.proxyUser.trim())}:${encodeURIComponent(s.proxyPass)}@`
      : "";
  const port = s.proxyPort.trim() ? `:${s.proxyPort.trim()}` : "";
  return `${scheme}://${auth}${s.proxyHost.trim()}${port}`;
}

export function normalizeProxyUrl(
  proxyUrl?: string | null,
  settings?: Partial<AppSettings>
): string | null {
  const direct = (proxyUrl ?? "").trim();
  if (direct) return direct;

  if (settings?.proxyMode && settings.proxyMode !== "none" && settings.proxyHost?.trim()) {
    const scheme = settings.proxyMode === "socks5" ? "socks5h" : "http";
    const auth =
      settings.proxyUser && settings.proxyUser.trim() !== ""
        ? `${encodeURIComponent(settings.proxyUser.trim())}:${encodeURIComponent(
            settings.proxyPass ?? ""
          )}@`
        : "";
    const port = settings.proxyPort?.trim() ? `:${settings.proxyPort.trim()}` : "";
    return `${scheme}://${auth}${settings.proxyHost.trim()}${port}`;
  }

  return null;
}

export const CATEGORY_SUBFOLDERS: Record<string, string> = {
  video: "videos",
  audio: "audio",
  compressed: "compressed",
  programs: "programs",
  documents: "documents",
  images: "images",
  general: "files",
};

export function sanitizeFolderName(name: string): string {
  return (
    (name || "Playlist")
      .replace(/[\\/:*?"<>|]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[. ]+|[. ]+$/g, "")
      .slice(0, 80) || "Playlist"
  );
}

export function buildCategorizedOutputDir(baseDir: string, category: string): string {
  const trimmed = baseDir.trim().replace(/[\\/]+$/, "");
  const sub = CATEGORY_SUBFOLDERS[category] || "files";
  if (!trimmed) {
    return `~/Downloads/${sub}`;
  }
  const sep = trimmed.includes("\\") ? "\\" : "/";
  const endsWithDownloads = /[\\/]downloads$/i.test(trimmed) || trimmed.toLowerCase() === "downloads";
  return endsWithDownloads
    ? `${trimmed}${sep}${sub}`
    : `${trimmed}${sep}downloads${sep}${sub}`;
}

export function buildPlaylistOutputDir(baseDir: string, playlistTitle: string): string {
  const safeTitle = sanitizeFolderName(playlistTitle);
  const trimmed = baseDir.trim().replace(/[\\/]+$/, "");
  if (!trimmed) {
    return `~/Downloads/playlist/${safeTitle}`;
  }
  const sep = trimmed.includes("\\") ? "\\" : "/";
  const endsWithDownloads = /[\\/]downloads$/i.test(trimmed) || trimmed.toLowerCase() === "downloads";
  return endsWithDownloads
    ? `${trimmed}${sep}playlist${sep}${safeTitle}`
    : `${trimmed}${sep}downloads${sep}playlist${sep}${safeTitle}`;
}

export function resolveCategoryOutputDir(
  targetName: string,
  settings: AppSettings,
  fallbackOutput?: string | null
): string | undefined {
  const explicit = (fallbackOutput ?? "").trim();
  if (explicit) return explicit;

  const catKey = getFileCategory(targetName);
  const normalizedCat = catKey && catKey !== "all" ? catKey : "general";
  const catPath = (settings.categoryPaths?.[normalizedCat] ?? "").trim();
  if (catPath) return catPath;

  const defDir = (settings.defaultDownloadDir ?? "").trim();
  return buildCategorizedOutputDir(defDir, normalizedCat);
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem("dm_settings");
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);

    const normalizedLogins: SiteLogin[] = Array.isArray(parsed.siteLogins)
      ? parsed.siteLogins.map((item: Record<string, unknown>) => ({
          site: String(item?.site ?? item?.domain ?? ""),
          username: String(item?.username ?? ""),
          password: String(item?.password ?? ""),
        }))
      : [];

    const merged: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...parsed,
      theme: VALID_THEMES.has(String(parsed.theme)) ? (parsed.theme as AppTheme) : "dark",
      categoryPaths: normalizeCategoryPaths(parsed.categoryPaths),
      browsers: {
        ...DEFAULT_SETTINGS.browsers,
        ...(parsed.browsers || {}),
      },
      siteLogins: normalizedLogins,
      updateOwner: DEFAULT_SETTINGS.updateOwner,
      updateRepo: DEFAULT_SETTINGS.updateRepo,
      coffeeUrl: DEFAULT_SETTINGS.coffeeUrl,
    };

    const computed = computeProxyFromFields(merged);
    merged.proxyUrl = computed || String(parsed.proxyUrl ?? "");
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  const computed = computeProxyFromFields(settings);
  const normalized: AppSettings = {
    ...settings,
    proxyUrl: computed || (settings.proxyUrl ?? ""),
  };
  localStorage.setItem("dm_settings", JSON.stringify(normalized));
}