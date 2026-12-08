"""GET /tags alias handling: canonical collapse by default, raw rows with raw=true."""

from __future__ import annotations

import unittest

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from backend.app.api.tags import list_tags
from backend.app.db.models import Base, Tag, TagAlias, TagGroup


class ListTagsTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(self.engine)
        self.db: Session = sessionmaker(bind=self.engine, autoflush=False)()

    def tearDown(self) -> None:
        self.db.close()
        self.engine.dispose()

    def _add_tag(self, name: str, group: TagGroup | None = None) -> Tag:
        tag = Tag(name=name, group_id=group.id if group else None, sort_order=0)
        self.db.add(tag)
        self.db.flush()
        return tag

    def test_default_collapses_aliases_into_canonical(self) -> None:
        canonical = self._add_tag("cat")
        alias = self._add_tag("kitty")
        self.db.add(TagAlias(alias_tag_id=alias.id, canonical_tag_id=canonical.id))
        self.db.flush()

        rows = list_tags(include_deleted=False, raw=False, db=self.db)
        self.assertEqual([t.name for t in rows], ["cat"])
        self.assertEqual(rows[0].aliases, ["kitty"])
        self.assertEqual(rows[0].alias_ids, [alias.id])

    def test_raw_returns_every_row_as_itself(self) -> None:
        canonical = self._add_tag("cat")
        alias = self._add_tag("kitty")
        self.db.add(TagAlias(alias_tag_id=alias.id, canonical_tag_id=canonical.id))
        self.db.flush()

        rows = list_tags(include_deleted=False, raw=True, db=self.db)
        self.assertEqual(sorted(t.name for t in rows), ["cat", "kitty"])
        by_name = {t.name: t for t in rows}
        # Canonical row keeps its alias list; the alias row points at its canonical.
        self.assertEqual(by_name["cat"].aliases, ["kitty"])
        self.assertEqual(by_name["kitty"].aliases, ["cat"])
        self.assertEqual(by_name["kitty"].alias_ids, [canonical.id])
        self.assertEqual(by_name["kitty"].alias_of, "cat")
        self.assertEqual(by_name["kitty"].usage_count, 0)


if __name__ == "__main__":
    unittest.main()
