import random

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from sqlalchemy import case, exists, func, literal
from sqlalchemy.orm import Session

from backend.app.db.models import MediaGroup, MediaGroupItem, MediaItem, Rating
from backend.app.api.guards import require_scrape_page
from backend.app.api.content_groups import parse_space_ids
from backend.app.db.session import get_db
from backend.app.schemas import (
    DiscardUpdate,
    DuplicateActionRequest,
    DuplicateGroupOut,
    DuplicateBulkMarkRequest,
    DuplicateKeepRequest,
    DuplicateMarkRequest,
    DuplicateMergeRequest,
    DuplicateReviewOut,
    MediaBulkActionOut,
    MediaBulkActionRequest,
    MediaBulkTagsOut,
    MediaBulkTagsRequest,
    MediaGroupAddRequest,
    MediaGroupCreateRequest,
    MediaGroupListOut,
    MediaGroupMoveRequest,
    MediaGroupOut,
    MediaGroupReorderRequest,
    MediaGroupRenameRequest,
    MediaListOut,
    MediaSummary,
    MediaTagsUpdate,
    MediaUrlsUpdate,
    RatingOut,
    RatingUpdate,
)
from backend.app.services import media_group_service
from backend.app.services.content_group_service import space_media_ids
from backend.app.services.duplicate_service import (
    group_for_media,
    keep_group_members,
    list_duplicate_groups,
    mark_related_many,
    mark_related_to,
    merge_identical,
    resolve_duplicate,
)
from backend.app.services.app_settings import get_display_tag_aliases
from backend.app.services.media_service import (
    absolute_path_for_media,
    build_media_summaries,
    build_media_summary,
    bulk_add_media_tags,
    bulk_media_action,
    media_ids_for_tags,
    media_ids_with_excluded_tags,
    delete_linked_media_file,
    delete_media,
    unlink_media_files,
    refresh_media_tags,
    rescrape_media,
    set_rating,
    update_media_tags,
    update_media_urls,
)

router = APIRouter(prefix="/media", tags=["media"])


def _split_csv(raw: str | None) -> list[str]:
    return [part.strip() for part in (raw or "").split(",") if part.strip()]


def _anchor_key(media: MediaItem) -> tuple:
    """Group anchor position key: posted date (else scrape date), scrape date, newest id first."""
    return (
        media.source_posted_at or media.scraped_at,
        media.scraped_at,
        -media.id,
    )


def _unit_filter(db: Session, space_scope=None):
    """SQL filter selecting display units: every ungrouped row + one head row per group.

    A file in several collections displays in its lowest-id collection only.
    A collection's head is its first member (min ``media_group_items.sort_order``)
    whose display collection is this one; the whole collection renders at the
    head's list position, so a story takes one grid slot ordered by that file's data.
    """
    from sqlalchemy import exists, select
    from sqlalchemy.orm import aliased

    other = aliased(MediaGroupItem)
    has_lower = exists().where(
        (other.media_id == MediaGroupItem.media_id)
        & (other.group_id < MediaGroupItem.group_id)
    )
    # (group_id, media_id, sort_order) rows whose group is that file's display collection.
    display_rows = (
        select(
            MediaGroupItem.group_id,
            MediaGroupItem.media_id,
            MediaGroupItem.sort_order,
        )
        .where(~has_lower)
    )
    if space_scope is not None:
        display_rows = display_rows.where(MediaGroupItem.media_id.in_(
            space_scope,
        ))
    display_rows = display_rows.subquery()
    min_orders = (
        select(
            display_rows.c.group_id,
            func.min(display_rows.c.sort_order).label("min_order"),
        )
        .group_by(display_rows.c.group_id)
        .subquery()
    )
    head_ids = (
        select(display_rows.c.media_id)
        .join(
            min_orders,
            (display_rows.c.group_id == min_orders.c.group_id)
            & (display_rows.c.sort_order == min_orders.c.min_order),
        )
    )
    member_ids = select(MediaGroupItem.media_id)
    return (
        ~MediaItem.id.in_(member_ids.scalar_subquery())
        | MediaItem.id.in_(head_ids.scalar_subquery())
    )


def _splice_group_members(
    db: Session,
    page_items: list[MediaItem],
    visibility_query=None,
) -> list[MediaItem]:
    """Insert each unit's collection members (stored order) right after its head.

    Every fetched id that also has a ``media_group_items`` row is a collection
    head — the unit query only returns ungrouped rows or heads, and each file
    displays in its lowest-id collection. Members hidden by the current
    filters (content-hide, tags, discarded) stay out: each candidate is probed
    against ``visibility_query`` (the pre-unit-filter query, so rating sort's
    outerjoin is not needed).
    """
    if not page_items:
        return page_items
    unit_rows = (
        db.query(MediaGroupItem)
        .filter(MediaGroupItem.media_id.in_([item.id for item in page_items]))
        .all()
    )
    if not unit_rows:
        return page_items
    # Each file displays in its lowest-id collection on this page; the unit
    # query returns only ungrouped rows or heads of that display collection,
    # so any fetched row with a membership heads its display collection.
    head_group_by_media: dict[int, int] = {}
    for row in unit_rows:
        current = head_group_by_media.get(row.media_id)
        if current is None or row.group_id < current:
            head_group_by_media[row.media_id] = row.group_id
    splice_group_ids = set(head_group_by_media.values())
    group_ids = {row.group_id for row in unit_rows if row.group_id in splice_group_ids}
    extra_rows = (
        db.query(MediaGroupItem)
        .filter(MediaGroupItem.group_id.in_(group_ids))
        .order_by(MediaGroupItem.sort_order.asc(), MediaGroupItem.id.asc())
        .all()
    )
    extra_by_group: dict[int, list[int]] = {}
    candidate_ids = {row.media_id for row in extra_rows}
    page_ids = {item.id for item in page_items}
    # Global display collection per candidate: min group over all memberships.
    display_global: dict[int, int] = {}
    if candidate_ids:
        for media_id, min_group in (
            db.query(
                MediaGroupItem.media_id,
                func.min(MediaGroupItem.group_id).label("min_group"),
            )
            .filter(MediaGroupItem.media_id.in_(candidate_ids))
            .group_by(MediaGroupItem.media_id)
            .all()
        ):
            display_global[media_id] = int(min_group)
    for row in extra_rows:
        # Heads/ungrouped rows already render at their own list slot.
        if row.media_id in page_ids:
            continue
        # This file's display collection is elsewhere (a lower-id membership):
        # do not splice it twice; its collection renders at its own head.
        if display_global.get(row.media_id, row.group_id) != row.group_id:
            continue
        extra_by_group.setdefault(row.group_id, []).append(row.media_id)
    needed_ids = [mid for ids in extra_by_group.values() for mid in ids]
    if needed_ids and visibility_query is not None:
        visible = {
            row[0]
            for row in visibility_query.with_entities(MediaItem.id)
            .filter(MediaItem.id.in_(needed_ids))
            .all()
        }
        extra_by_group = {
            group_id: [mid for mid in ids if mid in visible]
            for group_id, ids in extra_by_group.items()
        }
    media_by_id = {
        item.id: item
        for item in db.query(MediaItem).filter(MediaItem.id.in_(needed_ids)).all()
    }
    result: list[MediaItem] = []
    for item in page_items:
        result.append(item)
        head_group = head_group_by_media.get(item.id)
        if head_group is not None:
            result.extend(
                media_by_id[mid]
                for mid in extra_by_group.get(head_group, [])
                if mid in media_by_id
            )
    return result


def _page_collection_files(db, units, visible, ordering, start, page_size):
    """Expand ordered units before applying the Viewer card limit."""
    ranked = units.order_by(None).with_entities(
        MediaItem.id.label("id"), func.row_number().over(order_by=ordering).label("rank"),
    ).cte()
    first_membership = db.query(
        MediaGroupItem.media_id.label("media_id"),
        func.min(MediaGroupItem.group_id).label("group_id"),
    ).group_by(MediaGroupItem.media_id).cte()
    member_collection = first_membership.alias()
    visible_ids = visible.with_entities(MediaItem.id.label("id")).cte()
    members = (
        db.query(
            MediaGroupItem.media_id.label("id"),
            ranked.c.rank.label("rank"),
            MediaGroupItem.sort_order.label("position"),
        )
        .select_from(ranked)
        .join(first_membership, first_membership.c.media_id == ranked.c.id)
        .join(MediaGroupItem, MediaGroupItem.group_id == first_membership.c.group_id)
        .join(member_collection, member_collection.c.media_id == MediaGroupItem.media_id)
        .join(
            visible_ids,
            visible_ids.c.id == MediaGroupItem.media_id,
        )
        .filter(
            MediaGroupItem.media_id != ranked.c.id,
            member_collection.c.group_id == MediaGroupItem.group_id,
        )
    )
    expanded = db.query(
        ranked.c.id.label("id"), ranked.c.rank.label("rank"), literal(-1).label("position"),
    ).union_all(members).subquery()
    total = db.query(func.count()).select_from(expanded).scalar()
    page_items = (
        db.query(MediaItem).join(expanded, expanded.c.id == MediaItem.id)
        .order_by(expanded.c.rank, expanded.c.position, expanded.c.id)
        .offset(start).limit(page_size).all()
    )
    return page_items, total


@router.get("", response_model=MediaListOut)
def list_media(
    page: int = Query(1, ge=1),
    page_size: int = Query(36, ge=1, le=200),
    tags: str | None = Query(None, description="Comma-separated tag names"),
    exclude_tags: str | None = Query(None, description="Comma-separated tag names to exclude"),
    exclude_tag_groups: str | None = Query(
        None, description="Comma-separated tag group keys to exclude"
    ),
    media_type: str | None = None,
    min_rating: int | None = Query(None, ge=1, le=5),
    unrated_only: bool = False,
    include_discarded: bool = False,
    exclude_id: int | None = None,
    content_group_id: int | None = None,
    content_group_ids: str | None = None,
    select_all_ids: bool = False,
    collections_only: bool = False,
    collection_covers: bool = False,
    paginate_files: bool = False,
    add_to_collection: int | None = None,
    sort: str = "date_desc",
    tag_mode: str = "and",
    cursor: int | None = Query(
        None,
        description="Frozen max media id for this browse session; newer ids stay off the list",
    ),
    seed: int | None = Query(
        None,
        description="Random-sort seed; same seed + filters keeps page order stable across requests",
    ),
    db: Session = Depends(get_db),
) -> MediaListOut:
    query = db.query(MediaItem)
    space_ids = parse_space_ids(content_group_id, content_group_ids)
    space_scope = space_media_ids(db, space_ids) if space_ids else None
    if space_scope is not None:
        query = query.filter(MediaItem.id.in_(space_scope))

    if not include_discarded:
        query = query.filter(MediaItem.is_discarded.is_(False))

    if exclude_id is not None:
        query = query.filter(MediaItem.id != exclude_id)

    if media_type:
        query = query.filter(MediaItem.media_type == media_type)

    matched_ids = media_ids_for_tags(db, _split_csv(tags), tag_mode)
    if matched_ids is not None:
        query = query.filter(MediaItem.id.in_(matched_ids))

    excluded_ids = media_ids_with_excluded_tags(
        db, _split_csv(exclude_tags), _split_csv(exclude_tag_groups)
    )
    if excluded_ids is not None:
        query = query.filter(~MediaItem.id.in_(excluded_ids))

    if unrated_only:
        query = query.filter(~exists().where(Rating.media_id == MediaItem.id))
    elif min_rating:
        query = query.filter(
            MediaItem.id.in_(
                db.query(Rating.media_id)
                .group_by(Rating.media_id)
                .having(func.avg(Rating.score) >= min_rating)
            )
        )

    session_cursor: int | None = None
    if sort != "random":
        if cursor is not None:
            session_cursor = cursor
            query = query.filter(MediaItem.id <= cursor)
        else:
            max_id = query.with_entities(func.max(MediaItem.id)).scalar()
            session_cursor = int(max_id) if max_id is not None else None

    # A group is one display unit at its first member's position: filter out
    # non-anchor members before paging, then splice members behind their anchor.
    if add_to_collection is not None:
        query = query.filter(~exists().where(
            MediaGroupItem.media_id == MediaItem.id,
            MediaGroupItem.group_id == add_to_collection,
        ))
    if collections_only:
        query = query.filter(exists().where(MediaGroupItem.media_id == MediaItem.id))
    if select_all_ids:
        ids = [row[0] for row in query.with_entities(MediaItem.id).order_by(MediaItem.id).all()]
        return MediaListOut(items=[], selection_ids=ids, total=len(ids), page=page, page_size=page_size, cursor=session_cursor)
    base_query = query
    if add_to_collection is None:
        query = query.filter(_unit_filter(db, space_scope))

    start = (page - 1) * page_size

    if sort == "random":
        # Deterministic order in SQL (no full id list in Python). Same seed ⇒ same
        # page slices; OFFSET/LIMIT only materializes the current page of rows.
        mix = int(seed) if seed is not None else random.randrange(1, 0x7FFFFFFF)
        mix = (mix & 0x7FFFFFFF) or 1
        # Seed enters before multiply so different seeds reshuffle strongly.
        order_key = ((MediaItem.id + literal(mix)) * literal(2654435761)) % literal(2147483647)
        order_by = [order_key.asc(), MediaItem.id.asc()]
    else:
        if sort in ("rating_desc", "rating_asc"):
            avg_ratings = (
                db.query(
                    Rating.media_id.label("media_id"),
                    func.avg(Rating.score).label("avg_score"),
                )
                .group_by(Rating.media_id)
                .subquery()
            )
            # Rated files first, then unrated; within rated, sort by average score.
            rated_first = case((avg_ratings.c.avg_score.isnot(None), 0), else_=1)
            score = avg_ratings.c.avg_score
            query = query.outerjoin(avg_ratings, avg_ratings.c.media_id == MediaItem.id)
            order_by = [
                rated_first.asc(),
                score.asc() if sort == "rating_asc" else score.desc(),
                MediaItem.id.desc(),
            ]
        elif sort == "date_asc":
            order_by = [MediaItem.scraped_at.asc(), MediaItem.id.asc()]
        else:
            order_by = [MediaItem.scraped_at.desc(), MediaItem.id.desc()]
    exact_files = paginate_files and not collection_covers and add_to_collection is None
    if exact_files:
        page_items, total = _page_collection_files(db, query, base_query, order_by, start, page_size)
    else:
        total = query.count()
        page_items = query.order_by(*order_by).offset(start).limit(page_size).all()

    # Members visible under the same filters: check only ids the splice needs.
    navigation_ids = None
    if add_to_collection is None and not exact_files:
        expanded = _splice_group_members(db, page_items, visibility_query=base_query)
        if collection_covers:
            navigation_ids = [item.id for item in expanded]
        else:
            page_items = expanded

    return MediaListOut(
        navigation_ids=navigation_ids,
        items=build_media_summaries(
            db, page_items, display_tag_aliases=get_display_tag_aliases()
        ),
        total=total,
        page=page,
        page_size=page_size,
        cursor=session_cursor,
    )


@router.get("/duplicates", response_model=DuplicateReviewOut)
def list_duplicates(db: Session = Depends(get_db)) -> DuplicateReviewOut:
    identical, similar = list_duplicate_groups(db)
    return DuplicateReviewOut(identical=identical, similar=similar)


@router.post("/duplicates/merge", response_model=MediaSummary)
def post_duplicate_merge(
    payload: DuplicateMergeRequest, db: Session = Depends(get_db)
) -> MediaSummary:
    try:
        media = merge_identical(db, payload.keep_id, payload.merge_ids, payload.rating_from_id)
        db.commit()
        return build_media_summary(db, media, display_tag_aliases=get_display_tag_aliases())
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/duplicates/keep", response_model=DuplicateReviewOut)
def post_duplicate_keep(
    payload: DuplicateKeepRequest, db: Session = Depends(get_db)
) -> DuplicateReviewOut:
    try:
        keep_group_members(db, payload.keep_ids, payload.scope_ids)
        db.commit()
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    identical, similar = list_duplicate_groups(db)
    return DuplicateReviewOut(identical=identical, similar=similar)


@router.post("/duplicates/mark", response_model=DuplicateReviewOut)
def post_duplicate_mark_many(
    payload: DuplicateBulkMarkRequest, db: Session = Depends(get_db)
) -> DuplicateReviewOut:
    try:
        mark_related_many(db, payload.ids, payload.kind)
        db.commit()
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    identical, similar = list_duplicate_groups(db)
    return DuplicateReviewOut(identical=identical, similar=similar)


@router.post("/bulk", response_model=MediaBulkActionOut)
def post_bulk_action(
    payload: MediaBulkActionRequest,
    db: Session = Depends(get_db),
) -> MediaBulkActionOut:
    processed, missing, paths = bulk_media_action(db, payload.ids, payload.action)
    db.commit()
    unlink_media_files(paths)
    return MediaBulkActionOut(processed=processed, missing=missing)


@router.post("/bulk-tags", response_model=MediaBulkTagsOut)
def post_bulk_tags(
    payload: MediaBulkTagsRequest,
    db: Session = Depends(get_db),
) -> MediaBulkTagsOut:
    try:
        processed, missing, added = bulk_add_media_tags(db, payload.ids, payload.add)
        db.commit()
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return MediaBulkTagsOut(processed=processed, missing=missing, added_tag_names=added)


@router.get("/{media_id}/duplicate-group", response_model=DuplicateGroupOut)
def get_duplicate_group(media_id: int, db: Session = Depends(get_db)) -> DuplicateGroupOut:
    group = group_for_media(db, media_id)
    if group is None:
        raise HTTPException(status_code=404, detail="No related files")
    return group


@router.get("/groups", response_model=MediaGroupListOut)
def list_media_groups(db: Session = Depends(get_db)) -> MediaGroupListOut:
    return MediaGroupListOut(groups=media_group_service.list_groups(db))


@router.post("/groups", response_model=MediaGroupOut)
def create_media_group(payload: MediaGroupCreateRequest, db: Session = Depends(get_db)):
    try:
        group = media_group_service.create_group(db, payload.ids)
        db.commit()
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return group


@router.get("/groups/{group_id}", response_model=MediaGroupOut)
def get_media_group(group_id: int, db: Session = Depends(get_db)) -> MediaGroupOut:
    group = db.query(MediaGroup).filter(MediaGroup.id == group_id).first()
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")
    return media_group_service._out_for(db, group)


@router.patch("/groups/{group_id}", response_model=MediaGroupOut)
def rename_media_group(group_id: int, payload: MediaGroupRenameRequest, db: Session = Depends(get_db)):
    group = db.get(MediaGroup, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")
    group.name = payload.name.strip() or None
    result = media_group_service._out_for(db, group)
    db.commit()
    return result


@router.post("/groups/{group_id}/items", response_model=MediaGroupOut)
def add_media_group_items(
    group_id: int, payload: MediaGroupAddRequest, db: Session = Depends(get_db)
):
    try:
        group = media_group_service.add_members(db, group_id, payload.ids, payload.position)
        db.commit()
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return group


@router.put("/groups/{group_id}/order", response_model=MediaGroupOut)
def put_media_group_order(
    group_id: int, payload: MediaGroupReorderRequest, db: Session = Depends(get_db)
):
    try:
        group = media_group_service.reorder_members(db, group_id, payload.ids)
        db.commit()
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return group


@router.delete("/groups/{group_id}", status_code=204)
def delete_media_group(group_id: int, db: Session = Depends(get_db)) -> None:
    group = db.query(MediaGroup).filter(MediaGroup.id == group_id).first()
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")
    db.delete(group)
    db.commit()


@router.post("/groups/{group_id}/items/{media_id}/move", response_model=MediaGroupOut)
def post_media_group_member_move(
    group_id: int,
    media_id: int,
    payload: MediaGroupMoveRequest,
    db: Session = Depends(get_db),
):
    try:
        group = media_group_service.move_member(db, group_id, media_id, payload.direction)
        db.commit()
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return group


@router.get("/{media_id}/groups", response_model=MediaGroupListOut)
def get_media_groups_for(media_id: int, db: Session = Depends(get_db)) -> MediaGroupListOut:
    groups = media_group_service.groups_for_media(db, media_id)
    if not groups:
        raise HTTPException(status_code=404, detail="Not in a collection")
    return MediaGroupListOut(groups=groups)


@router.delete("/{media_id}/groups/{group_id}", status_code=204)
def remove_media_from_collection(
    media_id: int, group_id: int, db: Session = Depends(get_db)
) -> None:
    row = (
        db.query(MediaGroupItem)
        .filter(
            MediaGroupItem.media_id == media_id,
            MediaGroupItem.group_id == group_id,
        )
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Not in this collection")
    media_group_service.remove_member(db, media_id, group_id)
    db.commit()


@router.post("/{media_id}/related", response_model=DuplicateGroupOut)
def post_mark_related(
    media_id: int,
    payload: DuplicateMarkRequest,
    db: Session = Depends(get_db),
) -> DuplicateGroupOut:
    try:
        mark_related_to(db, media_id, payload.ids, payload.kind)
        db.commit()
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    group = group_for_media(db, media_id)
    if group is None:
        raise HTTPException(status_code=400, detail="Link did not create a group")
    return group


@router.post("/{media_id}/duplicate", response_model=MediaSummary)
def post_resolve_duplicate(
    media_id: int,
    payload: DuplicateActionRequest,
    db: Session = Depends(get_db),
) -> MediaSummary:
    try:
        media = resolve_duplicate(db, media_id, payload.action)
        db.commit()
        return build_media_summary(db, media, display_tag_aliases=get_display_tag_aliases())
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/{media_id}", response_model=MediaSummary)
def get_media(media_id: int, db: Session = Depends(get_db)) -> MediaSummary:
    media = db.query(MediaItem).filter(MediaItem.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Media not found")
    return build_media_summary(db, media, display_tag_aliases=get_display_tag_aliases())


@router.get("/{media_id}/preview")
def get_media_preview(
    media_id: int,
    size: str = Query("normal"),
    db: Session = Depends(get_db),
):
    """Square JPEG sized for the card grid. Built once and reused from data/previews/."""
    from backend.app.services.preview_cache import ensure_preview

    media = db.query(MediaItem).filter(MediaItem.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Media not found")
    path = absolute_path_for_media(media)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Media file missing on disk")
    try:
        preview = ensure_preview(media.id, path, media.media_type or "image", size)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    # Browser keeps the card JPEG ~1 day; ``v={file_size}`` on the URL busts a replaced file.
    return FileResponse(
        preview,
        media_type="image/jpeg",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.get("/{media_id}/file")
def get_media_file(media_id: int, db: Session = Depends(get_db)):
    """Serve media bytes by id (required for linked local files outside media/)."""
    media = db.query(MediaItem).filter(MediaItem.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Media not found")
    path = absolute_path_for_media(media)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Media file missing on disk")
    return FileResponse(path)


@router.patch("/{media_id}/tags", response_model=MediaSummary)
def patch_media_tags(
    media_id: int,
    payload: MediaTagsUpdate,
    db: Session = Depends(get_db),
) -> MediaSummary:
    try:
        media = update_media_tags(
            db, media_id, payload.add, payload.remove, payload.group_ids
        )
        db.commit()
        return build_media_summary(db, media, display_tag_aliases=get_display_tag_aliases())
    except ValueError as exc:
        detail = str(exc)
        status = 404 if detail == "Media not found" else 400
        raise HTTPException(status_code=status, detail=detail) from exc


@router.post(
    "/{media_id}/refresh-tags",
    response_model=MediaSummary,
    dependencies=[Depends(require_scrape_page)],
)
def post_refresh_tags(media_id: int, db: Session = Depends(get_db)) -> MediaSummary:
    """Fetch tags from linked URLs (JSON API then HTML); does not re-download media."""
    try:
        media = refresh_media_tags(db, media_id)
        db.commit()
        return build_media_summary(db, media, display_tag_aliases=get_display_tag_aliases())
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.patch("/{media_id}/urls", response_model=MediaSummary)
def patch_media_urls(
    media_id: int,
    payload: MediaUrlsUpdate,
    db: Session = Depends(get_db),
) -> MediaSummary:
    try:
        media = update_media_urls(
            db, media_id, payload.add, payload.remove, urls=payload.urls
        )
        db.commit()
        return build_media_summary(db, media, display_tag_aliases=get_display_tag_aliases())
    except ValueError as exc:
        status = 404 if "not found" in str(exc).lower() else 400
        raise HTTPException(status_code=status, detail=str(exc)) from exc


@router.post(
    "/{media_id}/rescrape",
    response_model=MediaSummary,
    dependencies=[Depends(require_scrape_page)],
)
def post_rescrape(media_id: int, db: Session = Depends(get_db)) -> MediaSummary:
    try:
        media = rescrape_media(db, media_id)
        db.commit()
        return build_media_summary(db, media, display_tag_aliases=get_display_tag_aliases())
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.delete("/{media_id}", status_code=204)
def delete_media_endpoint(media_id: int, db: Session = Depends(get_db)) -> None:
    try:
        delete_media(db, media_id)
        db.commit()
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.delete("/{media_id}/local-file", response_model=MediaSummary)
def delete_media_local_file(media_id: int, db: Session = Depends(get_db)) -> MediaSummary:
    """Copy a linked file into the library and delete only the folder original."""
    try:
        media = delete_linked_media_file(db, media_id)
        db.commit()
        return build_media_summary(db, media, display_tag_aliases=get_display_tag_aliases())
    except ValueError as exc:
        detail = str(exc)
        status = 404 if "not found" in detail.lower() else 400
        raise HTTPException(status_code=status, detail=detail) from exc


@router.patch("/{media_id}/discard", response_model=MediaSummary)
def patch_discard(
    media_id: int,
    payload: DiscardUpdate,
    db: Session = Depends(get_db),
) -> MediaSummary:
    media = db.query(MediaItem).filter(MediaItem.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Media not found")
    media.is_discarded = payload.is_discarded
    if payload.is_discarded:
        # Drop similar/identical marks so resolve mode never revisits discarded files.
        media.duplicate_of_id = None
        media.duplicate_kind = None
        db.query(MediaItem).filter(MediaItem.duplicate_of_id == media.id).update(
            {"duplicate_of_id": None, "duplicate_kind": None},
            synchronize_session=False,
        )
        # Leaving a group on discard; a group left with one file dissolves.
        media_group_service.remove_member(db, media.id)
    db.commit()
    return build_media_summary(db, media, display_tag_aliases=get_display_tag_aliases())


@router.put("/{media_id}/rating", response_model=RatingOut)
def put_rating(
    media_id: int,
    payload: RatingUpdate,
    db: Session = Depends(get_db),
) -> RatingOut:
    try:
        result = set_rating(db, media_id, payload.score)
        db.commit()
        return result
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
