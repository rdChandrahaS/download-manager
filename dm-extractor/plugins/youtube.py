from typing import Any
from urllib.parse import urlparse
import yt_dlp


def can_handle(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return "youtube.com" in host or "youtu.be" in host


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


def _extract_size(fmt: dict[str, Any], duration: float, kbps: float) -> int:
    if fmt.get("filesize"):
        return int(fmt["filesize"])
    if fmt.get("filesize_approx"):
        return int(fmt["filesize_approx"])
    if duration > 0 and kbps > 0:
        return int((kbps * 1000.0 / 8.0) * duration)
    return 0


def _audio_score(fmt: dict[str, Any]) -> tuple[int, int, float]:
    note = (fmt.get("format_note") or "").lower()
    fid = str(fmt.get("format_id") or "").lower()
    is_drc = "drc" in fid or "drc" in note
    is_original = "original" in note or (fmt.get("language_preference") or 0) >= 0
    abr = float(fmt.get("abr") or fmt.get("tbr") or 0)
    return (1 if is_original else 0, 0 if is_drc else 1, abr)


def resolve(url: str) -> dict[str, Any]:
    ydl_opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "skip_download": True,
        "source_address": "0.0.0.0",  # Equivalent to -4 (forces IPv4)
    }

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:  # type: ignore[arg-type]
        data = ydl.extract_info(url, download=False) or {}

    title = str(data.get("title") or "video")
    duration = float(data.get("duration") or 0)
    formats: list[dict[str, Any]] = data.get("formats") or []

    # 1. Pick best M4A (AAC) and best WebM (Opus) original audio tracks
    audios: list[dict[str, Any]] = []
    for f in formats:
        if f.get("protocol") not in ("https", "http"):
            continue
        if f.get("vcodec", "none") != "none" or f.get("acodec", "none") == "none":
            continue
        if not f.get("url"):
            continue
        abr = float(f.get("abr") or f.get("tbr") or 0)
        codec = _short_codec(f.get("acodec", ""))
        ext = f.get("ext") or "m4a"
        audios.append({
            "score": _audio_score(f),
            "url": f["url"],
            "ext": ext,
            "codec": codec,
            "label": f"{round(abr)}k {codec}" if abr > 0 else codec,
            "size": _extract_size(f, duration, abr),
            "headers": f.get("http_headers") or {},
        })

    audios.sort(key=lambda a: a["score"], reverse=True)
    best_m4a = next((a for a in audios if a["ext"] == "m4a" or a["codec"] == "AAC"), audios[0] if audios else None)
    best_webm = next((a for a in audios if a["ext"] == "webm" or a["codec"] == "Opus"), audios[0] if audios else None)

    # 2. Deduplicate video tracks: 1 clean best option per (resolution, container)
    best_by_bucket: dict[tuple[str, str], tuple[tuple[int, ...], dict[str, Any]]] = {}
    codec_rank = {"H.264": 3, "VP9": 2, "AV1": 1}

    for f in formats:
        if f.get("protocol") not in ("https", "http"):
            continue
        vcodec = f.get("vcodec", "none")
        acodec = f.get("acodec", "none")
        if vcodec == "none" or not f.get("url"):
            continue
        height = int(f.get("height") or 0)
        if height < 240:
            continue

        fps = round(float(f.get("fps") or 30))
        codec = _short_codec(vcodec)
        res_label = f"{height}p{fps}" if fps >= 50 else f"{height}p"
        vbr = float(f.get("vbr") or f.get("tbr") or 0)
        v_size = _extract_size(f, duration, vbr)
        fid = str(f.get("format_id") or "0")
        is_hdr = "hdr" in (f.get("dynamic_range") or "").lower()

        if acodec != "none":
            bucket = (res_label, "progressive")
            rank = (2, int(vbr))
            item = {
                "id": f"yt-p-{fid}",
                "kind": "direct",
                "resolution": res_label,
                "audioQuality": f"Built-in {_short_codec(acodec)}",
                "codec": codec,
                "height": height,
                "sizeBytes": v_size,
                "videoUrl": f["url"],
                "audioUrl": None,
                "ext": f.get("ext") or "mp4",
                "title": title,
                "headers": f.get("http_headers") or {},
            }
        else:
            is_webm = (f.get("ext") == "webm") or (codec == "VP9")
            container = "mkv" if is_webm else "mp4"
            if container == "mkv" and height <= 1080:
                continue
            paired = best_webm if is_webm else best_m4a
            bucket = (res_label, container)
            rank = (0 if is_hdr else 1, codec_rank.get(codec, 0), int(vbr))
            item = {
                "id": f"yt-a-{fid}",
                "kind": "muxed" if paired else "direct",
                "resolution": res_label,
                "audioQuality": paired["label"] if paired else "No Audio",
                "codec": codec,
                "height": height,
                "sizeBytes": (v_size + paired["size"]) if (v_size > 0 and paired) else v_size,
                "videoUrl": f["url"],
                "audioUrl": paired["url"] if paired else None,
                "ext": container,
                "title": title,
                "headers": f.get("http_headers") or {},
            }

        prev = best_by_bucket.get(bucket)
        if prev is None or rank > prev[0]:
            best_by_bucket[bucket] = (rank, item)

    items = [pair[1] for pair in best_by_bucket.values()]
    items.sort(key=lambda x: (x["height"], x["sizeBytes"]), reverse=True)

    # 3. Top standalone Audio Only tracks
    seen_audio: set[str] = set()
    for a in (best_m4a, best_webm):
        if a and a["label"] not in seen_audio:
            seen_audio.add(a["label"])
            items.append({
                "id": f"yt-aud-{a['ext']}",
                "kind": "audio",
                "resolution": "Audio Only",
                "audioQuality": a["label"],
                "codec": a["codec"],
                "height": -1,
                "sizeBytes": a["size"],
                "videoUrl": a["url"],
                "audioUrl": None,
                "ext": a["ext"],
                "title": title,
                "headers": a["headers"],
            })

    return {"title": title, "items": items}