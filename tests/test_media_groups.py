"""Media story groups: creation, ordering, list integration, side effects.

Run:
  python -m unittest tests.test_media_groups -v
"""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from backend.app.api.media import list_media
from backend.app.db.models import Base, MediaGroup, MediaGroupItem, MediaItem, User
from backend.app.services import duplicate_service, media_group_service
from backend.app.services.media_service import bulk_media_action, delete_media

BASE_TIME = datetime(2026, 1, 1, 12, 0, 0)


class MediaGroupHarness(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(self.engine)
        self.db: Session = sessionmaker(bind=self.engine, autoflush=False)()
        self.user = User(name="local", is_local_default=True)
        self.db.add(self.user)
        self.db.flush()

    def tearDown(self) -> None:
        self.db.close()
        self.engine.dispose()

    def _add(
        self,
        post_id: str,
        *,
        minutes: int = 0,
        posted_at: datetime | None = None,
        discarded: bool = False,
    ) -> MediaItem:
        media = MediaItem(
            source_post_id=post_id,
            source_url=f"https://example.test/post/{post_id}",
            local_path=f"media/image/{post_id}.jpg",
            media_type="image",
            is_discarded=discarded,
            scraped_at=BASE_TIME + timedelta(minutes=minutes),
            source_posted_at=posted_at,
        )
        self.db.add(media)
        self.db.flush()
        return media

    def _list(self, **kwargs):
        params = {
            "page": 1,
            "page_size": 24,
            "tags": None,
            "exclude_tags": None,
            "exclude_tag_groups": None,
            "media_type": None,
            "min_rating": None,
            "unrated_only": False,
            "include_discarded": False,
            "exclude_id": None,
            "sort": "date_desc",
            "cursor": None,
            "seed": None,
            "tag_mode": "and",
            "db": self.db,
        }
        params.update(kwargs)
        return list_media(**params)


class GroupServiceTests(MediaGroupHarness):
    def test_collection_name_persists_and_can_be_cleared(self):
        from backend.app.api.media import rename_media_group
        from backend.app.schemas import MediaGroupRenameRequest

        a, b = [self._add(key) for key in ("a", "b")]
        group = media_group_service.create_group(self.db, [a.id, b.id])
        renamed = rename_media_group(group.id, MediaGroupRenameRequest(name="  Story  "), self.db)
        self.assertEqual(renamed.name, "Story")
        self.assertEqual(media_group_service.groups_for_media(self.db, a.id)[0].name, "Story")
        cleared = rename_media_group(group.id, MediaGroupRenameRequest(name=""), self.db)
        self.assertIsNone(cleared.name)

    def test_similar_pair_in_same_group_is_hidden_from_resolve(self):
        a = self._add("a")
        b = self._add("b")
        b.duplicate_of_id = a.id
        b.duplicate_kind = "similar"
        media_group_service.create_group(self.db, [a.id, b.id])
        identical, similar = duplicate_service.list_duplicate_groups(self.db)
        self.assertEqual(identical, [])
        self.assertEqual(similar, [])
        self.assertIsNone(duplicate_service.group_for_media(self.db, a.id))

    def test_similar_pair_sharing_any_collection_is_hidden_from_resolve(self):
        # a is a member of two collections; b shares only the second one —
        # ANY shared collection resolves the pair.
        a = self._add("a")
        b = self._add("b")
        b.duplicate_of_id = a.id
        b.duplicate_kind = "similar"
        c = self._add("c")
        d = self._add("d")
        media_group_service.create_group(self.db, [a.id, c.id])
        media_group_service.create_group(self.db, [b.id, a.id])
        identical, similar = duplicate_service.list_duplicate_groups(self.db)
        self.assertEqual(identical, [])
        self.assertEqual(similar, [])
        self.assertIsNone(duplicate_service.group_for_media(self.db, a.id))

    def test_similar_pair_in_different_groups_still_resolves(self):
        a = self._add("a")
        b = self._add("b")
        b.duplicate_of_id = a.id
        b.duplicate_kind = "similar"
        c = self._add("c")
        d = self._add("d")
        media_group_service.create_group(self.db, [a.id, c.id])
        media_group_service.create_group(self.db, [b.id, d.id])
        identical, similar = duplicate_service.list_duplicate_groups(self.db)
        self.assertEqual(identical, [])
        self.assertEqual(len(similar), 1)
        self.assertEqual(similar[0].primary_id, a.id)

    def test_create_group_stores_given_order(self):
        a = self._add("a", minutes=2)
        b = self._add("b", minutes=1)
        group = media_group_service.create_group(self.db, [a.id, b.id])
        self.assertEqual([item.id for item in group.items], [a.id, b.id])
        self.assertEqual(group.anchor_id, a.id)

    def test_create_rejects_single_or_missing(self):
        a = self._add("a")
        with self.assertRaises(ValueError):
            media_group_service.create_group(self.db, [a.id])
        with self.assertRaises(ValueError):
            media_group_service.create_group(self.db, [a.id, 9999])

    def test_one_file_may_join_several_collections(self):
        a = self._add("a")
        b = self._add("b")
        c = self._add("c")
        first = media_group_service.create_group(self.db, [a.id, b.id])
        # a is already in a collection — creating another one with it still works.
        second = media_group_service.create_group(self.db, [a.id, c.id])
        self.assertEqual([item.id for item in first.items], [a.id, b.id])
        self.assertEqual([item.id for item in second.items], [a.id, c.id])
        outs = media_group_service.groups_for_media(self.db, a.id)
        self.assertEqual([out.id for out in outs], [first.id, second.id])
        self.assertEqual(self.db.query(MediaGroupItem).count(), 4)

    def test_readding_members_preserves_order_at_capacity(self):
        items = [self._add(str(i)) for i in range(media_group_service.MAX_GROUP_MEMBERS)]
        ids = [item.id for item in items]
        group = media_group_service.create_group(self.db, ids)
        result = media_group_service.add_members(self.db, group.id, [ids[-1], ids[0]], position=1)
        self.assertEqual([item.id for item in result.items], ids)

    def test_add_mixed_members_inserts_only_new_ids(self):
        a, b, c = [self._add(key) for key in ("a", "b", "c")]
        group = media_group_service.create_group(self.db, [a.id, b.id])
        result = media_group_service.add_members(self.db, group.id, [b.id, c.id], position=0)
        self.assertEqual([item.id for item in result.items], [c.id, a.id, b.id])

    def test_add_members_allows_media_from_other_collections(self):
        a = self._add("a")
        b = self._add("b")
        c = self._add("c")
        d = self._add("d")
        group = media_group_service.create_group(self.db, [a.id, b.id])
        other = media_group_service.create_group(self.db, [c.id, d.id])
        updated = media_group_service.add_members(self.db, other.id, [a.id])
        self.assertEqual([item.id for item in updated.items], [c.id, d.id, a.id])
        outs = media_group_service.groups_for_media(self.db, a.id)
        self.assertEqual([out.id for out in outs], [group.id, other.id])

    def test_remove_member_from_one_collection_keeps_the_other(self):
        a = self._add("a")
        b = self._add("b")
        c = self._add("c")
        d = self._add("d")
        first = media_group_service.create_group(self.db, [a.id, b.id, d.id])
        second = media_group_service.create_group(self.db, [a.id, c.id])
        media_group_service.remove_member(self.db, a.id, first.id)
        outs = media_group_service.groups_for_media(self.db, a.id)
        self.assertEqual([out.id for out in outs], [second.id])
        self.assertEqual(self.db.query(MediaGroup).count(), 2)
        remaining = media_group_service._out_for(
            self.db,
            self.db.query(MediaGroup).filter(MediaGroup.id == first.id).first(),
        )
        self.assertEqual([item.id for item in remaining.items], [b.id, d.id])

    def test_remove_member_and_last_file_dissolves_group(self):
        a = self._add("a")
        b = self._add("b")
        c = self._add("c")
        group = media_group_service.create_group(self.db, [a.id, b.id, c.id])
        media_group_service.remove_member(self.db, b.id)
        remaining = media_group_service.groups_for_media(self.db, a.id)
        assert len(remaining) == 1
        self.assertEqual([item.id for item in remaining[0].items], [a.id, c.id])
        media_group_service.remove_member(self.db, c.id)
        self.assertEqual(media_group_service.groups_for_media(self.db, a.id), [])
        self.assertEqual(self.db.query(MediaGroup).count(), 0)
        self.assertEqual(group.id, group.id)  # keep group referenced

    def test_reorder_and_move_member(self):
        a = self._add("a")
        b = self._add("b")
        c = self._add("c")
        group = media_group_service.create_group(self.db, [a.id, b.id, c.id])
        moved = media_group_service.move_member(self.db, group.id, c.id, "earlier")
        self.assertEqual([item.id for item in moved.items], [a.id, c.id, b.id])
        reordered = media_group_service.reorder_members(
            self.db, group.id, [b.id, c.id, a.id]
        )
        self.assertEqual([item.id for item in reordered.items], [b.id, c.id, a.id])
        with self.assertRaises(ValueError):
            media_group_service.reorder_members(self.db, group.id, [b.id, c.id])

    def test_discarded_rows_leave_the_group(self):
        a = self._add("a")
        b = self._add("b")
        media_group_service.create_group(self.db, [a.id, b.id])
        bulk_media_action(self.db, [b.id], "discard")
        self.db.flush()
        self.assertEqual(media_group_service.groups_for_media(self.db, a.id), [])
        self.assertEqual(self.db.query(MediaGroupItem).count(), 0)

    def test_delete_media_drops_membership(self):
        a = self._add("a")
        b = self._add("b")
        media_group_service.create_group(self.db, [a.id, b.id])
        delete_media(self.db, b.id)
        self.db.flush()
        self.assertEqual(media_group_service.groups_for_media(self.db, a.id), [])
        self.assertEqual(self.db.query(MediaGroup).count(), 0)


class GroupedListTests(MediaGroupHarness):
    def test_viewer_page_size_counts_cards_in_each_collection_mode(self):
        first, second, third, standalone = [
            self._add(str(i), minutes=i) for i in range(4)
        ]
        media_group_service.create_group(self.db, [first.id, second.id, third.id])
        options = dict(sort="date_asc", page_size=2, paginate_files=True)
        for collections_only in (False, True):
            page_one = self._list(**options, collections_only=collections_only)
            page_two = self._list(**options, page=2, collections_only=collections_only)
            self.assertEqual([item.id for item in page_one.items], [first.id, second.id])
            expected = [third.id] if collections_only else [third.id, standalone.id]
            self.assertEqual([item.id for item in page_two.items], expected)
            self.assertEqual(page_one.total, 3 if collections_only else 4)
            covers = self._list(**options, collections_only=collections_only, collection_covers=True)
            expected_covers = [first.id] if collections_only else [first.id, standalone.id]
            self.assertEqual([item.id for item in covers.items], expected_covers)
            self.assertEqual(covers.navigation_ids[:3], [first.id, second.id, third.id])

    def test_collection_views_and_picker(self):
        a, b, c = [self._add(key) for key in ("a", "b", "c")]
        group = media_group_service.create_group(self.db, [a.id, b.id])
        self.assertEqual({item.id for item in self._list(collections_only=True).items}, {a.id, b.id})
        covers = self._list(collections_only=True, collection_covers=True)
        self.assertEqual([item.id for item in covers.items], [a.id])
        self.assertEqual(covers.total, 1)
        self.assertEqual(covers.navigation_ids, [a.id, b.id])
        candidates = self._list(add_to_collection=group.id)
        self.assertEqual([item.id for item in candidates.items], [c.id])

    def test_group_renders_together_at_anchor_position(self):
        # b is oldest: the anchor's date positions the whole group.
        b = self._add("b", minutes=10)
        a = self._add("a", minutes=1)
        mid = self._add("mid", minutes=5)
        media_group_service.create_group(self.db, [a.id, b.id])

        result = self._list(sort="date_asc", page_size=10)
        ids = [item.id for item in result.items]
        # Group renders consecutively (stored order a, b) at a's own date slot;
        # b never shows separately.
        self.assertIn(mid.id, ids)
        self.assertEqual(len(ids), 3)
        positions = {item.id: index for index, item in enumerate(result.items)}
        group_positions = [positions[a.id], positions[b.id]]
        self.assertEqual(group_positions[1], group_positions[0] + 1)
        self.assertNotEqual(positions[mid.id], positions[a.id] + 1)

    def test_summary_carries_group_ref(self):
        a = self._add("a")
        b = self._add("b")
        media_group_service.create_group(self.db, [a.id, b.id])
        result = self._list(page_size=10)
        by_id = {item.id: item for item in result.items}
        self.assertEqual(len(by_id[a.id].groups), 1)
        self.assertEqual(by_id[a.id].groups[0].position, 0)
        self.assertEqual(by_id[a.id].groups[0].total, 2)
        self.assertTrue(by_id[a.id].groups[0].anchor)
        self.assertEqual(by_id[b.id].groups[0].position, 1)
        self.assertFalse(by_id[b.id].groups[0].anchor)

    def test_total_counts_units_not_rows(self):
        a = self._add("a", minutes=1)
        b = self._add("b", minutes=2)
        self._add("c", minutes=3)
        media_group_service.create_group(self.db, [a.id, b.id])
        result = self._list(page_size=10)
        self.assertEqual(result.total, 2)

    def test_page_over_units_keeps_group_whole_across_pages(self):
        first = self._add("p1", minutes=1)
        second = self._add("p2", minutes=2)
        third = self._add("p3", minutes=3)
        media_group_service.create_group(self.db, [first.id, second.id])
        # page_size counts display units: page 1 = group (2 rows) + third.
        page_one = self._list(sort="date_asc", page=1, page_size=2)
        page_two = self._list(sort="date_asc", page=2, page_size=2)
        self.assertEqual(
            [item.id for item in page_one.items],
            [first.id, second.id, third.id],
        )
        self.assertEqual(page_two.items, [])

    def test_shared_member_displays_in_its_lowest_id_collection(self):
        # b belongs to two collections; it must render exactly once, inside
        # the lower-id collection's consecutive run.
        a = self._add("a", minutes=1)
        b = self._add("b", minutes=2)
        c = self._add("c", minutes=3)
        d = self._add("d", minutes=4)
        first = media_group_service.create_group(self.db, [a.id, b.id])
        second = media_group_service.create_group(self.db, [c.id, b.id])
        display_group = min(first.id, second.id)
        result = self._list(sort="date_asc", page_size=10)
        ids = [item.id for item in result.items]
        self.assertEqual(ids.count(b.id), 1)
        self.assertEqual(len(ids), len({a.id, b.id, c.id, d.id} | set(ids)))
        if display_group == first.id:
            self.assertIn(a.id, ids)
            self.assertEqual(ids.index(b.id), ids.index(a.id) + 1)
        else:
            self.assertIn(c.id, ids)
            self.assertEqual(ids.index(b.id), ids.index(c.id) + 1)
        # The higher-id collection's own head still splices its non-shared tail.
        tail = d.id if display_group == second.id else None
        if tail is not None:
            self.assertIn(tail, ids)
        # With first.id lower, c heads the second collection alone (b displays in first).
        self.assertGreaterEqual(len(ids), 3)

    def test_hidden_member_does_not_split_from_its_group(self):
        first = self._add("p1", minutes=1)
        second = self._add("p2", minutes=2)
        media_group_service.create_group(self.db, [first.id, second.id])
        page = self._list(sort="date_asc", page_size=5)
        self.assertEqual([item.id for item in page.items], [first.id, second.id])

    def test_grouped_page_build_stays_batched(self):
        from sqlalchemy import event

        a = self._add("a")
        b = self._add("b")
        media_group_service.create_group(self.db, [a.id, b.id])
        for index in range(10):
            self._add(f"m{index}", minutes=index + 1)
        self.db.commit()

        count = {"n": 0}

        def _count(conn, cursor, statement, parameters, context, executemany):  # noqa: ANN001
            count["n"] += 1

        event.listen(self.engine, "before_cursor_execute", _count)
        try:
            self._list(page_size=12)
        finally:
            event.remove(self.engine, "before_cursor_execute", _count)
        self.assertLessEqual(count["n"], 15, "grouped page build must stay batched")


if __name__ == "__main__":
    unittest.main()
