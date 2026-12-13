from typing import Any, Dict, List, Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import yt_dlp

app = FastAPI(title="dm-extractor", version="0.3.0")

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


def resolve_with_ytdlp(url: str, proxy: Optional[str] = None) -> ResolveResponse:
    ydl_opts: Dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": True,
    }

    cleaned_proxy = proxy.strip() if proxy else ""
    if cleaned_proxy:
        ydl_opts["proxy"] = cleaned_proxy

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=False)
        if not info:
            raise ValueError("yt-dlp returned no media metadata")

        title = str(info.get("title") or "media")
        raw_formats = info.get("formats") or []
        items: List[FormatItem] = []

        for fmt in raw_formats:
            fmt_url = fmt.get("url")
            if not fmt_url:
                continue

            vcodec = fmt.get("vcodec") or "none"
            acodec = fmt.get("acodec") or "none"
            ext = str(fmt.get("ext") or "mp4")
            height = int(fmt.get("height") or 0)
            size_bytes = int(fmt.get("filesize") or fmt.get("filesize_approx") or 0)
            fmt_id = str(fmt.get("format_id") or ext)

            if vcodec != "none" and acodec != "none":
                kind = "muxed"
                resolution = f"{height}p" if height > 0 else str(fmt.get("resolution") or "best")
                codec = f"{vcodec} + {acodec}"
            elif vcodec != "none":
                kind = "video"
                resolution = f"{height}p" if height > 0 else str(fmt.get("resolution") or "video")
                codec = str(vcodec)
            elif acodec != "none":
                kind = "audio"
                resolution = "audio"
                codec = str(acodec)
            else:
                continue

            abr = fmt.get("abr")
            audio_quality = f"{int(abr)}kbps" if abr else ("none" if acodec == "none" else "audio")
            req_headers = fmt.get("http_headers") or {}
            clean_headers = {
                str(k): str(v) for k, v in req_headers.items() if isinstance(k, str) and v is not None
            }

            items.append(
                FormatItem(
                    id=fmt_id,
                    kind=kind,
                    resolution=resolution,
                    audioQuality=audio_quality,
                    codec=codec,
                    height=height,
                    sizeBytes=size_bytes,
                    videoUrl=str(fmt_url),
                    audioUrl=None,
                    ext=ext,
                    title=title,
                    headers=clean_headers,
                )
            )

        if not items and info.get("url"):
            ext = str(info.get("ext") or "mp4")
            items.append(
                FormatItem(
                    id="default",
                    kind="muxed",
                    resolution="best",
                    audioQuality="auto",
                    codec="auto",
                    height=int(info.get("height") or 0),
                    sizeBytes=int(info.get("filesize") or info.get("filesize_approx") or 0),
                    videoUrl=str(info["url"]),
                    audioUrl=None,
                    ext=ext,
                    title=title,
                    headers={},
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