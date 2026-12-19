from typing import Any, Dict, List, Optional, Tuple
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import yt_dlp

app = FastAPI(title="Download Manager Extractor", version="3.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class ResolveRequest(BaseModel):
    url: str
    proxy: Optional[str] = None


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


def resolve_with_ytdlp(url: str, proxy: Optional[str] = None) -> ResolveResponse:
    ydl_opts: Dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": True,
        "source_address": "0.0.0.0",
    }

    cleaned_proxy = proxy.strip() if proxy else ""
    if cleaned_proxy:
        ydl_opts["proxy"] = cleaned_proxy

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=False)
        if not info:
            raise ValueError("yt-dlp returned no media metadata")

        title = str(info.get("title") or "media")
        duration = float(info.get("duration") or 0)
        raw_formats = info.get("formats") or []

        # 1. Identify best audio tracks for pairing with adaptive video streams
        audios: List[Dict[str, Any]] = []
        for fmt in raw_formats:
            if fmt.get("protocol") not in ("https", "http"):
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
            audios.append(
                {
                    "score": (1 if is_orig else 0, 0 if is_drc else 1, abr),
                    "url": str(fmt_url),
                    "ext": ext,
                    "codec": codec,
                    "label": f"{round(abr)}k {codec}" if abr > 0 else codec,
                    "size": _extract_size(fmt, duration, abr),
                    "headers": _clean_headers(fmt.get("http_headers")),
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

        # 2. Deduplicate video formats and pair adaptive streams with best audio
        best_by_bucket: Dict[Tuple[str, str], Tuple[Tuple[int, ...], FormatItem]] = {}
        codec_rank = {"H.264": 3, "VP9": 2, "AV1": 1}

        for fmt in raw_formats:
            if fmt.get("protocol") not in ("https", "http"):
                continue
            fmt_url = fmt.get("url")
            vcodec = fmt.get("vcodec") or "none"
            acodec = fmt.get("acodec") or "none"
            if not fmt_url or vcodec == "none":
                continue

            height = int(fmt.get("height") or 0)
            if height < 240:
                continue

            fps = round(float(fmt.get("fps") or 30))
            codec = _short_codec(str(vcodec))
            res_label = f"{height}p{fps}" if fps >= 50 else f"{height}p"
            vbr = float(fmt.get("vbr") or fmt.get("tbr") or 0)
            v_size = _extract_size(fmt, duration, vbr)
            fmt_id = str(fmt.get("format_id") or "0")
            headers = _clean_headers(fmt.get("http_headers"))
            is_hdr = "hdr" in str(fmt.get("dynamic_range") or "").lower()

            if acodec != "none":
                bucket = (res_label, "progressive")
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
                    headers=headers,
                )
            else:
                is_webm = (fmt.get("ext") == "webm") or (codec == "VP9")
                container = "mkv" if is_webm else "mp4"
                if container == "mkv" and height <= 1080:
                    continue
                paired = best_webm if is_webm else best_m4a
                bucket = (res_label, container)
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
                    headers=headers,
                )

            prev = best_by_bucket.get(bucket)
            if prev is None or rank > prev[0]:
                best_by_bucket[bucket] = (rank, item)

        items: List[FormatItem] = [pair[1] for pair in best_by_bucket.values()]
        items.sort(key=lambda x: (x.height, x.sizeBytes), reverse=True)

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
                    headers=_clean_headers(info.get("http_headers")),
                )
            )

        return ResolveResponse(title=title, items=items)


@app.get("/health")
def health() -> Dict[str, bool]:
    return {"ok": True}


@app.post("/resolve", response_model=ResolveResponse)
def resolve_endpoint(req: ResolveRequest) -> ResolveResponse:
    try:
        return resolve_with_ytdlp(req.url, req.proxy)
    except yt_dlp.utils.DownloadError as exc:
        raise HTTPException(status_code=400, detail=f"Extraction failed: {exc}") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Internal extractor error: {exc}") from exc


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=17890)