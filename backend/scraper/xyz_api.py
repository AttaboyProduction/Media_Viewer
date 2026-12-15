"""Rule34.xyz gallery search and post file descriptors."""

import re
from urllib.parse import unquote, urlsplit

import httpx
from backend.scraper.definitions import ScraperDefinition
from backend.scraper.listing_metadata import remember_post

FILE_FORMATS = (("100", ".mov.mp4"), ("101", ".mov720.mp4"), ("102", ".mov480.mp4"), ("10", ".pic.jpg"))
PAGE_SIZE = 60


def file_candidates(site: dict, post_id: str, payload: dict) -> list[tuple[str, str]]:
    files = payload.get("files")
    if not isinstance(files, dict):
        return []
    path = f"/posts/{int(post_id) // 1000}/{post_id}/{post_id}"
    candidates = []
    for code, suffix in FILE_FORMATS:
        descriptor = files.get(code)
        if not isinstance(descriptor, list) or not descriptor:
            continue
        host = site.get("media_cdn_host" if descriptor[0] else "base_url")
        if host:
            candidates.append((host.rstrip("/") + path + suffix, suffix))
    return candidates


def iter_gallery(site: dict, gallery_url: str, *, should_stop, definition: ScraperDefinition | None = None):
    """Yield API URLs for root, tag search, and playlist galleries."""
    origin = site["base_url"].rstrip("/")
    page_size = definition.page_size if definition else PAGE_SIZE
    search_path = definition.search_path if definition else "/api/v2/post/search"
    gallery = urlsplit(gallery_url)
    if gallery.query or (gallery.hostname or "").removeprefix("www.") != urlsplit(origin).hostname:
        raise ValueError("Unsupported Rule34 gallery URL")
    path = gallery.path.strip("/")
    playlist = re.fullmatch(r"playlists/view/(\d+)", path)
    endpoint = "playlist/" + playlist[1] if playlist else "root"
    payload = {"Skip": 0, "take": page_size, "CountTotal": False, "IncludeLinks": True, "OrderBy": 0}
    if path and not playlist:
        if "/" in path:
            raise ValueError("Unsupported Rule34 gallery path")
        payload["includeTags"] = [tag for tag in unquote(unquote(path)).replace("_", " ").split("|") if tag]
    seen: set[str] = set()
    with httpx.Client(timeout=12) as client:
        while not (should_stop and should_stop()):
            response = client.post(origin + search_path + "/" + endpoint, json=payload)
            response.raise_for_status()
            body = response.json()
            rows = body.get("items") if isinstance(body, dict) else None
            if not isinstance(rows, list) or any(
                not isinstance(row, dict) or not str(row.get("id", "")).isdigit() for row in rows
            ):
                raise ValueError("Invalid Rule34 search response")
            fresh = False
            for row in rows:
                post_id = str(row["id"])
                if post_id not in seen:
                    fresh = True
                    seen.add(post_id)
                    remember_post(site, post_id, row)
                    yield f"{origin}/post/{post_id}"
                    if should_stop and should_stop():
                        return
            if not fresh or len(rows) < page_size:
                return
            payload["Skip"] += page_size
            if body.get("cursor") is not None:
                payload["cursor"] = body["cursor"]
