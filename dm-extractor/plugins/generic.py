from plugins import youtube


def can_handle(url: str) -> bool:
    return url.startswith("http://") or url.startswith("https://")


def resolve(url: str) -> dict:
    # Reuses yt-dlp's 1000+ site extractors with identical clean deduplication
    return youtube.resolve(url)
