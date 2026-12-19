(() => {
  const MSG_SOURCE = "DM_CORE_PAGE_HOOK";

  function emit(action, payload) {
    window.postMessage({ source: MSG_SOURCE, action, payload }, "*");
  }

  function formatKbps(bps) {
    if (!bps || bps <= 0) return "";
    return `${Math.round(bps / 1000)}k`;
  }

  function codecShort(mimeOrCodec) {
    const s = (mimeOrCodec || "").toLowerCase();
    if (s.includes("av01")) return "AV1";
    if (s.includes("vp9") || s.includes("vp09")) return "VP9";
    if (s.includes("hev1") || s.includes("hvc1")) return "HEVC";
    if (s.includes("avc1")) return "H.264";
    if (s.includes("opus")) return "Opus";
    if (s.includes("mp4a")) return "AAC";
    return "";
  }

  // =========================================================
  // 1. YOUTUBE EXTRACTOR (ytInitialPlayerResponse & /player)
  // =========================================================
  function parseYouTubePlayer(data) {
    const sd = data?.streamingData;
    if (!sd) return [];
    const title = data?.videoDetails?.title || document.title.replace(/ - YouTube$/, "");
    const durSec = parseFloat(data?.videoDetails?.lengthSeconds || "0");

    const allAdaptive = Array.isArray(sd.adaptiveFormats) ? sd.adaptiveFormats : [];
    const progressive = Array.isArray(sd.formats) ? sd.formats : [];

    // Find best direct-URL audio track for pairing with adaptive videos
    const audios = allAdaptive
      .filter((f) => f.url && (f.mimeType || "").startsWith("audio/"))
      .sort((a, b) => (b.averageBitrate || b.bitrate || 0) - (a.averageBitrate || a.bitrate || 0));

    // Prefer m4a/AAC for clean MP4 muxing, fallback to best Opus/webm
    const bestAac = audios.find((a) => (a.mimeType || "").includes("audio/mp4"));
    const bestAudio = bestAac || audios[0] || null;
    const bestAudioLabel = bestAudio
      ? `${formatKbps(bestAudio.averageBitrate || bestAudio.bitrate)} ${codecShort(bestAudio.mimeType) || "Audio"}`.trim()
      : "";
    const bestAudioSize = bestAudio ? parseInt(bestAudio.contentLength || "0", 10) : 0;

    const out = [];

    // Progressive formats (video + audio already combined)
    for (const f of progressive) {
      if (!f.url) continue;
      const size = parseInt(f.contentLength || "0", 10) || (durSec > 0 && f.bitrate ? Math.round((f.bitrate / 8) * durSec) : 0);
      out.push({
        id: `yt-prog-${f.itag}`,
        kind: "direct",
        resolution: f.qualityLabel || (f.height ? `${f.height}p` : `itag ${f.itag}`),
        audioQuality: "Built-in Audio",
        codec: codecShort(f.mimeType) || "MP4",
        height: f.height || 0,
        sizeBytes: size,
        videoUrl: f.url,
        ext: (f.mimeType || "").includes("webm") ? "webm" : "mp4",
        title,
      });
    }

    // Adaptive high-res formats (1080p, 1440p, 4K) paired with best audio
    for (const f of allAdaptive) {
      if (!f.url) continue;
      const mime = f.mimeType || "";
      if (mime.startsWith("video/")) {
        const vSize = parseInt(f.contentLength || "0", 10) || (durSec > 0 && f.bitrate ? Math.round((f.bitrate / 8) * durSec) : 0);
        const isWebm = mime.includes("webm");
        const pairedAudio = isWebm ? (audios.find((a) => (a.mimeType || "").includes("webm")) || bestAudio) : bestAudio;
        const aLabel = pairedAudio
          ? `${formatKbps(pairedAudio.averageBitrate || pairedAudio.bitrate)} ${codecShort(pairedAudio.mimeType) || "Audio"}`.trim()
          : "No Audio";
        const aSize = pairedAudio ? parseInt(pairedAudio.contentLength || "0", 10) : 0;

        out.push({
          id: `yt-adp-${f.itag}`,
          kind: pairedAudio ? "muxed" : "direct",
          resolution: f.qualityLabel || (f.height ? `${f.height}p` : `itag ${f.itag}`),
          audioQuality: aLabel,
          codec: codecShort(mime),
          height: f.height || 0,
          sizeBytes: vSize > 0 ? vSize + aSize : 0,
          videoUrl: f.url,
          audioUrl: pairedAudio?.url || null,
          ext: isWebm ? "mkv" : "mp4",
          title,
        });
      }
    }

    // Audio-only options (great if user wants MP3/M4A audio)
    for (const a of audios.slice(0, 2)) {
      const aLabel = `${formatKbps(a.averageBitrate || a.bitrate)} ${codecShort(a.mimeType) || "Audio"}`.trim();
      out.push({
        id: `yt-aud-${a.itag}`,
        kind: "audio",
        resolution: "Audio Only",
        audioQuality: aLabel,
        codec: codecShort(a.mimeType),
        height: -1,
        sizeBytes: parseInt(a.contentLength || "0", 10) || 0,
        videoUrl: a.url,
        ext: (a.mimeType || "").includes("mp4") ? "m4a" : "webm",
        title,
      });
    }

    return out;
  }

  // =========================================================
  // 2. BILIBILI EXTRACTOR (All resolutions + audio bitrate)
  // =========================================================
  const BILI_QUALITY = {
    127: "8K", 126: "Dolby Vision", 125: "HDR", 120: "4K",
    116: "1080p60", 112: "1080p+", 80: "1080p", 74: "720p60",
    64: "720p", 32: "480p", 16: "360p",
  };

  function parseBilibiliPlayinfo(obj) {
    const root = obj?.data || obj?.result || obj;
    const dash = root?.dash;
    if (!dash || !Array.isArray(dash.video)) return [];
    const duration = dash.duration || (root?.timelength ? root.timelength / 1000 : 0);

    const audios = Array.isArray(dash.audio) ? [...dash.audio] : [];
    audios.sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
    const bestAudio = audios[0] || null;
    const bestAudioUrl = bestAudio?.baseUrl || bestAudio?.base_url || null;
    const audioLabel = bestAudio
      ? `${formatKbps(bestAudio.bandwidth)} ${codecShort(bestAudio.codecs) || "AAC"}`.trim()
      : "No Audio";

    const seen = new Set();
    const out = [];
    for (const v of dash.video) {
      const vUrl = v.baseUrl || v.base_url;
      if (!vUrl) continue;
      const res = BILI_QUALITY[v.id] || (v.height ? `${v.height}p` : `Q${v.id}`);
      const c = codecShort(v.codecs) || (v.codecs || "").split(".")[0];
      const key = `${res}-${c}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const estSize =
        duration > 0 && v.bandwidth
          ? Math.round(((v.bandwidth + (bestAudio?.bandwidth || 0)) / 8) * duration)
          : 0;

      out.push({
        id: `bili-${v.id}-${c}`,
        kind: bestAudioUrl ? "muxed" : "direct",
        resolution: res,
        audioQuality: audioLabel,
        codec: c,
        height: v.height || v.id || 0,
        sizeBytes: estSize,
        videoUrl: vUrl,
        audioUrl: bestAudioUrl,
        ext: "mp4",
        title: document.title.replace(/_哔哩哔哩.*$/, "").trim(),
      });
    }
    return out;
  }

  // =========================================================
  // 3. INSTAGRAM & GENERIC DASH MPD EXTRACTOR
  // =========================================================
  function parseIsoDuration(iso) {
    if (!iso) return 0;
    const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?/);
    if (!m) return 0;
    return (parseInt(m[1] || "0", 10) * 3600) + (parseInt(m[2] || "0", 10) * 60) + parseFloat(m[3] || "0");
  }

  function parseDashXml(xmlStr, titleHint, sourceUrl) {
    try {
      const doc = new DOMParser().parseFromString(xmlStr, "application/xml");
      const mpd = doc.querySelector("MPD");
      const dur = parseIsoDuration(mpd?.getAttribute("mediaPresentationDuration") || "");

      const sets = Array.from(doc.querySelectorAll("AdaptationSet"));
      const videos = [];
      const audios = [];
      let segmentedMaxHeight = 0;

      for (const set of sets) {
        const setMime = set.getAttribute("mimeType") || "";
        const setType = set.getAttribute("contentType") || "";
        const setSegmented = Boolean(set.querySelector("SegmentTemplate, SegmentList"));
        for (const rep of Array.from(set.querySelectorAll("Representation"))) {
          const repHeight = parseInt(rep.getAttribute("height") || "0", 10);
          if (setSegmented || rep.querySelector("SegmentTemplate, SegmentList")) {
            if (repHeight > segmentedMaxHeight) segmentedMaxHeight = repHeight;
            continue;
          }
          const base = rep.querySelector("BaseURL")?.textContent?.trim();
          if (!base || !base.startsWith("http")) continue;
          const mime = rep.getAttribute("mimeType") || setMime;
          const codecs = rep.getAttribute("codecs") || "";
          const height = parseInt(rep.getAttribute("height") || "0", 10);
          const width = parseInt(rep.getAttribute("width") || "0", 10);
          const bw = parseInt(rep.getAttribute("bandwidth") || "0", 10);

          if (mime.startsWith("audio") || setType === "audio") {
            audios.push({ url: base, bw, codec: codecShort(codecs) || "AAC" });
          } else if (mime.startsWith("video") || setType === "video" || height > 0) {
            videos.push({ url: base, height, width, bw, codec: codecShort(codecs) || "MP4" });
          }
        }
      }

      audios.sort((a, b) => b.bw - a.bw);
      const bestAudio = audios[0] || null;
      const audioLabel = bestAudio ? `${formatKbps(bestAudio.bw)} ${bestAudio.codec}`.trim() : "No Audio";

      const out = videos.map((v) => {
        const estSize = dur > 0 && v.bw ? Math.round(((v.bw + (bestAudio?.bw || 0)) / 8) * dur) : 0;
        return {
          id: `dash-${v.height}x${v.width}-${v.bw}`,
          kind: bestAudio ? "muxed" : "direct",
          resolution: v.height ? `${v.height}p` : `${formatKbps(v.bw)} Video`,
          audioQuality: audioLabel,
          codec: v.codec,
          height: v.height || 0,
          sizeBytes: estSize,
          videoUrl: v.url,
          audioUrl: bestAudio?.url || null,
          ext: "mp4",
          title: titleHint || document.title,
        };
      });
      if (out.length === 0 && segmentedMaxHeight > 0 && sourceUrl && /^https?:\/\//i.test(sourceUrl)) {
        out.push({
          id: `dash-mpd-${segmentedMaxHeight}-${sourceUrl.slice(-32)}`,
          kind: "hls",
          resolution: `${segmentedMaxHeight}p (Full DASH)`,
          audioQuality: "Auto-Muxed Audio",
          codec: "DASH",
          height: segmentedMaxHeight,
          sizeBytes: 0,
          videoUrl: sourceUrl,
          ext: "mp4",
          title: titleHint || document.title,
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  const igMediaCache = new Map();

  function cacheIgItems(code, items) {
    if (!code || !items || !items.length) return;
    if (igMediaCache.size > 200) {
      const firstKey = igMediaCache.keys().next().value;
      if (firstKey) igMediaCache.delete(firstKey);
    }
    const prev = igMediaCache.get(code) || [];
    const byId = new Map(prev.map((it) => [it.id, it]));
    for (const it of items) byId.set(it.id, it);
    igMediaCache.set(code, Array.from(byId.values()));
  }

  function getActiveInstagramShortcode() {
    const m = location.pathname.match(/^\/(?:reel|reels|p|tv)\/([a-zA-Z0-9_-]+)/);
    return m ? m[1] : null;
  }

  function emitCachedInstagramMedia() {
    if (!location.hostname.includes("instagram.com")) return false;
    const code = getActiveInstagramShortcode();
    if (!code) return false;
    const cached = igMediaCache.get(code);
    if (cached && cached.length) {
      emit("MEDIA", cached);
      return true;
    }
    return false;
  }

  function scanInstagramJson(node, found = [], depth = 0, activeCode = getActiveInstagramShortcode(), inheritedCode = null) {
    if (!node || typeof node !== "object" || depth > 16) return found;
    if (Array.isArray(node)) {
      for (const el of node) scanInstagramJson(el, found, depth + 1, activeCode, inheritedCode);
      return found;
    }

    const nodeCode = node.code || node.shortcode || inheritedCode || null;
    const nodeItems = [];

    if (typeof node.video_dash_manifest === "string" && node.video_dash_manifest.includes("<MPD")) {
      const caption = node.caption?.text?.slice(0, 60) || "instagram_reel";
      nodeItems.push(...parseDashXml(node.video_dash_manifest, caption));
    }

    if (Array.isArray(node.video_versions)) {
      const caption = node.caption?.text?.slice(0, 60) || "instagram_video";
      for (const vv of node.video_versions) {
        if (vv?.url) {
          const h = vv.height || 0;
          nodeItems.push({
            id: `ig-prog-${h}-${vv.width || 0}`,
            kind: "direct",
            resolution: h ? `${h}p` : "Original",
            audioQuality: "Built-in Audio",
            codec: "MP4",
            height: h,
            sizeBytes: 0,
            videoUrl: vv.url,
            ext: "mp4",
            title: caption,
          });
        }
      }
    }

    if (nodeItems.length) {
      if (nodeCode) cacheIgItems(nodeCode, nodeItems);
      const matchesActive = !activeCode || !nodeCode || nodeCode === activeCode;
      if (matchesActive) found.push(...nodeItems);
    }

    for (const key of Object.keys(node)) {
      if (key === "video_dash_manifest" || key === "video_versions") continue;
      scanInstagramJson(node[key], found, depth + 1, activeCode, nodeCode);
    }
    return found;
  }

  // Scan Instagram's SSR <script type="application/json"> tags (caught even before GraphQL fires)
  function scanInstagramSsrScripts() {
    if (!location.hostname.includes("instagram.com")) return;
    const scripts = document.querySelectorAll('script[type="application/json"]');
    for (const s of scripts) {
      if (s.dataset.dmScanned) continue;
      const txt = s.textContent || "";
      if (txt.includes("video_dash_manifest") || txt.includes("video_versions")) {
        s.dataset.dmScanned = "1";
        try {
          const items = scanInstagramJson(JSON.parse(txt));
          if (items.length) emit("MEDIA", items);
        } catch {}
      }
    }
  }

  // =========================================================
  // PLUGGABLE PAGE EXTRACTOR REGISTRY (Interface / DI pattern)
  // Each extractor implements:
  //   { name, matchesPage(), matchesPayload(url, text),
  //     extractPayload(url, text), extractGlobals(), onRouteChange() }
  // Adding or changing a site's extractor never affects other websites.
  // =========================================================
  const PAGE_EXTRACTORS = [
    {
      name: "youtube",
      matchesPage: () => location.hostname.includes("youtube.com"),
      matchesPayload: (url) => url.includes("/youtubei/v1/player"),
      extractPayload: (_url, text) => parseYouTubePlayer(JSON.parse(text)),
      extractGlobals: () => (window.ytInitialPlayerResponse ? parseYouTubePlayer(window.ytInitialPlayerResponse) : []),
      onRouteChange: () => [],
    },
    {
      name: "bilibili",
      matchesPage: () => location.hostname.includes("bilibili.com"),
      matchesPayload: (url, text) => url.includes("playurl") || text.includes('"dash":{'),
      extractPayload: (_url, text) => parseBilibiliPlayinfo(JSON.parse(text)),
      extractGlobals: () => (window.__playinfo__ ? parseBilibiliPlayinfo(window.__playinfo__) : []),
      onRouteChange: () => [],
    },
    {
      name: "instagram",
      matchesPage: () => location.hostname.includes("instagram.com"),
      matchesPayload: (_url, text) => text.includes("video_dash_manifest") || text.includes("video_versions"),
      extractPayload: (_url, text) => scanInstagramJson(JSON.parse(text)),
      extractGlobals: () => {
        scanInstagramSsrScripts();
        return [];
      },
      onRouteChange: () => {
        emitCachedInstagramMedia();
        return [];
      },
    },
    {
      name: "generic-dash-mpd",
      matchesPage: () => true,
      matchesPayload: (_url, text) => text.trimStart().startsWith("<?xml") && text.includes("<MPD"),
      extractPayload: (url, text) => parseDashXml(text, document.title, url),
      extractGlobals: () => [],
      onRouteChange: () => [],
    },
  ];

  function getActiveExtractors() {
    return PAGE_EXTRACTORS.filter((ex) => {
      try {
        return ex.matchesPage();
      } catch {
        return false;
      }
    });
  }

  function inspectPayload(url, text) {
    if (!text || text.length < 30) return;
    for (const ex of getActiveExtractors()) {
      try {
        if (!ex.matchesPayload(url, text)) continue;
        const items = ex.extractPayload(url, text);
        if (items && items.length) {
          emit("MEDIA", items);
          return;
        }
      } catch {}
    }
  }

  // Hook fetch
  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const resp = await origFetch.apply(this, args);
    try {
      const reqUrl = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
      const ct = resp.headers.get("content-type") || "";
      if (ct.includes("json") || ct.includes("xml") || ct.includes("dash") || reqUrl.includes("playurl") || reqUrl.includes("/player")) {
        resp.clone().text().then((txt) => inspectPayload(reqUrl, txt)).catch(() => {});
      }
    } catch {}
    return resp;
  };

  // Hook XHR
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__dmUrl = String(url || "");
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", function () {
      try {
        if (!this.responseType || this.responseType === "text") {
          inspectPayload(this.__dmUrl || "", this.responseText);
        }
      } catch {}
    });
    return origSend.apply(this, args);
  };

  function runExtractors(hookName) {
    for (const ex of getActiveExtractors()) {
      try {
        const items = ex[hookName]?.();
        if (items && items.length) emit("MEDIA", items);
      } catch {}
    }
  }

  let lastHookUrl = location.href;
  function onSpaUrlChange() {
    if (location.href === lastHookUrl) return;
    lastHookUrl = location.href;
    emit("RESET", {});
    setTimeout(() => {
      runExtractors("extractGlobals");
      runExtractors("onRouteChange");
    }, 250);
  }

  for (const fnName of ["pushState", "replaceState"]) {
    const orig = history[fnName];
    if (typeof orig === "function") {
      history[fnName] = function (...args) {
        const res = orig.apply(this, args);
        onSpaUrlChange();
        return res;
      };
    }
  }
  window.addEventListener("popstate", onSpaUrlChange);

  window.addEventListener("DOMContentLoaded", () => {
    runExtractors("extractGlobals");
    runExtractors("onRouteChange");
  });
  window.addEventListener("yt-navigate-finish", () => {
    lastHookUrl = location.href;
    emit("RESET", {});
    setTimeout(() => runExtractors("extractGlobals"), 500);
  });
  setTimeout(() => {
    runExtractors("extractGlobals");
    runExtractors("onRouteChange");
  }, 1200);
  setInterval(() => {
    onSpaUrlChange();
    runExtractors("extractGlobals");
  }, 1500);
})();