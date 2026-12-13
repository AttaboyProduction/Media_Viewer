import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  deleteTag,
  fetchAppSettings,
  fetchTagGroups,
  patchTag,
  renameTag,
} from '../api/client'
import { useHorizontalWheelNav } from '../hooks/useHorizontalWheelNav'
import { useAppTags } from '../hooks/useAppTags'
import { usePageClamp } from '../hooks/usePageClamp'
import { usePersistedPageSize } from '../hooks/usePersistedPageSize'
import { useTagSearch } from '../hooks/useTagSearch'
import { DEFAULT_APP_SETTINGS } from '../types/appSettings'
import { t, tf } from '../i18n'
import FormField from '../components/FormField'
import TagAliasCell from '../components/TagAliasCell'
import TagChip, { type TagChipData } from '../components/TagChip'
import TagGroupAssignments from '../components/TagGroupAssignments'
import TagSearchFilters from '../components/TagSearchFilters'
import { useSaveFeedback, withSavedFeedback } from '../context/SaveFeedbackContext'
import { useConfirm } from '../context/ConfirmContext'
import PaginationBar from '../components/list/PaginationBar'
import type { Tag } from '../types'
import {
  formatKeybindDisplay,
  isReservedKeybindKey,
  keybindKeyFromEvent,
  formatKeybindSpec,
} from '../utils/keybind'
import { paginationTotalPages } from '../utils/pagination'
import { applyDenseMoveSortOrder, dropPlacementFromPointer, reorderIdsWithPlacement, setRowDragImage, sortOrderForDrop, type DropPlacement } from '../utils/rowReorder'
import SortableTh, {
  applyColumnDirection,
  columnSortCompare,
  nextColumnSort,
  type SortDirection,
} from '../components/SortableTh'
import { sortTags } from '../utils/tagSort'

type ColumnSortKey = 'order' | 'name' | 'usage' | 'group'

function compareByColumn(a: Tag, b: Tag, key: ColumnSortKey): number {
  if (key === 'name') return a.name.localeCompare(b.name)
  if (key === 'usage') return a.usage_count - b.usage_count || a.name.localeCompare(b.name)
  if (key === 'group') {
    return (
      (a.group?.label ?? '').localeCompare(b.group?.label ?? '') || a.name.localeCompare(b.name)
    )
  }
  return a.sort_order - b.sort_order || a.name.localeCompare(b.name)
}

function sameTagGroup(a: Tag, b: Tag) {
  return (a.group?.id ?? null) === (b.group?.id ?? null)
}

interface KeybindCellProps {
  tag: Tag
  /** All loaded tags: used to reject a key another tag already holds. */
  tags: Tag[]
  onAssign: (tag: Tag, keybind: string) => Promise<unknown>
  onClear: (tag: Tag) => Promise<unknown>
}

function KeybindCell({ tag, tags, onAssign, onClear }: KeybindCellProps) {
  const [capturing, setCapturing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!capturing) return
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setCapturing(false)
        setError(null)
        return
      }
      if (e.key === 'Backspace') {
        setCapturing(false)
        setError(null)
        void onClear(tag)
        return
      }
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
      const capturedKey = keybindKeyFromEvent(e)
      if (!capturedKey) return
      const hasModifier = e.ctrlKey || e.altKey
      if (isReservedKeybindKey(capturedKey, hasModifier)) {
        setError(`"${capturedKey}" is reserved for the viewer`)
        return
      }
      const keybind = formatKeybindSpec({
        key: capturedKey,
        ctrl: e.ctrlKey,
        shift: e.shiftKey,
        alt: e.altKey,
      })
      const other = tags.find((t) => t.id !== tag.id && t.keybind === keybind)
      if (other) {
        setError(`Already used by "${other.name}"`)
        return
      }
      if (keybind === tag.keybind) {
        setCapturing(false)
        setError(null)
        return
      }
      setCapturing(false)
      setError(null)
      void onAssign(tag, keybind).catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Failed to save key')
      })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [capturing, tag, tags, onAssign, onClear])

  if (capturing) {
    return (
      <span className="keybind-cell">
        <span className="keybind-capturing">{t('Press a key… (Esc cancels)')}</span>
        {error && <span className="keybind-error">{error}</span>}
      </span>
    )
  }

  if (!tag.keybind) {
    return (
      <span className="keybind-cell">
        <button
          type="button"
          className="btn btn-small"
          onClick={() => {
            setError(null)
            setCapturing(true)
          }}
          title={t('Assign a keyboard shortcut for this tag')}
        >
          {t('Set key')}
        </button>
        {error && <span className="keybind-error">{error}</span>}
      </span>
    )
  }

  return (
    <span className="keybind-cell">
      <button
        type="button"
        className="btn btn-small"
        onClick={() => {
          setError(null)
          setCapturing(true)
        }}
        title={t('Change this key')}
      >
        <kbd>{formatKeybindDisplay(tag.keybind)}</kbd>
      </button>
      <button
        type="button"
        className="btn btn-small btn-danger keybind-clear"
        onClick={() => {
          setError(null)
          void onClear(tag).catch((err: unknown) => {
            setError(err instanceof Error ? err.message : t('Failed to clear key'))
          })
        }}
        title={t('Remove this key')}
        aria-label={tf('Remove key {key} from {tag}', {
          key: formatKeybindDisplay(tag.keybind),
          tag: tag.name,
        })}
      >
        ×
      </button>
      {error && <span className="keybind-error">{error}</span>}
    </span>
  )
}

export default function TagsPage() {
  const queryClient = useQueryClient()
  const { notifySaved } = useSaveFeedback()
  const { confirm } = useConfirm()

  const { search, matchMode, groupFilterIds, matches, filterProps } = useTagSearch()
  const [groupsExpanded, setGroupsExpanded] = useState(false)
  const [page, setPage] = useState(1)
  const [dragTagId, setDragTagId] = useState<number | null>(null)
  const [previewIds, setPreviewIds] = useState<number[] | null>(null)
  const [dropGuide, setDropGuide] = useState<{ id: number; placement: DropPlacement } | null>(null)
  const dropTargetIdRef = useRef<number | null>(null)
  const dropPlacementRef = useRef<DropPlacement>('before')
  const dragFromIdRef = useRef<number | null>(null)
  const dropHandledRef = useRef(false)

  const { tags, raw } = useAppTags()
  const { data: groups = [] } = useQuery({ queryKey: ['tag-groups'], queryFn: fetchTagGroups })
  const { data: appSettings } = useQuery({
    queryKey: ['app-settings'],
    queryFn: fetchAppSettings,
    staleTime: 60_000,
  })

  const tagsPageSizeOptions =
    appSettings?.tags_page_sizes?.length
      ? appSettings.tags_page_sizes
      : DEFAULT_APP_SETTINGS.tags_page_sizes
  const tagsPageSizeAllowed = [...tagsPageSizeOptions, 0]
  const {
    pageSize,
    ready: pageSizeReady,
    pending: pageSizePending,
    changePageSize,
  } = usePersistedPageSize({
    settings: appSettings,
    settingKey: 'tags_page_size',
    fallback: DEFAULT_APP_SETTINGS.tags_page_size,
    onResetPage: () => setPage(1),
    allowedSizes: tagsPageSizeAllowed,
  })

  const sortMode = appSettings?.tags_sort_mode ?? DEFAULT_APP_SETTINGS.tags_sort_mode

  const [columnSort, setColumnSort] = useState<{
    key: ColumnSortKey
    direction: SortDirection
  } | null>(null)

  const handleColumnSort = (key: ColumnSortKey) => {
    setColumnSort((prev) => nextColumnSort(prev, key))
  }

  const filtered = useMemo(() => {
    const base = sortTags(tags.filter(matches), sortMode)
    if (!columnSort) return base
    return applyColumnDirection(base, columnSort, columnSortCompare(columnSort, compareByColumn))
  }, [tags, matches, sortMode, columnSort])

  const effectivePageSize =
    pageSize === 0 ? Math.max(filtered.length, 1) : (pageSize ?? DEFAULT_APP_SETTINGS.tags_page_size)
  const totalPages = paginationTotalPages(filtered.length, effectivePageSize)

  const pageItems = useMemo(() => {
    const start = (page - 1) * effectivePageSize
    return filtered.slice(start, start + effectivePageSize)
  }, [filtered, page, effectivePageSize])

  const displayItems = useMemo(() => {
    if (!previewIds) return pageItems
    const map = new Map(pageItems.map((tag) => [tag.id, tag]))
    return previewIds.map((id) => map.get(id)).filter((tag): tag is Tag => Boolean(tag))
  }, [pageItems, previewIds])

  useEffect(() => {
    setPage(1)
  }, [search, matchMode, groupFilterIds, columnSort])

  usePageClamp(page, totalPages, setPage)
  const pageRef = useRef<HTMLDivElement>(null)
  useHorizontalWheelNav(pageRef, (direction) => {
    if (direction === 'prev' && page > 1) setPage(page - 1)
    if (direction === 'next' && page < totalPages) setPage(page + 1)
  })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['tags'] })
    queryClient.invalidateQueries({ queryKey: ['tag-groups'] })
    queryClient.invalidateQueries({ queryKey: ['media'] })
  }
  const saveAndInvalidate = async (action: () => Promise<unknown>) => {
    await withSavedFeedback(notifySaved, async () => {
      await action()
      invalidate()
    })
  }

  const saveTagOrder = async (id: number, sortOrder: number) => {
    await withSavedFeedback(notifySaved, async () => {
      queryClient.setQueryData<Tag[]>(['tags', { raw }], (prev) =>
        prev ? applyDenseMoveSortOrder(prev, id, sortOrder, sameTagGroup) : prev,
      )
      await patchTag(id, { sort_order: sortOrder })
      await queryClient.invalidateQueries({ queryKey: ['tags'] })
    })
  }

  const clearDrag = () => {
    setDragTagId(null)
    setPreviewIds(null)
    setDropGuide(null)
    dropTargetIdRef.current = null
    dropPlacementRef.current = 'before'
    dragFromIdRef.current = null
  }

  const commitDragOrder = () => {
    const fromId = dragFromIdRef.current
    const targetId = dropTargetIdRef.current
    const placement = dropPlacementRef.current
    if (fromId == null || targetId == null || fromId === targetId) return
    const dragged = tags.find((t) => t.id === fromId)
    const target = tags.find((t) => t.id === targetId)
    if (!dragged || !target) return
    if (!sameTagGroup(dragged, target)) return
    const nextOrder = sortOrderForDrop(target.sort_order, placement)
    if (nextOrder === dragged.sort_order) return
    void saveTagOrder(fromId, nextOrder)
  }

  const deleteMutation = useMutation({
    mutationFn: deleteTag,
    onSuccess: () => {
      invalidate()
      notifySaved()
    },
  })

  return (
    <div ref={pageRef} className="page">
      <div className="page-header">
        <h2 className="page-title">{t('Tags')}</h2>
        <div className="page-header-actions">
          <Link to="/tags/add" className="btn btn-primary">
            {t('Add tags')}
          </Link>
          <Link to="/tags/groups" className="btn">
            {t('Tag groups')}
          </Link>
          <Link to="/tags/settings" className="btn">
            {t('Tag settings')}
          </Link>
        </div>
      </div>

      <div className="panel">
        <FormField label={t('Search')}>
          <div className="tag-groups-expand">
            <button
              type="button"
              className="btn btn-small"
              aria-expanded={groupsExpanded}
              onClick={() => setGroupsExpanded((prev) => !prev)}
            >
              {groupsExpanded
                ? t('Hide tag groups')
                : tf('Show tag groups ({count})', { count: groups.length })}
            </button>
          </div>
          <TagSearchFilters
            groups={groups}
            placeholder={t('Search tags...')}
            {...filterProps}
            showGroups={groupsExpanded}
          />
        </FormField>

        <div className="table-wrap table-wrap-tag-groups">
          <table>
            <thead>
              <tr>
                <th className="drag-col" aria-label={t('Reorder')} />
                <SortableTh
                  label={t('Order')}
                  columnKey="order"
                  sortKey={columnSort?.key ?? null}
                  direction={columnSort?.direction ?? 'asc'}
                  onSort={handleColumnSort}
                />
                <SortableTh
                  label={t('Name')}
                  columnKey="name"
                  sortKey={columnSort?.key ?? null}
                  direction={columnSort?.direction ?? 'asc'}
                  onSort={handleColumnSort}
                />
                <th>{t('Preview')}</th>
                <SortableTh
                  label={t('Groups')}
                  columnKey="group"
                  sortKey={columnSort?.key ?? null}
                  direction={columnSort?.direction ?? 'asc'}
                  onSort={handleColumnSort}
                />
                <SortableTh
                  label={t('Usage')}
                  columnKey="usage"
                  sortKey={columnSort?.key ?? null}
                  direction={columnSort?.direction ?? 'asc'}
                  onSort={handleColumnSort}
                />
                <th>{t('Key')}</th>
                <th>{t('Aliases')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {displayItems.map((tag) => (
                <tr
                  key={tag.id}
                  className={[
                    dragTagId === tag.id ? 'row-dragging' : '',
                    dropGuide?.id === tag.id ? `drop-guide-${dropGuide.placement}` : '',
                  ]
                    .filter(Boolean)
                    .join(' ') || undefined}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (dragTagId == null || dragTagId === tag.id) return
                    const dragged = tags.find((t) => t.id === dragTagId)
                    if (!dragged || !sameTagGroup(dragged, tag)) {
                      e.dataTransfer.dropEffect = 'none'
                      return
                    }
                    e.dataTransfer.dropEffect = 'move'
                    const placement = dropPlacementFromPointer(
                      e.clientY,
                      e.currentTarget.getBoundingClientRect(),
                    )
                    dropTargetIdRef.current = tag.id
                    dropPlacementRef.current = placement
                    setDropGuide({ id: tag.id, placement })
                    setPreviewIds((prev) => {
                      const base = prev ?? pageItems.map((t) => t.id)
                      return reorderIdsWithPlacement(base, dragTagId, tag.id, placement)
                    })
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    dropHandledRef.current = true
                    if (dragTagId != null && tag.id !== dragTagId) {
                      dropTargetIdRef.current = tag.id
                      dropPlacementRef.current = dropPlacementFromPointer(
                        e.clientY,
                        e.currentTarget.getBoundingClientRect(),
                      )
                    }
                    commitDragOrder()
                    setDragTagId(null)
                    setPreviewIds(null)
                    setDropGuide(null)
                  }}
                >
                  <td className="drag-col">
                    <span
                      className="drag-handle"
                      draggable
                      title={t('Drag to reorder within group')}
                      onDragStart={(e) => {
                        dropHandledRef.current = false
                        dragFromIdRef.current = tag.id
                        dropTargetIdRef.current = null
                        dropPlacementRef.current = 'before'
                        setDragTagId(tag.id)
                        setPreviewIds(pageItems.map((t) => t.id))
                        setDropGuide(null)
                        e.dataTransfer.setData('text/tag-id', String(tag.id))
                        e.dataTransfer.effectAllowed = 'move'
                        setRowDragImage(e, e.currentTarget.closest('tr'))
                      }}
                      onDragEnd={() => {
                        if (!dropHandledRef.current) commitDragOrder()
                        clearDrag()
                        dropHandledRef.current = false
                      }}
                    >
                      ⋮⋮
                    </span>
                  </td>
                  <td>
                    <input
                      type="number"
                      className="order-input"
                      defaultValue={tag.sort_order}
                      key={`order-${tag.id}-${tag.sort_order}`}
                      onBlur={(e) => {
                        const next = Number(e.target.value)
                        if (!Number.isFinite(next) || next === tag.sort_order) return
                        void saveTagOrder(tag.id, next)
                      }}
                    />
                  </td>
                  <td>
                    <input
                      className="inline-name-input"
                      defaultValue={tag.name}
                      onBlur={(e) => {
                        const next = e.target.value.trim()
                        if (!next || next === tag.name) return
                        saveAndInvalidate(() => renameTag(tag.id, next))
                      }}
                    />
                  </td>
                  <td>
                    <TagChip
                      tag={{
                        name: tag.name,
                        color: tag.color,
                        group: tag.group,
                        is_manual: false,
                      } satisfies TagChipData}
                    />
                  </td>
                  <td className="tag-groups-cell">
                    <TagGroupAssignments
                      tag={tag}
                      allGroups={groups}
                      onAddGroup={(groupId) =>
                        saveAndInvalidate(() => patchTag(tag.id, { add_group_ids: [groupId] }))
                      }
                      onRemoveGroup={(groupId) =>
                        saveAndInvalidate(() => patchTag(tag.id, { remove_group_ids: [groupId] }))
                      }
                      onReplaceGroup={(fromId, toId) =>
                        saveAndInvalidate(() =>
                          patchTag(tag.id, { replace_group: { from_id: fromId, to_id: toId } }),
                        )
                      }
                    />
                  </td>
                  <td>{tag.usage_count}</td>
                  <td>
                    <KeybindCell
                      tag={tag}
                      tags={tags}
                      onAssign={async (target, keybind) => {
                        await saveAndInvalidate(() => patchTag(target.id, { keybind }))
                      }}
                      onClear={async (target) => {
                        await saveAndInvalidate(() => patchTag(target.id, { keybind: '' }))
                      }}
                    />
                  </td>
                  <td className="tag-alias-col">
                    <TagAliasCell tag={tag} allTags={tags} />
                  </td>
                  <td className="tag-delete-col">
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      disabled={deleteMutation.isPending}
                      onClick={async () => {
                        const ok = await confirm({
                          title: t('Delete tag'),
                          message: tf('Delete tag "{name}"?', { name: tag.name }),
                          confirmLabel: t('Delete'),
                          danger: true,
                        })
                        if (ok) deleteMutation.mutate(tag.id)
                      }}
                    >
                      {t('Delete')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {filtered.length === 0 && <div className="empty">{t('No tags match your filters.')}</div>}

        {filtered.length > 0 && (
          <PaginationBar
            page={page}
            totalPages={totalPages}
            shown={pageItems.length}
            total={filtered.length}
            noun="tags"
            className="tags-pagination"
            onPageChange={setPage}
            pageSize={pageSize ?? DEFAULT_APP_SETTINGS.tags_page_size}
            pageSizeOptions={[
              ...tagsPageSizeOptions,
              { value: 0, label: t('All') },
            ]}
            pageSizeLabel={t('Per page')}
            onPageSizeChange={changePageSize}
            pageSizeDisabled={!pageSizeReady || pageSizePending}
          />
        )}
      </div>
    </div>
  )
}
