import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import {
  assignContentGroup,
  fetchContentGroups,
  fetchSelectedContentGroups,
  saveContentGroup,
  fetchAppSettings,
  fetchDuplicates,
  fetchMedia,
  patchAppSettings,
} from '../api/client'
import ContentGroupTabs from '../components/ContentGroupTabs'
import ScrapeSelect from '../components/ScrapeSelect'
import { useResolveDuplicates } from '../context/ResolveDuplicatesContext'
import { useApplyAppDefaults } from '../hooks/useAppDefaults'
import { useMediaBulkActions } from '../hooks/useMediaBulkActions'
import { useMediaMultiSelect } from '../hooks/useMediaMultiSelect'
import { usePageClamp } from '../hooks/usePageClamp'
import { usePreviewPageWindow } from '../hooks/usePreviewPageWindow'
import { useSuppressPageSwitchDim } from '../hooks/useSuppressPageSwitchDim'
import { useDevicePref } from '../hooks/useDevicePref'
import { usePersistedPageSize } from '../hooks/usePersistedPageSize'
import ContentHideMedia from '../components/ContentHideMedia'
import MediaDetailModal from '../components/MediaDetailModal'
import MediaBulkBar from '../components/list/MediaBulkBar'
import { StarsDisplay } from '../components/StarRating'
import MediaCollectionView from '../components/list/MediaCollectionView'
import ViewerTagSidebar from '../components/ViewerTagSidebar'
import { useContentHide } from '../hooks/useContentHide'
import {
  DEFAULT_APP_SETTINGS,
  type GridThumbnailSize,
  type ViewerSort,
} from '../types/appSettings'
import type { ContentGroup, MediaItem } from '../types'
import { excludeGroupsForMediaQuery, excludeTagsForMediaQuery } from '../utils/contentHide'
import { joinCommaSeparatedTags, parseCommaSeparatedTags } from '../utils/tagList'
import { paginationTotalPages } from '../utils/pagination'
import { columnCountForViewerGrid } from '../utils/viewerGrid'
import { readDevicePref } from '../utils/devicePrefs'
import { previewSizeForTile, type PreviewSize } from '../utils/mediaPreview'
import {
  detailCanNavigateAdjacent,
  fileIndexOnPage,
  targetGlobalIndexForDetailNav,
} from '../utils/mediaViewerActions'
import { registerEscapeHandler } from '../utils/escapeStack'
import { t, tf } from '../i18n'
import MediaCardThumb from '../components/MediaCardThumb'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react'

function pageFromSearch(params: URLSearchParams): number {
  const raw = Number(params.get('page') || '1')
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1
}

function cursorFromSearch(params: URLSearchParams): number | null {
  const raw = params.get('cursor')
  if (!raw) return null
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

function postIdFromSearch(params: URLSearchParams): number | null {
  const raw = params.get('post')
  if (!raw) return null
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

/** Stable across pages/refetch until Random is chosen again or the page reloads. */
function newRandomSeed(): number {
  const value = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1
  return value
}

const TILE_MIN: Record<GridThumbnailSize, number> = {
  compact: 120,
  normal: 180,
  large: 240,
}

function MediaCard({
  item,
  coverOnly = false,
  onOpen,
  videoAutoplay,
  previewSize,
  openOnDoubleClick,
  selectMode = false,
  selected = false,
  onSelectPointerDown,
}: {
  item: MediaItem
  coverOnly?: boolean
  onOpen: () => void
  videoAutoplay: boolean
  previewSize: PreviewSize
  openOnDoubleClick: boolean
  selectMode?: boolean
  selected?: boolean
  onSelectPointerDown?: (e: ReactMouseEvent, id: number) => void
}) {
  const [hover, setHover] = useState(false)
  const { isLocked, revealForMedia } = useContentHide()
  const locked = isLocked(item)
  const playVideo =
    item.media_type === 'video' && !locked && (videoAutoplay || hover)

  const open = () => {
    if (locked) {
      void revealForMedia(item)
      return
    }
    onOpen()
  }

  return (
    <div
      className={`media-card${selected ? ' media-card-selected' : ''}${selectMode ? ' media-card-selecting' : ''}`}
      data-select-id={selectMode ? item.id : undefined}
      onClick={selectMode || openOnDoubleClick ? undefined : open}
      onDoubleClick={selectMode || !openOnDoubleClick ? undefined : open}
      onMouseDown={selectMode ? (e) => onSelectPointerDown?.(e, item.id) : undefined}
      onMouseEnter={item.media_type === 'video' ? () => setHover(true) : undefined}
      onMouseLeave={item.media_type === 'video' ? () => setHover(false) : undefined}
    >
      {selectMode && (
        <label className="recent-scrape-select">
          <input
            type="checkbox"
            checked={selected}
            readOnly
            tabIndex={-1}
            aria-label={tf('Select #{id}', { id: item.source_post_id })}
            onMouseDown={(e) => onSelectPointerDown?.(e, item.id)}
          />
        </label>
      )}
      <ContentHideMedia item={item} revealOnClick={!selectMode}>
        <MediaCardThumb
          item={item}
          size={previewSize}
          playVideo={playVideo}
          alt={item.source_post_id}
        />
      </ContentHideMedia>
      <div className="media-card-meta">
        {item.rating.my_rating ? <StarsDisplay score={item.rating.my_rating} size="sm" /> : t('Unrated')}
        {' · '}
        {item.media_type}
        {/* Only unresolved later/related items — dismissed keep-both pairs stay quiet */}
        {item.duplicate_of_id != null &&
        item.id > item.duplicate_of_id &&
        item.duplicate_kind !== 'dismissed'
          ? item.duplicate_kind === 'identical'
            ? t(' · identical')
            : t(' · similar')
          : ''}
        {item.groups.length > 0
          ? coverOnly ? ` · ${t('Collection')}` : ` · ${tf('collection {position}/{total}', {
              position: item.groups[0].position + 1,
              total: item.groups[0].total,
            })}`
          : ''}
        {item.is_discarded ? (
          <>
            {' · '}
            <span className="media-card-discarded">{t('discarded')}</span>
          </>
        ) : null}
      </div>
    </div>
  )
}

export default function ViewerPage() {
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const [spacesHidden] = useState(() => readDevicePref('viewer_spaces_hidden', true))
  const [contentGroupIds, setContentGroupIds] = useState<number[]>(() => {
    if (spacesHidden) return []
    const ids = (searchParams.get('group') ?? '').split(',').map(Number)
    return [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))].sort((a, b) => a - b)
  })
  const contentGroupKey = contentGroupIds.join(',')
  const contentGroups = useQuery({ queryKey: ['content-groups'], queryFn: fetchContentGroups })
  const groupOptions = contentGroups.data ?? []
  const activeSpaces = groupOptions.filter((group) => contentGroupIds.includes(group.id))
  const searchLibrary = activeSpaces.some((space) => space.use_all_tags)
  const tagContentGroupIds = searchLibrary ? undefined : contentGroupKey || undefined
  const spaceTagSearchMutation = useMutation({
    mutationFn: ({ space, useAllTags }: { space: ContentGroup; useAllTags: boolean }) =>
      saveContentGroup(space.name, space.id, useAllTags, space.hidden),
    onSuccess: (saved) => {
      if (contentGroupIds.includes(saved.id) && selectedTags.length > 0) resetBrowseSession()
      queryClient.setQueryData<ContentGroup[]>(['content-groups'], (current) =>
        current?.map((space) => space.id === saved.id ? saved : space),
      )
    },
  })
  const spaceTagSearch = activeSpaces.length > 0 && (
    <div>
      {activeSpaces.map((space) => (
        <label key={space.id} className="settings-checkbox viewer-space-tag-search">
          <input type="checkbox" checked={space.use_all_tags}
            disabled={spaceTagSearchMutation.isPending}
            onChange={(event) => spaceTagSearchMutation.mutate({
              space, useAllTags: event.target.checked,
            })} />
          {t('Search all library tags')}
          {activeSpaces.length > 1 && ` · ${space.name}`}
        </label>
      ))}
    </div>
  )
  const [copyMembership, setCopyMembership] = useState(false)
  const [recentlyDeselectedTag, setRecentlyDeselectedTag] = useState<string | null>(null)

  const { openResolveDuplicates } = useResolveDuplicates()
  const { data: appSettings } = useQuery({
    queryKey: ['app-settings'],
    queryFn: fetchAppSettings,
    staleTime: 30_000,
  })
  const { data: duplicates } = useQuery({
    queryKey: ['duplicates'],
    queryFn: fetchDuplicates,
    staleTime: 30_000,
  })
  const hasDuplicates =
    (duplicates?.identical.length ?? 0) + (duplicates?.similar.length ?? 0) > 0
  const { hasPendingReveals, revealAllPending, revealing } = useContentHide()
  const prefs = appSettings ?? DEFAULT_APP_SETTINGS

  const [page, setPage] = useState(() => pageFromSearch(searchParams))
  /** Frozen max media id for this browse session; cleared on page 1 / filter / sort. */
  const [listCursor, setListCursor] = useState<number | null>(() => cursorFromSearch(searchParams))
  const [filterTagsRaw, setFilterTagsRaw] = useDevicePref('viewer_filter_tags', { ready: true })
  const [tagMode, setTagMode] = useDevicePref('viewer_tag_mode', { ready: true })
  const selectedTags = useMemo(
    () => parseCommaSeparatedTags(filterTagsRaw),
    [filterTagsRaw],
  )
  // Browsing stays in the Space. Explicit tag filters may search the full library.
  const mediaContentGroupIds = searchLibrary && selectedTags.length > 0 ? '' : contentGroupKey
  const setSelectedTags = useCallback(
    (next: string[] | ((prev: string[]) => string[])) => {
      const prev = parseCommaSeparatedTags(filterTagsRaw)
      const resolved = typeof next === 'function' ? next(prev) : next
      setFilterTagsRaw(joinCommaSeparatedTags(resolved))
    },
    [filterTagsRaw, setFilterTagsRaw],
  )
  const [tagsFilterExpanded, setTagsFilterExpanded] = useState(false)
  const [mediaType, setMediaType] = useState('')
  type RatingFilter = '' | 'unrated' | number
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('')
  const ratingFilterApi = (filter: RatingFilter) =>
    filter === 'unrated'
      ? { unrated_only: true as const }
      : typeof filter === 'number'
        ? { min_rating: filter }
        : {}
  // null until settings load — avoids first fetch with wrong hide/discarded defaults
  const [includeDiscarded, setIncludeDiscarded] = useState<boolean | null>(null)
  const settingsReady = appSettings != null
  /** Device-local so leaving Viewer / alt-tab does not reset to Settings default. */
  const [collectionsOnly, setCollectionsOnly] = useDevicePref('viewer_collections_only')
  const [collectionCovers, setCollectionCovers] = useDevicePref('viewer_collection_covers')
  const collectionOptionsRef = useRef<HTMLDetailsElement>(null)

  useEffect(() => {
    const closeOnOutsideClick = (event: PointerEvent) => {
      const options = collectionOptionsRef.current
      if (options?.open && event.target instanceof Node && !options.contains(event.target)) {
        options.open = false
      }
    }
    document.addEventListener('pointerdown', closeOnOutsideClick, true)
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick, true)
  }, [])
  const [sort, setSort] = useDevicePref('viewer_sort', {
    ready: settingsReady,
    seed: appSettings?.viewer_sort ?? null,
  })
  const [randomSeed, setRandomSeed] = useDevicePref('viewer_random_seed', {
    ready: settingsReady,
    seed: 0,
  })
  const [hideExcluded, setHideExcluded] = useState<boolean | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(() =>
    postIdFromSearch(searchParams),
  )
  const detailListIndexRef = useRef<number | null>(null)

  const applyDefaults = useCallback((s: typeof prefs) => {
    setIncludeDiscarded(s.viewer_include_discarded)
    setHideExcluded(s.viewer_hide_excluded_tags)
  }, [])
  useApplyAppDefaults(appSettings, applyDefaults)

  useEffect(() => {
    if (!settingsReady) return
    if (sort === 'random' && randomSeed <= 0) {
      setRandomSeed(newRandomSeed())
    }
    if (sort !== 'random' && randomSeed !== 0) {
      setRandomSeed(0)
    }
  }, [settingsReady, sort, randomSeed, setRandomSeed])
  const resetBrowseSession = useCallback(() => {
    setListCursor(null)
    setPage(1)
  }, [])
  const goToPage = useCallback((next: number) => {
    if (next <= 1) {
      setListCursor(null)
      setPage(1)
      return
    }
    setPage(next)
  }, [])
  const viewerPageSizeOptions =
    prefs.viewer_page_sizes?.length > 0
      ? prefs.viewer_page_sizes
      : DEFAULT_APP_SETTINGS.viewer_page_sizes
  const {
    pageSize,
    ready: pageSizeReady,
    pending: pageSizePending,
    changePageSize,
  } = usePersistedPageSize({
    settings: appSettings,
    settingKey: 'viewer_page_size',
    fallback: DEFAULT_APP_SETTINGS.viewer_page_size,
    onResetPage: resetBrowseSession,
    allowedSizes: viewerPageSizeOptions,
  })
  // Tag layout defaults to sidebar on each new device (not the old shared chips value).
  const [tagLayout] = useDevicePref('viewer_tag_layout', { ready: Boolean(appSettings) })
  const [gridThumbnailSize] = useDevicePref('grid_thumbnail_size', {
    ready: Boolean(appSettings),
    seed: appSettings?.grid_thumbnail_size,
  })

  const [gridEl, setGridEl] = useState<HTMLDivElement | null>(null)
  const [gridWidth, setGridWidth] = useState(0)
  const [gridGap, setGridGap] = useState(12)
  const [gridAvailHeight, setGridAvailHeight] = useState<number | null>(null)

  const hideExcludedMutation = useMutation({
    mutationFn: (hide: boolean) => patchAppSettings({ viewer_hide_excluded_tags: hide }),
    onSuccess: (result) => {
      queryClient.setQueryData(['app-settings'], result)
    },
  })

  const includeDiscardedMutation = useMutation({
    mutationFn: (include: boolean) => patchAppSettings({ viewer_include_discarded: include }),
    onSuccess: (result) => {
      queryClient.setQueryData(['app-settings'], result)
    },
  })

  useEffect(() => {
    if (!gridEl) return
    const scrollParent = gridEl.closest('.media-collection-scroll')
    const measure = () => {
      setGridWidth(gridEl.clientWidth)
      const gap = parseFloat(getComputedStyle(gridEl).columnGap)
      if (!Number.isNaN(gap)) setGridGap(gap)
      setGridAvailHeight(scrollParent ? scrollParent.clientHeight : null)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(gridEl)
    if (scrollParent) ro.observe(scrollParent)
    measure()
    return () => ro.disconnect()
  }, [gridEl])

  const hiddenTagNames = useMemo(
    () => parseCommaSeparatedTags(prefs.viewer_exclude_tags),
    [prefs.viewer_exclude_tags],
  )
  const hiddenGroupKeys = useMemo(
    () => parseCommaSeparatedTags(prefs.viewer_exclude_tag_groups),
    [prefs.viewer_exclude_tag_groups],
  )
  const hasHiddenConfig = hiddenTagNames.length > 0 || hiddenGroupKeys.length > 0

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

  // Groups are expanded server-side, so the first fetch only waits for settings.
  // Random waits for a seed so the first page is not reshuffled on the next request.
  const mediaQueryEnabled =
    hideExcluded !== null &&
    includeDiscarded !== null &&
    settingsReady &&
    pageSizeReady &&
    (sort !== 'random' || randomSeed > 0)

  const toggleHideExcluded = () => {
    if (!hasHiddenConfig || hideExcluded === null) return
    const next = !hideExcluded
    setHideExcluded(next)
    // Keep the current page; usePageClamp moves to the last page if the list shrinks.
    hideExcludedMutation.mutate(next)
  }

  const toggleIncludeDiscarded = () => {
    if (includeDiscarded === null) return
    const next = !includeDiscarded
    setIncludeDiscarded(next)
    includeDiscardedMutation.mutate(next)
  }

  const requestCursor =
    page > 1 && listCursor != null && sort !== 'random' ? listCursor : undefined

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: [
      'media',
      page,
      pageSize,
      selectedTags,
      tagMode,
      mediaType,
      ratingFilter,
      includeDiscarded,
      hideExcluded,
      hiddenTagNames,
      mediaExcludeGroups,
      mediaExcludeTags,
      sort,
      requestCursor ?? null,
      sort === 'random' ? randomSeed : null,
      collectionsOnly,
      collectionCovers,
      mediaContentGroupIds,
    ],
    queryFn: () =>
      fetchMedia({
        page,
        page_size: pageSize!,
        tags: selectedTags,
        tag_mode: tagMode,
        media_type: mediaType || undefined,
        ...ratingFilterApi(ratingFilter),
        include_discarded: includeDiscarded!,
        exclude_tags: mediaExcludeTags,
        exclude_tag_groups: mediaExcludeGroups,
        sort,
        cursor: requestCursor,
        seed: sort === 'random' ? randomSeed : undefined,
        collections_only: collectionsOnly,
        collection_covers: collectionCovers,
        content_group_ids: mediaContentGroupIds || undefined,
        paginate_files: true,
      }),
    enabled: mediaQueryEnabled,
    // Keep the visible page while refetching (no "Loading..." blank on tag clicks or paging),
    // but drop it as soon as hide / discarded change so excluded media never shows.
    placeholderData: (previousData, previousQuery) => {
      if (!previousData || !previousQuery) return undefined
      const prev = previousQuery.queryKey
      const sameHideFilters =
        prev[0] === 'media' &&
        prev[2] === pageSize &&
        prev[15] === collectionsOnly &&
        prev[16] === collectionCovers &&
        prev[17] === mediaContentGroupIds &&
        prev[7] === includeDiscarded &&
        prev[8] === hideExcluded &&
        JSON.stringify(prev[9]) === JSON.stringify(hiddenTagNames) &&
        JSON.stringify(prev[10]) === JSON.stringify(mediaExcludeGroups) &&
        JSON.stringify(prev[11]) === JSON.stringify(mediaExcludeTags)
      return sameHideFilters ? previousData : undefined
    },
  })

  const pageIds = data?.items.map((item) => item.id) ?? []
  const fileTotal = data?.total ?? 0
  const totalPages = data ? paginationTotalPages(data.total, data.page_size) : 1
  const fileIndex =
    selectedId != null && pageSize
      ? fileIndexOnPage(page, pageSize, pageIds, selectedId)
      : -1

  useEffect(() => {
    if (selectedId == null) {
      detailListIndexRef.current = null
      return
    }
    if (fileIndex >= 0) detailListIndexRef.current = fileIndex
  }, [selectedId, fileIndex])

  const detailListIndex =
    fileIndex >= 0
      ? fileIndex
      : selectedId != null
        ? detailListIndexRef.current
        : null
  const detailNavCtx = {
    fileIndex,
    fileTotal,
    page,
    totalPages,
    listIndex: detailListIndex,
  }
  const detailIds = data?.navigation_ids ?? pageIds
  const detailPosition = selectedId === null ? -1 : detailIds.indexOf(selectedId)
  const canDetailPrev = detailPosition >= 0
    ? detailPosition > 0 || page > 1
    : detailCanNavigateAdjacent('prev', detailNavCtx)
  const canDetailNext = detailPosition >= 0
    ? detailPosition < detailIds.length - 1 || page < totalPages
    : detailCanNavigateAdjacent('next', detailNavCtx)

  const fetchViewerPage = useCallback(
    async (targetPage: number) => {
      const cursor =
        targetPage > 1 && listCursor != null && sort !== 'random' ? listCursor : undefined
      return queryClient.fetchQuery({
        queryKey: [
          'media',
          targetPage,
          pageSize,
          selectedTags,
          tagMode,
          mediaType,
          ratingFilter,
          includeDiscarded,
          hideExcluded,
          hiddenTagNames,
          mediaExcludeGroups,
          mediaExcludeTags,
          sort,
          cursor ?? null,
          sort === 'random' ? randomSeed : null,
          collectionsOnly,
          collectionCovers,
          mediaContentGroupIds,
        ],
        queryFn: () =>
          fetchMedia({
            page: targetPage,
            page_size: pageSize!,
            tags: selectedTags,
            tag_mode: tagMode,
            media_type: mediaType || undefined,
            ...ratingFilterApi(ratingFilter),
            include_discarded: includeDiscarded!,
            exclude_tags: mediaExcludeTags,
            exclude_tag_groups: mediaExcludeGroups,
            sort,
            cursor,
            seed: sort === 'random' ? randomSeed : undefined,
            collections_only: collectionsOnly,
            collection_covers: collectionCovers,
            content_group_ids: mediaContentGroupIds || undefined,
            paginate_files: true,
          }),
      })
    },
    [
      queryClient,
      pageSize,
      selectedTags,
      tagMode,
      mediaType,
      ratingFilter,
      includeDiscarded,
      hideExcluded,
      hiddenTagNames,
      mediaExcludeGroups,
      mediaExcludeTags,
      collectionsOnly,
      collectionCovers,
      mediaContentGroupIds,
      sort,
      listCursor,
      randomSeed,
    ],
  )

  const navigateDetailAdjacent = useCallback(
    async (direction: 'prev' | 'next') => {
      if (selectedId == null || pageSize == null) return
      const listIndex =
        fileIndex >= 0 ? fileIndex : detailListIndexRef.current
      const local = detailIds.indexOf(selectedId)
      if (local >= 0) {
        if (direction === 'next') {
          if (local < detailIds.length - 1) {
            setSelectedId(detailIds[local + 1])
            return
          }
          if (page >= totalPages) return
          const result = await fetchViewerPage(page + 1)
          const ids = result.navigation_ids ?? result.items.map((item) => item.id)
          if (!ids.length) return
          goToPage(page + 1)
          setSelectedId(ids[0])
          return
        }
        if (local > 0) {
          setSelectedId(detailIds[local - 1])
          return
        }
        if (page <= 1) return
        const result = await fetchViewerPage(page - 1)
        const ids = result.navigation_ids ?? result.items.map((item) => item.id)
        if (!ids.length) return
        goToPage(page - 1)
        setSelectedId(ids[ids.length - 1])
        return
      }

      const targetGlobal = targetGlobalIndexForDetailNav(direction, fileIndex, listIndex)
      if (targetGlobal == null) return
      if (targetGlobal < 0) {
        if (page <= 1) return
        const result = await fetchViewerPage(page - 1)
        if (!result.items.length) return
        goToPage(page - 1)
        setSelectedId(result.items[result.items.length - 1].id)
        return
      }
      if (targetGlobal >= fileTotal) {
        if (page >= totalPages) return
        const result = await fetchViewerPage(page + 1)
        if (!result.items.length) return
        goToPage(page + 1)
        setSelectedId(result.items[0].id)
        return
      }

      const targetPage = Math.floor(targetGlobal / pageSize) + 1
      const localOnTarget = targetGlobal - (targetPage - 1) * pageSize
      if (targetPage === page && localOnTarget >= 0 && localOnTarget < pageIds.length) {
        setSelectedId(pageIds[localOnTarget])
        return
      }
      const result = await fetchViewerPage(targetPage)
      if (localOnTarget < 0 || localOnTarget >= result.items.length) return
      goToPage(targetPage)
      setSelectedId(result.items[localOnTarget].id)
    },
    [
      selectedId,
      pageSize,
      fileIndex,
      detailIds,
      pageIds,
      page,
      totalPages,
      fileTotal,
      fetchViewerPage,
      goToPage,
    ],
  )

  const {
    selectMode,
    selectedIds,
    setSelectedIds,
    toggleSelectMode: toggleGridSelect,
    onSelectPointerDown,
    clearSelection,
  } = useMediaMultiSelect(pageIds)

  // Keep Select across pages; clear when the filtered set changes.
  useEffect(() => {
    clearSelection()
  }, [
    pageSize,
    selectedTags,
    tagMode,
    mediaType,
    ratingFilter,
    includeDiscarded,
    hideExcluded,
    collectionsOnly,
    collectionCovers,
    mediaContentGroupIds,
    sort,
    clearSelection,
  ])

  // Capture / refresh the session cursor from page-1 responses (no request cursor).
  useEffect(() => {
    if (!data || requestCursor != null) return
    if (data.cursor != null) setListCursor(data.cursor)
  }, [data, requestCursor])

  // Keep ?page=&cursor= in sync for share/reload (rule34-style).
  useEffect(() => {
    const next = new URLSearchParams(searchParams)
    if (contentGroupKey) next.set('group', contentGroupKey)
    else next.delete('group')
    if (page > 1) next.set('page', String(page))
    else next.delete('page')
    if (page > 1 && listCursor != null && sort !== 'random') {
      next.set('cursor', String(listCursor))
    } else {
      next.delete('cursor')
    }
    if (next.toString() === searchParams.toString()) return
    setSearchParams(next, { replace: true })
  }, [page, listCursor, sort, contentGroupKey, searchParams, setSearchParams])

  // Reflect the open media viewer in the address bar as ?post=<db id>.
  useEffect(() => {
    const next = new URLSearchParams(searchParams)
    if (selectedId != null) next.set('post', String(selectedId))
    else next.delete('post')
    if (next.toString() === searchParams.toString()) return
    setSearchParams(next, { replace: true })
  }, [selectedId, searchParams, setSearchParams])

  const toggleSelectMode = () => {
    if (!selectMode) setSelectedId(null)
    toggleGridSelect()
  }

  useEffect(() => {
    if (!selectMode || selectedId != null) return
    return registerEscapeHandler(() => {
      toggleSelectMode()
    })
  }, [selectMode, selectedId])

  const {
    bulkBusy,
    deletePending,
    markError,
    handleBulkDiscard,
    handleBulkDelete,
    handleBulkMark,
    handleBulkAddTags,
    handleBulkDownload,
    handleBulkShare,
    transferMessage,
  } = useMediaBulkActions({
    selectedIds,
    items: data?.items ?? [],
    clearSelectedIds: () => setSelectedIds([]),
    setSelectedIds,
  })

  const toggleTagFilter = (name: string) => {
    resetBrowseSession()
    if (selectedTags.includes(name)) setRecentlyDeselectedTag(name)
    setSelectedTags((prev) =>
      prev.includes(name) ? prev.filter((t) => t !== name) : [...prev, name],
    )
  }

  const sidebarLayout = tagLayout === 'sidebar'
  const showLoading = !mediaQueryEnabled || isLoading || (isFetching && !data)
  usePageClamp(page, data ? totalPages : page, goToPage)
  const dimGrid = useSuppressPageSwitchDim(page, data?.page, isFetching)
  const gridClass = `media-grid media-grid-${gridThumbnailSize}${
    dimGrid ? ' media-grid-refreshing' : ''
  }${selectMode ? ' recent-scrape-selecting' : ''}`
  const itemCount = data?.items.length ?? 0
  const gridColumns =
    gridWidth > 0 && pageSize !== null && itemCount > 0
      ? columnCountForViewerGrid({
          width: gridWidth,
          minTile: TILE_MIN[gridThumbnailSize],
          gap: gridGap,
          pageSize,
          availableHeight: gridAvailHeight,
        })
      : null
  const tilePx =
    gridColumns && gridWidth > 0
      ? (gridWidth - gridGap * (gridColumns - 1)) / gridColumns
      : TILE_MIN[gridThumbnailSize]
  const previewSize = previewSizeForTile(tilePx)
  const previewSessionKey = useMemo(
    () =>
      JSON.stringify({
        pageSize,
        selectedTags,
        tagMode,
        mediaType,
        ratingFilter,
        includeDiscarded,
        hideExcluded,
        hiddenTagNames,
        mediaExcludeGroups,
        mediaExcludeTags,
        sort,
        listCursor,
        randomSeed,
        mediaContentGroupIds,
        collectionsOnly,
        collectionCovers,
        previewSize,
      }),
    [
      pageSize,
      selectedTags,
      tagMode,
      mediaType,
      ratingFilter,
      includeDiscarded,
      hideExcluded,
      hiddenTagNames,
      mediaExcludeGroups,
      mediaExcludeTags,
      collectionsOnly,
      collectionCovers,
      mediaContentGroupIds,
      sort,
      listCursor,
      randomSeed,
      previewSize,
    ],
  )
  const fetchPreviewPage = useCallback(
    (target: number) => {
      const cursor =
        target > 1 && listCursor != null && sort !== 'random' ? listCursor : undefined
      return queryClient.fetchQuery({
        queryKey: [
          'media',
          target,
          pageSize,
          selectedTags,
          tagMode,
          mediaType,
          ratingFilter,
          includeDiscarded,
          hideExcluded,
          hiddenTagNames,
          mediaExcludeGroups,
          mediaExcludeTags,
          sort,
          cursor ?? null,
          sort === 'random' ? randomSeed : null,
          collectionsOnly,
          collectionCovers,
          mediaContentGroupIds,
        ],
        queryFn: () =>
          fetchMedia({
            page: target,
            page_size: pageSize!,
            tags: selectedTags,
            tag_mode: tagMode,
            media_type: mediaType || undefined,
            ...ratingFilterApi(ratingFilter),
            include_discarded: includeDiscarded!,
            exclude_tags: mediaExcludeTags,
            exclude_tag_groups: mediaExcludeGroups,
            sort,
            cursor,
            seed: sort === 'random' ? randomSeed : undefined,
            collections_only: collectionsOnly,
            collection_covers: collectionCovers,
            content_group_ids: mediaContentGroupIds || undefined,
            paginate_files: true,
          }),
      })
    },
    [
      queryClient,
      pageSize,
      selectedTags,
      tagMode,
      mediaType,
      ratingFilter,
      includeDiscarded,
      hideExcluded,
      hiddenTagNames,
      mediaExcludeGroups,
      mediaExcludeTags,
      collectionsOnly,
      collectionCovers,
      mediaContentGroupIds,
      sort,
      listCursor,
      randomSeed,
    ],
  )
  usePreviewPageWindow({
    scope: 'viewer',
    enabled:
      mediaQueryEnabled &&
      data?.page === page &&
      pageSize != null &&
      includeDiscarded != null,
    sessionKey: previewSessionKey,
    page,
    totalPages,
    currentItems: data?.page === page ? data.items : undefined,
    previewSize,
    fetchPage: fetchPreviewPage,
  })

  const selectContentGroup = (id: number | null) => {
    if (id === null && contentGroupIds.length === 0) return
    setContentGroupIds((current) => id === null ? [] : current.includes(id)
      ? current.filter((value) => value !== id)
      : [...current, id].sort((a, b) => a - b))
    setSelectedId(null)
    setRecentlyDeselectedTag(null)
    clearSelection()
    resetBrowseSession()
  }

  const selectionScope = JSON.stringify([
    contentGroupKey, mediaContentGroupIds, selectedTags, tagMode, mediaType, ratingFilter, includeDiscarded,
    mediaExcludeTags, mediaExcludeGroups, collectionsOnly, requestCursor,
  ])
  const selectionScopeRef = useRef(selectionScope)
  selectionScopeRef.current = selectionScope
  const selectModeRef = useRef(selectMode)
  selectModeRef.current = selectMode
  const selectAll = useMutation({
    mutationFn: async (_scope: string) => {
      const result = await fetchMedia({
        content_group_ids: mediaContentGroupIds || undefined,
        select_all_ids: true,
        tags: selectedTags,
        tag_mode: tagMode,
        media_type: mediaType || undefined,
        ...ratingFilterApi(ratingFilter),
        include_discarded: includeDiscarded!,
        exclude_tags: mediaExcludeTags,
        exclude_tag_groups: mediaExcludeGroups,
        collections_only: collectionsOnly,
        cursor: requestCursor,
      })
      return result.selection_ids ?? []
    },
    onSuccess: (ids, scope) => {
      if (selectionScopeRef.current === scope && selectModeRef.current) setSelectedIds(ids)
    },
  })
  const selectAllButton = selectMode && (
    <button type="button" className="btn btn-small" disabled={bulkBusy || selectAll.isPending}
      onClick={() => selectAll.mutate(selectionScope)}>
      {selectAll.isPending ? t('Working…') : t('Select all files')}
    </button>
  )
  const membershipQuery = useQuery({
    queryKey: ['content-group-memberships', selectedIds],
    queryFn: ({ signal }) => fetchSelectedContentGroups(selectedIds, signal),
    enabled: selectMode && selectedIds.length > 0 && groupOptions.length > 0,
  })
  const changeMembership = useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'move' | 'copy' | 'remove' }) =>
      assignContentGroup(selectedIds, id, action, contentGroupIds),
    onSuccess: (_result, { id, action }) => {
      if (action === 'move' || (action === 'remove' && contentGroupIds.includes(id))) clearSelection()
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['media'] }),
        queryClient.invalidateQueries({ queryKey: ['tags'] }),
        queryClient.invalidateQueries({ queryKey: ['content-group-memberships'] }),
      ])
    },
  })
  const spaceActionDisabled = bulkBusy || selectAll.isPending || changeMembership.isPending || !selectedIds.length
  const contentGroupAction = groupOptions.length > 0 && (
    <div className="viewer-space-actions">
      <ScrapeSelect
        label={t(copyMembership ? 'Copy to' : 'Move to')}
        value=""
        options={groupOptions.filter((group) => !group.dynamic_rule && (contentGroupIds.length !== 1 || !contentGroupIds.includes(group.id))).map((group) => ({
          id: String(group.id), label: group.name,
        }))}
        disabled={spaceActionDisabled}
        onChange={(id) => changeMembership.mutate({ id: Number(id), action: copyMembership ? 'copy' : 'move' })}
      />
      <label className="viewer-space-copy">
        <input type="checkbox" checked={copyMembership} disabled={spaceActionDisabled}
          onChange={(event) => setCopyMembership(event.target.checked)} />
        {t('Keep in other Spaces')}
      </label>
      <ScrapeSelect
        label={t('Remove from')}
        value=""
        options={groupOptions.filter((group) => membershipQuery.data?.includes(group.id)).map((group) => ({
          id: String(group.id), label: group.name,
        }))}
        disabled={spaceActionDisabled || membershipQuery.isFetching}
        emptyLabel={t('No matching Spaces')}
        onChange={(id) => changeMembership.mutate({ id: Number(id), action: 'remove' })}
      />
    </div>
  )

  return (
    <div className="page viewer-page-fill">
      <ContentGroupTabs groups={groupOptions} activeIds={contentGroupIds}
        spacesHidden={spacesHidden} onSelect={selectContentGroup} />
      {(changeMembership.isError || membershipQuery.isError || selectAll.isError || contentGroups.isError || spaceTagSearchMutation.isError) && (
        <div className="error" role="alert">{t('Could not update Spaces or selection')}</div>
      )}
      <div className="filters">
        <select
          value={mediaType}
          onChange={(e) => {
            setMediaType(e.target.value)
            resetBrowseSession()
          }}
        >
          <option value="">{t('All types')}</option>
          <option value="image">{t('Images')}</option>
          <option value="gif">{t('GIFs')}</option>
          <option value="video">{t('Videos')}</option>
        </select>
        <select
          value={
            ratingFilter === 'unrated'
              ? 'unrated'
              : ratingFilter === ''
                ? ''
                : String(ratingFilter)
          }
          onChange={(e) => {
            const raw = e.target.value
            setRatingFilter(
              raw === '' ? '' : raw === 'unrated' ? 'unrated' : Number(raw),
            )
            resetBrowseSession()
          }}
        >
          <option value="">{t('Any rating')}</option>
          <option value="unrated">{t('Without rating')}</option>
          {[5, 4, 3, 2, 1].map((r) => (
            <option key={r} value={r}>
              {r}{r != 5 ? '+' : ``} {t('stars')}
            </option>
          ))}
        </select>
        <select
          value={sort === 'random' && randomSeed > 0 ? `random:${randomSeed}` : sort}
          onChange={(e) => {
            const raw = e.target.value
            if (raw === 'random' || raw.startsWith('random:')) {
              // Picking Random again (even when already selected) gets a new seed.
              setSort('random')
              setRandomSeed(newRandomSeed())
              resetBrowseSession()
              return
            }
            setSort(raw as ViewerSort)
            setRandomSeed(0)
            resetBrowseSession()
          }}
          disabled={!settingsReady}
        >
          <option value="date_desc">{t('Newest')}</option>
          <option value="date_asc">{t('Oldest')}</option>
          <option value="rating_desc">{t('Highest rated')}</option>
          <option value="rating_asc">{t('Lowest rated')}</option>
          {sort === 'random' && randomSeed > 0 ? (
            <option value={`random:${randomSeed}`} hidden>
              {t('Random')}
            </option>
          ) : null}
          <option value="random">{t('Random')}</option>
        </select>
        <details ref={collectionOptionsRef} className="viewer-collection-options">
          <summary className="btn">{t('Collections')}</summary>
          <div className="panel viewer-collection-options-list">
            <label>
              <input type="checkbox" checked={collectionsOnly} onChange={(event) => {
                setCollectionsOnly(event.target.checked)
                resetBrowseSession()
              }} />
              {t('Collections only')}
            </label>
            <label>
              <input type="checkbox" checked={collectionCovers} onChange={(event) => {
                setCollectionCovers(event.target.checked)
                resetBrowseSession()
              }} />
              {t('Collection covers only')}
            </label>
          </div>
        </details>
        <button
          type="button"
          className={`btn${
            hideExcluded === true && hasHiddenConfig
              ? ' btn-muted-reveal'
              : hideExcluded === false && hasHiddenConfig
                ? ' btn-primary'
                : ''
          }`}
          disabled={
            hideExcluded === null || !hasHiddenConfig || hideExcludedMutation.isPending
          }
          title={
            hasHiddenConfig
              ? undefined
              : t('Choose hidden tags or groups in Settings → Hidden tags')
          }
          onClick={toggleHideExcluded}
        >
          {/* No label guess before settings arrive — it would flip once loaded. */}
          {hideExcluded === null
            ? t('Hidden tags')
            : hideExcluded
              ? t('Show hidden tags')
              : t('Hide hidden tags')}
        </button>
        {hasPendingReveals && (
          <button
            type="button"
            className="btn"
            disabled={revealing}
            onClick={() => void revealAllPending()}
          >
            {t('Show hidden content')}
          </button>
        )}
        <button
          type="button"
          className={`btn${
            includeDiscarded === false
              ? ' btn-muted-reveal'
              : includeDiscarded
                ? ' btn-primary'
                : ''
          }`}
          disabled={includeDiscarded === null || includeDiscardedMutation.isPending}
          onClick={toggleIncludeDiscarded}
        >
          {includeDiscarded ? t('Hide discarded') : t('Show discarded')}
        </button>
        {hasDuplicates && (
          <button type="button" className="btn btn-small" onClick={openResolveDuplicates}>
            {t('Resolve similar')}
          </button>
        )}
        {sidebarLayout && data && (
          <button
            type="button"
            className={`btn btn-small${selectMode ? ' btn-primary' : ''}`}
            disabled={bulkBusy || data.items.length === 0}
            onClick={toggleSelectMode}
          >
            {selectMode ? t('Clear selection') : t('Select')}
          </button>
        )}
        {sidebarLayout && selectAllButton}
      {sidebarLayout && selectMode && (
          <span className="viewer-selected-count">{tf('{count} selected', { count: selectedIds.length })}</span>
        )}
      </div>

      {showLoading && <div className="empty">{t('Loading...')}</div>}
      {error && <div className="error">{t('Failed to load media')}</div>}
      {mediaQueryEnabled &&
        data &&
        data.items.length === 0 &&
        !isFetching &&
        selectedTags.length === 0 && <div className="empty">
          {t('No media yet.')}
          {activeSpaces.length === 1 && <p>{t(activeSpaces[0].dynamic_rule
            ? 'No files match this Space’s rules yet.'
            : 'Select files in All media and use Move to or Copy to to add them to this Space.')}</p>}
        </div>}

      {data && sidebarLayout && (
        <div className="viewer-with-sidebar">
          <ViewerTagSidebar
            recentlyDeselected={recentlyDeselectedTag}
            contentGroupIds={tagContentGroupIds}
            underTagSearch={spaceTagSearch}
            items={data.items}
            selectedTags={selectedTags}
            onToggle={toggleTagFilter}
            onClear={() => {
              resetBrowseSession()
              setSelectedTags([])
            }}
            tagMode={tagMode}
            onTagModeChange={(mode) => {
              setTagMode(mode)
              resetBrowseSession()
            }}
          />
          <div className="viewer-sidebar-main">
            {selectMode && (
              <MediaBulkBar
                extraActions={contentGroupAction}
                selectedCount={selectedIds.length}
                busy={bulkBusy}
                deletePending={deletePending}
                markError={markError}
                onDiscard={() => void handleBulkDiscard()}
                onDelete={() => void handleBulkDelete()}
                onMark={(kind) => void handleBulkMark(kind)}
                onAddTags={(names) => handleBulkAddTags(names)}
                onDownload={() => void handleBulkDownload()}
                onShare={() => void handleBulkShare()}
                transferMessage={transferMessage}
                selectedIds={[...selectedIds]}
                items={data.items}
              />
            )}
            <MediaCollectionView
              fillHeight
              items={data.items}
              gridRef={setGridEl}
              gridClassName={gridClass}
              gridStyle={
                gridColumns
                  ? { gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }
                  : undefined
              }
              renderItem={(item) => (
                <MediaCard
                  item={item}
                  coverOnly={collectionCovers}
                  onOpen={() => setSelectedId(item.id)}
                  videoAutoplay={prefs.grid_video_autoplay}
                  previewSize={previewSize}
                  openOnDoubleClick={prefs.media_open_on_double_click}
                  selectMode={selectMode}
                  selected={selectedIds.includes(item.id)}
                  onSelectPointerDown={onSelectPointerDown}
                />
              )}
              empty={
                !isFetching && selectedTags.length > 0 ? (
                  <div className="empty">{t('No media matches these tags.')}</div>
                ) : undefined
              }
              pagination={{
                page,
                totalPages,
                total: data.total,
                pageSize: pageSize ?? prefs.viewer_page_size,
                pageSizeOptions: viewerPageSizeOptions,
                onPageChange: goToPage,
                onPageSizeChange: changePageSize,
                pageSizeDisabled: !pageSizeReady || pageSizePending,
              }}
            />
          </div>
        </div>
      )}

      {data && !sidebarLayout && (
        <MediaCollectionView
          fillHeight
          items={data.items}
          gridRef={setGridEl}
          gridClassName={gridClass}
          gridStyle={
            gridColumns
              ? { gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }
              : undefined
          }
          tagFilter={{
            contentGroupIds: tagContentGroupIds,
            underTagSearch: spaceTagSearch,
            selectedTags,
            onToggle: toggleTagFilter,
            expanded: tagsFilterExpanded,
            onExpandedChange: setTagsFilterExpanded,
            onClearSelected: () => {
              resetBrowseSession()
              setSelectedTags([])
            },
            tagMode,
            onTagModeChange: (mode) => {
              setTagMode(mode)
              resetBrowseSession()
            },
            toolbarActions: (
              <>
                <button
                  type="button"
                  className={`btn btn-small${selectMode ? ' btn-primary' : ''}`}
                  disabled={bulkBusy || data.items.length === 0}
                  onClick={toggleSelectMode}
                >
                  {selectMode ? t('Clear selection') : t('Select')}
                </button>
                {selectAllButton}
                {selectMode && (
                  <span className="viewer-selected-count">{tf('{count} selected', { count: selectedIds.length })}</span>
                )}
              </>
            ),
          }}
          beforeGrid={
            selectMode ? (
              <MediaBulkBar
                extraActions={contentGroupAction}
                selectedCount={selectedIds.length}
                busy={bulkBusy}
                deletePending={deletePending}
                markError={markError}
                onDiscard={() => void handleBulkDiscard()}
                onDelete={() => void handleBulkDelete()}
                onMark={(kind) => void handleBulkMark(kind)}
                onAddTags={(names) => handleBulkAddTags(names)}
                onDownload={() => void handleBulkDownload()}
                onShare={() => void handleBulkShare()}
                transferMessage={transferMessage}
                selectedIds={[...selectedIds]}
                items={data.items}
              />
            ) : undefined
          }
          renderItem={(item) => (
            <MediaCard
              item={item}
              coverOnly={collectionCovers}
              onOpen={() => setSelectedId(item.id)}
              videoAutoplay={prefs.grid_video_autoplay}
              previewSize={previewSize}
              openOnDoubleClick={prefs.media_open_on_double_click}
              selectMode={selectMode}
              selected={selectedIds.includes(item.id)}
              onSelectPointerDown={onSelectPointerDown}
            />
          )}
          empty={
            !isFetching && selectedTags.length > 0 ? (
              <div className="empty">{t('No media matches these tags.')}</div>
            ) : undefined
          }
          pagination={{
            page,
            totalPages,
            total: data.total,
            pageSize: pageSize ?? prefs.viewer_page_size,
            pageSizeOptions: viewerPageSizeOptions,
            onPageChange: goToPage,
            onPageSizeChange: changePageSize,
            pageSizeDisabled: !pageSizeReady || pageSizePending,
          }}
        />
      )}

      {selectedId !== null && (
        <MediaDetailModal
          mediaId={selectedId}
          fileIndex={fileIndex}
          fileTotal={fileTotal}
          canPrev={canDetailPrev}
          canNext={canDetailNext}
          onClose={() => setSelectedId(null)}
          onNavigateAdjacent={navigateDetailAdjacent}
          loadCollectionSuggestions={async (id, limit, direction) => {
            const index = detailIds.indexOf(id)
            if (index < 0) return []
            const step = (sort === 'date_desc') === (direction === 'after') ? -1 : 1
            const ids = step === -1
              ? detailIds.slice(Math.max(0, index - limit), index).reverse()
              : detailIds.slice(index + 1, index + 1 + limit)
            for (let next = page + step; ids.length < limit && next >= 1 && next <= totalPages; next += step) {
              const result = await fetchViewerPage(next)
              const nextIds = result.navigation_ids ?? result.items.map((item) => item.id)
              const remaining = limit - ids.length
              ids.push(...(step === -1 ? nextIds.slice(-remaining).reverse() : nextIds.slice(0, remaining)))
            }
            return ids
          }}
          selectedFilterTags={selectedTags}
          onToggleViewerFilter={toggleTagFilter}
        />
      )}
    </div>
  )
}
