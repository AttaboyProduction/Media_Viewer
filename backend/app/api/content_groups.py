from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from backend.app.db.models import ContentGroup, ContentGroupMembership, MediaItem
from backend.app.db.session import get_db

router = APIRouter(prefix="/content-groups", tags=["content groups"])


class DynamicSpaceRule(BaseModel):
    tag_names: list[str] = Field(default_factory=list)
    tag_group_keys: list[str] = Field(default_factory=list)

    @field_validator("tag_names", "tag_group_keys")
    @classmethod
    def normalize_keys(cls, values: list[str]) -> list[str]:
        return list(dict.fromkeys(value.strip() for value in values if value.strip()))


class GroupOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    use_all_tags: bool
    hidden: bool
    dynamic_rule: DynamicSpaceRule | None


class GroupUpdate(BaseModel):
    name: str = Field(max_length=100)
    use_all_tags: bool = False
    hidden: bool = False
    dynamic_rule: DynamicSpaceRule | None = None


class MediaSelection(BaseModel):
    ids: list[int] = Field(min_length=1)


class GroupAssignment(MediaSelection):
    group_id: int
    action: Literal["move", "copy", "remove"] = "move"
    source_group_id: int | None = None
    source_group_ids: list[int] = Field(default_factory=list)


def parse_space_ids(single: int | None, multiple: str | None) -> list[int]:
    try:
        ids = ([single] if single is not None else []) + [
            int(part) for part in (multiple or "").split(",") if part.strip()
        ]
    except ValueError as exc:
        raise HTTPException(422, "Invalid Space IDs") from exc
    if any(space_id < 1 for space_id in ids):
        raise HTTPException(422, "Invalid Space IDs")
    return list(dict.fromkeys(ids))


def _batches(ids: list[int]):
    unique = list(dict.fromkeys(ids))
    for start in range(0, len(unique), 500):
        yield unique[start:start + 500]


def _group(db: Session, group_id: int) -> ContentGroup:
    group = db.get(ContentGroup, group_id)
    if group is None:
        raise HTTPException(404, "Content group not found")
    return group


def _name(db: Session, raw: str, exclude: int | None = None) -> str:
    name = raw.strip()
    if not name:
        raise HTTPException(422, "Content group name is required")
    duplicate = db.query(ContentGroup.id).filter(func.lower(ContentGroup.name) == name.lower())
    if exclude is not None:
        duplicate = duplicate.filter(ContentGroup.id != exclude)
    if duplicate.first():
        raise HTTPException(409, "A content group already has that name")
    return name


@router.get("", response_model=list[GroupOut])
def list_content_groups(db: Session = Depends(get_db)):
    return db.query(ContentGroup).order_by(ContentGroup.id).all()


@router.post("", response_model=GroupOut, status_code=201)
def create_content_group(payload: GroupUpdate, db: Session = Depends(get_db)):
    group = ContentGroup(
        name=_name(db, payload.name), use_all_tags=payload.use_all_tags, hidden=payload.hidden,
        dynamic_rule=payload.dynamic_rule.model_dump() if payload.dynamic_rule is not None else None,
    )
    db.add(group)
    db.commit()
    return group


@router.put("/assignment")
def assign_content_group(payload: GroupAssignment, db: Session = Depends(get_db)):
    destination = _group(db, payload.group_id)
    if destination.dynamic_rule is not None:
        raise HTTPException(409, "Dynamic Spaces are managed by their tag rules")
    source_ids = set(payload.source_group_ids)
    if payload.source_group_id is not None:
        source_ids.add(payload.source_group_id)
    for source_id in source_ids:
        _group(db, source_id)
    membership = ContentGroupMembership
    updated = 0
    for ids in _batches(payload.ids):
        if payload.action == "remove":
            result = db.execute(delete(membership).where(
                membership.media_id.in_(ids), membership.group_id == payload.group_id,
            ))
            updated += result.rowcount
            continue
        existing = select(membership.media_id).where(
            membership.group_id == payload.group_id, membership.media_id.in_(ids),
        )
        new_ids = db.scalars(select(MediaItem.id).where(
            MediaItem.id.in_(ids), ~MediaItem.id.in_(existing),
        )).all()
        if not new_ids:
            continue
        if payload.action == "move":
            removal = delete(membership).where(membership.media_id.in_(new_ids))
            removal = removal.where(membership.group_id.in_(
                select(ContentGroup.id).where(ContentGroup.dynamic_rule.is_(None)),
            ))
            if source_ids:
                removal = removal.where(membership.group_id.in_(source_ids))
            db.execute(removal)
        db.add_all(membership(media_id=media_id, group_id=payload.group_id) for media_id in new_ids)
        updated += len(new_ids)
    db.commit()
    return {"updated": updated}


@router.post("/memberships", response_model=list[int])
def selected_group_memberships(payload: MediaSelection, db: Session = Depends(get_db)):
    membership = ContentGroupMembership
    groups: set[int] = set()
    for ids in _batches(payload.ids):
        groups.update(db.scalars(
            select(membership.group_id).join(ContentGroup, ContentGroup.id == membership.group_id)
            .where(membership.media_id.in_(ids), ContentGroup.dynamic_rule.is_(None)).distinct()
        ))
    return sorted(groups)


@router.put("/{group_id}", response_model=GroupOut)
def update_content_group(group_id: int, payload: GroupUpdate, db: Session = Depends(get_db)):
    group = _group(db, group_id)
    group.name = _name(db, payload.name, group_id)
    group.use_all_tags = payload.use_all_tags
    group.hidden = payload.hidden
    if "dynamic_rule" in payload.model_fields_set:
        group.dynamic_rule = payload.dynamic_rule.model_dump() if payload.dynamic_rule is not None else None
    db.commit()
    return group


@router.delete("/{group_id}", status_code=204)
def delete_content_group(group_id: int, db: Session = Depends(get_db)):
    group = _group(db, group_id)
    db.execute(delete(ContentGroupMembership).where(ContentGroupMembership.group_id == group_id))
    db.delete(group)
    db.commit()
    return Response(status_code=204)
