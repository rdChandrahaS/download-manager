import { getFileCategory } from "../utils/format";

export interface AppSettings {
  theme: "dark" | "light";
  defaultConnections: number;
  proxyUrl: string;
  categoryPaths: Record<string, string>;
}

const STORAGE_KEY = "dm_core_settings";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  defaultConnections: 8,
  proxyUrl: "",
  categoryPaths: {
    video: "",
    audio: "",
    compressed: "",
    programs: "",
    documents: "",
    images: "",
  },
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_SETTINGS, categoryPaths: { ...DEFAULT_SETTINGS.categoryPaths } };
    }
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      theme: parsed.theme === "light" ? "light" : "dark",
      defaultConnections:
        typeof parsed.defaultConnections === "number" && parsed.defaultConnections >= 1
          ? Math.min(32, parsed.defaultConnections)
          : DEFAULT_SETTINGS.defaultConnections,
      proxyUrl: typeof parsed.proxyUrl === "string" ? parsed.proxyUrl : "",
      categoryPaths: {
        ...DEFAULT_SETTINGS.categoryPaths,
        ...(parsed.categoryPaths || {}),
      },
    };
  } catch {
    return { ...DEFAULT_SETTINGS, categoryPaths: { ...DEFAULT_SETTINGS.categoryPaths } };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or restricted-context errors
  }
}

export function resolveCategoryOutputDir(
  targetNameOrUrl: string,
  settings: AppSettings,
  explicitOutput?: string | null
): string | null {
  if (explicitOutput && explicitOutput.trim()) {
    return explicitOutput.trim();
  }
  const cat = getFileCategory(targetNameOrUrl);
  if (cat !== "all") {
    const mapped = settings.categoryPaths[cat];
    if (mapped && mapped.trim()) {
      return mapped.trim();
    }
  }
  return null;
}

export function normalizeProxyUrl(proxyUrl: string | undefined | null): string | null {
  if (!proxyUrl) return null;
  const trimmed = proxyUrl.trim();
  return trimmed.length > 0 ? trimmed : null;
}
