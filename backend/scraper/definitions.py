"""Declarative, versioned scraper recipes for installed adapter packages."""

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class ScraperDefinition:
    engine: str
    page_size: int
    search_path: str = "/api/v2/post/search"
    post_path: str = "/api/v2/post/{id}"


def parse_definition(raw: object) -> ScraperDefinition:
    if not isinstance(raw, dict):
        raise ValueError("Definition must be an object")
    engine = raw.get("engine")
    if engine not in ("gelbooru", "rule34_xyz", "browser"):
        raise ValueError("Unknown scraper engine")
    page_size = raw.get("page_size", 100 if engine == "gelbooru" else 60)
    if type(page_size) is not int or not 1 <= page_size <= 100:
        raise ValueError("page_size must be between 1 and 100")
    search_path = raw.get("search_path", "/api/v2/post/search")
    post_path = raw.get("post_path", "/api/v2/post/{id}")
    if not isinstance(search_path, str) or not re.fullmatch(r"/api(?:/[a-zA-Z0-9_-]+)+", search_path):
        raise ValueError("Invalid relative search path")
    if not isinstance(post_path, str) or not re.fullmatch(r"/api(?:/[a-zA-Z0-9_-]+)+/\{id\}", post_path):
        raise ValueError("Invalid relative post path")
    return ScraperDefinition(engine, page_size, search_path, post_path)


def load_definitions(raw: dict | None, scraper_ids: set[str]) -> dict[str, ScraperDefinition]:
    if raw is None:
        return {}
    entries = raw.get("scrapers")
    if raw.get("version") != 1 or not isinstance(entries, dict):
        raise ValueError("scraper.json must contain version 1 and a scrapers object")
    if entries.keys() - scraper_ids:
        raise ValueError("scraper.json references an unknown scraper ID")
    return {scraper_id: parse_definition(entry) for scraper_id, entry in entries.items()}


def definition_for_site(site: dict) -> ScraperDefinition:
    from backend.scraper.sites import KNOWN_SCRAPERS, get_selected_scraper

    scraper = get_selected_scraper()
    if site.get("id") not in (scraper or {}).get("site_ids", []):
        scraper = next(
            (row for row in KNOWN_SCRAPERS.values() if site.get("id") in row.get("site_ids", [])),
            None,
        )
    definition = (scraper or {}).get("definition")
    if isinstance(definition, ScraperDefinition):
        return definition
    if site.get("profile") == "gelbooru":
        return ScraperDefinition("gelbooru", 100)
    if site.get("id") == "rule34_xyz":
        return ScraperDefinition("rule34_xyz", 60)
    return ScraperDefinition("browser", 60)
