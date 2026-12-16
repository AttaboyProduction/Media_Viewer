import { t, tf, translateGroupLabel } from '../i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  cancelScrape,
  ackMissingLinkedFiles,
  bulkMediaAction,
  clearScrapeQueues,
  retryScrapeSkipped,
  runScrapeQueue,
  fetchAppSettings,
  fetchScrapeSession,
  fetchScrapeStatus,
  fetchTags,
  patchScrapeSession,
  pickLocalImportFiles,
  pickLocalImportFolder,
  runLocalImport,
  runScrape,
  enqueueScrape,
  patchAppSettings,
} from '../api/client'
import { useConfirm } from '../context/ConfirmContext'
import { useApplyAppDefaults } from '../hooks/useAppDefaults'
import { useIsTypingFocused } from '../hooks/useIsTypingFocused'
import { DEFAULT_APP_SETTINGS } from '../types/appSettings'
import type { ScrapeListName } from '../api/client'
import type { ScrapeFilter, ScrapeFilterType, ScrapeSourcePanel as ScrapeSourcePanelData } from '../types'
import ExcludeTagsPicker from './ExcludeTagsPicker'
import ScrapeSelect, { scraperBusyDetail, sourceBusyDetail } from './ScrapeSelect'
import MediaDetailModal from './MediaDetailModal'
import ScrapeSourcePanel from './ScrapeSourcePanel'
import { ensureScrapeNotificationPermission } from '../utils/scrapeNotification'
import { scrapeSkipReasonLabel } from '../utils/scrapeSkipReasons'
import ScrapeFilterTagsField from './ScrapeFilterTagsField'

interface FilterRow {
  id: string
  type: ScrapeFilterType
  value: string
  tagNames: string[]
  dateFrom: string
  dateTo: string
}

function isTagFilterType(type: ScrapeFilterType): boolean {
  return type === 'tag_or' || type === 'tag_and' || type === 'tag'
}

let rowSeq = 1

function newRow(type: ScrapeFilterType = 'tag_or'): FilterRow {
  return { id: `f${rowSeq++}`, type, value: '', tagNames: [], dateFrom: '', dateTo: '' }
}

/** Only one date range / media type; tags and URLs may repeat. */
const UNIQUE_TYPES: ScrapeFilterType[] = ['date_range', 'media_type']

function splitUrlValues(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((part) => part.trim())
    .filter(Boolean)
}

function toFilters(rows: FilterRow[]): ScrapeFilter[] {
  const out: ScrapeFilter[] = []
  for (const row of rows) {
    if (row.type === 'date_range') {
      if (!row.dateFrom && !row.dateTo) continue
      out.push({ type: row.type, value: `${row.dateFrom}..${row.dateTo}` })
      continue
    }
    if (row.type === 'url') {
      for (const value of splitUrlValues(row.value)) {
        out.push({ type: 'url', value })
      }
      continue
    }
    if (row.type === 'tag_or' || row.type === 'tag_and') {
      if (row.tagNames.length > 0) {
        out.push({ type: row.type, value: row.tagNames.join('\n') })
      }
      continue
    }
    if (row.type === 'tag') {
      const names =
        row.tagNames.length > 0
          ? row.tagNames
          : row.value.trim()
            ? [row.value.trim()]
            : []
      if (names.length > 0) {
        out.push({ type: 'tag_or', value: names.join('\n') })
      }
      continue
    }
    if (!row.value.trim()) continue
    out.push({ type: row.type, value: row.value.trim() })
  }
  return out
}

const SCRAPE_NEED_FILTERS_MSG =
  'Add tags, a gallery URL, or other filters before running.'
const SCRAPE_FIND_FILTERS_MSG =
  'Add tags, a gallery URL, or other filters before finding URLs.'

function filtersHaveWork(rows: FilterRow[], excludeTags: string): boolean {
  if (toFilters(rows).length > 0) return true
  return excludeTags
    .split(',')
    .map((tag) => tag.trim())
    .some(Boolean)
}

function panelHasRetryableWork(panel: ScrapeSourcePanelData | undefined): boolean {
  if (!panel) return false
  const skipped = panel.skipped_items.filter(
    (item) => item.reason !== 'cancelled' && item.reason !== 'error',
  )
  return (
    panel.queue_urls.length > 0 ||
    skipped.length > 0 ||
    (panel.error_items?.length ?? 0) > 0 ||
    panel.cancelled_urls.length > 0
  )
}

function joinerLabel(prev: FilterRow, curr: FilterRow, tagMode: 'and' | 'or'): string {
  if (isTagFilterType(prev.type) && isTagFilterType(curr.type)) {
    return tagMode === 'or' ? 'OR' : 'AND'
  }
  return '+'
}

function UrlFilterField({
  value,
  onChange,
}: {
  value: string
  onChange: (value: string) => void
}) {
  const urls = splitUrlValues(value)
  const urlCount = urls.length
  return (
    <div className="scrape-url-field">
      <textarea
        className="scrape-url-input"
        rows={Math.min(8, Math.max(3, urlCount || 3))}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={'https://…/post/123\nhttps://…/post/456\n' + t('(one URL per line)')}
        spellCheck={false}
      />
      {urlCount > 0 && (
        <span className="settings-hint">
          {tf('{count} URL(s) to scrape', { count: urlCount })}
        </span>
      )}
    </div>
  )
}

function emptyPanel(key: string, label: string): ScrapeSourcePanelData {
  return {
    key,
    label,
    running: false,
    total: 0,
    processed: 0,
    downloaded: 0,
    skipped: 0,
    similar: 0,
    message: '',
    current_url: null,
    last_gallery_url: null,
    errors: [],
    skipped_items: [],
    error_items: [],
    cancelled_urls: [],
    queue_urls: [],
  }
}

/** Local first, Unsupported last, installed sites by name in between. */
function panelRank(key: string): number {
  return key === 'local' ? 0 : key === 'unsupported' ? 2 : 1
}

function comparePanels(a: ScrapeSourcePanelData, b: ScrapeSourcePanelData): number {
  return panelRank(a.key) - panelRank(b.key) || a.label.localeCompare(b.label)
}

export default function ScrapePanel({ onFinished }: { onFinished: () => void }) {
  const queryClient = useQueryClient()
  const { confirm } = useConfirm()
  const [rows, setRows] = useState<FilterRow[]>([newRow('tag_or')])
  const [tagMode, setTagMode] = useState<'and' | 'or'>('and')
  const [sort, setSort] = useState<'date_desc' | 'date_asc'>('date_desc')
  const [limit, setLimit] = useState(0)
  const [excludeTags, setExcludeTags] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [libraryMediaId, setLibraryMediaId] = useState<number | null>(null)
  const [localFolders, setLocalFolders] = useState<string[]>([])
  const [localFiles, setLocalFiles] = useState<string[]>([])
  const [localRecursive, setLocalRecursive] = useState(true)
  const localHydratedRef = useRef(false)
  const wasRunningRef = useRef(false)
  const missingPromptKeyRef = useRef<string | null>(null)

  const { data: tags } = useQuery({ queryKey: ['tags'], queryFn: () => fetchTags() })
  const { data: appSettings } = useQuery({
    queryKey: ['app-settings'],
    queryFn: fetchAppSettings,
    staleTime: 60_000,
  })
  const { data: session, isLoading: sessionLoading } = useQuery({
    queryKey: ['scrape-session'],
    queryFn: fetchScrapeSession,
    staleTime: 30_000,
  })
  const typingFocused = useIsTypingFocused()
  const { data: status = null } = useQuery({
    queryKey: ['scrape-status'],
    queryFn: fetchScrapeStatus,
    // Typing in the URL field must not be interrupted by periodic re-renders.
    refetchInterval: typingFocused ? false : 1000,
  })

  useEffect(() => {
    if (wasRunningRef.current && status && !status.running) {
      onFinished()
    }
    wasRunningRef.current = Boolean(status?.running)
  }, [status, onFinished])

  useEffect(() => {
    if (!status || status.running) return
    const missing = status.missing_linked ?? []
    if (missing.length === 0) {
      missingPromptKeyRef.current = null
      return
    }
    const key = missing.map((item) => item.id).sort((a, b) => a - b).join(',')
    if (missingPromptKeyRef.current === key) return
    missingPromptKeyRef.current = key

    const count = missing.length
    void (async () => {
      const ok = await confirm({
        title: tf('Could not find {count} file(s)', { count }),
        message: tf(
          'Sync could not find {count} linked media file(s) on disk that are still in the library under these folders.\n\nDelete them from the app? The files are already gone from the folders.',
          { count },
        ),
        detailLines: missing.map((item) => item.path),
        confirmLabel: t('Delete from app'),
        cancelLabel: t('Keep in library'),
        danger: true,
      })
      try {
        if (ok) {
          await bulkMediaAction(
            missing.map((item) => item.id),
            'delete',
          )
          queryClient.invalidateQueries({ queryKey: ['media'] })
        }
        const next = await ackMissingLinkedFiles()
        queryClient.setQueryData(['scrape-status'], next)
      } catch (err) {
        setError(err instanceof Error ? err.message : t('Failed to update missing linked files'))
        missingPromptKeyRef.current = null
      }
    })()
  }, [status, confirm, queryClient])

  const selectedSource = session?.selected_source ?? null
  const isLocalSource = selectedSource?.kind === 'local'
  const selectedScraper = session?.selected_scraper ?? null
  const allScrapers = session?.available_scrapers ?? []
  const panelsByKey = useMemo(
    () => new Map((status?.sources ?? []).map((panel) => [panel.key, panel])),
    [status?.sources],
  )
  const sourceOptions = useMemo(
    () =>
      (session?.available_sources ?? []).map((source) => ({
        id: source.id,
        label: t(source.name),
        group: source.group ?? null,
        detail: sourceBusyDetail(panelsByKey.get(source.id)),
      })),
    [session?.available_sources, panelsByKey],
  )
  const scraperOptions = useMemo(
    () =>
      allScrapers.map((agent) => ({
        id: agent.id,
        label: agent.name,
        detail: scraperBusyDetail(agent.site_ids, panelsByKey),
      })),
    [allScrapers, panelsByKey],
  )
  const localPaths = useMemo(
    () => [...localFolders, ...localFiles],
    [localFolders, localFiles],
  )

  const sessionMutation = useMutation({
    mutationFn: patchScrapeSession,
    onSuccess: (next) => {
      queryClient.setQueryData(['scrape-session'], next)
    },
  })
  const scrapeSettingsMutation = useMutation({
    mutationFn: patchAppSettings,
    onSuccess: (next) => queryClient.setQueryData(['app-settings'], next),
    onError: () => setError(t('Failed to save settings')),
  })

  const selectSource = (sourceId: string) => {
    if (sourceId === 'local') {
      sessionMutation.mutate({ selected_source_id: 'local' })
      return
    }
    if (sourceId === 'unsupported') {
      sessionMutation.mutate({ selected_source_id: 'unsupported' })
      return
    }
    const currentScraperId = session?.selected_scraper_id
    const currentStillFits =
      !!currentScraperId &&
      allScrapers.some(
        (agent) => agent.id === currentScraperId && agent.site_ids.includes(sourceId),
      )
    const scraperId = currentStillFits
      ? currentScraperId
      : allScrapers.find((agent) => agent.site_ids.includes(sourceId))?.id
    if (scraperId) {
      sessionMutation.mutate({
        selected_source_id: sourceId,
        selected_scraper_id: scraperId,
      })
      return
    }
    sessionMutation.mutate({ selected_source_id: sourceId })
  }

  const selectScraper = (scraperId: string) => {
    const agent = allScrapers.find((item) => item.id === scraperId)
    if (!agent) return
    const knownSites = new Set((session?.available_sites ?? []).map((site) => site.id))
    const firstSite = agent.site_ids.find((siteId) => knownSites.has(siteId))
    if (!firstSite) return
    const currentSite = session?.selected_site_id
    if (currentSite && agent.site_ids.includes(currentSite)) {
      sessionMutation.mutate({ selected_scraper_id: scraperId })
      return
    }
    sessionMutation.mutate({
      selected_source_id: firstSite,
      selected_scraper_id: scraperId,
    })
  }
  // Persist Local when the server still has a null source (pre-adapter sessions).
  useEffect(() => {
    if (!session || sessionLoading || sessionMutation.isPending) return
    if (session.selected_source_id) return
    sessionMutation.mutate({ selected_source_id: 'local' })
  }, [session, sessionLoading, sessionMutation])

  // Always restore previously chosen Local folders/files from session.
  useEffect(() => {
    if (!session || localHydratedRef.current) return
    localHydratedRef.current = true
    setLocalFolders(session.local_import_folders ?? [])
    setLocalFiles(session.local_import_files ?? [])
    setLocalRecursive(session.local_import_recursive ?? true)
  }, [session])

  const persistLocalSelection = useCallback(
    (folders: string[], files: string[], recursive: boolean) => {
      sessionMutation.mutate({
        local_import_folders: folders,
        local_import_files: files,
        local_import_recursive: recursive,
      })
    },
    [sessionMutation],
  )

  const applyScrapeDefaults = useCallback((s: typeof DEFAULT_APP_SETTINGS) => {
    setSort(s.scrape_default_sort)
    setLimit(s.scrape_default_limit)
    setExcludeTags(s.scrape_default_exclude_tags)
  }, [])
  useApplyAppDefaults(appSettings, applyScrapeDefaults)

  const usedUnique = useMemo(
    () => new Set(rows.filter((row) => UNIQUE_TYPES.includes(row.type)).map((row) => row.type)),
    [rows],
  )

  const tagRowCount = useMemo(() => rows.filter((row) => isTagFilterType(row.type)).length, [rows])
  const hasUrlFilters = useMemo(
    () => rows.some((row) => row.type === 'url' && splitUrlValues(row.value).length > 0),
    [rows],
  )

  const updateRow = (id: string, patch: Partial<FilterRow>) => {
    setRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  }

  const addRow = (type: ScrapeFilterType = 'tag') => setRows((prev) => [...prev, newRow(type)])
  const removeRow = (id: string) => {
    setRows((prev) => {
      if (prev.length === 1) {
        // Keep the last row; clear its values instead of deleting it.
        return prev.map((row) =>
          row.id === id ? { ...row, value: '', tagNames: [], dateFrom: '', dateTo: '' } : row,
        )
      }
      return prev.filter((row) => row.id !== id)
    })
  }

  const addLocalFolders = (paths: string[]) => {
    if (!paths.length) return
    setLocalFolders((prev) => {
      const seen = new Set(prev.map((p) => p.toLowerCase()))
      const next = [...prev]
      for (const path of paths) {
        const key = path.toLowerCase()
        if (!seen.has(key)) {
          seen.add(key)
          next.push(path)
        }
      }
      persistLocalSelection(next, localFiles, localRecursive)
      return next
    })
  }

  const addLocalFiles = (paths: string[]) => {
    if (!paths.length) return
    setLocalFiles((prev) => {
      const seen = new Set(prev.map((p) => p.toLowerCase()))
      const next = [...prev]
      for (const path of paths) {
        const key = path.toLowerCase()
        if (!seen.has(key)) {
          seen.add(key)
          next.push(path)
        }
      }
      persistLocalSelection(localFolders, next, localRecursive)
      return next
    })
  }

  const removeLocalFolder = (path: string) => {
    setLocalFolders((prev) => {
      const next = prev.filter((item) => item !== path)
      persistLocalSelection(next, localFiles, localRecursive)
      return next
    })
  }

  const removeLocalFile = (path: string) => {
    setLocalFiles((prev) => {
      const next = prev.filter((item) => item !== path)
      persistLocalSelection(localFolders, next, localRecursive)
      return next
    })
  }

  const setRecursiveAndPersist = (recursive: boolean) => {
    setLocalRecursive(recursive)
    persistLocalSelection(localFolders, localFiles, recursive)
  }

  const startLocalImport = async (paths: string[], recursive: boolean) => {
    const next = await runLocalImport(paths, recursive)
    queryClient.setQueryData(['scrape-status'], next)
  }

  /** Source the shared form is set to: its panel's Run uses these filters. */
  const formSourceKey: string | null = isLocalSource
    ? 'local'
    : selectedSource?.kind === 'unsupported'
      ? 'unsupported'
      : (session?.selected_site_id ?? null)

  const start = async (panelKey: string) => {
    setError(null)
    ensureScrapeNotificationPermission()
    if (panelKey === 'unsupported') {
      // Raw-file panel: URL filters download directly; otherwise queued/skipped retry.
      const urls =
        selectedSource?.kind === 'unsupported'
          ? toFilters(rows).filter((f) => f.type === 'url').map((f) => f.value)
          : []
      try {
        const next = await runScrape({
          filters: urls.map((value) => ({ type: 'url' as const, value })),
          sort,
          limit: 0,
          exclude_tags: [],
          source_key: 'unsupported',
        })
        queryClient.setQueryData(['scrape-status'], next)
      } catch (err) {
        setError(err instanceof Error ? err.message : t('Failed to start scrape'))
      }
      return
    }
    if (panelKey !== formSourceKey) {
      setError(t('Choose this source in the Source field above to run it.'))
      return
    }
    if (isLocalSource) {
      if (!localPaths.length) {
        setError(t('Add at least one folder or file before running.'))
        return
      }
      try {
        await startLocalImport(localPaths, localRecursive)
      } catch (err) {
        setError(err instanceof Error ? err.message : t('Failed to start local import'))
      }
      return
    }
    if (!session?.selected_site_id || !session.selected_scraper_id) {
      setError(t('Choose a site and scraper before running.'))
      return
    }
    const panel = panelsByKey.get(panelKey)
    if (!filtersHaveWork(rows, excludeTags) && !panelHasRetryableWork(panel)) {
      setError(t(SCRAPE_NEED_FILTERS_MSG))
      return
    }
    try {
      const next = await runScrape({
        filters: toFilters(rows),
        sort,
        // URL-filter scrapes ignore the download quota (backend + UI).
        limit: hasUrlFilters ? 0 : limit,
        exclude_tags: excludeTags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        tag_mode: tagMode,
        source_key: panelKey,
      })
      queryClient.setQueryData(['scrape-status'], next)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to start scrape'))
    }
  }

  const startEnqueue = async (panelKey: string) => {
    setError(null)
    ensureScrapeNotificationPermission()
    if (panelKey !== formSourceKey) {
      setError(t('Choose this source in the Source field above to find URLs.'))
      return
    }
    if (!session?.selected_site_id || !session.selected_scraper_id) {
      setError(t('Choose a site and scraper before finding URLs.'))
      return
    }
    if (!filtersHaveWork(rows, excludeTags)) {
      setError(t(SCRAPE_FIND_FILTERS_MSG))
      return
    }
    try {
      const next = await enqueueScrape({
        filters: toFilters(rows),
        sort,
        limit: 0,
        exclude_tags: excludeTags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        tag_mode: tagMode,
        source_key: panelKey,
      })
      queryClient.setQueryData(['scrape-status'], next)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to find URLs'))
    }
  }

  const stop = async () => {
    const next = await cancelScrape()
    queryClient.setQueryData(['scrape-status'], next)
  }

  const clearQueues = async (
    panel: ScrapeSourcePanelData,
    which?: ScrapeListName,
    skipReason?: string,
  ) => {
    const listName =
      which === 'queue'
        ? t('Queue to scrape')
        : which === 'skipped'
          ? t('Skipped')
          : which === 'errors'
            ? t('Errors')
            : which === 'cancelled'
              ? t('Cancelled')
              : null
    const reasonSuffix =
      skipReason && which === 'skipped' ? ` — ${scrapeSkipReasonLabel(skipReason)}` : ''
    const ok = await confirm({
      title: listName
        ? tf('Clear {source} {list}{reason}?', { source: panel.label, list: listName, reason: reasonSuffix })
        : tf('Clear {source} queues?', { source: panel.label }),
      message: listName
        ? skipReason && which === 'skipped'
          ? tf("Remove only {source}'s Skipped files marked \"{reason}\"? Other skip reasons and lists stay.", { source: panel.label, reason: scrapeSkipReasonLabel(skipReason) })
          : tf("Remove everything from {source}'s {list}? The other lists, downloaded files, and other sources stay.", { source: panel.label, list: listName })
        : tf("Remove everything from {source}'s Queue to scrape, Skipped, Errors, and Cancelled? Downloaded files, the Downloaded list, and other sources stay.", { source: panel.label }),
      confirmLabel: listName ? t('Clear') : t('Clear queues'),
      danger: true,
    })
    if (!ok) return
    setError(null)
    try {
      const next = await clearScrapeQueues(panel.key, which, skipReason)
      queryClient.setQueryData(['scrape-status'], next)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to clear queues'))
    }
  }

  const runQueue = async (panel: ScrapeSourcePanelData) => {
    setError(null)
    ensureScrapeNotificationPermission()
    if (panel.key !== 'unsupported' && panel.key !== formSourceKey) {
      setError(t('Choose this source in the Source field above to run the queue.'))
      return
    }
    if (panel.key !== 'unsupported' && panel.key !== 'local') {
      if (!session?.selected_site_id || !session.selected_scraper_id) {
        setError(t('Choose a site and scraper before running.'))
        return
      }
    }
    try {
      const next = await runScrapeQueue(panel.key)
      queryClient.setQueryData(['scrape-status'], next)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to run the queue'))
    }
  }

  const retryList = async (
    panel: ScrapeSourcePanelData,
    which?: 'skipped' | 'errors' | 'cancelled',
    skipReason?: string,
    downloadAnyway?: { url?: string },
  ) => {
    setError(null)
    try {
      const next = await retryScrapeSkipped(panel.key, which, skipReason, downloadAnyway)
      queryClient.setQueryData(['scrape-status'], next)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to retry files'))
    }
  }

  const canSyncFolders = isLocalSource && localFolders.length > 0 && !status?.running

  const runningLabel = status?.running
    ? status.source_label ||
      status.sources.find((item) => item.running)?.label ||
      'current'
    : null

  // One panel per source with activity this session, plus the form's source so Run is always there.
  const panels = useMemo(() => {
    const list = [...(status?.sources ?? [])]
    if (formSourceKey && selectedSource && !list.some((item) => item.key === formSourceKey)) {
      list.push(emptyPanel(formSourceKey, t(selectedSource.name)))
    }
    return list.sort(comparePanels)
  }, [status?.sources, formSourceKey, selectedSource])

  const panelRunGate = (
    panel: ScrapeSourcePanelData,
    isFormSource: boolean,
  ): { canRun: boolean; title: string } => {
    if (status?.running) {
      return { canRun: false, title: tf('Wait for the running {job} job, or press Stop', { job: runningLabel ?? '' }) }
    }
    if (panel.key === 'unsupported') {
      const hasUrlFilters =
        selectedSource?.kind === 'unsupported' &&
        toFilters(rows).some((f) => f.type === 'url')
      if (hasUrlFilters) {
        return {
          canRun: true,
          title: t('Download the pasted picture URLs now'),
        }
      }
      const waiting =
        panel.queue_urls.length +
        panel.skipped_items.length +
        (panel.error_items?.length ?? 0)
      return waiting > 0
        ? { canRun: true, title: t('Retry the queued and skipped files') }
        : { canRun: false, title: t('Nothing is queued or skipped for Unsupported') }
    }
    if (!isFormSource) {
      return { canRun: false, title: tf('Choose {source} as the Source above to run it', { source: panel.label }) }
    }
    if (isLocalSource) {
      return localPaths.length > 0
        ? { canRun: true, title: t('Import the chosen folders and files') }
        : { canRun: false, title: t('Add a folder or file first') }
    }
    return session?.selected_site_id && session.selected_scraper_id
      ? { canRun: true, title: tf('Run {source} with the filters above', { source: panel.label }) }
      : { canRun: false, title: t('Choose a site and scraper first') }
  }

  const panelEnqueueGate = (
    panel: ScrapeSourcePanelData,
    isFormSource: boolean,
  ): { canEnqueue: boolean; title: string } => {
    if (panel.key === 'unsupported' || panel.key === 'local') {
      return { canEnqueue: false, title: '' }
    }
    if (status?.running) {
      return {
        canEnqueue: false,
        title: tf('Wait for the running {job} job, or press Stop', { job: runningLabel ?? '' }),
      }
    }
    if (!isFormSource) {
      return {
        canEnqueue: false,
        title: tf('Choose {source} as the Source above to find URLs', { source: panel.label }),
      }
    }
    return session?.selected_site_id && session.selected_scraper_id
      ? {
          canEnqueue: true,
          title: t('Walk the gallery with the filters above and fill Queue to scrape without downloading'),
        }
      : { canEnqueue: false, title: t('Choose a site and scraper first') }
  }

  const visiblePanels = panels.filter((panel) => {
    // Unsupported stays up while it still has work. Other sources show only when selected.
    if (panel.key === 'unsupported') {
      if (formSourceKey === 'unsupported' || panel.running) return true
      if (panel.total > 0 && panel.processed < panel.total) return true
      if (panel.queue_urls.length > 0) return true
      return false
    }
    return panel.key === formSourceKey
  })

  return (
    <>
    <div className="panel">
      <div className="scrape-panel-header">
        <h2>{t('Scrape')}</h2>
        {selectedSource && (
          <span
            className="scrape-site-badge"
            title={selectedSource.base_url || t(selectedSource.name)}
          >
            {t(selectedSource.name)}
          </span>
        )}
      </div>

      <div className="scrape-source">
        <div className="scrape-source-row">
          <ScrapeSelect
            label={t('Source')}
            value={session?.selected_source_id ?? session?.available_sources[0]?.id ?? ''}
            options={sourceOptions}
            disabled={
              sessionLoading ||
              sessionMutation.isPending ||
              status?.running ||
              sourceOptions.length === 0
            }
            emptyLabel={t('Loading sources…')}
            onChange={selectSource}
            hint={
              selectedSource?.kind === 'site' && selectedSource.base_url ? (
                <a
                  className="scrape-source-hint scrape-source-link"
                  href={selectedSource.base_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {selectedSource.base_url}
                </a>
              ) : selectedSource?.kind === 'local' ? (
                <span className="scrape-source-hint">
                  {t('Link folders or files from this PC (no copy into the app)')}
                </span>
              ) : selectedSource?.kind === 'unsupported' ? (
                <span className="scrape-source-hint">
                  {t('Paste direct picture URLs; Run downloads them like the extension does')}
                </span>
              ) : (
<span className="scrape-source-hint">{t('Loading sources…')}</span>
              )
            }
          />

          {!isLocalSource && selectedSource?.kind !== 'unsupported' && scraperOptions.length > 0 && (
            <ScrapeSelect
              label={t('Scraper')}
              value={session?.selected_scraper_id ?? ''}
              options={scraperOptions}
              disabled={
                sessionLoading ||
                sessionMutation.isPending ||
                status?.running ||
                scraperOptions.length === 0
              }
              emptyLabel={t('No scrapers installed')}
              onChange={selectScraper}
              hint={
                <span className="scrape-source-hint">
                  {selectedScraper ? translateGroupLabel(selectedScraper.description) : t('How media is downloaded from this site')}
                </span>
              }
            />
          )}
        </div>
        {selectedSource?.requires_api_auth && !selectedSource.api_auth_configured && (
          <p className="settings-hint scrape-api-auth-hint" role="status">
            {tf('{site} needs an API User ID and API key. Set them in Settings → Other → Scrape → Source API credentials.', { site: t(selectedSource.name) })}
          </p>
        )}
      </div>

      {isLocalSource ? (
        <div className="scrape-local-import">
          <div className="scrape-local-actions">
            <button
              type="button"
              className="btn"
              disabled={Boolean(status?.running)}
              onClick={async () => {
                setError(null)
                try {
                  const result = await pickLocalImportFolder()
                  addLocalFolders(result.paths)
                } catch (err) {
                  setError(err instanceof Error ? err.message : t('Folder picker failed'))
                }
              }}
            >
              {t('Add folder…')}
            </button>
            <button
              type="button"
              className="btn"
              disabled={Boolean(status?.running)}
              onClick={async () => {
                setError(null)
                try {
                  const result = await pickLocalImportFiles()
                  addLocalFiles(result.paths)
                } catch (err) {
                  setError(err instanceof Error ? err.message : t('File picker failed'))
                }
              }}
            >
              {t('Add files…')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canSyncFolders}
              title={
                localFolders.length
                  ? t('Re-scan saved folders for new media and check for files removed from disk')
                  : t('Add a folder first')
              }
              onClick={async () => {
                setError(null)
                try {
                  await startLocalImport(localFolders, localRecursive)
                } catch (err) {
                  setError(err instanceof Error ? err.message : t('Failed to sync folders'))
                }
              }}
            >
              {t('Sync folders')}
            </button>
            <label className="scrape-local-recursive">
              <input
                type="checkbox"
                checked={localRecursive}
                disabled={Boolean(status?.running)}
                onChange={(e) => setRecursiveAndPersist(e.target.checked)}
              />{' '}
              {t('Include subfolders')}
            </label>
            <label className="scrape-local-storage">
              {t('Store files')}
              <select
                value={appSettings?.local_import_storage ?? 'link'}
                disabled={Boolean(status?.running) || !appSettings}
                onChange={(e) => {
                  const local_import_storage = e.target.value as 'link' | 'copy'
                  queryClient.setQueryData(['app-settings'], (prev: typeof appSettings) =>
                    prev ? { ...prev, local_import_storage } : prev,
                  )
                  patchAppSettings({ local_import_storage }).then((next) => {
                    queryClient.setQueryData(['app-settings'], next)
                  })
                }}
              >
                <option value="link">{t('In the original folder')}</option>
                <option value="copy">{t('Copy into the app folder')}</option>
              </select>
            </label>
          </div>
          {localFolders.length > 0 ? (
            <div className="scrape-local-section">
              <div className="scrape-local-section-label">
                {tf('Folders ({count}) — kept for Sync', { count: localFolders.length })}
              </div>
              <ul className="scrape-local-path-list">
                {localFolders.map((path) => (
                  <li key={path}>
                    <button
                      type="button"
                      className="btn btn-small scrape-local-remove"
                      disabled={Boolean(status?.running)}
                      onClick={() => removeLocalFolder(path)}
                      title={t('Remove folder')}
                      aria-label={tf('Remove folder {path}', { path })}
                    >
                      🗑️
                    </button>
                    <span className="scrape-local-path" title={path}>
                      {path}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="settings-hint">
              {t('Add folders to remember them here. Sync re-scans those folders for new media.')}
            </p>
          )}
          {localFiles.length > 0 && (
            <div className="scrape-local-section">
              <div className="scrape-local-section-label">{tf('Files ({count})', { count: localFiles.length })}</div>
              <ul className="scrape-local-path-list">
                {localFiles.map((path) => (
                  <li key={path}>
                    <button
                      type="button"
                      className="btn btn-small scrape-local-remove"
                      disabled={Boolean(status?.running)}
                      onClick={() => removeLocalFile(path)}
                      title={t('Remove file')}
                      aria-label={tf('Remove file {path}', { path })}
                    >
                      🗑️
                    </button>
                    <span className="scrape-local-path" title={path}>
                      {path}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : selectedSource?.kind === 'unsupported' ? (
        <>
          <div className="scrape-tag-mode">
            <span className="scrape-tag-mode-label">{t('Filters')}</span>
            <span className="scrape-tag-mode-hint">
              {t('Direct picture URLs — one per line. Run downloads them now; nothing else applies.')}
            </span>
          </div>
          <div className="filter-builder">
            {rows.map((row) =>
              row.type === 'url' ? (
                <div className="filter-row" key={row.id}>
                  <UrlFilterField
                    value={row.value}
                    onChange={(value) => updateRow(row.id, { value })}
                  />
                  <button type="button" className="btn" onClick={() => removeRow(row.id)}>
                    {t('Remove')}
                  </button>
                </div>
              ) : null,
            )}
            <div className="filter-add-row">
              <button type="button" className="btn btn-add" onClick={() => addRow('url')}>
                + URL
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
      <div className="scrape-tag-mode">
        <span className="scrape-tag-mode-label">{t('Filters')}</span>
        <div className="scrape-tag-mode-toggle" role="group" aria-label={t('How multiple tag rows combine')}>
          <button
            type="button"
            className={`btn btn-small${tagMode === 'and' ? ' active' : ''}`}
            onClick={() => setTagMode('and')}
          >
            {t('AND')}
          </button>
          <button
            type="button"
            className={`btn btn-small${tagMode === 'or' ? ' active' : ''}`}
            onClick={() => setTagMode('or')}
          >
            {t('OR')}
          </button>
        </div>
        <span className="scrape-tag-mode-hint">
          {tagRowCount < 2
            ? t('Add tag, URL, date, or media-type rows. AND / OR applies when you have multiple tag rows.')
            : tagMode === 'and'
              ? t('Every tag row must match; URL, date, and media-type filters still apply.')
              : t('A post may match any tag row; URL, date, and media-type filters still apply.')}
          {' '}
          {t('Tags — or / Tags — and control tags inside each row.')}
        </span>
      </div>
      <div className="filter-builder">
        {rows.map((row, index) => (
          <div
            className={`filter-row${isTagFilterType(row.type) ? ' filter-row--tags' : ''}`}
            key={row.id}
          >
            {index > 0 && (
              <span
                className={`filter-and${
                  isTagFilterType(rows[index - 1].type) && isTagFilterType(row.type)
                    ? ' filter-joiner-tags'
                    : ''
                }`}
              >
                {joinerLabel(rows[index - 1], row, tagMode)}
              </span>
            )}
            {isTagFilterType(row.type) ? (
              <ScrapeFilterTagsField
                rowType={row.type === 'tag_and' ? 'tag_and' : 'tag_or'}
                onRowTypeChange={(type) =>
                  updateRow(row.id, { type, value: '', tagNames: row.tagNames })
                }
                tags={tags ?? []}
                selectedNames={row.tagNames}
                onChange={(names) => updateRow(row.id, { tagNames: names })}
                onRemove={() => removeRow(row.id)}
              />
            ) : (
              <select
                value={row.type}
                onChange={(e) => {
                  const type = e.target.value as ScrapeFilterType
                  updateRow(row.id, { type, value: '', tagNames: [], dateFrom: '', dateTo: '' })
                }}
              >
                <option
                  value="date_range"
                  disabled={usedUnique.has('date_range') && row.type !== 'date_range'}
                >
                  {t('Date & time')}
                </option>
                <option value="url">URL</option>
                <option
                  value="media_type"
                  disabled={usedUnique.has('media_type') && row.type !== 'media_type'}
                >
                  {t('Media type')}
                </option>
              </select>
            )}
            {row.type === 'url' && (
              <UrlFilterField
                value={row.value}
                onChange={(value) => updateRow(row.id, { value })}
              />
            )}
            {row.type === 'media_type' && (
              <select value={row.value} onChange={(e) => updateRow(row.id, { value: e.target.value })}>
                <option value="">{t('All')}</option>
                <option value="image">{t('Images')}</option>
                <option value="gif">{t('GIFs')}</option>
                <option value="video">{t('Videos')}</option>
              </select>
            )}
            {row.type === 'date_range' && (
              <>
                <input
                  type="datetime-local"
                  className="scrape-datetime-input"
                  value={row.dateFrom}
                  onChange={(e) => updateRow(row.id, { dateFrom: e.target.value })}
                  title={t('From (local date and time; leave empty for open start)')}
                />
                <span className="filter-and">..</span>
                <input
                  type="datetime-local"
                  className="scrape-datetime-input"
                  value={row.dateTo}
                  onChange={(e) => updateRow(row.id, { dateTo: e.target.value })}
                  title={t('To (local date and time; leave empty for open end)')}
                />
              </>
            )}
            {!isTagFilterType(row.type) && (
              <button type="button" className="btn" onClick={() => removeRow(row.id)}>
                {t('Remove')}
              </button>
            )}
          </div>
        ))}
        <div className="filter-add-row">
          <button type="button" className="btn btn-add" onClick={() => addRow('tag_or')}>
            {t('+ Tags — or')}
          </button>
          <button type="button" className="btn btn-add" onClick={() => addRow('tag_and')}>
            {t('+ Tags — and')}
          </button>
          <button type="button" className="btn btn-add" onClick={() => addRow('url')}>
            + URL
          </button>
          <button
            type="button"
            className="btn btn-add"
            onClick={() => addRow('date_range')}
            disabled={usedUnique.has('date_range')}
          >
            {t('+ Date & time')}
          </button>
          <button
            type="button"
            className="btn btn-add"
            onClick={() => addRow('media_type')}
            disabled={usedUnique.has('media_type')}
          >
            {t('+ Media type')}
          </button>
        </div>
      </div>

      <div className="filters scrape-filters">
        <label>
          {t('Sort')}{' '}
          <select value={sort} onChange={(e) => setSort(e.target.value as 'date_desc' | 'date_asc')}>
            <option value="date_desc">{t('Date desc (newest first)')}</option>
            <option value="date_asc">{t('Date asc (oldest first)')}</option>
          </select>
        </label>
        <label>
          {t('Limit')}{' '}
          <input
            type="number"
            min={0}
            value={hasUrlFilters ? 0 : limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            style={{ width: 80 }}
            disabled={hasUrlFilters}
            title={
              hasUrlFilters
                ? t('Download limit does not apply when scraping by URL')
                : t('Stop after this many successful downloads (skips do not count; 0 = no limit)')
            }
          />
          {hasUrlFilters ? (
            <span className="settings-hint"> {t('(not used for URL scrapes)')}</span>
          ) : null}
        </label>
        <label title={t('Do not download a new post when it is identical to a file already in the library. Tags and the URL are added to the kept file.')}>
          <input
            type="checkbox"
            checked={appSettings?.scrape_skip_identical ?? false}
            onChange={(e) => {
              queryClient.setQueryData(['app-settings'], (prev: typeof appSettings) =>
                prev ? { ...prev, scrape_skip_identical: e.target.checked } : prev,
              )
              patchAppSettings({ scrape_skip_identical: e.target.checked }).then((next) => {
                queryClient.setQueryData(['app-settings'], next)
              })
            }}
          />{' '}
          {t('Skip identical')}
        </label>
      </div>

      <div className="scrape-exclude-tags">
        <span className="scrape-exclude-tags-label">{t('Exclude tags')}</span>
        <ExcludeTagsPicker value={excludeTags} onChange={setExcludeTags} chipsOnlyWhileSearching />
      </div>
        </>
      )}

      {error && <div className="error">{error}</div>}
    </div>

      {visiblePanels.length > 0 ? (
        <div className="scrape-source-panels">
          {visiblePanels.map((panel) => {
            const isFormSource = panel.key === formSourceKey
            const gate = panelRunGate(panel, isFormSource)
            const enqueueGate = panelEnqueueGate(panel, isFormSource)
            const showEnqueue = panel.key !== 'local' && panel.key !== 'unsupported'
            return (
              <ScrapeSourcePanel
                key={panel.key}
                panel={panel}
                isFormSource={isFormSource}
                scraperName={selectedScraper?.name}
                runningLabel={runningLabel}
                canRun={gate.canRun}
                runTitle={gate.title}
                runLabel={panel.key === 'local' ? t('Run import') : t('Run scrape')}
                onRun={() => void start(panel.key)}
                canEnqueue={enqueueGate.canEnqueue}
                enqueueTitle={enqueueGate.title}
                onEnqueue={showEnqueue ? () => void startEnqueue(panel.key) : undefined}
                onStop={stop}
                onClear={() => void clearQueues(panel)}
                onClearList={(which, skipReason) => void clearQueues(panel, which, skipReason)}
                onRetry={(which, skipReason) => void retryList(panel, which, skipReason)}
                onDownloadIdentical={(url) => void retryList(panel, 'skipped', 'identical', { url })}
                onRunQueue={() => void runQueue(panel)}
                neverAutoRun={appSettings?.never_auto_run_scrape ?? false}
                autoRetry={appSettings?.scrape_auto_retry ?? true}
                scrapeSettingsPending={!appSettings || scrapeSettingsMutation.isPending}
                onNeverAutoRunChange={(value) => scrapeSettingsMutation.mutate({ never_auto_run_scrape: value })}
                onAutoRetryChange={(value) => scrapeSettingsMutation.mutate({ scrape_auto_retry: value })}
                onOpenLibraryMedia={setLibraryMediaId}
              />
            )
          })}
        </div>
      ) : null}

      {libraryMediaId !== null ? (
        <MediaDetailModal
          mediaId={libraryMediaId}
          fileIndex={0}
          fileTotal={1}
          canPrev={false}
          canNext={false}
          onClose={() => {
            setLibraryMediaId(null)
            void queryClient.invalidateQueries({ queryKey: ['media'] })
            void queryClient.invalidateQueries({ queryKey: ['scrape-status'] })
          }}
          onNavigateAdjacent={() => {}}
        />
      ) : null}
    </>
  )
}
