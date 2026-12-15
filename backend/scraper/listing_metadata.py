"""Short-lived API listing records shared by discovery and download workers."""

from collections import OrderedDict
from contextlib import contextmanager
from threading import RLock

_lock = RLock()
_posts: OrderedDict[tuple[str, str], dict] | None = None
_tag_types: OrderedDict[tuple[str, str], str] | None = None


@contextmanager
def listing_metadata_scope():
    # The scrape lock permits one gallery run at a time.
    global _posts, _tag_types
    with _lock:
        _posts, _tag_types = OrderedDict(), OrderedDict()
    try:
        yield
    finally:
        with _lock:
            _posts = _tag_types = None


def remember_post(site: dict, post_id: str, record: dict) -> None:
    with _lock:
        if _posts is not None:
            key = (site["base_url"], post_id)
            _posts[key] = record
            _posts.move_to_end(key)
            if len(_posts) > 1024:
                _posts.popitem(last=False)


def listed_post(site: dict, post_id: str) -> dict | None:
    with _lock:
        return _posts.get((site.get("base_url", ""), post_id)) if _posts is not None else None


def cached_tag_types(site: dict, names: list[str]) -> dict[str, str]:
    with _lock:
        if _tag_types is None:
            return {}
        origin = site.get("base_url", "")
        return {name: _tag_types[(origin, name)] for name in names if (origin, name) in _tag_types}


def remember_tag_types(site: dict, groups: dict[str, str]) -> None:
    with _lock:
        if _tag_types is None:
            return
        origin = site.get("base_url", "")
        for name, group in groups.items():
            _tag_types[(origin, name)] = group
            _tag_types.move_to_end((origin, name))
        while len(_tag_types) > 8192:
            _tag_types.popitem(last=False)
