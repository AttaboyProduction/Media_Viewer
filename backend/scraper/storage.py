import hashlib
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

from sqlalchemy.orm import Session

from backend.app.config import settings
from backend.app.db.models import MediaItem, MediaSourceUrl, MediaTag, Tag, TagGroup
from backend.app.services.hash_service import find_earlier_phash_match, perceptual_hash, sha256_file
from backend.app.services.tag_service import adjust_usage_count
from backend.scraper.post import PostData, PostTag, normalize_tag_name


@dataclass
class StoredFile:
    path: Path
    content_hash: str
    phash: str | None
    file_size: int


@dataclass
class UpsertResult:
    media: MediaItem | None
    skipped_reason: str | None = None
    media_id: int | None = None
    # download | updated_file | updated_info | unchanged
    settle_as: str = "download"
    # When settle_as is unchanged: already_have | identical | duplicate_hash
    match_kind: str = ""


def get_or_create_tag_group(db: Session, key: str) -> TagGroup:
    """Resolve a group by key; create with sort_order + palette color if missing.

    Does not fall back to unknown for unknown keys — that would lose artist/AI/etc.
    """
    from sqlalchemy import func

    from backend.app.services.tag_group_colors import consume_tag_group_color_slot
    from backend.app.services.tag_service import KNOWN_TAG_GROUP_SORT_ORDER
    from backend.scraper.post import normalize_tag_group_key

    normalized = normalize_tag_group_key(key)
    group = db.query(TagGroup).filter(TagGroup.key == normalized).first()
    if group:
        return group

    # Migrate legacy creator → artist in place (preserve user's sort_order).
    if normalized == "artist":
        legacy = db.query(TagGroup).filter(TagGroup.key == "creator").first()
        if legacy:
            legacy.key = "artist"
            if legacy.label.lower() in {"creator", "artist"}:
                legacy.label = "Artist"
            db.flush()
            return legacy

    sort_order = KNOWN_TAG_GROUP_SORT_ORDER.get(normalized)
    if sort_order is None:
        max_order = (
            db.query(func.max(TagGroup.sort_order))
            .filter(TagGroup.sort_order < 999)
            .scalar()
        )
        sort_order = int(max_order or -1) + 1

    color = consume_tag_group_color_slot()
    label = normalized.replace("_", " ").title()
    group = TagGroup(
        key=normalized,
        label=label,
        default_color=color,
        sort_order=sort_order,
        is_default=False,
    )
    db.add(group)
    db.flush()
    return group


def get_or_create_tag(db: Session, name: str, group_key: str) -> Tag:
    from backend.app.services.tag_service import (
        _strip_unknown_when_grouped,
        ensure_tag_group_link,
        next_tag_sort_order,
        sync_tag_group_links_from_primary,
    )

    normalized = normalize_tag_name(name)
    group = get_or_create_tag_group(db, group_key)

    tag = db.query(Tag).filter(Tag.name == normalized, Tag.is_deleted.is_(False)).first()
    if tag:
        current_key = None
        if tag.group is not None:
            current_key = tag.group.key
        elif tag.group_id is not None:
            existing_group = db.query(TagGroup).filter(TagGroup.id == tag.group_id).first()
            current_key = existing_group.key if existing_group else None

        # Never change an existing non-unknown group (including to another known group).
        # Only upgrade unset/Unknown when the site provides a real group.
        if group.key == "unknown" and current_key and current_key != "unknown":
            sync_tag_group_links_from_primary(db, tag)
            return tag

        if tag.group_id != group.id and (
            current_key is None or (current_key == "unknown" and group.key != "unknown")
        ):
            tag.group_id = group.id
            db.flush()
            ensure_tag_group_link(db, tag.id, group.id)
            _strip_unknown_when_grouped(db, tag)
        else:
            sync_tag_group_links_from_primary(db, tag)
        return tag

    deleted = db.query(Tag).filter(Tag.name == normalized, Tag.is_deleted.is_(True)).first()
    if deleted:
        deleted.is_deleted = False
        deleted_key = deleted.group.key if deleted.group else None
        # Same rules as active tags: keep a known group; only fill unset or upgrade Unknown.
        if group.key == "unknown" and deleted_key and deleted_key != "unknown":
            sync_tag_group_links_from_primary(db, deleted)
            db.flush()
            return deleted
        if deleted.group_id != group.id and (
            deleted_key is None or (deleted_key == "unknown" and group.key != "unknown")
        ):
            deleted.group_id = group.id
        ensure_tag_group_link(db, deleted.id, deleted.group_id or group.id)
        _strip_unknown_when_grouped(db, deleted)
        db.flush()
        return deleted

    tag = Tag(name=normalized, group_id=group.id, sort_order=next_tag_sort_order(db, group.id))
    db.add(tag)
    db.flush()
    ensure_tag_group_link(db, tag.id, group.id)
    return tag


MEDIA_FETCH_ATTEMPTS = 6


def _get_curl_cffi(url: str) -> bytes:
    # BunnyCDN often blocks plain httpx; curl_cffi matches browser TLS.
    from curl_cffi import requests as crequests

    response = crequests.get(url, impersonate="chrome", timeout=120)
    response.raise_for_status()
    return response.content


def _get_httpx(url: str) -> bytes:
    import httpx

    response = httpx.get(url, timeout=120, follow_redirects=True)
    response.raise_for_status()
    return response.content


def _is_http_status_error(exc: Exception) -> bool:
    status = getattr(getattr(exc, "response", None), "status_code", None)
    return isinstance(status, int) and 400 <= status < 500


def fetch_media_bytes(url: str, *, sleep=time.sleep) -> bytes:
    """Download media, retrying transient TLS/connection failures (VPNs drop handshakes)."""
    last_exc: Exception | None = None
    for attempt in range(MEDIA_FETCH_ATTEMPTS):
        try:
            return _get_curl_cffi(url)
        except Exception as exc:  # noqa: BLE001
            if _is_http_status_error(exc):
                raise
            last_exc = exc
            if attempt < MEDIA_FETCH_ATTEMPTS - 1:
                sleep(min(1.0 + attempt, 3.0))
    try:
        return _get_httpx(url)
    except Exception:  # noqa: BLE001
        assert last_exc is not None
        raise last_exc


# Original file first, then encodes from 8K down. Some posts 404 on .mov.mp4
# and only publish a smaller name such as .mov720.mp4.
_VIDEO_SUFFIXES = (
    ".mov.mp4",
    ".mov4320.mp4",
    ".mov2160.mp4",
    ".mov1440.mp4",
    ".mov1080.mp4",
    ".mov720.mp4",
    ".mov480.mp4",
    ".mov360.mp4",
    ".mov240.mp4",
    ".mp4",
    ".webm",
)


def video_suffix_rank(filename: str) -> int:
    """Lower is better. Unknown names sort after every known suffix."""
    name = filename.replace("\\", "/").rsplit("/", 1)[-1].split("?", 1)[0]
    for index, suffix in enumerate(_VIDEO_SUFFIXES):
        if name.endswith(suffix):
            return index
    return len(_VIDEO_SUFFIXES)


def video_can_improve(filename: str) -> bool:
    """True when the saved name is a known encode smaller than the original."""
    return 0 < video_suffix_rank(filename) < len(_VIDEO_SUFFIXES)


def video_download_urls(media_url: str) -> list[str]:
    """Same CDN stem, each known video suffix, best quality first.

    The ladder is the xyz ``.mov*.mp4`` names. Any other video URL is fetched as given.
    """
    query = ""
    path = media_url
    if "?" in media_url:
        path, query = media_url.split("?", 1)
        query = "?" + query
    if ".mov" not in path.rsplit("/", 1)[-1]:
        return [media_url]
    stem = path
    for suffix in _VIDEO_SUFFIXES:
        if stem.endswith(suffix):
            stem = stem[: -len(suffix)]
            break
    return [stem + suffix + query for suffix in _VIDEO_SUFFIXES]


def _missing_media(exc: Exception) -> bool:
    if _is_http_status_error(exc):
        status = getattr(getattr(exc, "response", None), "status_code", None)
        return status == 404
    text = str(exc).lower()
    return "404" in text or "not found" in text


def download_media(post: PostData) -> StoredFile:
    media_dir = settings.media_dir / post.media_type
    media_dir.mkdir(parents=True, exist_ok=True)
    urls = post.media_candidates or (
        video_download_urls(post.media_url) if post.media_type == "video" else [post.media_url]
    )
    content: bytes | None = None
    chosen = urls[0]
    last_exc: Exception | None = None
    for url in urls:
        try:
            content = fetch_media_bytes(url)
            from backend.scraper.gelbooru import (
                NeedsBrowser,
                fetch_bytes_after_checkbox,
                is_gelbooru_site,
                is_html_challenge,
            )

            if is_gelbooru_site() and is_html_challenge(content):
                from backend.scraper.pipeline import _browser_allowed

                if not _browser_allowed():
                    raise NeedsBrowser()
                content = fetch_bytes_after_checkbox(url)
            chosen = url
            break
        except Exception as exc:  # noqa: BLE001 — try the next video quality
            last_exc = exc
            if post.media_type == "video" and _missing_media(exc):
                continue
            raise
    if content is None:
        assert last_exc is not None
        raise last_exc
    post.media_url = chosen
    for suffix in _VIDEO_SUFFIXES:
        if chosen.split("?", 1)[0].endswith(suffix):
            post.extension = suffix
            break
    filename = f"{post.post_id}{post.extension}"
    dest = media_dir / filename

    if not dest.exists():
        tmp = dest.with_name(dest.name + ".part")
        tmp.write_bytes(content)
        tmp.replace(dest)

    content_hash = sha256_file(dest)
    return StoredFile(
        path=dest,
        content_hash=content_hash,
        phash=perceptual_hash(dest, post.media_type),
        file_size=dest.stat().st_size,
    )


def _relative_path(path: Path) -> str:
    return path.relative_to(settings.media_dir.parent).as_posix()


def apply_scraped_tags(db: Session, media: MediaItem, tags: list[PostTag]) -> bool:
    """Upsert scraped tags; keep manual links; drop non-manual tags absent from scrape."""
    changed = False
    existing_links = {
        link.tag_id: link
        for link in db.query(MediaTag).filter(MediaTag.media_id == media.id).all()
    }
    scraped_tag_ids: set[int] = set()

    for post_tag in tags:
        tag = get_or_create_tag(db, post_tag.name, post_tag.group_key)
        scraped_tag_ids.add(tag.id)
        if tag.id in existing_links:
            continue
        changed = True
        db.add(MediaTag(media_id=media.id, tag_id=tag.id, is_manual=False))
        adjust_usage_count(db, tag.id, 1)

    for tag_id, link in existing_links.items():
        if not link.is_manual and tag_id not in scraped_tag_ids:
            changed = True
            adjust_usage_count(db, tag_id, -1)
            db.delete(link)
    return changed


def _merge_scraped_tags(db: Session, media: MediaItem, post: PostData) -> bool:
    return apply_scraped_tags(db, media, post.tags)


def _add_source_url(db: Session, media: MediaItem, url: str | None) -> bool:
    text = (url or "").strip()
    if not text or text == media.source_url:
        return False
    exists = (
        db.query(MediaSourceUrl.id)
        .filter(MediaSourceUrl.media_id == media.id, MediaSourceUrl.url == text)
        .first()
    )
    if exists:
        return False
    db.add(MediaSourceUrl(media_id=media.id, url=text))
    return True


def _merge_post_metadata(db: Session, media: MediaItem, post: PostData) -> bool:
    changed = _add_source_url(db, media, post.post_url)
    return _merge_scraped_tags(db, media, post) or changed


def _library_touch_result(
    db: Session,
    media: MediaItem,
    post: PostData,
    stored: StoredFile,
    *,
    match_kind: str,
) -> UpsertResult:
    """Apply scrape metadata and classify whether anything on the row changed."""
    from backend.app.services.media_service import absolute_path_for_media

    changed = _merge_post_metadata(db, media, post)
    kept = absolute_path_for_media(media)
    if stored.path.exists() and stored.path.resolve() != kept.resolve():
        stored.path.unlink(missing_ok=True)
    if changed:
        return UpsertResult(
            media=media,
            settle_as="updated_info",
            match_kind=match_kind,
        )
    return UpsertResult(media=media, settle_as="unchanged", match_kind=match_kind)


def new_download_beats_library(row: MediaItem, stored: StoredFile, *, new_media_type: str) -> bool:
    """True when the new bytes should replace the saved library row."""
    if (new_media_type or "") == "video" and row.media_type == "video":
        new_rank = video_suffix_rank(stored.path.name)
        old_rank = video_suffix_rank(Path(row.local_path or "").name)
        if new_rank != old_rank:
            return new_rank > old_rank
    return int(stored.file_size or 0) > int(row.file_size or 0)


def replace_library_file_if_larger(
    db: Session,
    kept: MediaItem,
    post: PostData,
    stored: StoredFile,
) -> bool:
    """Swap the on-disk library file when the new download is heavier. Returns True if replaced."""
    from backend.app.services.media_service import absolute_path_for_media

    if not new_download_beats_library(kept, stored, new_media_type=post.media_type):
        kept_path = absolute_path_for_media(kept)
        if stored.path.exists() and stored.path.resolve() != kept_path.resolve():
            stored.path.unlink(missing_ok=True)
        return False

    old_path = absolute_path_for_media(kept)
    relative_path = _relative_path(stored.path)
    kept.local_path = relative_path
    kept.content_hash = stored.content_hash
    kept.phash = stored.phash
    kept.file_size = stored.file_size
    if post.posted_at is not None:
        kept.source_posted_at = post.posted_at
    kept.media_type = post.media_type
    _merge_scraped_tags(db, kept, post)
    _add_source_url(db, kept, post.post_url)
    if old_path.exists() and old_path.resolve() != stored.path.resolve():
        old_path.unlink(missing_ok=True)
    db.flush()
    return True


def _skip_identical_download(db: Session, post: PostData, stored: StoredFile) -> UpsertResult | None:
    from backend.app.services.app_settings import load_app_settings

    if not load_app_settings().get("scrape_skip_identical"):
        return None
    match = find_earlier_phash_match(db, stored.phash)
    if not match or match[1] != "identical":
        return None
    kept = match[0]
    if replace_library_file_if_larger(db, kept, post, stored):
        _apply_visual_match(db, kept, stored.phash)
        return UpsertResult(media=kept, settle_as="updated_file", match_kind="identical")
    db.flush()
    return _library_touch_result(db, kept, post, stored, match_kind="identical")


def classify_stored_against_library(
    db: Session,
    post: PostData,
    stored: StoredFile,
) -> UpsertResult | None:
    """Return a skip outcome when the bytes match the library; do not insert a new row."""
    from backend.app.services.media_service import absolute_path_for_media

    exact = db.query(MediaItem).filter(MediaItem.content_hash == stored.content_hash).first()
    by_post = db.query(MediaItem).filter(MediaItem.source_post_id == post.post_id).first()

    if exact and (not by_post or exact.id != by_post.id):
        db.flush()
        return _library_touch_result(db, exact, post, stored, match_kind="duplicate_hash")

    if by_post is not None and by_post.content_hash == stored.content_hash:
        db.flush()
        return _library_touch_result(db, by_post, post, stored, match_kind="already_have")

    skipped = _skip_identical_download(db, post, stored)
    if skipped is not None and skipped.settle_as != "download":
        return skipped
    return None


def _apply_visual_match(db: Session, media: MediaItem, phash: str | None) -> None:
    match = find_earlier_phash_match(db, phash, exclude_id=media.id)
    if match and match[0].content_hash != media.content_hash:
        media.duplicate_of_id = match[0].id
        media.duplicate_kind = match[1]
    elif not match:
        media.duplicate_of_id = None
        media.duplicate_kind = None


def upsert_post(
    db: Session, post: PostData, stored: StoredFile, *, keep_identical: bool = False
) -> UpsertResult:
    relative_path = _relative_path(stored.path)

    exact = (
        db.query(MediaItem)
        .filter(MediaItem.content_hash == stored.content_hash)
        .first()
    )
    by_post = db.query(MediaItem).filter(MediaItem.source_post_id == post.post_id).first()

    if exact and (not by_post or exact.id != by_post.id):
        db.flush()
        return _library_touch_result(db, exact, post, stored, match_kind="duplicate_hash")

    if by_post is None and not keep_identical:
        skipped = _skip_identical_download(db, post, stored)
        if skipped is not None:
            return skipped

    media = by_post
    if not media:
        media = MediaItem(
            source_post_id=post.post_id,
            source_url=post.post_url,
            local_path=relative_path,
            storage_kind="managed",
            media_type=post.media_type,
        )
        db.add(media)
        db.flush()
    else:
        media.source_url = post.post_url
        media.local_path = relative_path
        media.storage_kind = "managed"
        media.media_type = post.media_type

    media.content_hash = stored.content_hash
    media.phash = stored.phash
    media.file_size = stored.file_size
    media.source_posted_at = post.posted_at

    _apply_visual_match(db, media, stored.phash)

    _merge_scraped_tags(db, media, post)
    db.flush()
    return UpsertResult(media=media)


def classify_remote_media(url: str, data: bytes) -> tuple[str, str]:
    """``(media_type, extension)`` for a file the extension handed the app.

    Magic bytes win. The URL suffix is only a fallback, so an HTML page is not
    saved just because its path ends in ``.jpg``.
    """
    if data.startswith(b"GIF87a") or data.startswith(b"GIF89a"):
        return "gif", ".gif"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image", ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image", ".jpg"
    if len(data) >= 12 and data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image", ".webp"
    if data.startswith(b"BM"):
        return "image", ".bmp"
    if len(data) >= 8 and data[4:8] == b"ftyp":
        return "video", _video_extension(url)
    head = data.lstrip()[:16].lower()
    if head.startswith((b"<", b"{", b"[")):
        raise ValueError("Not a picture or video")
    suffix = Path(urlparse(url).path).suffix.lower()
    by_suffix = {
        ".gif": ("gif", ".gif"),
        ".png": ("image", ".png"),
        ".jpg": ("image", ".jpg"),
        ".jpeg": ("image", ".jpg"),
        ".webp": ("image", ".webp"),
        ".bmp": ("image", ".bmp"),
        ".mp4": ("video", ".mp4"),
        ".webm": ("video", ".webm"),
        ".mkv": ("video", ".mkv"),
        ".mov": ("video", ".mov"),
    }
    if suffix in by_suffix:
        return by_suffix[suffix]
    raise ValueError("Not a picture or video")


def _video_extension(url: str) -> str:
    suffix = Path(urlparse(url).path).suffix.lower()
    if suffix in {".mp4", ".webm", ".mkv", ".mov"}:
        return suffix
    return ".mp4"


def _fit_source_url(url: str) -> str:
    text = url.strip()
    return text if len(text) <= 512 else text[:512]


def save_remote_file(url: str, page_url: str | None = None) -> UpsertResult:
    """Download one http(s) file into the library. No tags.

    When ``page_url`` is set, that page is the primary source URL and the file
    URL is kept as an extra. Otherwise the file URL is primary.
    """
    from backend.app.db.session import SessionLocal

    data = fetch_media_bytes(url)
    media_type, ext = classify_remote_media(url, data)
    post_id = "ext_" + hashlib.sha256(url.encode("utf-8")).hexdigest()[:16]
    media_dir = settings.media_dir / media_type
    media_dir.mkdir(parents=True, exist_ok=True)
    dest = media_dir / f"{post_id}{ext}"
    if not dest.exists():
        tmp = dest.with_name(dest.name + ".part")
        tmp.write_bytes(data)
        tmp.replace(dest)
    try:
        phash = perceptual_hash(dest, media_type)
    except Exception:  # noqa: BLE001 — a hash miss still keeps the file
        phash = None
    stored = StoredFile(
        path=dest,
        content_hash=sha256_file(dest),
        phash=phash,
        file_size=dest.stat().st_size,
    )
    file_source = _fit_source_url(url)
    primary = _fit_source_url(page_url) if page_url else file_source
    db = SessionLocal()
    try:
        result = _upsert_remote_file(
            db,
            post_id,
            primary,
            media_type,
            stored,
            extra_url=file_source if page_url and file_source != primary else None,
        )
        media_id = result.media.id if result.media is not None else None
        db.commit()
        result.media_id = media_id
        return result
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def _upsert_remote_file(
    db: Session,
    post_id: str,
    url: str,
    media_type: str,
    stored: StoredFile,
    *,
    extra_url: str | None = None,
) -> UpsertResult:
    from backend.app.services.media_service import absolute_path_for_media

    relative_path = _relative_path(stored.path)
    exact = db.query(MediaItem).filter(MediaItem.content_hash == stored.content_hash).first()
    by_post = db.query(MediaItem).filter(MediaItem.source_post_id == post_id).first()

    if exact and (not by_post or exact.id != by_post.id):
        _add_source_url(db, exact, url)
        if extra_url:
            _add_source_url(db, exact, extra_url)
        kept = absolute_path_for_media(exact)
        if stored.path.exists() and stored.path.resolve() != kept.resolve():
            stored.path.unlink(missing_ok=True)
        db.flush()
        return UpsertResult(
            media=exact, skipped_reason="duplicate_hash", settle_as="updated_info"
        )

    if by_post is not None and by_post.content_hash == stored.content_hash:
        _add_source_url(db, by_post, url)
        if extra_url:
            _add_source_url(db, by_post, extra_url)
        return UpsertResult(
            media=by_post, skipped_reason="already_have", settle_as="updated_info"
        )

    media = by_post
    if media is None:
        media = MediaItem(
            source_post_id=post_id,
            source_url=url,
            local_path=relative_path,
            storage_kind="managed",
            media_type=media_type,
            scraped_at=datetime.now(timezone.utc).replace(tzinfo=None),
        )
        db.add(media)
        db.flush()
    else:
        media.source_url = url
        media.local_path = relative_path
        media.storage_kind = "managed"
        media.media_type = media_type

    media.content_hash = stored.content_hash
    media.phash = stored.phash
    media.file_size = stored.file_size
    if extra_url:
        _add_source_url(db, media, extra_url)
    _apply_visual_match(db, media, stored.phash)
    db.flush()
    return UpsertResult(media=media)
