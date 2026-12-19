from functools import lru_cache
from typing import Dict
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
import yt_dlp

from extractor_interface import (
    FormatItem,
    MediaExtractor,
    PlaylistResolveRequest,
    PlaylistResolveResponse,
    ResolveRequest,
    ResolveResponse,
    SelectFormatRequest,
    YtDlpExtractor,
)

app = FastAPI(title="Download Manager Extractor", version="4.0.1")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@lru_cache(maxsize=1)
def get_extractor() -> MediaExtractor:
    """Dependency provider returning the active MediaExtractor implementation."""
    return YtDlpExtractor()


@app.get("/health")
def health() -> Dict[str, bool]:
    return {"ok": True}


@app.post("/resolve", response_model=ResolveResponse)
def resolve_endpoint(
    req: ResolveRequest,
    extractor: MediaExtractor = Depends(get_extractor),
) -> ResolveResponse:
    try:
        return extractor.resolve_media(req)
    except yt_dlp.utils.DownloadError as exc:
        raise HTTPException(status_code=400, detail=f"Extraction failed: {exc}") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Internal extractor error: {exc}") from exc


@app.post("/resolve-playlist", response_model=PlaylistResolveResponse)
def resolve_playlist_endpoint(
    req: PlaylistResolveRequest,
    extractor: MediaExtractor = Depends(get_extractor),
) -> PlaylistResolveResponse:
    try:
        return extractor.resolve_playlist(req)
    except yt_dlp.utils.DownloadError as exc:
        raise HTTPException(status_code=400, detail=f"Playlist extraction failed: {exc}") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Internal extractor error: {exc}") from exc


@app.post("/select-format", response_model=FormatItem)
def select_format_endpoint(
    req: SelectFormatRequest,
    extractor: MediaExtractor = Depends(get_extractor),
) -> FormatItem:
    try:
        return extractor.select_format(req)
    except yt_dlp.utils.DownloadError as exc:
        raise HTTPException(status_code=400, detail=f"Format selection failed: {exc}") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Internal extractor error: {exc}") from exc


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=17890, log_level="warning")