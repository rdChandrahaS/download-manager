from typing import Any, Dict, List, Optional, Tuple
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import shutil
import yt_dlp

app = FastAPI(title="Download Manager Extractor", version="4.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class ResolveRequest(BaseModel):
    url: str
    proxy: Optional[str] = None
    headers: Optional[Dict[str, str]] = None


class PlaylistResolveRequest(BaseModel):
    url: str
    proxy: Optional[str] = None
    headers: Optional[Dict[str, str]] = None


class SelectFormatRequest(BaseModel):
    url: str
    maxHeight: int = 1080  # 0 = best available (unlimited)
    preferredCodec: str = "auto"  # auto | H.264 | VP9 | AV1
    audioPref: str = "best"  # best | AAC | Opus
    audioOnly: bool = False
    proxy: Optional[str] = None
    headers: Optional[Dict[str, str]] = None


class FormatItem(BaseModel):
    id: str
    kind: str
    resolution: str
    audioQuality: str
    codec: str
    height: int
    sizeBytes: int
    videoUrl: str
    audioUrl: Optional[str] = None
    ext: str
    title: str
    headers: Dict[str, str] = {}


class ResolveResponse(BaseModel):
    title: str
    items: List[FormatItem]


class PlaylistEntry(BaseModel):
    id: str
    title: str
    url: str
    duration: Optional[float] = None


class PlaylistResolveResponse(BaseModel):
    title: str
    count: int
    entries: List[PlaylistEntry]


def _short_codec(raw: str) -> str:
    s = (raw or "").lower()
    if s.startswith("av01"):
        return "AV1"
    if s.startswith("vp9") or s.startswith("vp09"):
        return "VP9"
    if s.startswith("avc1") or "h264" in s:
        return "H.264"
    if s.startswith("hev1") or s.startswith("hvc1"):
        return "HEVC"
    if s.startswith("opus"):
        return "Opus"
    if s.startswith("mp4a") or "aac" in s:
        return "AAC"
    return (raw or "Media").split(".")[0].upper()


def _extract_size(fmt: Dict[str, Any], duration: float, kbps: float) -> int:
    if fmt.get("filesize"):
        return int(fmt["filesize"])
    if fmt.get("filesize_approx"):
        return int(fmt["filesize_approx"])
    if duration > 0 and kbps > 0:
        return int((kbps * 1000.0 / 8.0) * duration)
    return 0


def _clean_headers(raw_headers: Any) -> Dict[str, str]:
    if not isinstance(raw_headers, dict):
        return {}
    return {
        str(k): str(v)
        for k, v in raw_headers.items()
        if isinstance(k, str) and v is not None
    }


def _base_ydl_opts(
    proxy: Optional[str] = None,
    headers: Optional[Dict[str, str]] = None,
    noplaylist: bool = True,
) -> Dict[str, Any]:
    opts: Dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": noplaylist,
        "source_address": "0.0.0.0",
        # Ensure YouTube returns full adaptive HD/4K formats instead of falling back to 360p only
        "extractor_args": {
            "youtube": {
                "player_client": ["default", "android_vr", "ios", "tv"],
            }
        },
    }

    # Enable installed JS runtime if available for YouTube n-sig / PO-token solving
    js_runtimes: Dict[str, Dict[str, Any]] = {}
    if shutil.which("deno"):
        js_runtimes["deno"] = {}
    if shutil.which("node"):
        js_runtimes["node"] = {}
    if js_runtimes:
        opts["js_runtimes"] = js_runtimes

    cleaned_proxy = proxy.strip() if proxy else ""
    if cleaned_proxy:
        opts["proxy"] = cleaned_proxy

    cleaned_headers = _clean_headers(headers)
    if cleaned_headers:
        opts["http_headers"] = cleaned_headers

    return opts


def resolve_with_ytdlp(
    url: str,
    proxy: Optional[str] = None,
    headers: Optional[Dict[str, str]] = None,
) -> ResolveResponse:
    ydl_opts = _base_ydl_opts(proxy=proxy, headers=headers, noplaylist=True)

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=False)
        if not info:
            raise ValueError("yt-dlp returned no media metadata")

        # If yt-dlp returned a playlist wrapper for a single item, unwrap first entry
        if info.get("_type") == "playlist" and info.get("entries"):
            entries = [e for e in info["entries"] if e]
            if entries:
                info = entries[0]

        title = str(info.get("title") or "media")
        duration = float(info.get("duration") or 0)
        raw_formats = info.get("formats") or []
        req_headers = _clean_headers(headers)

        # 1. Identify best audio tracks for pairing with adaptive video streams
        audios: List[Dict[str, Any]] = []
        for fmt in raw_formats:
            proto = str(fmt.get("protocol") or "")
            if proto not in ("https", "http"):
                continue
            vcodec = fmt.get("vcodec") or "none"
            acodec = fmt.get("acodec") or "none"
            fmt_url = fmt.get("url")
            if vcodec != "none" or acodec == "none" or not fmt_url:
                continue
            abr = float(fmt.get("abr") or fmt.get("tbr") or 0)
            codec = _short_codec(str(acodec))
            ext = str(fmt.get("ext") or "m4a")
            note = str(fmt.get("format_note") or "").lower()
            fid = str(fmt.get("format_id") or "").lower()
            is_drc = "drc" in fid or "drc" in note
            is_orig = "original" in note or (fmt.get("language_preference") or 0) >= 0
            merged_hdrs = {**req_headers, **_clean_headers(fmt.get("http_headers"))}
            audios.append(
                {
                    "score": (1 if is_orig else 0, 0 if is_drc else 1, abr),
                    "abr": abr,
                    "url": str(fmt_url),
                    "ext": ext,
                    "codec": codec,
                    "label": f"{round(abr)}k {codec}" if abr > 0 else codec,
                    "size": _extract_size(fmt, duration, abr),
                    "headers": merged_hdrs,
                }
            )

        audios.sort(key=lambda a: a["score"], reverse=True)
        best_m4a = next(
            (a for a in audios if a["ext"] == "m4a" or a["codec"] == "AAC"),
            audios[0] if audios else None,
        )
        best_webm = next(
            (a for a in audios if a["ext"] == "webm" or a["codec"] == "Opus"),
            audios[0] if audios else None,
        )

        # 2. Deduplicate video formats by (resolution, codec, container) and pair adaptive streams
        best_by_bucket: Dict[Tuple[str, str, str], Tuple[Tuple[int, ...], FormatItem]] = {}
        codec_rank = {"H.264": 3, "VP9": 2, "AV1": 1}

        for fmt in raw_formats:
            proto = str(fmt.get("protocol") or "")
            is_hls = proto in ("m3u8", "m3u8_native")
            if proto not in ("https", "http") and not is_hls:
                continue
            fmt_url = fmt.get("url")
            vcodec = fmt.get("vcodec") or "none"
            acodec = fmt.get("acodec") or "none"
            if not fmt_url or vcodec == "none":
                continue

            height = int(fmt.get("height") or 0)
            if height < 144 and not is_hls:
                continue

            fps = round(float(fmt.get("fps") or 30))
            codec = _short_codec(str(vcodec))
            res_label = f"{height}p{fps}" if fps >= 50 else (f"{height}p" if height > 0 else "HLS")
            vbr = float(fmt.get("vbr") or fmt.get("tbr") or 0)
            v_size = _extract_size(fmt, duration, vbr)
            fmt_id = str(fmt.get("format_id") or "0")
            merged_hdrs = {**req_headers, **_clean_headers(fmt.get("http_headers"))}
            is_hdr = "hdr" in str(fmt.get("dynamic_range") or "").lower()

            if is_hls:
                bucket = (res_label, codec, "hls")
                rank = (0, int(vbr))
                item = FormatItem(
                    id=f"dm-hls-{fmt_id}",
                    kind="hls",
                    resolution=res_label,
                    audioQuality="HLS Audio",
                    codec=codec,
                    height=height,
                    sizeBytes=v_size,
                    videoUrl=str(fmt_url),
                    audioUrl=None,
                    ext="mp4",
                    title=title,
                    headers=merged_hdrs,
                )
            elif acodec != "none":
                bucket = (res_label, codec, "progressive")
                rank = (2, int(vbr))
                item = FormatItem(
                    id=f"dm-p-{fmt_id}",
                    kind="direct",
                    resolution=res_label,
                    audioQuality=f"Built-in {_short_codec(str(acodec))}",
                    codec=codec,
                    height=height,
                    sizeBytes=v_size,
                    videoUrl=str(fmt_url),
                    audioUrl=None,
                    ext=str(fmt.get("ext") or "mp4"),
                    title=title,
                    headers=merged_hdrs,
                )
            else:
                is_webm = (fmt.get("ext") == "webm") or (codec == "VP9")
                container = "mkv" if is_webm else "mp4"
                paired = best_webm if is_webm else best_m4a
                bucket = (res_label, codec, container)
                rank = (0 if is_hdr else 1, codec_rank.get(codec, 0), int(vbr))
                item = FormatItem(
                    id=f"dm-a-{fmt_id}",
                    kind="muxed" if paired else "direct",
                    resolution=res_label,
                    audioQuality=paired["label"] if paired else "No Audio",
                    codec=codec,
                    height=height,
                    sizeBytes=(v_size + paired["size"]) if (v_size > 0 and paired) else v_size,
                    videoUrl=str(fmt_url),
                    audioUrl=paired["url"] if paired else None,
                    ext=container,
                    title=title,
                    headers=merged_hdrs,
                )

            prev = best_by_bucket.get(bucket)
            if prev is None or rank > prev[0]:
                best_by_bucket[bucket] = (rank, item)

        items: List[FormatItem] = [pair[1] for pair in best_by_bucket.values()]

        # Prefer non-HLS over HLS when same height exists, and always sort highest height FIRST
        has_direct_or_muxed = any(i.kind in ("direct", "muxed") and i.height >= 360 for i in items)
        if has_direct_or_muxed:
            items = [i for i in items if i.kind != "hls"]

        items.sort(
            key=lambda x: (
                x.height,
                1 if x.kind == "muxed" else 0,
                codec_rank.get(x.codec, 0),
                x.sizeBytes,
            ),
            reverse=True,
        )

        # 3. Add top standalone audio-only options
        seen_audio = set()
        for a in (best_m4a, best_webm):
            if a and a["label"] not in seen_audio:
                seen_audio.add(a["label"])
                items.append(
                    FormatItem(
                        id=f"dm-aud-{a['ext']}",
                        kind="audio",
                        resolution="Audio Only",
                        audioQuality=a["label"],
                        codec=a["codec"],
                        height=-1,
                        sizeBytes=a["size"],
                        videoUrl=a["url"],
                        audioUrl=None,
                        ext=a["ext"],
                        title=title,
                        headers=a["headers"],
                    )
                )

        if not items and info.get("url"):
            ext = str(info.get("ext") or "mp4")
            items.append(
                FormatItem(
                    id="default",
                    kind="direct",
                    resolution="best",
                    audioQuality="Built-in Audio",
                    codec="auto",
                    height=int(info.get("height") or 0),
                    sizeBytes=int(info.get("filesize") or info.get("filesize_approx") or 0),
                    videoUrl=str(info["url"]),
                    audioUrl=None,
                    ext=ext,
                    title=title,
                    headers={**req_headers, **_clean_headers(info.get("http_headers"))},
                )
            )

        return ResolveResponse(title=title, items=items)


def resolve_playlist_with_ytdlp(
    url: str,
    proxy: Optional[str] = None,
    headers: Optional[Dict[str, str]] = None,
) -> PlaylistResolveResponse:
    ydl_opts = _base_ydl_opts(proxy=proxy, headers=headers, noplaylist=False)
    ydl_opts["extract_flat"] = "in_playlist"

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=False)
        if not info:
            raise ValueError("Could not extract playlist metadata")

        title = str(info.get("title") or "Playlist")
        raw_entries = info.get("entries") or []
        entries: List[PlaylistEntry] = []

        for idx, entry in enumerate(raw_entries, start=1):
            if not entry:
                continue
            eid = str(entry.get("id") or idx)
            eurl = entry.get("url") or entry.get("webpage_url") or ""
            if eurl and not str(eurl).startswith("http"):
                # Flat YouTube entries often return bare video IDs
                eurl = f"https://www.youtube.com/watch?v={eurl}"
            if not eurl:
                continue
            etitle = str(entry.get("title") or f"Video {idx}")
            dur = entry.get("duration")
            entries.append(
                PlaylistEntry(
                    id=eid,
                    title=etitle,
                    url=str(eurl),
                    duration=float(dur) if dur is not None else None,
                )
            )

        return PlaylistResolveResponse(title=title, count=len(entries), entries=entries)


def pick_best_format(req: SelectFormatRequest) -> FormatItem:
    resolved = resolve_with_ytdlp(req.url, req.proxy, req.headers)
    if not resolved.items:
        raise ValueError("No downloadable formats found for this video")

    if req.audioOnly:
        audio_items = [i for i in resolved.items if i.kind == "audio"]
        if not audio_items:
            return resolved.items[0]
        if req.audioPref.lower() != "best":
            pref = req.audioPref.lower()
            matched = [i for i in audio_items if pref in i.codec.lower() or pref in i.ext.lower()]
            if matched:
                return matched[0]
        return audio_items[0]

    video_items = [i for i in resolved.items if i.kind != "audio"]
    if not video_items:
        return resolved.items[0]

    # Smart ceiling: pick highest height <= maxHeight; if video has nothing <= maxHeight, pick lowest available.
    if req.maxHeight > 0:
        eligible = [i for i in video_items if i.height <= req.maxHeight]
        if eligible:
            target_height = max(i.height for i in eligible)
            candidates = [i for i in eligible if i.height == target_height]
        else:
            target_height = min(i.height for i in video_items)
            candidates = [i for i in video_items if i.height == target_height]
    else:
        target_height = max(i.height for i in video_items)
        candidates = [i for i in video_items if i.height == target_height]

    pref_codec = (req.preferredCodec or "auto").lower()
    pref_audio = (req.audioPref or "best").lower()

    def candidate_score(item: FormatItem) -> Tuple[int, int, int, int]:
        codec_match = 1 if (pref_codec != "auto" and pref_codec in item.codec.lower()) else 0
        audio_match = 1 if (pref_audio != "best" and pref_audio in item.audioQuality.lower()) else 0
        has_audio = 0 if "no audio" in item.audioQuality.lower() else 1
        return (has_audio, codec_match, audio_match, item.sizeBytes)

    candidates.sort(key=candidate_score, reverse=True)
    return candidates[0]


@app.get("/health")
def health() -> Dict[str, bool]:
    return {"ok": True}


@app.post("/resolve", response_model=ResolveResponse)
def resolve_endpoint(req: ResolveRequest) -> ResolveResponse:
    try:
        return resolve_with_ytdlp(req.url, req.proxy, req.headers)
    except yt_dlp.utils.DownloadError as exc:
        raise HTTPException(status_code=400, detail=f"Extraction failed: {exc}") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Internal extractor error: {exc}") from exc


@app.post("/resolve-playlist", response_model=PlaylistResolveResponse)
def resolve_playlist_endpoint(req: PlaylistResolveRequest) -> PlaylistResolveResponse:
    try:
        return resolve_playlist_with_ytdlp(req.url, req.proxy, req.headers)
    except yt_dlp.utils.DownloadError as exc:
        raise HTTPException(status_code=400, detail=f"Playlist extraction failed: {exc}") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Internal extractor error: {exc}") from exc


@app.post("/select-format", response_model=FormatItem)
def select_format_endpoint(req: SelectFormatRequest) -> FormatItem:
    try:
        return pick_best_format(req)
    except yt_dlp.utils.DownloadError as exc:
        raise HTTPException(status_code=400, detail=f"Format selection failed: {exc}") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Internal extractor error: {exc}") from exc


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=17890)