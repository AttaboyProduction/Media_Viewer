import { t, tf } from '../i18n'
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import { keepDuplicates, mergeDuplicates, resolveDuplicate, createMediaGroup } from '../api/client'
import { useConfirm } from '../context/ConfirmContext'
import type { DuplicateGroup, MediaItem } from '../types'
import ContentHideMedia from './ContentHideMedia'
import MediaCardThumb from './MediaCardThumb'
import MediaDetailModal from './MediaDetailModal'

function formatSize(bytes: number | null) {
  if (bytes == null || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function Preview({
  item,
  selected,
  onOpen,
}: {
  item: MediaItem
  selected: boolean
  onOpen?: (id: number) => void
}) {
  const thumb = (
    <ContentHideMedia item={item}>
      <MediaCardThumb item={item} size="large" alt={item.source_post_id} />
    </ContentHideMedia>
  )
  return (
    <div className={`duplicate-preview${selected ? ' selected' : ''}`}>
      {onOpen ? (
        <button
          type="button"
          className="duplicate-preview-open"
          title={t('Open to compare in the viewer')}
          aria-label={tf('Open file {id} to compare', { id: item.source_post_id })}
          onClick={() => onOpen(item.id)}
        >
          {thumb}
        </button>
      ) : (
        thumb
      )}
      <div className="media-card-meta">
        #{item.source_post_id} · {item.media_type}
        {formatSize(item.file_size) ? ` · ${formatSize(item.file_size)}` : ''}
        {item.rating.my_rating != null ? ` · ${item.rating.my_rating}★` : ''}
        {item.is_discarded ? ` · ${t('discarded')}` : ''}
      </div>
    </div>
  )
}

/** Prefer larger file_size; tie → lower id. */
export function largestDuplicateId(items: MediaItem[]) {
  return [...items].sort((a, b) => (b.file_size ?? 0) - (a.file_size ?? 0) || a.id - b.id)[0].id
}

export default function DuplicateGroupCard({
  group,
  kind,
  wizard = false,
}: {
  group: DuplicateGroup
  kind: 'identical' | 'similar'
  /** One-group resolve overlay: Auto-resolve larger + start keep-selected for similar. */
  wizard?: boolean
}) {
  const queryClient = useQueryClient()
  const { confirm } = useConfirm()
  const [keepId, setKeepId] = useState(() => largestDuplicateId(group.items))
  const rated = useMemo(
    () => group.items.filter((item) => item.rating.my_rating != null),
    [group.items],
  )
  const [ratingFrom, setRatingFrom] = useState<number | ''>(
    rated.length > 1 ? rated[0].id : '',
  )
  const [pickingKeep, setPickingKeep] = useState(() => wizard && kind === 'similar')
  const [checkedKeep, setCheckedKeep] = useState<number[]>(() => group.items.map((item) => item.id))
  const [compareId, setCompareId] = useState<number | null>(null)
  const compareIds = useMemo(() => group.items.map((item) => item.id), [group.items])

  useEffect(() => {
    if (wizard && kind === 'similar') setPickingKeep(true)
  }, [wizard, kind, group.primary_id])

  useEffect(() => {
    if (compareId != null && !compareIds.includes(compareId)) {
      setCompareId(null)
    }
  }, [compareId, compareIds])

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['duplicates'] })
    queryClient.invalidateQueries({ queryKey: ['duplicate-group'] })
    queryClient.invalidateQueries({ queryKey: ['media'] })
    queryClient.invalidateQueries({ queryKey: ['scrape-recent-media'] })
    queryClient.invalidateQueries({ queryKey: ['scrape-status'] })
  }

  const resolve = useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'keep_both' | 'discard' }) =>
      resolveDuplicate(id, action),
    onSuccess: invalidate,
  })
  const merge = useMutation({
    mutationFn: (payload: {
      keep_id: number
      merge_ids: number[]
      rating_from_id: number | null
      kind: 'identical' | 'similar'
    }) => mergeDuplicates(payload),
    onSuccess: invalidate,
  })
  const keep = useMutation({
    mutationFn: (ids: number[]) =>
      keepDuplicates(
        ids,
        group.items.map((item) => item.id),
      ),
    onSuccess: invalidate,
  })
  const makeGroup = useMutation({
    mutationFn: () =>
      createMediaGroup(group.items.filter((item) => !item.is_discarded).map((item) => item.id)),
    onSuccess: invalidate,
  })

  const busy = resolve.isPending || merge.isPending || keep.isPending || makeGroup.isPending
  const canMerge = group.items.length >= 2
  const canGroup =
    kind === 'similar' &&
    group.items.filter((item) => !item.is_discarded).length >= 2

  const mergeInto = (targetId: number) => {
    merge.mutate({
      keep_id: targetId,
      merge_ids: group.items.filter((item) => item.id !== targetId).map((item) => item.id),
      rating_from_id: ratingFrom === '' ? null : ratingFrom,
      kind,
    })
  }

  const mergeSelected = async () => {
    if (kind === 'identical' || await confirm({
      title: t('Merge into selected'),
      message: t('Keep the selected file, merge the group’s tags and source links into it, and discard the other files?'),
      confirmLabel: t('Merge into selected'),
      danger: true,
    })) {
      mergeInto(keepId)
    }
  }

  const autoResolveLarger = async () => {
    const targetId = largestDuplicateId(group.items)
    if (await confirm({
      title: t('Auto-resolve (keep larger)'),
      message: t('Keep the largest file, merge the group’s tags and source links into it, and discard the other files?'),
      confirmLabel: t('Auto-resolve (keep larger)'),
      danger: true,
    })) {
      mergeInto(targetId)
    }
  }

  return (
    <div className="duplicate-group">
      <div className="duplicate-group-grid">
        {group.items.map((item) => {
          return (
            <div key={item.id} className="duplicate-col">
              {canMerge && (
                <label className="duplicate-keep">
                  <input
                    type="radio"
                    name={`keep-${group.primary_id}-${kind}`}
                    checked={keepId === item.id}
                    onChange={() => setKeepId(item.id)}
                  />
                  {kind === 'similar' ? t('Merge into this file') : t('Keep this')}
                </label>
              )}
              {pickingKeep && (
                <label className="duplicate-keep">
                  <input
                    type="checkbox"
                    checked={checkedKeep.includes(item.id)}
                    onChange={() =>
                      setCheckedKeep((prev) =>
                        prev.includes(item.id)
                          ? prev.filter((id) => id !== item.id)
                          : [...prev, item.id],
                      )
                    }
                  />
                  {t('Keep')}
                </label>
              )}
              {!canMerge && !pickingKeep && (
                <h3>{item.id === group.primary_id ? t('Existing') : t('Match')}</h3>
              )}
              <Preview
                item={item}
                selected={canMerge && keepId === item.id}
                onOpen={setCompareId}
              />
              <div className="duplicate-item-actions">
                <button
                  type="button"
                  className="btn btn-small btn-danger"
                  disabled={busy}
                  onClick={() => resolve.mutate({ id: item.id, action: 'discard' })}
                >
                  {t('Discard')}
                </button>
              </div>
            </div>
          )
        })}
      </div>
      <div className="actions">
        {canMerge && rated.length > 1 && (
            <label className="duplicate-rating-pick">
              {t('Rating to keep')}
              <select
                value={ratingFrom}
                onChange={(e) => setRatingFrom(e.target.value ? Number(e.target.value) : '')}
              >
                {rated.map((item) => (
                  <option key={item.id} value={item.id}>
                    #{item.source_post_id} ({item.rating.my_rating})
                  </option>
                ))}
              </select>
            </label>
        )}
        {canMerge && wizard && kind === 'identical' && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || group.items.length < 2}
            onClick={autoResolveLarger}
          >
            {merge.isPending ? t('Merging…') : t('Auto-resolve (keep larger)')}
          </button>
        )}
        {canMerge && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || group.items.every((item) => item.id === keepId)}
            onClick={mergeSelected}
          >
            {merge.isPending && (!wizard || kind === 'similar') ? t('Merging…') : t('Merge into selected')}
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => keep.mutate(group.items.map((item) => item.id))}
          title={t('Keep every file in this group; they will not show as similar/identical again')}
        >
          {t('Keep all')}
        </button>
        {canGroup && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            title={t(
              'Keep every file and collect them so they are viewed together (order follows the review card)',
            )}
            onClick={() => makeGroup.mutate()}
          >
            {makeGroup.isPending ? t('Collecting…') : t('Make collection')}
          </button>
        )}
        {pickingKeep ? (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || checkedKeep.length === 0}
              onClick={() => keep.mutate(checkedKeep)}
              title={t('Keep checked files; discard the rest of this group')}
            >
              {t('Keep selected, discard the rest')}
            </button>
            {!wizard && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => setPickingKeep(false)}
              >
                {t('Cancel')}
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => setPickingKeep(true)}
            title={t('Choose which files to keep; unchecked files in this group are discarded')}
          >
            {t('Keep selected, discard the rest')}
          </button>
        )}
      </div>
      {merge.isError && (
        <p className="error">{merge.error instanceof Error ? merge.error.message : t('Merge failed')}</p>
      )}
      {keep.isError && (
        <p className="error">{keep.error instanceof Error ? keep.error.message : t('Keep failed')}</p>
      )}
      {makeGroup.isError && (
        <p className="error">
          {makeGroup.error instanceof Error ? makeGroup.error.message : t('Could not create collection')}
        </p>
      )}
      {resolve.isError && (
        <p className="error">
          {resolve.error instanceof Error ? resolve.error.message : t('Action failed')}
        </p>
      )}
      {compareId !== null ? (
        <MediaDetailModal
          mediaId={compareId}
          fileIndex={Math.max(0, compareIds.indexOf(compareId))}
          fileTotal={compareIds.length}
          canPrev={compareIds.indexOf(compareId) > 0}
          canNext={compareIds.indexOf(compareId) < compareIds.length - 1}
          stackElevated
          onClose={() => {
            setCompareId(null)
            invalidate()
          }}
          onNavigateAdjacent={(direction) => {
            const index = compareIds.indexOf(compareId)
            if (index < 0) return
            const next = direction === 'prev' ? index - 1 : index + 1
            if (next >= 0 && next < compareIds.length) {
              setCompareId(compareIds[next])
            }
          }}
        />
      ) : null}
    </div>
  )
}
