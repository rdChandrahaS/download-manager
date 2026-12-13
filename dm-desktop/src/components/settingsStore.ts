export interface SiteLogin {
  site: string;
  username: string;
  password: string;
}

export interface AppSettings {
  theme: "dark" | "light";
  // General
  autoClipboard: boolean;
  browsers: Record<string, boolean>;
  // File Types
  fileTypes: string;
  excludeSites: string;
  // Save to
  categoryPaths: Record<string, string>;
  // Downloads
  showConfirmDialog: boolean;
  duplicateAction: "rename" | "overwrite" | "skip";
  // Connection
  defaultConnections: number;
  defaultSpeedLimit: number;
  forceIpv4: boolean;
  // Proxy / Socks
  proxyMode: "none" | "http" | "socks5";
  proxyHost: string;
  proxyPort: string;
  proxyUser: string;
  proxyPass: string;
  // Sites Logins
  siteLogins: SiteLogin[];
  // Sounds
  soundOnComplete: boolean;
  soundOnFail: boolean;
  soundOnQueueDone: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  autoClipboard: false,
  browsers: {
    "Google Chrome": true,
    "Brave Browser": true,
    Chromium: true,
    "Microsoft Edge": true,
    "Mozilla Firefox": false,
  },
  fileTypes:
    "3GP 7Z AAC ACE AIF ARJ ASF AVI BIN BZ2 DEB EXE GZ GZIP IMG ISO M4A M4V MKV MOV MP3 MP4 MPEG MPG MSI OGG PDF PPT PPTX RAR RPM TAR WAV WEBM WMV ZIP",
  excludeSites: "",
  categoryPaths: {
    General: "~/Downloads",
    Compressed: "~/Downloads/Compressed",
    Documents: "~/Downloads/Documents",
    Music: "~/Downloads/Music",
    Programs: "~/Downloads/Programs",
    Video: "~/Downloads/Video",
    Images: "~/Downloads/Images",
  },
  showConfirmDialog: true,
  duplicateAction: "rename",
  defaultConnections: 8,
  defaultSpeedLimit: 0,
  forceIpv4: true,
  proxyMode: "none",
  proxyHost: "",
  proxyPort: "",
  proxyUser: "",
  proxyPass: "",
  siteLogins: [],
  soundOnComplete: true,
  soundOnFail: true,
  soundOnQueueDone: true,
};

const STORAGE_KEY = "dm_core_settings_v1";

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      browsers: { ...DEFAULT_SETTINGS.browsers, ...(parsed.browsers || {}) },
      categoryPaths: { ...DEFAULT_SETTINGS.categoryPaths, ...(parsed.categoryPaths || {}) },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: AppSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
}
