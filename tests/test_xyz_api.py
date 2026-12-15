import unittest
from unittest.mock import patch

import httpx

from backend.scraper import gelbooru, xyz_api


SITE = {"base_url": "https://rule34.xyz", "media_cdn_host": "https://cdn.example"}


class ApiDiscoveryTests(unittest.TestCase):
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
