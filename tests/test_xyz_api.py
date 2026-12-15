import unittest
from unittest.mock import patch

import httpx

from backend.scraper import gelbooru, xyz_api
from backend.scraper.client import PlaywrightClient
from backend.scraper.definitions import load_definitions
from backend.scraper.listing_metadata import listing_metadata_scope, remember_post


SITE = {"base_url": "https://rule34.xyz", "media_cdn_host": "https://cdn.example"}


class ApiDiscoveryTests(unittest.TestCase):
    def test_browser_is_started_only_when_requested(self):
        with patch("backend.scraper.client.open_engine") as open_engine:
            with PlaywrightClient() as client:
                open_engine.assert_not_called()
                client.new_page()
                client.new_page()
                open_engine.assert_called_once()
            open_engine.return_value.close.assert_called_once()

    def test_scraper_definition_rejects_external_endpoint(self):
        raw = {"version": 1, "scrapers": {"xyz": {"engine": "rule34_xyz", "page_size": 25}}}
        self.assertEqual(load_definitions(raw, {"xyz"})["xyz"].page_size, 25)
        raw["scrapers"]["xyz"]["search_path"] = "https://example.test/api/search"
        with self.assertRaises(ValueError):
            load_definitions(raw, {"xyz"})

    def test_gelbooru_reuses_complete_listing_metadata_only_for_the_run(self):
        site = {"base_url": "https://example.test", "profile": "gelbooru"}
        url = "https://example.test/index.php?page=post&s=view&id=7"
        row = {"id": 7, "file_url": "https://cdn.example/7.jpg", "tags": "example", "created_at": "2026-01-02T03:04:05"}
        with patch.object(gelbooru, "load_tag_groups", return_value={}), patch.object(gelbooru, "fetch_json", return_value=[row]) as fetch:
            with listing_metadata_scope():
                remember_post(site, "7", row)
                self.assertEqual(gelbooru.api_post_record(site, url, "7")["media_url"], row["file_url"])
                fetch.assert_not_called()
            gelbooru.api_post_record(site, url, "7")
            fetch.assert_called_once()
    def test_xyz_search_uses_cursor_and_tag_names(self):
        requests = []

        def respond(request):
            import json

            payload = json.loads(request.content)
            requests.append(payload)
            self.assertEqual(request.url.path, "/api/v2/post/search/root")
            return httpx.Response(200, json={
                "items": [{"id": 123}] if len(requests) == 1 else [{"id": 122}],
                "cursor": "next",
            })

        client = httpx.Client(transport=httpx.MockTransport(respond))
        with patch.object(xyz_api.httpx, "Client", return_value=client), patch.object(xyz_api, "PAGE_SIZE", 1):
            urls = list(xyz_api.iter_gallery(
                SITE, "https://rule34.xyz/a_tag%7Cb", should_stop=lambda: len(requests) >= 2,
            ))
        self.assertEqual(urls, ["https://rule34.xyz/post/123", "https://rule34.xyz/post/122"])
        self.assertEqual(requests[0]["includeTags"], ["a tag", "b"])
        self.assertEqual((requests[1]["Skip"], requests[1]["cursor"]), (1, "next"))

    def test_xyz_file_codes_use_declared_hosts_and_formats(self):
        self.assertEqual(xyz_api.file_candidates(SITE, "1234", {
            "files": {"102": [True], "101": [False], "999": [True]},
        }), [
            ("https://rule34.xyz/posts/1/1234/1234.mov720.mp4", ".mov720.mp4"),
            ("https://cdn.example/posts/1/1234/1234.mov480.mp4", ".mov480.mp4"),
        ])

    def test_gelbooru_xml_post_and_tag_rows(self):
        posts = gelbooru._decode('<?xml version="1.0"?><posts count="1"><post id="7" file_url="https://cdn.example/7.jpg"/></posts>')
        self.assertEqual(gelbooru.parse_post_record(posts)["id"], "7")
        self.assertEqual(gelbooru._decode('<posts count="0"/>'), [])
        self.assertEqual(gelbooru._decode('<tags><tag name="a" type="1"/></tags>'), [{"name": "a", "type": "1"}])
        self.assertIsNone(gelbooru.parse_post_index_list(gelbooru._decode('<posts success="false"/>')))
