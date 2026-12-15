"""Story groups: create, membership, ordering, list integration.

A group is an ordered set of separate files shown together in the viewer,
like a progressing story (rule34 pool style). The whole group takes one
slot in the media list, ordered by the anchor (min ``sort_order`` member's
own list key); members sort inside the group by ``media_group_items.sort_order``.
"""

from __future__ import annotations

from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.app.db.models import MediaGroup, MediaGroupItem, MediaItem
from backend.app.schemas import MediaGroupOut, MediaSummary
from backend.app.services.app_settings import get_display_tag_aliases
from backend.app.services.media_service import build_media_summaries

MAX_GROUP_MEMBERS = 100


def _anchor_sort_key(item: MediaItem) -> tuple:
    """List position key for a group anchor: posted date if present, then scrape date, then id."""
    return (
        item.source_posted_at or item.scraped_at,
        item.scraped_at,
        -item.id,
    )


def group_items_map(db: Session, media_ids: list[int]) -> dict[int, list[MediaGroupItem]]:
    """group_id -> its member rows for every group touching these media ids."""
    if not media_ids:
        return {}
    rows = (
        db.query(MediaGroupItem)
        .filter(MediaGroupItem.media_id.in_(media_ids))
        .all()
    )
    if not rows:
        return {}
    group_ids = {row.group_id for row in rows}
    members = (
        db.query(MediaGroupItem)
        .filter(MediaGroupItem.group_id.in_(group_ids))
        .order_by(MediaGroupItem.sort_order.asc(), MediaGroupItem.id.asc())
        .all()
    )
    by_group: dict[int, list[MediaGroupItem]] = {}
    for row in members:
        by_group.setdefault(row.group_id, []).append(row)
    return by_group


def list_groups(db: Session) -> list[MediaGroupOut]:
    groups = db.query(MediaGroup).order_by(MediaGroup.id.desc()).all()
    if not groups:
        return []
    rows = (
        db.query(MediaGroupItem)
        .order_by(MediaGroupItem.sort_order.asc(), MediaGroupItem.id.asc())
        .all()
    )
    by_group: dict[int, list[MediaGroupItem]] = {}
    for row in rows:
        by_group.setdefault(row.group_id, []).append(row)
    media_ids = [row.media_id for row in rows]
    media_by_id = {
        item.id: item
        for item in db.query(MediaItem).filter(MediaItem.id.in_(media_ids)).all()
    }
    summaries = build_media_summaries(
        db,
        [media_by_id[row.media_id] for row in rows if row.media_id in media_by_id],
        display_tag_aliases=get_display_tag_aliases(),
    )
    summary_by_id = {summary.id: summary for summary in summaries}
    outs: list[MediaGroupOut] = []
    for group in groups:
        members = by_group.get(group.id, [])
        items = [
            summary_by_id[row.media_id]
            for row in members
            if row.media_id in summary_by_id
        ]
        # Skip groups that lost all their files (should not happen; files delete the row).
        if not items:
            continue
        outs.append(
            MediaGroupOut(
                id=group.id, name=group.name,
                items=items,
                anchor_id=items[0].id,
            )
        )
    return outs


def groups_for_media(db: Session, media_id: int) -> list[MediaGroupOut]:
    """Every collection this file belongs to (a file may join several)."""
    rows = (
        db.query(MediaGroupItem)
        .filter(MediaGroupItem.media_id == media_id)
        .order_by(MediaGroupItem.group_id.asc())
        .all()
    )
    outs: list[MediaGroupOut] = []
    for row in rows:
        group = db.query(MediaGroup).filter(MediaGroup.id == row.group_id).first()
        if group is None:
            continue
        out = _out_for(db, group)
        if len(out.items) >= 2:
            outs.append(out)
    return outs


def create_group(db: Session, media_ids: list[int]) -> MediaGroupOut:
    """Create a group from an ordered selection. Members are stored in the given order."""
    unique = list(dict.fromkeys(media_ids))
    if len(unique) < 2:
        raise ValueError("A group needs at least two files")
    if len(unique) > MAX_GROUP_MEMBERS:
        raise ValueError(f"A group holds at most {MAX_GROUP_MEMBERS} files")
    items = db.query(MediaItem).filter(MediaItem.id.in_(unique)).all()
    by_id = {item.id: item for item in items}
    missing = [item_id for item_id in unique if item_id not in by_id]
    if missing:
        raise ValueError(f"Media not found: {missing[0]}")

    group = MediaGroup()
    db.add(group)
    db.flush()
    for offset, item_id in enumerate(unique):
        db.add(MediaGroupItem(group_id=group.id, media_id=item_id, sort_order=offset))
    db.flush()
    return _out_for(db, group)


def add_members(db: Session, group_id: int, media_ids: list[int], position: int | None = None) -> MediaGroupOut:
    """Append (or insert at position) new members; existing members keep their positions."""
    group = db.query(MediaGroup).filter(MediaGroup.id == group_id).first()
    if group is None:
        raise ValueError("Group not found")
    unique = list(dict.fromkeys(media_ids))
    items = db.query(MediaItem).filter(MediaItem.id.in_(unique)).all()
    by_id = {item.id: item for item in items}
    missing = [item_id for item_id in unique if item_id not in by_id]
    if missing:
        raise ValueError(f"Media not found: {missing[0]}")
    members = (
        db.query(MediaGroupItem)
        .filter(MediaGroupItem.group_id == group_id)
        .order_by(MediaGroupItem.sort_order.asc(), MediaGroupItem.id.asc())
        .all()
    )
    member_ids = [row.media_id for row in members]
    existing_ids = set(member_ids)
    unique = [item_id for item_id in unique if item_id not in existing_ids]
    if not unique:
        return _out_for(db, group)
    if len(members) + len(unique) > MAX_GROUP_MEMBERS:
        raise ValueError(f"A group holds at most {MAX_GROUP_MEMBERS} files")

    insert_at = len(member_ids) if position is None else max(0, min(int(position), len(member_ids)))
    new_ids = member_ids[:insert_at] + unique + member_ids[insert_at:]
    for offset, item_id in enumerate(new_ids):
        row = next((m for m in members if m.media_id == item_id), None)
        if row is None:
            db.add(MediaGroupItem(group_id=group_id, media_id=item_id, sort_order=offset))
        else:
            row.sort_order = offset
    db.flush()
    return _out_for(db, group)


def reorder_members(db: Session, group_id: int, ordered_media_ids: list[int]) -> MediaGroupOut:
    """Set the member order to exactly this id sequence (must match current membership)."""
    group = db.query(MediaGroup).filter(MediaGroup.id == group_id).first()
    if group is None:
        raise ValueError("Group not found")
    members = (
        db.query(MediaGroupItem)
        .filter(MediaGroupItem.group_id == group_id)
        .all()
    )
    current = {row.media_id for row in members}
    requested = list(dict.fromkeys(ordered_media_ids))
    if current != set(requested):
        raise ValueError("Order must list exactly the group members")
    for row in members:
        row.sort_order = requested.index(row.media_id)
    db.flush()
    return _out_for(db, group)


def move_member(db: Session, group_id: int, media_id: int, direction: str) -> MediaGroupOut:
    """Move one member one slot left (earlier) or right (later)."""
    if direction not in {"earlier", "later"}:
        raise ValueError("Direction must be earlier or later")
    group = db.query(MediaGroup).filter(MediaGroup.id == group_id).first()
    if group is None:
        raise ValueError("Group not found")
    members = (
        db.query(MediaGroupItem)
        .filter(MediaGroupItem.group_id == group_id)
        .order_by(MediaGroupItem.sort_order.asc(), MediaGroupItem.id.asc())
        .all()
    )
    ids = [row.media_id for row in members]
    if media_id not in ids:
        raise ValueError("Media is not in this group")
    index = ids.index(media_id)
    target = index - 1 if direction == "earlier" else index + 1
    if target < 0 or target >= len(ids):
        return _out_for(db, group)
    ids[index], ids[target] = ids[target], ids[index]
    row_by_media = {row.media_id: row for row in members}
    for offset, item_id in enumerate(ids):
        row_by_media[item_id].sort_order = offset
    db.flush()
    return _out_for(db, group)


def remove_member(db: Session, media_id: int, group_id: int | None = None) -> None:
    """Take one file out of its collection(s); a collection left with one file dissolves.

    Without ``group_id`` the file leaves every collection it belongs to.
    """
    rows = (
        db.query(MediaGroupItem)
        .filter(MediaGroupItem.media_id == media_id)
        .all()
    )
    if group_id is not None:
        rows = [row for row in rows if row.group_id == group_id]
    for row in rows:
        db.query(MediaGroupItem).filter(
            MediaGroupItem.group_id == row.group_id,
            MediaGroupItem.media_id == media_id,
        ).delete()
        db.flush()
        remaining = (
            db.query(MediaGroupItem)
            .filter(MediaGroupItem.group_id == row.group_id)
            .order_by(MediaGroupItem.sort_order.asc(), MediaGroupItem.id.asc())
            .all()
        )
        if len(remaining) < 2:
            db.query(MediaGroupItem).filter(MediaGroupItem.group_id == row.group_id).delete()
            db.query(MediaGroup).filter(MediaGroup.id == row.group_id).delete()
        else:
            for offset, member in enumerate(remaining):
                member.sort_order = offset
    db.flush()


def _out_for(db: Session, group: MediaGroup) -> MediaGroupOut:
    members = (
        db.query(MediaGroupItem)
        .filter(MediaGroupItem.group_id == group.id)
        .order_by(MediaGroupItem.sort_order.asc(), MediaGroupItem.id.asc())
        .all()
    )
    media_by_id = {
        item.id: item
        for item in db.query(MediaItem).filter(MediaItem.id.in_([m.media_id for m in members])).all()
    }
    summaries = build_media_summaries(
        db,
        [media_by_id[m.media_id] for m in members if m.media_id in media_by_id],
        display_tag_aliases=get_display_tag_aliases(),
    )
    return MediaGroupOut(id=group.id, name=group.name, items=summaries, anchor_id=summaries[0].id)


def remove_media_side_effects(db: Session, media: MediaItem) -> None:
    """Drop group membership on discard/delete; dissolve a group left with one file.

    The caller deletes tag links through the relationship cascade first, so
    call this before the row itself goes away (or on discard).
    """
    remove_member(db, media.id)


def discard_side_effect(db: Session, media_ids: list[int]) -> None:
    """Bulk-discard side effect: membership drops; single-file collections dissolve."""
    if not media_ids:
        return
    unique = list(dict.fromkeys(media_ids))
    rows = (
        db.query(MediaGroupItem.media_id)
        .filter(MediaGroupItem.media_id.in_(unique))
        .all()
    )
    for (media_id,) in rows:
        remove_member(db, media_id)


def groups_count(db: Session) -> int:
    return int(db.query(func.count(MediaGroup.id)).scalar() or 0)
