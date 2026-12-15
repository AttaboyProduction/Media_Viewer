"""Scrape browser session. Engine (Obscura or Playwright Chromium) is chosen in Settings."""

from __future__ import annotations

from threading import get_ident

from playwright.sync_api import Page

from backend.scraper.browsers.session import open_engine


class PlaywrightClient:
    def __init__(self, ignore_https_errors: bool = False) -> None:
        self._ignore_https_errors = ignore_https_errors
        self._engine = None
        self._owner_thread = get_ident()

    def __enter__(self) -> "PlaywrightClient":
        return self

    def _ensure_engine(self):
        if get_ident() != self._owner_thread:
            raise RuntimeError("The scrape browser belongs to the listing thread")
        if self._engine is None:
            self._engine = open_engine(ignore_https_errors=self._ignore_https_errors)
        return self._engine

    def __exit__(self, exc_type, exc, tb) -> None:
        if self._engine is not None:
            self._engine.close()
            self._engine = None

    def new_page(self) -> Page:
        return self._ensure_engine().new_page()

    def shared_page(self) -> Page:
        return self._ensure_engine().shared_page()

    def close_shared(self) -> None:
        if self._engine is not None:
            self._engine.close_shared()

    def reset_context(self) -> None:
        if self._engine is not None:
            self._engine.reset_context()

    def request_json(self, url: str, *, headers: dict[str, str], timeout_ms: int) -> dict:
        return self._ensure_engine().request_json(url, headers=headers, timeout_ms=timeout_ms)

    def request_text(self, url: str, *, headers: dict[str, str], timeout_ms: int) -> str:
        response = self._ensure_engine()._api_context().request.get(url, headers=headers, timeout=timeout_ms)
        try:
            if not response.ok:
                raise RuntimeError(f"HTTP {response.status}")
            return response.text()
        finally:
            response.dispose()
