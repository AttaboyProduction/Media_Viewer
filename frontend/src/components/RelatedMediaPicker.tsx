import { t } from '../i18n'
import { useCallback, useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { fetchAppSettings, fetchMedia, fetchMediaById, markRelated, type TagMatchMode } from '../api/client'
import { useConfirm } from '../context/ConfirmContext'
import { useMediaMultiSelect } from '../hooks/useMediaMultiSelect'
import { usePageClamp } from '../hooks/usePageClamp'
import { usePreviewPageWindow } from '../hooks/usePreviewPageWindow'
import { useSuppressPageSwitchDim } from '../hooks/useSuppressPageSwitchDim'
import type { MediaItem } from '../types'
import { excludeGroupsForMediaQuery, excludeTagsForMediaQuery } from '../utils/contentHide'
import { parseCommaSeparatedTags } from '../utils/tagList'
import { DEFAULT_APP_SETTINGS } from '../types/appSettings'
import { paginationTotalPages } from '../utils/pagination'
import ContentHideMedia from './ContentHideMedia'
import MediaCardThumb from './MediaCardThumb'
import MediaBulkBar from './list/MediaBulkBar'
import { useMediaBulkActions } from '../hooks/useMediaBulkActions'
import MediaCollectionView from './list/MediaCollectionView'

const PAGE_SIZE = 6

function RelatedCard({
  item,
  selectMode,
  selected,
  onSelectPointerDown,
}: {
  item: MediaItem
  selectMode: boolean
  selected: boolean
  onSelectPointerDown: (event: ReactMouseEvent, id: number) => void
}) {
  return (
    <div
      className={`media-card${selected ? ' media-card-selected' : ''}${selectMode ? ' media-card-selecting' : ''}`}
      data-select-id={selectMode ? item.id : undefined}
      onMouseDown={selectMode ? (event) => onSelectPointerDown(event, item.id) : undefined}
    >
      {selectMode && (
        <label className="recent-scrape-select">
          <input
            type="checkbox"
            checked={selected}
            readOnly
            tabIndex={-1}
            aria-label={`Select #${item.id}`}
            onMouseDown={(event) => onSelectPointerDown(event, item.id)}
          />
        </label>
      )}
      <ContentHideMedia item={item} revealOnClick={!selectMode}>
        <MediaCardThumb item={item} size="compact" />
      </ContentHideMedia>
      <div className="media-card-meta">
        {item.id} · #{item.source_post_id} · {item.media_type}
        {item.is_discarded ? ' · discarded' : ''}
      </div>
    </div>
  )
}

/** Library grid for linking other files to the open one. Tags start as the open file's tags. */
export default function RelatedMediaPicker({
  sourceId,
  initialTags,
  collection,
}: {
  sourceId: number
  initialTags: string[]
  collection?: {
    id?: number
    loadSuggestions?: (id: number, limit: number, direction: 'after' | 'before') => Promise<number[]>
    busy: boolean
    actionLabel: string
    selector: ReactNode
    onSave: (ids: number[]) => void
  }
}) {
  const queryClient = useQueryClient()
  const { confirm } = useConfirm()
  const collectionFilter = collection ? collection.id ?? 0 : undefined
  const [browseLibrary, setBrowseLibrary] = useState(false)
  const [suggestionDirection, setSuggestionDirection] = useState<'after' | 'before'>('after')
  const [selectedTags, setSelectedTags] = useState<string[]>(initialTags)
  const [tagMode, setTagMode] = useState<TagMatchMode>('and')
  const [page, setPage] = useState(1)
  const [tagsExpanded, setTagsExpanded] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(!!collection)
  const [localId, setLocalId] = useState('')
  const [kind, setKind] = useState<'identical' | 'similar'>('identical')
  const [hideExcluded, setHideExcluded] = useState<boolean | null>(null)

  const { data: appSettings } = useQuery({
    queryKey: ['app-settings'],
    queryFn: fetchAppSettings,
    staleTime: 60_000,
  })
  const hiddenTagNames = useMemo(
    () => parseCommaSeparatedTags(appSettings?.viewer_exclude_tags ?? ''),
    [appSettings?.viewer_exclude_tags],
  )
  const hiddenGroupKeys = useMemo(
    () => parseCommaSeparatedTags(appSettings?.viewer_exclude_tag_groups ?? ''),
    [appSettings?.viewer_exclude_tag_groups],
  )
  const hasHiddenConfig = hiddenTagNames.length > 0 || hiddenGroupKeys.length > 0
  const prefs = appSettings ?? DEFAULT_APP_SETTINGS
  const mediaExcludeGroups = useMemo(
    () => excludeGroupsForMediaQuery(
      selectedTags, hideExcluded ? hiddenGroupKeys : undefined, prefs.content_hide_rules, prefs.content_hide_revealed_rule_ids,
    ),
    [selectedTags, hideExcluded, hiddenGroupKeys, prefs.content_hide_rules, prefs.content_hide_revealed_rule_ids],
  )
  const mediaExcludeTags = useMemo(
    () =>
      excludeTagsForMediaQuery(
        selectedTags,
        hideExcluded ? hiddenTagNames : undefined,
        prefs.content_hide_rules,
        prefs.content_hide_revealed_rule_ids,
      ),
    [
      selectedTags,
      hideExcluded,
      hiddenTagNames,
      prefs.content_hide_rules,
      prefs.content_hide_revealed_rule_ids,
    ],
  )

  useEffect(() => {
    if (!appSettings || hideExcluded !== null) return
    setHideExcluded(appSettings.viewer_hide_excluded_tags)
  }, [appSettings, hideExcluded])

  const showSuggestions = !!collection?.loadSuggestions && !browseLibrary && selectedTags.length === 0
  const suggestions = useQuery({
    queryKey: ['media', 'collection-suggestions', sourceId, suggestionDirection],
    enabled: showSuggestions,
    queryFn: async () => {
      const ids = await collection?.loadSuggestions?.(sourceId, PAGE_SIZE, suggestionDirection) ?? []
      const items = (await Promise.all(ids.map(fetchMediaById))).filter((item) => !item.is_discarded)
      return { items, total: items.length, page: 1 }
    },
  })
  const library = useQuery({
    queryKey: [
      'related-pick',
      collectionFilter,
      sourceId,
      page,
      selectedTags,
      tagMode,
      hideExcluded,
      hiddenTagNames,
      mediaExcludeGroups,
      mediaExcludeTags,
    ],
    queryFn: () =>
      fetchMedia({
        page,
        page_size: PAGE_SIZE,
        tags: selectedTags,
        tag_mode: tagMode,
        sort: 'date_desc',
        include_discarded: collectionFilter === undefined,
        add_to_collection: collectionFilter,
        exclude_id: sourceId,
        exclude_tags: mediaExcludeTags,
        exclude_tag_groups: mediaExcludeGroups,
      }),
    enabled: pickerOpen && hideExcluded !== null && !showSuggestions,
  })
  const { data, isLoading, isFetching, error } = showSuggestions ? suggestions : library

  const items = data?.items ?? []
  const pageIds = items.map((item) => item.id)
  const {
    selectMode: manuallySelecting,
    selectedIds,
    setSelectedIds,
    onSelectPointerDown,
    clearSelection,
    enterSelectMode,
    exitSelectMode,
  } = useMediaMultiSelect(pageIds)

  const selectMode = !!collection || manuallySelecting
  useEffect(() => {
    if (collectionFilter !== undefined) enterSelectMode()
  }, [collectionFilter, enterSelectMode])

  // Keep Select across pages; clear when the filtered set changes.
  useEffect(() => {
    if (collectionFilter === undefined) clearSelection()
  }, [selectedTags, tagMode, hideExcluded, clearSelection, collectionFilter])

  const totalPages = data ? paginationTotalPages(data.total, PAGE_SIZE) : 1
  usePageClamp(page, data ? totalPages : page, setPage)
  const dimRelatedGrid = useSuppressPageSwitchDim(page, data?.page, isFetching)
  const fetchPreviewPage = useCallback(
    (target: number) =>
      queryClient.fetchQuery({
        queryKey: [
          'related-pick',
          collectionFilter,
          sourceId,
          target,
          selectedTags,
          tagMode,
          hideExcluded,
          hiddenTagNames,
          mediaExcludeGroups,
          mediaExcludeTags,
        ],
        queryFn: () =>
          fetchMedia({
            page: target,
            page_size: PAGE_SIZE,
            tags: selectedTags,
            tag_mode: tagMode,
            sort: 'date_desc',
            include_discarded: collectionFilter === undefined,
            add_to_collection: collectionFilter,
            exclude_id: sourceId,
            exclude_tags: mediaExcludeTags,
            exclude_tag_groups: mediaExcludeGroups,
          }),
      }),
    [
      queryClient,
      collectionFilter,
      sourceId,
      selectedTags,
      tagMode,
      hideExcluded,
      hiddenTagNames,
      mediaExcludeGroups,
      mediaExcludeTags,
    ],
  )
  usePreviewPageWindow({
    scope: 'related-pick',
    enabled: pickerOpen && !showSuggestions && hideExcluded !== null && data?.page === page,
    sessionKey: JSON.stringify({
      sourceId,
      selectedTags,
      tagMode,
      hideExcluded,
      hiddenTagNames,
      mediaExcludeGroups,
      mediaExcludeTags,
    }),
    page,
    totalPages,
    currentItems: data?.page === page ? data.items : undefined,
    previewSize: 'compact',
    fetchPage: fetchPreviewPage,
  })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['duplicate-group'] })
    queryClient.invalidateQueries({ queryKey: ['duplicates'] })
    queryClient.invalidateQueries({ queryKey: ['media'] })
    queryClient.invalidateQueries({ queryKey: ['related-pick'] })
  }

  const addMutation = useMutation({
    mutationFn: (ids: number[]) => markRelated(sourceId, ids, kind),
    onSuccess: () => {
      setLocalId('')
      invalidate()
    },
  })

  const markMutation = useMutation({
    mutationFn: ({ ids, markKind }: { ids: number[]; markKind: 'identical' | 'similar' }) =>
      markRelated(sourceId, ids, markKind),
    onSuccess: () => setSelectedIds([]),
    onSettled: invalidate,
  })

  const parsedId = /^\d+$/.test(localId) ? Number(localId) : null
  const {
    bulkBusy: transferBusy,
    handleBulkDownload,
    handleBulkShare,
    transferMessage,
  } = useMediaBulkActions({
    selectedIds,
    items,
    clearSelectedIds: () => setSelectedIds([]),
    setSelectedIds,
  })
  const markBusy = addMutation.isPending || markMutation.isPending || transferBusy

  const openPicker = () => {
    setPickerOpen(true)
    enterSelectMode()
  }

  const closePicker = () => {
    setPickerOpen(false)
    exitSelectMode()
  }

  const handleMarkSelected = async (markKind: 'identical' | 'similar') => {
    if (selectedIds.length < 1) return
    const ok = await confirm({
      title: markKind === 'identical' ? 'Mark as identical?' : 'Mark as similar?',
      message: `Link ${selectedIds.length} file(s) to this one as ${markKind}. The earliest file stays the primary.`,
      confirmLabel: 'Mark',
    })
    if (ok) markMutation.mutate({ ids: [...selectedIds], markKind })
  }

  const markError =
    markMutation.isError && markMutation.error instanceof Error
      ? markMutation.error.message
      : markMutation.isError
        ? 'Could not add related files'
        : null

  const showLoading = pickerOpen && (hideExcluded === null || isLoading || (isFetching && !data))

  return (
    <div className="related-pick">
      {collection && (
        <div className="media-group-cell-actions collection-picker-actions">
          {collection.selector}
          <button type="button" className="btn btn-small btn-primary"
            disabled={collection.busy || (collection.id === undefined && selectedIds.length === 0)}
            onClick={() => collection.onSave(selectedIds)}>
            {collection.actionLabel}{selectedIds.length > 0 && ` (+${selectedIds.length})`}
          </button>
        </div>
      )}
      {!pickerOpen && (
        <>
          <form
            className="duplicate-mark"
            onSubmit={(event) => {
              event.preventDefault()
              if (parsedId != null) addMutation.mutate([parsedId])
            }}
          >
            <input
              value={localId}
              onChange={(event) => setLocalId(event.target.value.replace(/\D/g, ''))}
              placeholder={t('Database id')}
              aria-label={t('Database id')}
              inputMode="numeric"
            />
            <select
              value={kind}
              onChange={(event) => setKind(event.target.value as 'identical' | 'similar')}
              aria-label={t('Relation')}
            >
              <option value="identical">{t('Identical')}</option>
              <option value="similar">{t('Similar')}</option>
            </select>
            <button type="submit" className="btn btn-small" disabled={markBusy || parsedId == null}>
              {addMutation.isPending ? 'Adding…' : 'Add'}
            </button>
            <button type="button" className="btn btn-small" onClick={openPicker}>
              Select a file
            </button>
          </form>
          {addMutation.isError && (
            <p className="error">
              {addMutation.error instanceof Error
                ? addMutation.error.message
                : 'Could not add related file'}
            </p>
          )}
        </>
      )}

      {pickerOpen && (
        <MediaCollectionView
          items={items}
          gridClassName={`media-grid media-grid-related${dimRelatedGrid ? ' media-grid-refreshing' : ''}${
            selectMode ? ' recent-scrape-selecting' : ''
          }`}
          tagFilter={{
            selectedTags,
            onToggle: (name) => {
              setPage(1)
              setSelectedTags((prev) =>
                prev.includes(name) ? prev.filter((tag) => tag !== name) : [...prev, name],
              )
            },
            expanded: tagsExpanded,
            onExpandedChange: setTagsExpanded,
            onClearSelected: () => {
              setPage(1)
              setSelectedTags([])
            },
            tagMode,
            onTagModeChange: (mode) => {
              setTagMode(mode)
              setPage(1)
            },
            toolbarActions: (
              <>
                {showSuggestions && (['after', 'before'] as const).map((direction) => (
                  <button
                    key={direction}
                    type="button"
                    className={`btn btn-small${suggestionDirection === direction ? ' btn-primary' : ''}`}
                    aria-pressed={suggestionDirection === direction}
                    onClick={() => setSuggestionDirection(direction)}
                  >
                    {t(direction === 'after' ? 'Added after' : 'Added before')}
                  </button>
                ))}
                {collection?.loadSuggestions && (
                  <button type="button" className="btn btn-small" onClick={() => {
                    setBrowseLibrary((current) => !current)
                    setSelectedTags([])
                    setPage(1)
                  }}>
                    {t(showSuggestions ? 'Browse library' : 'Show nearby files')}
                  </button>
                )}
                {!collection && <button type="button" className="btn btn-small btn-primary" onClick={closePicker}>
                  Done selecting
                </button>}

                <button
                  type="button"
                  className={`btn btn-small${hideExcluded && hasHiddenConfig ? ' btn-primary' : ''}`}
                  disabled={hideExcluded === null || !hasHiddenConfig}
                  title={
                    hasHiddenConfig
                      ? undefined
                      : 'Choose hidden tags or groups in Settings → Hidden tags'
                  }
                  onClick={() => {
                    setHideExcluded((on) => !on)
                    setPage(1)
                  }}
                >
                  {hideExcluded === null
                    ? 'Hidden tags'
                    : hideExcluded
                      ? 'Show hidden tags'
                      : 'Hide hidden tags'}
                </button>
              </>
            ),
          }}
          beforeGrid={
            !collection ? <MediaBulkBar
              selectedCount={selectedIds.length}
              busy={markBusy}
              markError={markError}
              markMin={1}
              onMark={(markKind) => void handleMarkSelected(markKind)}
              onDownload={() => void handleBulkDownload()}
              onShare={() => void handleBulkShare()}
              transferMessage={transferMessage}
            /> : null
          }
          empty={
            showLoading ? (
              <div className="empty">Loading...</div>
            ) : error ? (
              <div className="error">Failed to load media</div>
            ) : data && items.length === 0 && !isFetching ? (
              <div className="empty">No other files match these tags.</div>
            ) : null
          }
          renderItem={(item) => (
            <RelatedCard
              item={item}
              selectMode={selectMode}
              selected={selectedIds.includes(item.id)}
              onSelectPointerDown={onSelectPointerDown}
            />
          )}
          pagination={{
            page,
            totalPages,
            total: data?.total ?? 0,
            onPageChange: setPage,
          }}
        />
      )}
    </div>
  )
}
