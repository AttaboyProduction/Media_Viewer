import { useMemo, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import { createMediaGroup, fetchTags } from '../../api/client'
import type { Tag } from '../../types'
import { t, tf } from '../../i18n'
import { SearchableTagMultiSelect } from '../TagChipSelect'

interface Props {
  extraActions?: ReactNode
  selectedCount: number
  busy: boolean
  onDiscard?: () => void
  onDelete?: () => void
  onMark: (kind: 'identical' | 'similar') => void
  /** When set, shows Add tags for the current selection. */
  onAddTags?: (tagNames: string[]) => void | Promise<void>
  onDownload?: () => void
  onShare?: () => void
  transferMessage?: string | null
  deletePending?: boolean
  markError?: string | null
  /** Library grids link the selection to itself and need two files. */
  markMin?: number
  /** Ordered selected ids (grid order) for creating a collection. */
  selectedIds?: number[]
  /** Current page items, so the selection can be ordered for the group. */
  items?: readonly { id: number }[]
}

/** Selection actions under a media grid. Discard and delete render only when those handlers are set. */
export default function MediaBulkBar({
  extraActions,
  selectedCount,
  busy,
  onDiscard,
  onDelete,
  onMark,
  onAddTags,
  onDownload,
  onShare,
  transferMessage,
  deletePending = false,
  markError,
  markMin = 2,
  selectedIds,
  items,
}: Props) {
  const markDisabled = selectedCount < markMin || busy
  const markTitle =
    selectedCount < markMin
      ? t(markMin === 1 ? 'Select at least one file' : 'Select at least two files')
      : undefined
  const [tagPickerOpen, setTagPickerOpen] = useState(false)
  const [selectedTagIds, setSelectedTagIds] = useState<number[]>([])
  const { data: allTags = [] } = useQuery({
    queryKey: ['tags'],
    queryFn: () => fetchTags(),
    enabled: Boolean(onAddTags) && tagPickerOpen,
  })
  const selectedNames = useMemo(
    () =>
      selectedTagIds
        .map((id) => allTags.find((t: Tag) => t.id === id)?.name)
        .filter((name): name is string => Boolean(name)),
    [allTags, selectedTagIds],
  )

  const applyTags = async () => {
    if (!onAddTags || selectedNames.length === 0 || selectedCount === 0) return
    await onAddTags(selectedNames)
    setSelectedTagIds([])
    setTagPickerOpen(false)
  }

  const showMark = selectedCount >= markMin
  const queryClient = useQueryClient()
  const [groupBusy, setGroupBusy] = useState(false)
  const [groupError, setGroupError] = useState<string | null>(null)
  const showGroup = (selectedIds?.length ?? 0) >= 2 && (selectedIds?.length ?? 0) <= 100

  const handleCreateGroup = async () => {
    if (!selectedIds?.length || !items?.length || groupBusy) return
    const idsInPageOrder = items
      .map((item) => item.id)
      .filter((id) => selectedIds.includes(id))
    const onPage = new Set(idsInPageOrder)
    idsInPageOrder.push(...selectedIds.filter((id) => !onPage.has(id)))
    setGroupBusy(true)
    setGroupError(null)
    try {
      await createMediaGroup(idsInPageOrder)
      queryClient.invalidateQueries({ queryKey: ['media'] })
      queryClient.invalidateQueries({ queryKey: ['media-groups'] })
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : t('Could not create collection'))
    } finally {
      setGroupBusy(false)
    }
  }

  return (
    <div className="recent-scrape-bulk-bar-wrap">
      <div className="recent-scrape-bulk-bar">
        {onDownload && (
          <button
            type="button"
            className="btn btn-small"
            disabled={selectedCount === 0 || busy}
            onClick={onDownload}
          >
            {t('Download')}
          </button>
        )}
        {onShare && (
          <button
            type="button"
            className="btn btn-small"
            disabled={selectedCount === 0 || busy}
            onClick={onShare}
          >
            {t('Share')}
          </button>
        )}
        {onAddTags && (
          <button
            type="button"
            className={`btn btn-small${tagPickerOpen ? ' btn-primary' : ''}`}
            disabled={selectedCount === 0 || busy}
            onClick={() => setTagPickerOpen((open) => !open)}
            aria-expanded={tagPickerOpen}
          >
            {t('Add tags')}
          </button>
        )}
        {showMark && (
          <>
            <span>{t('Mark as')}</span>
            <button
              type="button"
              className="btn btn-small"
              disabled={markDisabled}
              title={markTitle}
              onClick={() => onMark('identical')}
            >
              {t('Identical')}
            </button>
            <button
              type="button"
              className="btn btn-small"
              disabled={markDisabled}
              title={markTitle}
              onClick={() => onMark('similar')}
            >
              {t('Similar')}
            </button>
          </>
        )}
        {showGroup && (
          <button
            type="button"
            className="btn btn-small"
            disabled={busy || groupBusy}
            title={t('Collect these files to view them together')}
            onClick={() => void handleCreateGroup()}
          >
            {groupBusy ? t('Collecting…') : t('Make collection')}
          </button>
        )}
        {groupError && <span className="error">{groupError}</span>}
        {markError && <span className="error">{markError}</span>}
        {transferMessage && <span className="error">{transferMessage}</span>}
        {onDiscard && (
          <button
            type="button"
            className="btn btn-small"
            disabled={selectedCount === 0 || busy}
            onClick={onDiscard}
          >
            {t('Discard')}
          </button>
        )}
        {onDelete && (
          <button
            type="button"
            className="btn btn-small btn-danger"
            disabled={selectedCount === 0 || busy}
            onClick={onDelete}
          >
            {deletePending ? t('Working…') : t('Permanent delete')}
          </button>
        )}
        {extraActions}
      </div>
      {onAddTags && tagPickerOpen && (
        <div className="media-bulk-tag-picker">
          <SearchableTagMultiSelect
            tags={allTags}
            selectedIds={selectedTagIds}
            searchPlaceholder={t('Search tags to add…')}
            onChange={setSelectedTagIds}
          />
          <div className="media-bulk-tag-picker-actions">
            <button
              type="button"
              className="btn btn-small btn-primary"
              disabled={selectedCount === 0 || selectedNames.length === 0 || busy}
              onClick={() => void applyTags()}
            >
              {tf('Add to selected ({count})', { count: selectedNames.length || 0 })}
            </button>
            <button
              type="button"
              className="btn btn-small"
              disabled={busy}
              onClick={() => {
                setTagPickerOpen(false)
                setSelectedTagIds([])
              }}
            >
              {t('Cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
