(() => {
  const DEFAULT_SETTINGS = {
    showOverlays: true,
    interceptDownloads: true,
    minImageSize: 160,
    extensions: ["mp4", "mkv", "webm", "mp3", "m4a", "flac", "zip", "rar", "7z", "iso", "deb", "exe", "pdf"],
  };

  let settings = { ...DEFAULT_SETTINGS };
  let detectedItems = [];
  let showAllVariants = false;
  let lastUrl = location.href;

  let hostEl = null;
  let shadow = null;
  let menuEl = null;
  let toastEl = null;
  let menuOpen = false;
  let activeVideo = null;

  let assetHost = null;
  let assetShadow = null;
  let hoveredAsset = null;

  chrome.storage.local.get(["dmSettings"], (res) => {
    settings = { ...DEFAULT_SETTINGS, ...(res.dmSettings || {}) };
  });
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.dmSettings?.newValue) {
      settings = { ...DEFAULT_SETTINGS, ...changes.dmSettings.newValue };
      if (!settings.showOverlays) {
        if (hostEl) hostEl.style.display = "none";
        if (assetHost) assetHost.style.display = "none";
      }
    }
  });

  window.addEventListener("message", (ev) => {
    if (ev.source !== window || ev.data?.source !== "DM_CORE_PAGE_HOOK") return;
    if (ev.data.action === "RESET") {
      resetTabMedia();
    } else if (ev.data.action === "MEDIA") {
      chrome.runtime.sendMessage({ type: "DM_PAGE_MEDIA", items: ev.data.payload }).catch(() => {});
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "DM_MEDIA_UPDATE") {
      detectedItems = deduplicateItems(msg.items || []);
      refreshVideoUI();
    }
  });

  function resetTabMedia() {
    detectedItems = [];
    showAllVariants = false;
    if (hostEl) hostEl.style.display = "none";
    chrome.runtime.sendMessage({ type: "DM_RESET_TAB", url: location.href }).catch(() => {});
  }

  // Deduplicate by (resolution, codec, kind) keeping the highest-size / freshest stream
  function deduplicateItems(raw) {
    const map = new Map();
    for (const item of raw) {
      const key = `${item.kind}|${item.resolution || item.height}|${item.codec || ""}|${item.audioQuality || ""}`;
      const prev = map.get(key);
      if (!prev || (item.sizeBytes || 0) >= (prev.sizeBytes || 0)) {
        map.set(key, item);
      }
    }
    const rank = (it) => (it.kind === "muxed" ? 3 : it.kind === "hls" ? 2 : it.kind === "direct" ? 1 : 0);
    return Array.from(map.values()).sort(
      (a, b) =>
        (b.height || 0) - (a.height || 0) ||
        rank(b) - rank(a) ||
        (b.sizeBytes || 0) - (a.sizeBytes || 0)
    );
  }

  function formatBytes(b) {
    if (!b || b <= 0) return "";
    if (b >= 1e9) return `${(b / 1e9).toFixed(2)} GB`;
    if (b >= 1e6) return `${(b / 1e6).toFixed(1)} MB`;
    return `${Math.round(b / 1024)} KB`;
  }

  function ensureVideoOverlay() {
    if (hostEl) return;
    hostEl = document.createElement("div");
    hostEl.style.cssText =
      "position:fixed;z-index:2147483647;top:0;left:0;pointer-events:none;display:none;";
    shadow = hostEl.attachShadow({ mode: "open" });

    shadow.innerHTML = `
      <style>
        .wrap { pointer-events: auto; font-family: system-ui, -apple-system, sans-serif; position: relative; }
        .pill {
          display: flex; align-items: center; gap: 6px;
          background: linear-gradient(135deg, #0078d4, #005a9e);
          color: #fff; border: 1px solid rgba(255,255,255,0.28);
          border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 600;
          cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,0.4);
          user-select: none; white-space: nowrap;
        }
        .pill:hover { filter: brightness(1.12); }
        .badge { background: rgba(0,0,0,0.3); padding: 1px 6px; border-radius: 10px; font-size: 11px; }
        .menu {
          display: none; position: absolute; right: 0; top: 34px; min-width: 280px;
          max-height: 340px; overflow-y: auto; background: #161922; color: #f1f5f9;
          border: 1px solid #334155; border-radius: 8px; padding: 5px;
          box-shadow: 0 12px 32px rgba(0,0,0,0.6);
        }
        .menu.open { display: block; }
        .item {
          display: flex; justify-content: space-between; align-items: center; gap: 10px;
          padding: 7px 10px; border-radius: 5px; font-size: 12px; cursor: pointer;
        }
        .item:hover { background: #2563eb; color: #fff; }
        .meta { display: flex; flex-direction: column; gap: 2px; }
        .main-lbl { font-weight: 600; }
        .sub-lbl { font-size: 10px; opacity: 0.78; }
        .size-tag { font-size: 11px; font-weight: 600; color: #93c5fd; white-space: nowrap; }
        .item:hover .size-tag { color: #fff; }
        .more-btn {
          text-align: center; padding: 6px; margin-top: 4px; font-size: 11px;
          color: #60a5fa; border-top: 1px solid #263042; cursor: pointer;
        }
        .more-btn:hover { text-decoration: underline; }
        .toast {
          display: none; position: absolute; right: 0; bottom: 38px; z-index: 20;
          background: #0f172a; color: #4ade80;
          border: 1px solid #22c55e; border-radius: 6px; padding: 6px 10px; font-size: 11px;
          min-width: 220px; max-width: 320px; box-shadow: 0 4px 12px rgba(0,0,0,0.55);
        }
      </style>
      <div class="wrap">
        <button class="pill" id="dm-btn">
          <span>⬇ Download this video</span>
          <span class="badge" id="dm-count">0</span>
        </button>
        <div class="menu" id="dm-menu"></div>
        <div class="toast" id="dm-toast"></div>
      </div>
    `;

    const btnEl = shadow.getElementById("dm-btn");
    menuEl = shadow.getElementById("dm-menu");
    toastEl = shadow.getElementById("dm-toast");

    btnEl.addEventListener("click", (e) => {
      e.stopPropagation();
      menuOpen = !menuOpen;
      menuEl.classList.toggle("open", menuOpen);
      if (menuOpen && detectedItems.length === 0) {
        chrome.runtime.sendMessage({ type: "DM_FORCE_RESOLVE", url: location.href }).catch(() => {});
      }
    });
    document.addEventListener("click", () => {
      if (menuOpen) {
        menuOpen = false;
        menuEl.classList.remove("open");
      }
    });
    document.documentElement.appendChild(hostEl);
  }

  function showToast(text, isErr = false) {
    ensureVideoOverlay();
    toastEl.textContent = text;
    toastEl.style.color = isErr ? "#f87171" : "#4ade80";
    toastEl.style.borderColor = isErr ? "#ef4444" : "#22c55e";
    toastEl.style.display = "block";
    setTimeout(() => (toastEl.style.display = "none"), 4000);
  }

  function refreshVideoUI() {
    if (!settings.showOverlays) {
      if (hostEl) hostEl.style.display = "none";
      return;
    }
    activeVideo = findPrimaryVideo();
    if (!detectedItems.length && !activeVideo) {
      if (hostEl) hostEl.style.display = "none";
      return;
    }
    ensureVideoOverlay();
    shadow.getElementById("dm-count").textContent = detectedItems.length ? String(detectedItems.length) : "⚡";
    const domHeight = activeVideo?.videoHeight || 0;

    menuEl.innerHTML = "";

    if (!detectedItems.length) {
      const resolveRow = document.createElement("div");
      resolveRow.className = "item";
      resolveRow.innerHTML = `
        <div class="meta">
          <div class="main-lbl">Detect All Qualities</div>
          <div class="sub-lbl">Fetch 1080p / 4K / Audio via Media Extractor</div>
        </div>
        <div class="size-tag">SCAN</div>
      `;
      resolveRow.addEventListener("click", (e) => {
        e.stopPropagation();
        const tag = resolveRow.querySelector(".size-tag");
        const sub = resolveRow.querySelector(".sub-lbl");
        if (tag) tag.textContent = "...";
        if (sub) sub.textContent = "Contacting Media Extractor (127.0.0.1:17890)...";
        showToast("Detecting video qualities...");
        chrome.runtime.sendMessage({ type: "DM_FORCE_RESOLVE", url: location.href }, (res) => {
          if (res?.ok && res.count > 0) {
            showToast(`Found ${res.count} quality option(s)!`);
          } else {
            if (tag) tag.textContent = "RETRY";
            if (sub) sub.textContent = "Extractor unreachable — make sure Download Manager is open";
            showToast(res?.error || "No formats returned — open Download Manager app", true);
          }
        });
      });
      menuEl.appendChild(resolveRow);

      const directRow = document.createElement("div");
      directRow.className = "item";
      directRow.innerHTML = `
        <div class="meta">
          <div class="main-lbl">Download Best Quality Now</div>
          <div class="sub-lbl">Resolve &amp; send highest quality to Download Manager</div>
        </div>
        <div class="size-tag">BEST</div>
      `;
      directRow.addEventListener("click", (e) => {
        e.stopPropagation();
        menuOpen = false;
        menuEl.classList.remove("open");
        showToast("Resolving & sending best quality...");
        chrome.runtime.sendMessage(
          {
            type: "DM_START_DOWNLOAD",
            item: { kind: "page_resolve", resolution: "Best" },
            pageUrl: location.href,
            pageTitle: document.title,
          },
          (res) => {
            if (res?.ok) showToast(res.resp?.message || "Queued in Download Manager!");
            else showToast(`Error: ${res?.error || res?.resp?.message || "Daemon offline"}`, true);
          }
        );
      });
      menuEl.appendChild(directRow);

      positionVideoOverlay();
      return;
    }

    const visible = showAllVariants ? detectedItems : detectedItems.slice(0, 10);

    for (const item of visible) {
      const resText = item.resolution || (domHeight > 0 ? `${domHeight}p` : "Video");
      const codecPart = item.codec ? ` (${item.codec})` : "";
      const audioText = item.audioQuality ? `Audio: ${item.audioQuality}` : item.kind.toUpperCase();
      const sizeText = formatBytes(item.sizeBytes);

      const row = document.createElement("div");
      row.className = "item";
      row.innerHTML = `
        <div class="meta">
          <div class="main-lbl">${resText}${codecPart}</div>
          <div class="sub-lbl">${audioText}</div>
        </div>
        <div class="size-tag">${sizeText || item.ext?.toUpperCase() || "MP4"}</div>
      `;

      row.addEventListener("click", (e) => {
        e.stopPropagation();
        menuOpen = false;
        menuEl.classList.remove("open");
        showToast("Sending to Download Manager...");
        chrome.runtime.sendMessage(
          {
            type: "DM_START_DOWNLOAD",
            item: { ...item, resolution: resText },
            pageUrl: location.href,
            pageTitle: document.title,
          },
          (res) => {
            if (res?.ok) showToast(res.resp?.message || "Queued in Download Manager!");
            else showToast(`Error: ${res?.error || res?.resp?.message || "Daemon offline"}`, true);
          }
        );
      });
      menuEl.appendChild(row);
    }

    if (!showAllVariants && detectedItems.length > 10) {
      const more = document.createElement("div");
      more.className = "more-btn";
      more.textContent = `Show all ${detectedItems.length} variants...`;
      more.addEventListener("click", (e) => {
        e.stopPropagation();
        showAllVariants = true;
        refreshVideoUI();
      });
      menuEl.appendChild(more);
    }

    const scanMore = document.createElement("div");
    scanMore.className = "more-btn";
    scanMore.textContent = "⚡ Scan for higher qualities (1080p / 4K)";
    scanMore.addEventListener("click", (e) => {
      e.stopPropagation();
      scanMore.textContent = "Scanning via Media Extractor...";
      showToast("Scanning page for higher qualities...");
      chrome.runtime.sendMessage({ type: "DM_FORCE_RESOLVE", url: location.href }, (res) => {
        if (res?.ok && res.count > 0) {
          showToast(`Found ${res.count} quality option(s)!`);
        } else {
          scanMore.textContent = "⚡ Scan for higher qualities (retry)";
          showToast(res?.error || "No additional qualities found", true);
        }
      });
    });
    menuEl.appendChild(scanMore);

    positionVideoOverlay();
  }

  function isLikelyBackgroundLoop(v) {
    // Skip silent decorative background banner loops when no streams were sniffed
    const isMutedAutoLoop = v.muted && v.loop && !v.controls;
    const isShort = Number.isFinite(v.duration) && v.duration > 0 && v.duration < 8;
    return isMutedAutoLoop && isShort;
  }

  function findPrimaryVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    let best = null;
    let bestScore = 0;
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (r.width < 180 || r.height < 120) continue;
      if (r.bottom < 0 || r.top > window.innerHeight) continue;
      if (!detectedItems.length && isLikelyBackgroundLoop(v)) continue;
      const score = r.width * r.height * (v.paused ? 1 : 4);
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  function positionVideoOverlay() {
    // Detect SPA route changes (Instagram Reels scroll, Bilibili playlist switch)
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      resetTabMedia();
      return;
    }

    if (!settings.showOverlays) {
      if (hostEl) hostEl.style.display = "none";
      return;
    }
    activeVideo = findPrimaryVideo();
    if (!activeVideo) {
      if (hostEl) hostEl.style.display = "none";
      return;
    }
    if (!hostEl) {
      refreshVideoUI();
      return;
    }
    const r = activeVideo.getBoundingClientRect();
    hostEl.style.top = `${Math.max(8, r.top - 34)}px`;
    hostEl.style.left = `${Math.min(window.innerWidth - 210, Math.max(8, r.right - 200))}px`;
    hostEl.style.display = "block";
  }

  function ensureAssetOverlay() {
    if (assetHost) return;
    assetHost = document.createElement("div");
    assetHost.style.cssText =
      "position:fixed;z-index:2147483646;top:0;left:0;pointer-events:none;display:none;";
    assetShadow = assetHost.attachShadow({ mode: "open" });
    assetShadow.innerHTML = `
      <style>
        button {
          pointer-events: auto; font-family: system-ui, sans-serif;
          background: rgba(15, 23, 42, 0.92); color: #fff;
          border: 1px solid #38bdf8; border-radius: 5px;
          padding: 4px 9px; font-size: 11px; font-weight: 600;
          cursor: pointer; box-shadow: 0 3px 10px rgba(0,0,0,0.45);
        }
        button:hover { background: #0284c7; }
      </style>
      <button id="dm-asset-btn">⬇ Download</button>
    `;
    assetShadow.getElementById("dm-asset-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (!hoveredAsset) return;
      const btn = assetShadow.getElementById("dm-asset-btn");
      btn.textContent = "Queued!";
      chrome.runtime.sendMessage(
        {
          type: "DM_START_DOWNLOAD",
          item: {
            kind: "direct",
            videoUrl: hoveredAsset.url,
            ext: hoveredAsset.ext,
            title: hoveredAsset.name,
            resolution: "",
          },
          pageUrl: location.href,
          pageTitle: document.title,
        },
        (res) => {
          btn.textContent = res?.ok ? "✓ Sent to Download Manager" : "Error";
          setTimeout(() => (assetHost.style.display = "none"), 1500);
        }
      );
    });
    document.documentElement.appendChild(assetHost);
  }

  function matchAssetExtension(url) {
    if (!url || !url.startsWith("http")) return null;
    const clean = url.split(/[?#]/)[0];
    const m = clean.match(/\.([a-z0-9]{2,6})$/i);
    if (m) {
      let ext = m[1].toLowerCase();
      if (ext === "jpeg" && settings.extensions.includes("jpg")) return "jpg";
      if (settings.extensions.includes(ext)) return ext;
    }
    const fm = url.match(/[?&](?:format|fm|ext)=([a-z0-9]{2,5})/i);
    if (fm) {
      let ext = fm[1].toLowerCase();
      if (ext === "jpeg" && settings.extensions.includes("jpg")) return "jpg";
      if (settings.extensions.includes(ext)) return ext;
    }
    return null;
  }

  document.addEventListener(
    "mouseover",
    (e) => {
      if (!settings.showOverlays) return;
      const target = e.target;
      if (!(target instanceof HTMLImageElement) && !(target instanceof HTMLAudioElement)) return;

      const src = target.currentSrc || target.src;
      const ext = matchAssetExtension(src);
      if (!ext) return;

      const r = target.getBoundingClientRect();
      if (target instanceof HTMLImageElement) {
        if (r.width < settings.minImageSize || r.height < settings.minImageSize) return;
      }

      ensureAssetOverlay();
      const rawName = src.split(/[?#]/)[0].split("/").pop()?.replace(/\.[^.]+$/, "") || "image";
      hoveredAsset = { url: src, ext, name: rawName };
      assetShadow.getElementById("dm-asset-btn").textContent = `⬇ Download ${ext.toUpperCase()}`;
      assetHost.style.top = `${Math.max(6, r.top + 6)}px`;
      assetHost.style.left = `${Math.min(window.innerWidth - 135, Math.max(6, r.right - 125))}px`;
      assetHost.style.display = "block";
    },
    true
  );

  document.addEventListener(
    "scroll",
    () => {
      positionVideoOverlay();
      if (assetHost) assetHost.style.display = "none";
    },
    { passive: true }
  );
  window.addEventListener("resize", positionVideoOverlay, { passive: true });
  setInterval(positionVideoOverlay, 500);

  chrome.runtime.sendMessage({ type: "DM_GET_MEDIA" }).catch(() => {});
})();
