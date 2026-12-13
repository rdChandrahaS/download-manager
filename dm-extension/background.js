const HOST_NAME = "com.dmcore.bridge";

const DEFAULT_SETTINGS = {
  showOverlays: true,
  interceptDownloads: true,
  minImageSize: 160,
  proxyUrl: "",
  extensions: ["mp4", "mkv", "webm", "mp3", "m4a", "flac", "zip", "rar", "7z", "iso", "deb", "exe", "pdf"],
};

let settings = { ...DEFAULT_SETTINGS };
chrome.storage.local.get(["dmSettings"], (res) => {
  settings = { ...DEFAULT_SETTINGS, ...(res.dmSettings || {}) };
});
chrome.storage.onChanged.addListener((changes) => {
  if (changes.dmSettings?.newValue) {
    settings = { ...DEFAULT_SETTINGS, ...changes.dmSettings.newValue };
  }
});

const tabState = new Map();
const recentHeaders = new Map();

function getActiveProxyUrl() {
  const p = typeof settings.proxyUrl === "string" ? settings.proxyUrl.trim() : "";
  return p.length > 0 ? p : null;
}

function getTab(tabId) {
  if (!tabState.has(tabId)) {
    tabState.set(tabId, { items: new Map(), audios: [], resolvedKey: null });
  }
  return tabState.get(tabId);
}

function broadcastTab(tabId) {
  const st = getTab(tabId);
  const bestAudio = st.audios.sort((a, b) => (b.bw || 0) - (a.bw || 0))[0] || null;

  const list = Array.from(st.items.values()).map((it) => {
    if (it.needsAudio && bestAudio && !it.audioUrl) {
      return {
        ...it,
        kind: "muxed",
        audioUrl: bestAudio.url,
        audioQuality: bestAudio.label,
        sizeBytes: it.sizeBytes > 0 && bestAudio.sizeBytes > 0 ? it.sizeBytes + bestAudio.sizeBytes : it.sizeBytes,
      };
    }
    return it;
  });

  list.sort((a, b) => (b.height || 0) - (a.height || 0));
  chrome.tabs.sendMessage(tabId, { type: "DM_MEDIA_UPDATE", items: list }).catch(() => {});
}

function addMedia(tabId, item) {
  if (tabId < 0) return;
  const st = getTab(tabId);
  const key = item.id || item.videoUrl;
  const prev = st.items.get(key);
  st.items.set(key, {
    ...(prev || {}),
    ...item,
    sizeBytes: item.sizeBytes || prev?.sizeBytes || 0,
    resolution: item.resolution || prev?.resolution || "",
    audioQuality: item.audioQuality || prev?.audioQuality || "",
  });
  broadcastTab(tabId);
}

function addSniffedAudio(tabId, audioTrack) {
  if (tabId < 0) return;
  // Ignore tiny notification blips / UMP init headers (< 40 KB)
  if (audioTrack.sizeBytes > 0 && audioTrack.sizeBytes < 40 * 1024) return;
  const st = getTab(tabId);
  const idx = st.audios.findIndex((a) => a.url === audioTrack.url);
  if (idx >= 0) st.audios[idx] = audioTrack;
  else st.audios.push(audioTrack);

  addMedia(tabId, {
    id: `aud-${audioTrack.id}`,
    kind: "audio",
    resolution: "Audio Only",
    audioQuality: audioTrack.label,
    codec: audioTrack.codec || "Audio",
    height: -1,
    sizeBytes: audioTrack.sizeBytes || 0,
    videoUrl: audioTrack.url,
    ext: audioTrack.ext || "m4a",
    headers: audioTrack.headers || {},
  });
}

function extractYouTubeVideoId(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (!u.hostname.includes("youtube.com")) return null;
    if (u.pathname === "/watch") return u.searchParams.get("v");
    const m = u.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]+)/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

async function maybeResolveYouTube(tabId, pageUrl) {
  const vid = extractYouTubeVideoId(pageUrl);
  if (!vid) return;

  const st = getTab(tabId);
  if (st.resolvedKey === vid) return;
  st.resolvedKey = vid;
  st.items.clear();
  st.audios = [];

  try {
    const resp = await sendToDaemon({
      method: "resolve_media",
      url: pageUrl,
      proxy_url: getActiveProxyUrl(),
    });
    if (getTab(tabId).resolvedKey !== vid) return; // user navigated away while resolving
    if (resp?.type === "resolved_media" && Array.isArray(resp.items)) {
      st.items.clear();
      for (const item of resp.items) {
        st.items.set(item.id, item);
      }
      broadcastTab(tabId);
    }
  } catch {
    // Allow retry if daemon wasn't ready
    if (getTab(tabId).resolvedKey === vid) st.resolvedKey = null;
  }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "loading" && changeInfo.url) {
    tabState.delete(tabId);
  }
  const currentUrl = changeInfo.url || tab?.url;
  if (currentUrl && extractYouTubeVideoId(currentUrl)) {
    maybeResolveYouTube(tabId, currentUrl);
  }
});
chrome.tabs.onRemoved.addListener((tabId) => tabState.delete(tabId));

// Intercept normal browser file downloads matching user's custom extensions
chrome.downloads.onCreated.addListener(async (dlItem) => {
  if (!settings.interceptDownloads) return;
  const url = dlItem.finalUrl || dlItem.url;
  if (!url || !url.startsWith("http")) return;

  const ext = extractExt(dlItem.filename || url);
  if (!ext || !settings.extensions.includes(ext)) return;

  try {
    await chrome.downloads.cancel(dlItem.id);
    await chrome.downloads.erase({ id: dlItem.id });

    const headers = { "User-Agent": navigator.userAgent };
    const cookie = await buildCookieHeader(url);
    if (cookie) headers["Cookie"] = cookie;

    const cleanName = dlItem.filename ? dlItem.filename.split(/[\\/]/).pop() : null;
    await sendToDaemon({
      method: "add",
      url,
      output: null,
      filename: cleanName,
      connections: 8,
      limit_kbps: 0,
      headers,
      referer: dlItem.referrer || null,
      proxy_url: getActiveProxyUrl(),
    });
  } catch {}
});

chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (details.tabId < 0 || !details.url || !details.url.startsWith("http")) return;
    const headers = {};
    for (const h of details.requestHeaders || []) {
      if (!h.name) continue;
      const lower = h.name.toLowerCase();
      if (lower === "referer" || lower === "user-agent" || lower === "origin" || lower === "authorization") {
        headers[h.name] = h.value || "";
      }
    }
    recentHeaders.set(details.url, headers);
    if (recentHeaders.size > 600) {
      recentHeaders.delete(recentHeaders.keys().next().value);
    }
  },
  { urls: ["<all_urls>"] },
  ["requestHeaders", "extraHeaders"]
);

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0 || details.statusCode < 200 || details.statusCode >= 300) return;

    const url = details.url;
    const lowUrl = url.toLowerCase();
    const ct = getHeader(details.responseHeaders, "content-type").toLowerCase();
    const realSize = extractTotalSize(details.responseHeaders);
    const hdrs = recentHeaders.get(url) || {};

    // Ignore YouTube SABR/UMP wire streams (handled cleanly by resolve_media via yt-dlp)
    if (lowUrl.includes("googlevideo.com") || ct.includes("yt-ump")) {
      return;
    }

    // Instagram / Meta fbcdn.net DASH stream decoder
    if (lowUrl.includes("fbcdn.net") || lowUrl.includes("cdninstagram.com")) {
      if (ct.startsWith("video/") || ct.startsWith("audio/") || lowUrl.includes(".mp4")) {
        handleInstagramWireStream(details.tabId, url, ct, hdrs, realSize);
        return;
      }
    }

    // HLS Playlists (.m3u8)
    if (
      lowUrl.includes(".m3u8") ||
      ct.includes("application/vnd.apple.mpegurl") ||
      ct.includes("application/x-mpegurl")
    ) {
      parseHlsPlaylist(details.tabId, url);
      return;
    }

    // Standalone Audio streams (skip tiny UI sound effects < 40 KB)
    if (
      (ct.startsWith("audio/") || /\.(mp3|m4a|aac|ogg|flac|wav)(\?|$)/i.test(lowUrl)) &&
      (realSize === 0 || realSize > 40 * 1024)
    ) {
      const cleanUrl = stripByteRangeParams(url);
      const ext = extractExt(cleanUrl) || (ct.includes("mpeg") ? "mp3" : "m4a");
      addSniffedAudio(details.tabId, {
        id: cleanUrl.slice(0, 120),
        url: cleanUrl,
        label: `${ext.toUpperCase()} Audio`,
        codec: ext.toUpperCase(),
        bw: 128000,
        sizeBytes: realSize,
        ext,
        headers: hdrs,
      });
      return;
    }

    // Generic Progressive Video
    if (
      (ct.startsWith("video/") || /\.(mp4|webm|mkv)(\?|$)/i.test(lowUrl)) &&
      !lowUrl.includes(".m4s") &&
      (realSize === 0 || realSize > 120 * 1024)
    ) {
      const cleanUrl = stripByteRangeParams(url);
      addMedia(details.tabId, {
        id: `net-${cleanUrl.slice(0, 140)}`,
        kind: "direct",
        resolution: "",
        audioQuality: "Built-in Audio",
        codec: ct.includes("webm") ? "WebM" : "MP4",
        height: 1,
        sizeBytes: realSize,
        videoUrl: cleanUrl,
        ext: ct.includes("webm") ? "webm" : "mp4",
        headers: hdrs,
      });
    }
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders", "extraHeaders"]
);

function handleInstagramWireStream(tabId, rawUrl, ct, hdrs, headerSize) {
  try {
    const u = new URL(rawUrl);
    const isChunked = u.searchParams.has("bytestart") || u.searchParams.has("byteend");
    const efgRaw = u.searchParams.get("efg");
    let vTag = "";
    if (efgRaw) {
      try {
        const decoded = JSON.parse(atob(efgRaw.replace(/-/g, "+").replace(/_/g, "/")));
        vTag = (decoded.vencode_tag || "").toLowerCase();
      } catch {}
    }

    const cleanUrl = stripByteRangeParams(rawUrl);
    const isAudio = ct.startsWith("audio/") || vTag.includes("audio") || vTag.includes("_a1") || vTag.includes("heaac");

    const resolveFullSize = async () => {
      if (!isChunked && headerSize > 0) return headerSize;
      try {
        const r = await fetch(cleanUrl, { method: "HEAD" });
        return parseInt(r.headers.get("content-length") || "0", 10) || 0;
      } catch {
        return 0;
      }
    };

    resolveFullSize().then((fullSize) => {
      if (isAudio) {
        addSniffedAudio(tabId, {
          id: `ig-${vTag || cleanUrl.slice(-24)}`,
          url: cleanUrl,
          label: vTag.includes("heaac") ? "64k HE-AAC" : "128k AAC",
          codec: "AAC",
          bw: 128000,
          sizeBytes: fullSize,
          ext: "m4a",
          headers: hdrs,
        });
      } else {
        const resMatch = vTag.match(/(\d{3,4})p/i);
        const height = resMatch ? parseInt(resMatch[1], 10) : 0;
        const isDashVideoOnly = isChunked || vTag.includes("dash");
        addMedia(tabId, {
          id: `ig-wire-${vTag || cleanUrl.slice(-24)}`,
          kind: "direct",
          needsAudio: isDashVideoOnly,
          resolution: height ? `${height}p` : "",
          audioQuality: isDashVideoOnly ? "Pairing audio..." : "Built-in Audio",
          codec: vTag.includes("vp9") ? "VP9" : "H.264",
          height: height || 1,
          sizeBytes: fullSize,
          videoUrl: cleanUrl,
          ext: "mp4",
          headers: hdrs,
        });
      }
    });
  } catch {}
}

async function parseHlsPlaylist(tabId, masterUrl) {
  try {
    const resp = await fetch(masterUrl, { credentials: "include" });
    if (!resp.ok) return;
    const text = await resp.text();
    const lines = text.split(/\r?\n/);

    let foundVariants = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.startsWith("#EXT-X-STREAM-INF:")) {
        const nextUrl = lines[i + 1]?.trim();
        if (!nextUrl || nextUrl.startsWith("#")) continue;
        const absUrl = new URL(nextUrl, masterUrl).href;
        const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
        const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
        const height = resMatch ? parseInt(resMatch[2], 10) : 0;
        const res = resMatch
          ? `${height}p`
          : bwMatch
          ? `${Math.round(parseInt(bwMatch[1], 10) / 1000)}k`
          : "HLS";

        addMedia(tabId, {
          id: `hls-${absUrl}`,
          kind: "hls",
          resolution: res,
          audioQuality: "HLS Audio",
          codec: "HLS",
          height,
          sizeBytes: 0,
          videoUrl: absUrl,
          ext: "mp4",
          headers: recentHeaders.get(masterUrl) || {},
        });
        foundVariants++;
      }
    }

    if (foundVariants === 0 && text.includes("#EXTINF")) {
      addMedia(tabId, {
        id: `hls-${masterUrl}`,
        kind: "hls",
        resolution: "HLS Stream",
        audioQuality: "HLS Audio",
        codec: "HLS",
        height: 1,
        sizeBytes: 0,
        videoUrl: masterUrl,
        ext: "mp4",
        headers: recentHeaders.get(masterUrl) || {},
      });
    }
  } catch {}
}

function extractTotalSize(headers) {
  const cr = getHeader(headers, "content-range");
  if (cr) {
    const m = cr.match(/\/(\d+)$/);
    if (m) return parseInt(m[1], 10);
  }
  const cl = getHeader(headers, "content-length");
  return cl ? parseInt(cl, 10) : 0;
}

async function buildCookieHeader(url) {
  try {
    const cookies = await chrome.cookies.getAll({ url });
    return cookies.length ? cookies.map((c) => `${c.name}=${c.value}`).join("; ") : null;
  } catch {
    return null;
  }
}

function sendToDaemon(rpcPayload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendNativeMessage(HOST_NAME, rpcPayload, (resp) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(resp);
    });
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab?.id ?? -1;

  if (msg.type === "DM_RESET_TAB" && tabId >= 0) {
    tabState.delete(tabId);
    const url = msg.url || sender.tab?.url;
    if (url && extractYouTubeVideoId(url)) {
      maybeResolveYouTube(tabId, url);
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "DM_PAGE_MEDIA" && tabId >= 0) {
    for (const item of msg.items || []) addMedia(tabId, item);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "DM_GET_MEDIA" && tabId >= 0) {
    const url = sender.tab?.url;
    if (url && extractYouTubeVideoId(url)) {
      maybeResolveYouTube(tabId, url);
    }
    broadcastTab(tabId);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "DM_START_DOWNLOAD") {
    (async () => {
      const item = msg.item;
      const pageUrl = sender.tab?.url || msg.pageUrl;
      const headers = { ...(item.headers || {}) };
      if (!headers["Cookie"]) {
        const cookie = (await buildCookieHeader(item.videoUrl)) || (await buildCookieHeader(pageUrl));
        if (cookie) headers["Cookie"] = cookie;
      }
      if (!headers["User-Agent"]) {
        headers["User-Agent"] = navigator.userAgent;
      }

      const ext = item.ext || extractExt(item.videoUrl) || "mp4";
      const baseTitle = (item.title || msg.pageTitle || "download")
        .replace(/[^\w\s\u4e00-\u9fff.-]/g, "_")
        .trim()
        .slice(0, 90);
      const tag = item.resolution ? `_${item.resolution.replace(/\s+/g, "")}` : "";
      const filename = `${baseTitle}${tag}.${ext}`;
      const proxyUrl = getActiveProxyUrl();

      let rpc;
      if (item.kind === "muxed" && item.audioUrl) {
        rpc = {
          method: "add_muxed",
          video_url: item.videoUrl,
          audio_url: item.audioUrl,
          filename,
          connections: 8,
          headers,
          referer: pageUrl,
          proxy_url: proxyUrl,
        };
      } else if (item.kind === "hls") {
        rpc = {
          method: "add_hls",
          url: item.videoUrl,
          filename,
          headers,
          referer: pageUrl,
          proxy_url: proxyUrl,
        };
      } else {
        rpc = {
          method: "add",
          url: item.videoUrl,
          output: null,
          filename,
          connections: 8,
          limit_kbps: 0,
          headers,
          referer: pageUrl,
          proxy_url: proxyUrl,
        };
      }

      const resp = await sendToDaemon(rpc);
      sendResponse({ ok: resp?.type !== "error", resp });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});

function stripByteRangeParams(rawUrl) {
  try {
    const u = new URL(rawUrl);
    u.searchParams.delete("bytestart");
    u.searchParams.delete("byteend");
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function extractExt(str) {
  if (!str) return "";
  const clean = str.split(/[?#]/)[0];
  const m = clean.match(/\.([a-z0-9]{2,6})$/i);
  return m ? m[1].toLowerCase() : "";
}

function getHeader(headers, name) {
  const low = name.toLowerCase();
  return (headers || []).find((h) => h.name.toLowerCase() === low)?.value || "";
}