const HOST_NAME = "com.dmcore.bridge";

const DEFAULT_SETTINGS = {
  showOverlays: true,
  interceptDownloads: true,
  minImageSize: 160,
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

// YouTube itag -> resolution, codec, type
const YT_ITAGS = {
  18: { type: "prog", res: "360p", h: 360, codec: "H.264", audio: "96k AAC", ext: "mp4" },
  22: { type: "prog", res: "720p", h: 720, codec: "H.264", audio: "192k AAC", ext: "mp4" },
  134: { type: "video", res: "360p", h: 360, codec: "H.264", ext: "mp4" },
  135: { type: "video", res: "480p", h: 480, codec: "H.264", ext: "mp4" },
  136: { type: "video", res: "720p", h: 720, codec: "H.264", ext: "mp4" },
  137: { type: "video", res: "1080p", h: 1080, codec: "H.264", ext: "mp4" },
  298: { type: "video", res: "720p60", h: 720, codec: "H.264", ext: "mp4" },
  299: { type: "video", res: "1080p60", h: 1080, codec: "H.264", ext: "mp4" },
  244: { type: "video", res: "480p", h: 480, codec: "VP9", ext: "mkv" },
  247: { type: "video", res: "720p", h: 720, codec: "VP9", ext: "mkv" },
  248: { type: "video", res: "1080p", h: 1080, codec: "VP9", ext: "mkv" },
  271: { type: "video", res: "1440p", h: 1440, codec: "VP9", ext: "mkv" },
  302: { type: "video", res: "720p60", h: 720, codec: "VP9", ext: "mkv" },
  303: { type: "video", res: "1080p60", h: 1080, codec: "VP9", ext: "mkv" },
  308: { type: "video", res: "1440p60", h: 1440, codec: "VP9", ext: "mkv" },
  313: { type: "video", res: "2160p 4K", h: 2160, codec: "VP9", ext: "mkv" },
  315: { type: "video", res: "2160p60 4K", h: 2160, codec: "VP9", ext: "mkv" },
  397: { type: "video", res: "480p", h: 480, codec: "AV1", ext: "mp4" },
  398: { type: "video", res: "720p60", h: 720, codec: "AV1", ext: "mp4" },
  399: { type: "video", res: "1080p60", h: 1080, codec: "AV1", ext: "mp4" },
  400: { type: "video", res: "1440p60", h: 1440, codec: "AV1", ext: "mp4" },
  401: { type: "video", res: "2160p60 4K", h: 2160, codec: "AV1", ext: "mp4" },
  139: { type: "audio", audio: "48k AAC", bw: 48000, codec: "AAC", ext: "m4a" },
  140: { type: "audio", audio: "128k AAC", bw: 128000, codec: "AAC", ext: "m4a" },
  141: { type: "audio", audio: "256k AAC", bw: 256000, codec: "AAC", ext: "m4a" },
  249: { type: "audio", audio: "50k Opus", bw: 50000, codec: "Opus", ext: "webm" },
  250: { type: "audio", audio: "70k Opus", bw: 70000, codec: "Opus", ext: "webm" },
  251: { type: "audio", audio: "160k Opus", bw: 160000, codec: "Opus", ext: "webm" },
};

// Per-tab state: media items + separate sniffed audio tracks (for auto-pairing DASH streams)
const tabState = new Map();
const recentHeaders = new Map();

function getTab(tabId) {
  if (!tabState.has(tabId)) {
    tabState.set(tabId, { items: new Map(), audios: [] });
  }
  return tabState.get(tabId);
}

function broadcastTab(tabId) {
  const st = getTab(tabId);
  // Pair any un-paired DASH video-only items with the best captured audio on this tab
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
  // Keep richer metadata (e.g., if sizeBytes or resolution was already known)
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
  const st = getTab(tabId);
  const idx = st.audios.findIndex((a) => a.url === audioTrack.url);
  if (idx >= 0) st.audios[idx] = audioTrack;
  else st.audios.push(audioTrack);

  // Also expose as standalone Audio Only download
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

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading" && changeInfo.url) {
    tabState.delete(tabId);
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
    });
  } catch {}
});

// Capture request headers
chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (details.tabId < 0) return;
    const hdrs = {};
    for (const h of details.requestHeaders || []) {
      const low = h.name.toLowerCase();
      if (low === "referer" || low === "user-agent" || low === "origin" || low === "authorization") {
        hdrs[h.name] = h.value;
      }
    }
    recentHeaders.set(details.url, hdrs);
    if (recentHeaders.size > 600) {
      recentHeaders.delete(recentHeaders.keys().next().value);
    }
  },
  { urls: ["<all_urls>"] },
  ["requestHeaders", "extraHeaders"]
);

// Sniff incoming media responses
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0 || details.statusCode < 200 || details.statusCode >= 300) return;

    const url = details.url;
    const lowUrl = url.toLowerCase();
    const ct = getHeader(details.responseHeaders, "content-type").toLowerCase();
    const realSize = extractTotalSize(details.responseHeaders);
    const hdrs = recentHeaders.get(url) || {};

    // --- A. YouTube live googlevideo.com/videoplayback catcher (already deciphered!) ---
    if (lowUrl.includes("googlevideo.com/videoplayback")) {
      handleYouTubeWireStream(details.tabId, url, hdrs, realSize);
      return;
    }

    // --- B. Instagram / Meta fbcdn.net DASH stream decoder (fixes wrong size + missing audio!) ---
    if (lowUrl.includes("fbcdn.net") || lowUrl.includes("cdninstagram.com")) {
      if (ct.startsWith("video/") || ct.startsWith("audio/") || lowUrl.includes(".mp4")) {
        handleInstagramWireStream(details.tabId, url, ct, hdrs, realSize);
        return;
      }
    }

    // --- C. HLS Playlists (.m3u8) ---
    if (
      lowUrl.includes(".m3u8") ||
      ct.includes("application/vnd.apple.mpegurl") ||
      ct.includes("application/x-mpegurl")
    ) {
      parseHlsPlaylist(details.tabId, url);
      return;
    }

    // --- D. Standalone Audio streams (.mp3, .m4a, audio/*) ---
    if (ct.startsWith("audio/") || /\.(mp3|m4a|aac|ogg|flac|wav)(\?|$)/i.test(lowUrl)) {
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

    // --- E. Generic Progressive Video ---
    if (
      (ct.startsWith("video/") || /\.(mp4|webm|mkv)(\?|$)/i.test(lowUrl)) &&
      !lowUrl.includes(".m4s") &&
      (realSize === 0 || realSize > 120 * 1024)
    ) {
      const cleanUrl = stripByteRangeParams(url);
      addMedia(details.tabId, {
        id: `net-${cleanUrl.slice(0, 140)}`,
        kind: "direct",
        resolution: "", // content.js fills in exact <video>.videoHeight!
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

function handleYouTubeWireStream(tabId, rawUrl, hdrs, headerSize) {
  try {
    const u = new URL(rawUrl);
    const itag = parseInt(u.searchParams.get("itag") || "0", 10);
    const clen = parseInt(u.searchParams.get("clen") || "0", 10) || headerSize;
    const mime = u.searchParams.get("mime") || "";

    // Strip chunk/buffer params so dm-core downloads the complete file
    u.searchParams.delete("range");
    u.searchParams.delete("rn");
    u.searchParams.delete("rbuf");
    u.searchParams.delete("ump");
    u.searchParams.delete("srfvp");
    const cleanUrl = u.toString();

    const meta = YT_ITAGS[itag];
    const isAudio = meta?.type === "audio" || mime.startsWith("audio/");

    if (isAudio) {
      addSniffedAudio(tabId, {
        id: `yt-${itag}`,
        url: cleanUrl,
        label: meta?.audio || "Audio Track",
        codec: meta?.codec || "Audio",
        bw: meta?.bw || 128000,
        sizeBytes: clen,
        ext: meta?.ext || "m4a",
        headers: hdrs,
      });
    } else if (meta?.type === "prog") {
      addMedia(tabId, {
        id: `yt-wire-${itag}`,
        kind: "direct",
        resolution: meta.res,
        audioQuality: meta.audio,
        codec: meta.codec,
        height: meta.h,
        sizeBytes: clen,
        videoUrl: cleanUrl,
        ext: meta.ext,
        headers: hdrs,
      });
    } else {
      addMedia(tabId, {
        id: `yt-wire-${itag}`,
        kind: "direct",
        needsAudio: true, // Auto-paired with sniffed YouTube audio track in broadcastTab()
        resolution: meta?.res || `itag ${itag}`,
        audioQuality: "Waiting for audio...",
        codec: meta?.codec || (mime.includes("webm") ? "VP9" : "MP4"),
        height: meta?.h || 720,
        sizeBytes: clen,
        videoUrl: cleanUrl,
        ext: meta?.ext || "mp4",
        headers: hdrs,
      });
    }
  } catch {}
}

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

    // Probe real full size via HEAD if Content-Range didn't report total size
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
          needsAudio: isDashVideoOnly, // Automatically pairs with Instagram's sniffed audio stream!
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
  // For 206 Partial Content, Content-Range: bytes 0-524287/15482910 gives the REAL total size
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
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "DM_PAGE_MEDIA" && tabId >= 0) {
    for (const item of msg.items || []) addMedia(tabId, item);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "DM_GET_MEDIA" && tabId >= 0) {
    broadcastTab(tabId);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "DM_START_DOWNLOAD") {
    (async () => {
      const item = msg.item;
      const pageUrl = sender.tab?.url || msg.pageUrl;
      const headers = { ...(item.headers || {}) };
      const cookie = (await buildCookieHeader(item.videoUrl)) || (await buildCookieHeader(pageUrl));
      if (cookie) headers["Cookie"] = cookie;
      headers["User-Agent"] = navigator.userAgent;

      const ext = item.ext || extractExt(item.videoUrl) || "mp4";
      const baseTitle = (item.title || msg.pageTitle || "download")
        .replace(/[^\w\s\u4e00-\u9fff.-]/g, "_")
        .trim()
        .slice(0, 90);
      const tag = item.resolution ? `_${item.resolution.replace(/\s+/g, "")}` : "";
      const filename = `${baseTitle}${tag}.${ext}`;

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
        };
      } else if (item.kind === "hls") {
        rpc = {
          method: "add_hls",
          url: item.videoUrl,
          filename,
          headers,
          referer: pageUrl,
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