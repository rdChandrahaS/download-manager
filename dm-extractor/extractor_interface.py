from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional, Tuple, cast
import shutil
from pydantic import BaseModel
import yt_dlp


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


class MediaExtractor(ABC):
    """Abstract interface for media & playlist resolution providers."""

    @abstractmethod
    def resolve_media(self, req: ResolveRequest) -> ResolveResponse:
        raise NotImplementedError

    @abstractmethod
    def resolve_playlist(self, req: PlaylistResolveRequest) -> PlaylistResolveResponse:
        raise NotImplementedError

    @abstractmethod
    def select_format(self, req: SelectFormatRequest) -> FormatItem:
        raise NotImplementedError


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


def _resolve_entry_url(entry: Dict[str, Any]) -> str:
    """Resolve a flat playlist entry's URL generically across extractors."""
    candidate = str(entry.get("webpage_url") or entry.get("url") or "").strip()
    if candidate.startswith(("http://", "https://")):
        return candidate
    if candidate:
        ie_key = str(entry.get("ie_key") or "").lower()
        if "youtube" in ie_key:
            return f"https://www.youtube.com/watch?v={candidate}"
    return candidate


class YtDlpExtractor(MediaExtractor):
    """Generic yt-dlp implementation of MediaExtractor supporting 1,000+ sites."""

    def _base_ydl_opts(
        self,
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
            "extractor_args": {
                "youtube": {
                    "player_client": ["default", "android_vr", "ios", "tv"],
                }
            },
        }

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

    def resolve_media(self, req: ResolveRequest) -> ResolveResponse:
        ydl_opts = self._base_ydl_opts(proxy=req.proxy, headers=req.headers, noplaylist=True)

        with yt_dlp.YoutubeDL(cast(Any, ydl_opts)) as ydl:
            raw_info = ydl.extract_info(req.url, download=False)
            if not raw_info:
                raise ValueError("Could not extract media metadata")
            info: Dict[str, Any] = cast(Dict[str, Any], raw_info)

            raw_entries = info.get("entries")
            if info.get("_type") == "playlist" and raw_entries:
                first = next((e for e in raw_entries if e), None)
                if isinstance(first, dict):
                    info = first

            title = str(info.get("title") or "video")
            duration = float(info.get("duration") or 0)
            formats = info.get("formats") or []
            req_headers = _clean_headers(req.headers)

            audios: List[Dict[str, Any]] = []
            videos: List[Dict[str, Any]] = []
            progressive: List[Dict[str, Any]] = []
            hls_items: List[Dict[str, Any]] = []

            for f in formats:
                furl = f.get("url")
                if not furl:
                    continue
                vcodec = f.get("vcodec") or "none"
                acodec = f.get("acodec") or "none"
                proto = (f.get("protocol") or "").lower()
                ext = f.get("ext") or "mp4"
                height = int(f.get("height") or 0)
                tbr = float(f.get("tbr") or 0)
                abr = float(f.get("abr") or tbr or 0)
                vbr = float(f.get("vbr") or tbr or 0)
                fmt_headers = {**req_headers, **_clean_headers(f.get("http_headers"))}

                if "m3u8" in proto or "dash" in proto or str(furl).lower().endswith((".m3u8", ".mpd")):
                    if vcodec != "none" or height > 0:
                        hls_items.append(
                            {
                                "id": f"hls-{f.get('format_id', height)}",
                                "url": furl,
                                "height": height or 720,
                                "fps": int(f.get("fps") or 0),
                                "codec": _short_codec(vcodec) if vcodec != "none" else "HLS",
                                "ext": "mp4",
                                "size": _extract_size(f, duration, tbr),
                                "headers": fmt_headers,
                            }
                        )
                    continue

                if vcodec == "none" and acodec != "none":
                    audios.append(
                        {
                            "id": f.get("format_id", "aud"),
                            "url": furl,
                            "abr": abr,
                            "codec": _short_codec(acodec),
                            "ext": ext,
                            "size": _extract_size(f, duration, abr),
                            "headers": fmt_headers,
                        }
                    )
                elif vcodec != "none" and acodec == "none":
                    videos.append(
                        {
                            "id": f.get("format_id", "vid"),
                            "url": furl,
                            "height": height,
                            "fps": int(f.get("fps") or 0),
                            "vbr": vbr,
                            "codec": _short_codec(vcodec),
                            "ext": ext,
                            "size": _extract_size(f, duration, vbr),
                            "headers": fmt_headers,
                        }
                    )
                elif vcodec != "none" and acodec != "none":
                    progressive.append(
                        {
                            "id": f.get("format_id", "prog"),
                            "url": furl,
                            "height": height,
                            "fps": int(f.get("fps") or 0),
                            "tbr": tbr,
                            "codec": _short_codec(vcodec),
                            "acodec": _short_codec(acodec),
                            "abr": abr,
                            "ext": ext,
                            "size": _extract_size(f, duration, tbr),
                            "headers": fmt_headers,
                        }
                    )

            audios.sort(key=lambda a: a["abr"], reverse=True)
            best_m4a = next((a for a in audios if a["ext"] in ("m4a", "mp4")), None)
            best_webm_aud = next((a for a in audios if a["ext"] == "webm"), None)
            best_audio = best_m4a or (audios[0] if audios else None)

            items: List[FormatItem] = []
            seen_keys = set()

            videos.sort(key=lambda v: (v["height"], v["fps"], v["vbr"]), reverse=True)
            for v in videos:
                if v["height"] <= 0:
                    continue
                is_webm = v["ext"] == "webm"
                paired = (best_webm_aud or best_audio) if is_webm else best_audio
                res_label = f"{v['height']}p{v['fps']}" if v["fps"] > 30 else f"{v['height']}p"
                key = (res_label, v["codec"])
                if key in seen_keys:
                    continue
                seen_keys.add(key)

                a_label = (
                    f"{int(round(paired['abr']))}k {paired['codec']}".strip()
                    if paired and paired["abr"] > 0
                    else (paired["codec"] if paired else "No Audio")
                )
                total_size = v["size"] + (paired["size"] if paired else 0) if v["size"] > 0 else 0

                items.append(
                    FormatItem(
                        id=f"mux-{v['id']}",
                        kind="muxed" if paired else "direct",
                        resolution=res_label,
                        audioQuality=a_label,
                        codec=v["codec"],
                        height=v["height"],
                        sizeBytes=total_size,
                        videoUrl=v["url"],
                        audioUrl=paired["url"] if paired else None,
                        ext="mkv" if is_webm else "mp4",
                        title=title,
                        headers=v["headers"],
                    )
                )

            progressive.sort(key=lambda p: (p["height"], p["tbr"]), reverse=True)
            for p in progressive:
                res_label = f"{p['height']}p" if p["height"] > 0 else "Standard"
                key = (res_label, p["codec"], "prog")
                if key in seen_keys:
                    continue
                seen_keys.add(key)
                a_label = (
                    f"{int(round(p['abr']))}k {p['acodec']}" if p["abr"] > 0 else "Built-in Audio"
                )
                items.append(
                    FormatItem(
                        id=f"prog-{p['id']}",
                        kind="direct",
                        resolution=res_label,
                        audioQuality=a_label,
                        codec=p["codec"],
                        height=p["height"],
                        sizeBytes=p["size"],
                        videoUrl=p["url"],
                        audioUrl=None,
                        ext=p["ext"],
                        title=title,
                        headers=p["headers"],
                    )
                )

            hls_items.sort(key=lambda h: (h["height"], h["fps"]), reverse=True)
            for h in hls_items:
                res_label = f"{h['height']}p (HLS)" if h["height"] > 0 else "HLS Stream"
                key = (res_label, h["codec"])
                if key in seen_keys:
                    continue
                seen_keys.add(key)
                items.append(
                    FormatItem(
                        id=h["id"],
                        kind="hls",
                        resolution=res_label,
                        audioQuality="HLS Audio",
                        codec=h["codec"],
                        height=h["height"],
                        sizeBytes=h["size"],
                        videoUrl=h["url"],
                        audioUrl=None,
                        ext="mp4",
                        title=title,
                        headers=h["headers"],
                    )
                )

            for a in audios[:2]:
                a_label = f"{int(round(a['abr']))}k {a['codec']}" if a["abr"] > 0 else a["codec"]
                items.append(
                    FormatItem(
                        id=f"aud-{a['id']}",
                        kind="audio",
                        resolution="Audio Only",
                        audioQuality=a_label,
                        codec=a["codec"],
                        height=-1,
                        sizeBytes=a["size"],
                        videoUrl=a["url"],
                        audioUrl=None,
                        ext="m4a" if a["ext"] in ("m4a", "mp4") else a["ext"],
                        title=title,
                        headers=a["headers"],
                    )
                )

            if not items and info.get("url"):
                items.append(
                    FormatItem(
                        id="direct-0",
                        kind="direct",
                        resolution=f"{info.get('height')}p" if info.get("height") else "Original",
                        audioQuality="Built-in Audio",
                        codec=_short_codec(str(info.get("vcodec") or "MP4")),
                        height=int(info.get("height") or 0),
                        sizeBytes=int(info.get("filesize") or info.get("filesize_approx") or 0),
                        videoUrl=str(info["url"]),
                        audioUrl=None,
                        ext=str(info.get("ext") or "mp4"),
                        title=title,
                        headers={**req_headers, **_clean_headers(info.get("http_headers"))},
                    )
                )

            return ResolveResponse(title=title, items=items)

    def resolve_playlist(self, req: PlaylistResolveRequest) -> PlaylistResolveResponse:
        ydl_opts = self._base_ydl_opts(proxy=req.proxy, headers=req.headers, noplaylist=False)
        ydl_opts["extract_flat"] = "in_playlist"

        with yt_dlp.YoutubeDL(cast(Any, ydl_opts)) as ydl:
            raw_info = ydl.extract_info(req.url, download=False)
            if not raw_info:
                raise ValueError("Could not extract playlist metadata")
            info: Dict[str, Any] = cast(Dict[str, Any], raw_info)

            title = str(info.get("title") or "Playlist")
            raw_entries = info.get("entries") or []
            if not raw_entries and info.get("webpage_url"):
                # Single media item wrapped gracefully as a 1-item playlist
                raw_entries = [info]

            entries: List[PlaylistEntry] = []
            for idx, entry in enumerate(raw_entries, start=1):
                if not entry:
                    continue
                eid = str(entry.get("id") or idx)
                eurl = _resolve_entry_url(entry)
                if not eurl:
                    continue
                etitle = str(entry.get("title") or f"Item {idx}")
                dur = entry.get("duration")
                entries.append(
                    PlaylistEntry(
                        id=eid,
                        title=etitle,
                        url=eurl,
                        duration=float(dur) if dur is not None else None,
                    )
                )

            return PlaylistResolveResponse(title=title, count=len(entries), entries=entries)

    def select_format(self, req: SelectFormatRequest) -> FormatItem:
        resolved = self.resolve_media(
            ResolveRequest(url=req.url, proxy=req.proxy, headers=req.headers)
        )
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
