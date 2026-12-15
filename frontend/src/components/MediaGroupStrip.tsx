import { useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import {
  addToMediaGroup,
  deleteMediaGroup,
  fetchMedia,
  fetchMediaGroupsFor,
  reorderMediaGroup,
  renameMediaGroup,
  moveMediaGroupMember,
  removeFromMediaCollection,
} from '../api/client'
import type { MediaItem, MediaGroup } from '../types'
import { t } from '../i18n'
import { useConfirm } from '../context/ConfirmContext'
import ContentHideMedia from './ContentHideMedia'
import MediaCardThumb from './MediaCardThumb'

function MediaGroupStripOne({
  group,
  busy,
  expanded,
  onToggle,
  onOpenMember,
}: {
  group: MediaGroup
  busy: boolean
  expanded: boolean
  onToggle: () => void
  onOpenMember?: (id: number) => void
}) {
  const queryClient = useQueryClient()
  const { confirm } = useConfirm()
  const detailsId = useId()

  const invalidate = () => {
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: ['media-group'] }),
      queryClient.invalidateQueries({ queryKey: ['media'] }),
      queryClient.invalidateQueries({ queryKey: ['media-groups'] }),
    ])
  }

  const move = useMutation({
    mutationFn: ({ id, direction }: { id: number; direction: 'earlier' | 'later' }) =>
      moveMediaGroupMember(group.id, id, direction),
    onSuccess: invalidate,
  })
  const remove = useMutation({
    mutationFn: (id: number) => removeFromMediaCollection(id, group.id),
    onSuccess: invalidate,
  })

  const setPosition = useMutation({
    mutationFn: ({ id, position }: { id: number; position: number }) => {
      const ids = group.items.map((item) => item.id).filter((itemId) => itemId !== id)
      ids.splice(position - 1, 0, id)
      return reorderMediaGroup(group.id, ids)
    },
    onSuccess: invalidate,
  })
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  const rename = useMutation({
    mutationFn: (name: string) => renameMediaGroup(group.id, name),
    onSuccess: async () => {
      await invalidate()
      setNameDraft(null)
    },
  })
  const sort = useMutation({
    mutationFn: () => {
      const date = (item: MediaItem) => Date.parse(item.source_posted_at ?? item.scraped_at)
      const ordered = [...group.items].sort((a, b) => date(a) - date(b) || a.id - b.id)
      return reorderMediaGroup(group.id, ordered.map((item) => item.id))
    },
    onSuccess: invalidate,
  })
  const add = useMutation({
    mutationFn: (id: number) => addToMediaGroup(group.id, [id]),
    onSuccess: invalidate,
  })
  const [pickerOpen, setPickerOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const results = useQuery({
    queryKey: ['media', 'collection-picker', group.id, search, page],
    queryFn: () => fetchMedia({
      page,
      page_size: 6,
      tags: search.split(',').map((tag) => tag.trim()).filter(Boolean),
      add_to_collection: group.id,
    }),
    enabled: pickerOpen,
  })
  const deleteCollection = useMutation({
    mutationFn: () => deleteMediaGroup(group.id),
    onSuccess: invalidate,
  })
  const stripBusy = busy || move.isPending || remove.isPending || sort.isPending || add.isPending || setPosition.isPending || rename.isPending || deleteCollection.isPending
  const [draggedId, setDraggedId] = useState<number | null>(null)
  const [dropTargetId, setDropTargetId] = useState<number | null>(null)

  const clearDrag = () => {
    setDraggedId(null)
    setDropTargetId(null)
  }

  return (
    <div className={expanded ? 'media-group-strip media-group-strip-expanded' : 'media-group-strip'}>
      <div className="media-group-header">
        <h3>
          <button type="button" className="btn btn-small" aria-expanded={expanded}
            aria-controls={detailsId} onClick={onToggle}>
            <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>{" "}
          {group.name || t('Collection')}{' '}
          <span className="media-group-count">
            ({group.items.length}
            {' '}
            {t('files')})
          </span>
          </button>
        </h3>
        {expanded && <div className="media-group-cell-actions">
          {nameDraft === null && (
            <button type="button" className="btn btn-small" disabled={stripBusy} onClick={() => setNameDraft(group.name ?? '')}>
              {t('Rename collection')}
            </button>
          )}
          <button type="button" className="btn btn-small" disabled={stripBusy} onClick={() => sort.mutate()}>
            {t('Sort oldest first')}
          </button>
          <button type="button" className="btn btn-small" disabled={stripBusy} aria-expanded={pickerOpen} onClick={() => setPickerOpen(!pickerOpen)}>
            {t('Add files')}
          </button>
          <button type="button" className="btn btn-small btn-danger" disabled={stripBusy} onClick={async () => {
            if (await confirm({
              title: t('Delete collection?'),
              message: t('The files will stay in your library.'),
              confirmLabel: t('Delete collection'),
              danger: true,
            })) deleteCollection.mutate()
          }}>
            {t('Delete collection')}
          </button>
        </div>}
      </div>
      <div id={detailsId} hidden={!expanded}>
        {nameDraft !== null && (
          <form className="media-group-cell-actions" onSubmit={(event) => {
            event.preventDefault()
            rename.mutate(nameDraft)
          }}>
            <input autoFocus aria-label={t('Collection name')} maxLength={120} value={nameDraft}
              disabled={rename.isPending} onChange={(event) => setNameDraft(event.target.value)} />
            <button type="submit" className="btn btn-small" disabled={rename.isPending}>{t('Save')}</button>
            <button type="button" className="btn btn-small" disabled={rename.isPending} onClick={() => setNameDraft(null)}>{t('Cancel')}</button>
          </form>
        )}
        {pickerOpen && (
          <div>
            <input
              type="search"
              aria-label={t('Search by tags')}
              placeholder={t('Search by tags')}
              value={search}
              onChange={(event) => { setSearch(event.target.value); setPage(1) }}
            />
            {results.isFetching && <p role="status">{t('Loading…')}</p>}
            {results.isError && <p className="error">{t('Collection search failed')}</p>}
            {results.isSuccess && results.data.items.length === 0 && <p>{t('No matching files')}</p>}
            <div className="media-group-strip-row">
              {results.data?.items.map((item) => (
                <div key={item.id} className="media-group-cell">
                  <ContentHideMedia item={item}>
                    <MediaCardThumb item={item} size="compact" alt={item.source_post_id} />
                  </ContentHideMedia>
                  <button type="button" className="btn btn-small" disabled={stripBusy} onClick={() => add.mutate(item.id)}>
                    {t('Add')} #{item.id}
                  </button>
                </div>
              ))}
            </div>
            <button type="button" className="btn btn-small" disabled={page === 1} onClick={() => setPage(page - 1)}>{t('Previous')}</button>
            <button type="button" className="btn btn-small" disabled={!results.data || page * 6 >= results.data.total} onClick={() => setPage(page + 1)}>{t('Next')}</button>
          </div>
        )}
        <div className="media-group-strip-row">
          {group.items.map((item: MediaItem, index: number) => (
            <div
              key={item.id}
              className={`media-group-cell${dropTargetId === item.id ? ' media-group-drop-target' : ''}`}
              onDragOver={(event) => {
                if (stripBusy || draggedId === null || draggedId === item.id) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                setDropTargetId(item.id)
              }}
              onDragLeave={(event) => {
                if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
                setDropTargetId((target) => target === item.id ? null : target)
              }}
              onDrop={(event) => {
                if (stripBusy || draggedId === null || draggedId === item.id) return
                event.preventDefault()
                setPosition.mutate({ id: draggedId, position: index + 1 })
                clearDrag()
              }}
            >
              <div className="media-group-order">
                <span
                  className="media-group-drag-handle"
                  draggable={!stripBusy}
                  title={t('Drag to reorder')}
                  aria-hidden="true"
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('text/plain', String(item.id))
                    setDraggedId(item.id)
                  }}
                  onDragEnd={clearDrag}
                >
                  ⠿
                </span>{' '}
                <select
                  aria-label={`${t('Collection position')} #${item.id}`}
                  title={t('Collection position')}
                  value={index + 1}
                  disabled={stripBusy}
                  onChange={(event) => setPosition.mutate({ id: item.id, position: Number(event.target.value) })}
                >
                  {group.items.map((member, slot) => (
                    <option key={member.id} value={slot + 1}>{slot + 1}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-small btn-compact"
                  disabled={stripBusy || index === 0}
                  title={t('Move earlier')}
                  aria-label={t('Move earlier')}
                  onClick={() => move.mutate({ id: item.id, direction: 'earlier' })}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="btn btn-small btn-compact"
                  disabled={stripBusy || index === group.items.length - 1}
                  title={t('Move later')}
                  aria-label={t('Move later')}
                  onClick={() => move.mutate({ id: item.id, direction: 'later' })}
                >
                  ›
                </button>
                <button
                  type="button"
                  className="btn btn-small btn-compact btn-danger"
                  disabled={stripBusy}
                  title={t('Remove from collection')}
                  onClick={() => remove.mutate(item.id)}
                >
                  ×
                </button>
              </div>
              <button
                type="button"
                className="media-group-thumb"
                title={t('Open to view')}
                onClick={() => onOpenMember?.(item.id)}
              >
                <ContentHideMedia item={item}>
                  <MediaCardThumb item={item} size="compact" alt={item.source_post_id} />
                </ContentHideMedia>
              </button>
            </div>
          ))}
        </div>
        {(move.isError || remove.isError || sort.isError || add.isError || setPosition.isError || rename.isError || deleteCollection.isError) && (
          <p className="error">{t('Collection update failed')}</p>
        )}
      </div>
    </div>
  )
}

/** Strips of every collection the open file belongs to: reorder, remove, see position. */
export default function MediaGroupStrip({
  mediaId,
  onOpenMember,
}: {
  mediaId: number
  onOpenMember?: (id: number) => void
}) {
  const [expandedGroups, setExpandedGroups] = useState<Set<number>>(() => new Set())
  const { data, isLoading, error } = useQuery({
    queryKey: ['media-group', mediaId],
    queryFn: () => fetchMediaGroupsFor(mediaId),
  })

  if (isLoading || error || !data || data.groups.length === 0) return null
  const firstGroupId = data.groups[0].id
  const groups = [
    ...data.groups.filter((group) => expandedGroups.has(group.id)),
    ...data.groups.filter((group) => !expandedGroups.has(group.id)),
  ]

  return (
    <details
      className="media-groups-section"
      onToggle={(event) => {
        if (event.currentTarget.open) setExpandedGroups(new Set([firstGroupId]))
      }}
    >
      <summary>{t('Collections')} ({groups.length})</summary>
      <div className="media-groups-layout">
      {groups.map((group) => (
        <MediaGroupStripOne
          key={group.id}
          group={group}
          busy={false}
          expanded={expandedGroups.has(group.id)}
          onToggle={() => setExpandedGroups((current) => {
            const next = new Set(current)
            if (next.has(group.id)) next.delete(group.id)
            else next.add(group.id)
            return next
          })}
          onOpenMember={onOpenMember}
        />
      ))}
      </div>
    </details>
  )
}
