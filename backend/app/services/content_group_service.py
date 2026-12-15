"""Resolve Space membership from explicit assignments or current library tags."""

from sqlalchemy import select, union_all
from sqlalchemy.orm import Session

from backend.app.db.models import ContentGroup, ContentGroupMembership
from backend.app.services.media_service import media_ids_with_excluded_tags


def space_media_ids(db: Session, space_ids: list[int]):
    spaces = db.scalars(select(ContentGroup).where(ContentGroup.id.in_(space_ids))).all()
    manual = [space.id for space in spaces if space.dynamic_rule is None]
    queries = [select(ContentGroupMembership.media_id).where(ContentGroupMembership.group_id.in_(manual))]
    for space in spaces:
        if space.dynamic_rule is not None:
            matches = media_ids_with_excluded_tags(
                db, space.dynamic_rule.get("tag_names", []), space.dynamic_rule.get("tag_group_keys", []),
            )
            if matches is not None:
                queries.append(matches.statement)
    if len(queries) == 1:
        return queries[0]
    return union_all(*queries)
