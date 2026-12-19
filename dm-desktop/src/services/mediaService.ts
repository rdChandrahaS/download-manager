import { invoke } from "@tauri-apps/api/core";

export interface PlaylistEntry {
  id: string;
  title: string;
  url: string;
  duration?: number | null;
}

export interface PlaylistResponse {
  title: string;
  count: number;
  entries: PlaylistEntry[];
}

export interface ResolvedFormatItem {
  id: string;
  kind: string;
  resolution: string;
  audioQuality: string;
  codec: string;
  height: number;
  sizeBytes: number;
  videoUrl: string;
  audioUrl?: string | null;
  ext: string;
  title: string;
  headers: Record<string, string>;
}

export interface SelectFormatOptions {
  url: string;
  maxHeight: number;
  preferredCodec: string;
  audioPref: string;
  audioOnly: boolean;
  proxyUrl: string | null;
}

export interface EnqueueOptions {
  format: ResolvedFormatItem;
  refererUrl: string;
  filename: string;
  folder: string | null;
  connections: number;
  limitKbps: number;
  proxyUrl: string | null;
  onDirectStart: (payload: {
    url: string;
    output: string | null;
    filename: string | null;
    connections: number;
    limitKbps: number;
  }) => Promise<void>;
}

/**
 * Dependency-inversion interface for media & playlist resolution.
 * UI components depend on IMediaService rather than concrete Tauri IPC commands.
 */
export interface IMediaService {
  resolveMedia(url: string, proxyUrl: string | null): Promise<{ title: string; items: ResolvedFormatItem[] }>;
  resolvePlaylist(url: string, proxyUrl: string | null): Promise<PlaylistResponse>;
  selectFormat(options: SelectFormatOptions): Promise<ResolvedFormatItem>;
  enqueueResolvedFormat(options: EnqueueOptions): Promise<number | null>;
  pickFolder(): Promise<string | null>;
}

/**
 * Generic heuristic for auto-detecting playlist URLs across any platform
 * (YouTube, SoundCloud sets, Bandcamp albums, Vimeo showcases, generic /playlist paths, etc.).
 */
export function looksLikePlaylistUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const path = u.pathname.toLowerCase();
    return (
      u.searchParams.has("list") ||
      u.searchParams.has("playlist_id") ||
      path.includes("/playlist") ||
      path.includes("/playlists/") ||
      path.includes("/sets/") ||
      path.includes("/album/") ||
      path.includes("/albums/") ||
      path.includes("/showcase/") ||
      path.includes("/collection/")
    );
  } catch {
    return false;
  }
}

export function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export class TauriMediaService implements IMediaService {
  async resolveMedia(
    url: string,
    proxyUrl: string | null
  ): Promise<{ title: string; items: ResolvedFormatItem[] }> {
    return invoke<{ title: string; items: ResolvedFormatItem[] }>("resolve_media", {
      url,
      proxyUrl,
    });
  }

  async resolvePlaylist(url: string, proxyUrl: string | null): Promise<PlaylistResponse> {
    return invoke<PlaylistResponse>("resolve_playlist", {
      url,
      proxyUrl,
    });
  }

  async selectFormat(options: SelectFormatOptions): Promise<ResolvedFormatItem> {
    return invoke<ResolvedFormatItem>("select_media_format", {
      url: options.url,
      maxHeight: options.maxHeight,
      preferredCodec: options.preferredCodec,
      audioPref: options.audioPref,
      audioOnly: options.audioOnly,
      proxyUrl: options.proxyUrl,
    });
  }

  async enqueueResolvedFormat(options: EnqueueOptions): Promise<number | null> {
    const { format, refererUrl, filename, folder, connections, limitKbps, proxyUrl, onDirectStart } =
      options;
    if (format.kind === "muxed" && format.audioUrl) {
      const res = await invoke<{ id?: number }>("add_muxed_download", {
        videoUrl: format.videoUrl,
        audioUrl: format.audioUrl,
        output: folder,
        filename,
        connections,
        headers: format.headers || {},
        referer: refererUrl,
        proxyUrl,
      });
      return typeof res?.id === "number" ? res.id : null;
    } else if (format.kind === "hls") {
      const res = await invoke<{ id?: number }>("add_hls_download", {
        url: format.videoUrl,
        output: folder,
        filename,
        headers: format.headers || {},
        referer: refererUrl,
        proxyUrl,
      });
      return typeof res?.id === "number" ? res.id : null;
    } else {
      await onDirectStart({
        url: format.videoUrl,
        output: folder,
        filename,
        connections,
        limitKbps,
      });
      return null;
    }
  }

  async pickFolder(): Promise<string | null> {
    return invoke<string | null>("pick_folder");
  }
}

export const defaultMediaService: IMediaService = new TauriMediaService();
