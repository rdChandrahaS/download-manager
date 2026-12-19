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

  const kindRank = (it) => (it.kind === "muxed" ? 3 : it.kind === "hls" ? 2 : it.kind === "direct" ? 1 : 0);
  list.sort((a, b) => (b.height || 0) - (a.height || 0) || kindRank(b) - kindRank(a) || (b.sizeBytes || 0) - (a.sizeBytes || 0));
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

// Pluggable MediaResolver interface implementations (tried in priority order)
const MEDIA_RESOLVERS = [
  {
    name: "http-extractor-clean",
    async resolve(pageUrl, _headers, proxy) {
      // Match desktop app's clean yt-dlp call first (avoids YouTube raw Cookie header rejection)
      const r = await fetch("http://127.0.0.1:17890/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: pageUrl, proxy }),
      });
      if (!r.ok) return null;
      const data = await r.json();
      return Array.isArray(data?.items) && data.items.length > 0 ? data.items : null;
    },
  },
  {
    name: "http-extractor-auth",
    async resolve(pageUrl, headers, proxy) {
      if (!headers || !headers["Cookie"]) return null;
      const r = await fetch("http://127.0.0.1:17890/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: pageUrl, proxy, headers }),
      });
      if (!r.ok) return null;
      const data = await r.json();
      return Array.isArray(data?.items) && data.items.length > 0 ? data.items : null;
    },
  },
  {
    name: "native-daemon",
    async resolve(pageUrl, headers, proxy) {
      const resp = await sendToDaemon({
        method: "resolve_media",
        url: pageUrl,
        proxy_url: proxy,
        headers,
      });
      return resp?.type === "resolved_media" && Array.isArray(resp.items) && resp.items.length > 0
        ? resp.items
        : null;
    },
  },
];

// Pluggable SPA route matchers for auto-resolving dynamic media pages on navigation
const SPA_SITE_MATCHERS = [
  {
    name: "youtube",
    matchKey(u) {
      if (!u.hostname.includes("youtube.com")) return null;
      if (u.pathname === "/watch") return u.searchParams.get("v") ? `yt:${u.searchParams.get("v")}` : null;
      const m = u.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]+)/);
      return m ? `yt:${m[1]}` : null;
    },
  },
  {
    name: "instagram",
    matchKey(u) {
      if (!u.hostname.includes("instagram.com")) return null;
      const m = u.pathname.match(/^\/(?:reel|reels|p|tv)\/([a-zA-Z0-9_-]+)/);
      return m ? `ig:${m[1]}` : null;
    },
  },
];

function matchSpaMediaKey(rawUrl) {
  try {
    const u = new URL(rawUrl);
    for (const matcher of SPA_SITE_MATCHERS) {
      const key = matcher.matchKey(u);
      if (key) return key;
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveWithProviders(pageUrl, headers = {}) {
  const proxy = getActiveProxyUrl();
  for (const resolver of MEDIA_RESOLVERS) {
    try {
      const items = await resolver.resolve(pageUrl, headers, proxy);
      if (items && items.length > 0) return items;
    } catch {}
  }
  return null;
}

async function resolveTabMedia(tabId, pageUrl, explicitKey = null) {
  if (tabId < 0 || !pageUrl || !pageUrl.startsWith("http")) return;
  const st = getTab(tabId);
  const key = explicitKey || `page:${pageUrl}`;
  if (st.resolvedKey === key) return;

  st.resolvedKey = key;
  st.resolving = true;
  if (explicitKey) {
    st.items.clear();
    st.audios = [];
    st.fallbackItems = [];
  }

  try {
    const headers = { "User-Agent": navigator.userAgent, Referer: pageUrl };
    const cookie = await buildCookieHeader(pageUrl);
    if (cookie) headers["Cookie"] = cookie;

    const items = await resolveWithProviders(pageUrl, headers);
    if (getTab(tabId).resolvedKey !== key) return;
    st.resolving = false;

    if (items && items.length > 0) {
      if (explicitKey) {
        st.items.clear();
        st.audios = [];
      }
      for (const item of items) {
        addMedia(tabId, item);
      }
    } else if (st.fallbackItems && st.fallbackItems.length > 0) {
      for (const item of st.fallbackItems) {
        addMedia(tabId, item);
      }
      st.resolvedKey = null;
    } else {
      st.resolvedKey = null;
    }
  } catch {
    st.resolving = false;
    if (getTab(tabId).resolvedKey === key) st.resolvedKey = null;
  }
}

async function maybeResolveGenericPage(tabId) {
  if (tabId < 0) return;
  const st = getTab(tabId);
  if (st.resolvedKey || st.genericTried) return;
  st.genericTried = true;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab?.url && tab.url.startsWith("http")) {
      await resolveTabMedia(tabId, tab.url, null);
    }
  } catch {}
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "loading" && changeInfo.url) {
    tabState.delete(tabId);
  }
  const currentUrl = changeInfo.url || tab?.url;
  const spaKey = currentUrl ? matchSpaMediaKey(currentUrl) : null;
  if (spaKey) {
    resolveTabMedia(tabId, currentUrl, spaKey);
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

    // DASH Manifests (.mpd) — downloads all chunks & joins/muxes via ffmpeg/yt-dlp
    if (lowUrl.includes(".mpd") || ct.includes("application/dash+xml") || ct.includes("dash+xml")) {
      parseDashManifest(details.tabId, url);
      return;
    }

    // When fragmented 1080p/4K video chunks are detected on any site,
    // automatically resolve the full page stream via dm-extractor (yt-dlp).
    if (isMediaSegmentUrl(url)) {
      maybeResolveGenericPage(details.tabId);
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

    // Generic Progressive Video (ignore DASH/HLS/CMAF 9-12s media segments)
    if (
      (ct.startsWith("video/") || /\.(mp4|webm|mkv)(\?|$)/i.test(lowUrl)) &&
      !isMediaSegmentUrl(url) &&
      (realSize === 0 || realSize > 120 * 1024)
    ) {
      const stCheck = getTab(details.tabId);
      const hasHls = Array.from(stCheck.items.values()).some((it) => it.kind === "hls");
      if (hasHls && realSize > 0 && realSize < 15 * 1024 * 1024) {
        return;
      }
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
    const st = getTab(tabId);
    if (st.resolvedKey && String(st.resolvedKey).startsWith("ig:") && st.items.size > 0) {
      return;
    }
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
          id: `ig-wire-${u.pathname.slice(-36)}-${vTag}`,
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
  const hdrs = recentHeaders.get(masterUrl) || {};
  try {
    const resp = await fetch(masterUrl, { credentials: "include" });
    if (!resp.ok) {
      addMedia(tabId, {
        id: `hls-${masterUrl}`,
        kind: "hls",
        resolution: "HLS Stream (Best)",
        audioQuality: "HLS Audio",
        codec: "HLS",
        height: 1080,
        sizeBytes: 0,
        videoUrl: masterUrl,
        ext: "mp4",
        headers: hdrs,
      });
      return;
    }
    const text = await resp.text();
    const lines = text.split(/\r?\n/);
    const hasSeparateAudio = /#EXT-X-MEDIA:[^\n]*TYPE=AUDIO/i.test(text);

    const inferHeightFromText = (str) => {
      if (!str) return 0;
      const m = str.match(/(?:^|[^0-9])(2160|1440|1080|720|540|480|360|240)p(?:$|[^a-z0-9])/i);
      if (m) return parseInt(m[1], 10);
      if (/(?:^|[^a-z0-9])4k(?:$|[^a-z0-9])/i.test(str)) return 2160;
      return 0;
    };

    let foundVariants = 0;
    let maxHeight = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.startsWith("#EXT-X-STREAM-INF:")) {
        // Advance past blank lines or extra #EXT tags to find the variant URI
        let nextUrl = "";
        for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
          const cand = lines[j].trim();
          if (!cand || cand.startsWith("#")) continue;
          nextUrl = cand;
          break;
        }
        if (!nextUrl) continue;
        const absUrl = new URL(nextUrl, masterUrl).href;
        const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
        const nameMatch = line.match(/NAME="([^"]+)"/i);
        const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
        const height =
          (resMatch ? parseInt(resMatch[2], 10) : 0) ||
          inferHeightFromText(nameMatch?.[1]) ||
          inferHeightFromText(nextUrl) ||
          inferHeightFromText(absUrl);
        if (height > maxHeight) maxHeight = height;
        const res = height
          ? `${height}p`
          : bwMatch
          ? `${Math.round(parseInt(bwMatch[1], 10) / 1000)}k`
          : "HLS";

        addMedia(tabId, {
          id: `hls-${absUrl}`,
          kind: "hls",
          resolution: hasSeparateAudio ? `${res} (Video)` : res,
          audioQuality: hasSeparateAudio ? "HLS Separate Audio" : "HLS Audio",
          codec: "HLS",
          height,
          sizeBytes: 0,
          videoUrl: hasSeparateAudio && height === maxHeight ? masterUrl : absUrl,
          ext: "mp4",
          headers: hdrs,
        });
        foundVariants++;
      }
    }

    if (hasSeparateAudio && maxHeight > 0) {
      addMedia(tabId, {
        id: `hls-master-${masterUrl}`,
        kind: "hls",
        resolution: `${maxHeight}p (Full HLS)`,
        audioQuality: "Auto-Muxed Audio",
        codec: "HLS",
        height: maxHeight + 1,
        sizeBytes: 0,
        videoUrl: masterUrl,
        ext: "mp4",
        headers: hdrs,
      });
    }

    if (foundVariants === 0 && text.includes("#EXTINF")) {
      const inferredH = inferHeightFromText(masterUrl);
      addMedia(tabId, {
        id: `hls-${masterUrl}`,
        kind: "hls",
        resolution: inferredH ? `${inferredH}p` : "HLS Stream",
        audioQuality: "HLS Audio",
        codec: "HLS",
        height: inferredH || 1,
        sizeBytes: 0,
        videoUrl: masterUrl,
        ext: "mp4",
        headers: hdrs,
      });
    }
  } catch {
    addMedia(tabId, {
      id: `hls-${masterUrl}`,
      kind: "hls",
      resolution: "HLS Stream (Best)",
      audioQuality: "HLS Audio",
      codec: "HLS",
      height: 1080,
      sizeBytes: 0,
      videoUrl: masterUrl,
      ext: "mp4",
      headers: hdrs,
    });
  }
}

async function parseDashManifest(tabId, mpdUrl) {
  const hdrs = recentHeaders.get(mpdUrl) || {};
  let maxHeight = 0;
  try {
    const resp = await fetch(mpdUrl, { credentials: "include" });
    if (resp.ok) {
      const xml = await resp.text();
      const matches = xml.matchAll(/height=["'](\d{3,4})["']/gi);
      for (const m of matches) {
        const h = parseInt(m[1], 10);
        if (h > maxHeight && h <= 4320) maxHeight = h;
      }
    }
  } catch {}
  addMedia(tabId, {
    id: `dash-mpd-${mpdUrl}`,
    kind: "hls",
    resolution: maxHeight > 0 ? `${maxHeight}p (Full DASH)` : "DASH Stream (Best)",
    audioQuality: "Auto-Muxed Audio",
    codec: "DASH",
    height: maxHeight || 1080,
    sizeBytes: 0,
    videoUrl: mpdUrl,
    ext: "mp4",
    headers: hdrs,
  });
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
    const spaKey = url ? matchSpaMediaKey(url) : null;
    if (spaKey) {
      resolveTabMedia(tabId, url, spaKey);
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "DM_PAGE_MEDIA" && tabId >= 0) {
    const st = getTab(tabId);
    if (st.resolving && st.resolvedKey && !String(st.resolvedKey).startsWith("ig:")) {
      st.fallbackItems = Array.isArray(msg.items) ? msg.items : [];
      sendResponse({ ok: true });
      return false;
    }
    const isResolvedByDaemon = Boolean(st.resolvedKey) && st.items.size > 0;
    if (!isResolvedByDaemon) {
      for (const item of msg.items || []) {
        if (item?.videoUrl && !isMediaSegmentUrl(item.videoUrl)) {
          addMedia(tabId, item);
        }
      }
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "DM_GET_MEDIA" && tabId >= 0) {
    const url = sender.tab?.url;
    const spaKey = url ? matchSpaMediaKey(url) : null;
    if (spaKey) {
      resolveTabMedia(tabId, url, spaKey);
    }
    broadcastTab(tabId);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "DM_FORCE_RESOLVE" && tabId >= 0) {
    (async () => {
      const url = msg.url || sender.tab?.url;
      if (!url || !url.startsWith("http")) {
        sendResponse({ ok: false, count: 0 });
        return;
      }
      const st = getTab(tabId);
      st.resolvedKey = null;
      st.genericTried = false;
      const spaKey = matchSpaMediaKey(url);
      await resolveTabMedia(tabId, url, spaKey);
      const count = getTab(tabId).items.size;
      sendResponse({ ok: count > 0, count });
    })().catch((err) => sendResponse({ ok: false, error: err.message, count: 0 }));
    return true;
  }

  if (msg.type === "DM_START_DOWNLOAD") {
    (async () => {
      let item = msg.item;
      const pageUrl = sender.tab?.url || msg.pageUrl;
      if (item?.kind === "page_resolve" && pageUrl) {
        const resHeaders = { "User-Agent": navigator.userAgent, Referer: pageUrl };
        const resCookie = await buildCookieHeader(pageUrl);
        if (resCookie) resHeaders["Cookie"] = resCookie;
        const resolved = await resolveWithProviders(pageUrl, resHeaders);
        if (!resolved || resolved.length === 0) {
          sendResponse({ ok: false, error: "Could not resolve video qualities — ensure Download Manager is running" });
          return;
        }
        if (tabId >= 0) {
          for (const it of resolved) addMedia(tabId, it);
        }
        item = resolved[0];
      }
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
    })().catch((err) => {
      const msgText = String(err?.message || err || "Daemon offline");
      const friendly = msgText.includes("native messaging host")
        ? "Extension not linked — open Download Manager → Options → Link Bridge"
        : msgText;
      sendResponse({ ok: false, error: friendly });
    });
    return true;
  }
});


function isMediaSegmentUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const p = u.pathname.toLowerCase();
    // Standard fragmented/segmented media extensions
    if (/\.(m4s|m4f|cmfv|cmfa|ts)(\?|$)/i.test(p)) return true;
    // Common HLS/DASH/CMAF segment path patterns (seg-1, chunk_001, frag2, video_00001.mp4, init.mp4)
    if (/(?:^|[/_-])(seg|segment|chunk|frag|fragment|init|part|slice)(?:[-_.]?\d+)?(?:[/_.-]|$)/i.test(p)) return true;
    if (/[_-]\d{3,6}\.(mp4|m4v|webm|m4a)$/i.test(p)) return true;
    // Segment query parameters
    for (const k of ["sq", "seg", "segment", "chunk", "frag", "fragment"]) {
      if (u.searchParams.has(k)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function stripByteRangeParams(rawUrl) {
  try {
    const u = new URL(rawUrl);
    u.searchParams.delete("bytestart");
    u.searchParams.delete("byteend");
    u.searchParams.delete("range");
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