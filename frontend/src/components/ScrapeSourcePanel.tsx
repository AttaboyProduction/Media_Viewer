import { t, tf } from '../i18n'
import { useMemo, useState, type ReactNode } from 'react'
import type { ScrapeListName, ScrapeRetryWhich } from '../api/client'
import type { ScrapeSkippedItem, ScrapeSourcePanel as ScrapeSourcePanelData } from '../types'
import {
  LIBRARY_SKIP_REASONS,
  scrapeLibraryUpdatedLine,
  scrapeSkipReasonGroupKey,
  scrapeSkipReasonLabel,
  scrapeSkipReasonSublabel,
  sortScrapeSkipReasons,
} from '../utils/scrapeSkipReasons'

function statusMessageParts(
  message: string,
  currentUrl: string | null | undefined,
): { before: string; url: string | null; after: string } {
  const url = currentUrl?.trim() || null
  if (url && message.includes(url)) {
    const idx = message.indexOf(url)
    return {
      before: message.slice(0, idx),
      url,
      after: message.slice(idx + url.length),
    }
  }
  if (url) {
    return { before: message ? `${message} ` : '', url, after: '' }
  }
  return { before: message, url: null, after: '' }
}

function UrlLine({ url }: { url: string }) {
  return url.startsWith('http') ? (
    <a href={url} target="_blank" rel="noreferrer">
      {url}
    </a>
  ) : (
    <span title={url}>{url}</span>
  )
}

const QUEUE_LIST_SCROLL_AFTER = 15

function SkippedLibraryLink({
  item,
  onOpen,
}: {
  item: ScrapeSkippedItem
  onOpen?: (mediaId: number) => void
}) {
  const id = item.existing_media_id
  if (!onOpen || id == null || id <= 0 || !LIBRARY_SKIP_REASONS.has(item.reason.trim())) {
    return null
  }
  return (
    <button
      type="button"
      className="scrape-skipped-library-link btn btn-small"
      onClick={() => onOpen(id)}
    >
      {t('Open in library')}
    </button>
  )
}

function queueListClass(count: number): string {
  return count > QUEUE_LIST_SCROLL_AFTER
    ? 'scrape-skipped-list scrape-skipped-list--scroll'
    : 'scrape-skipped-list'
}

function QueueSection({
  title,
  count,
  open,
  onToggle,
  clearDisabled,
  clearTitle,
  onClear,
  retryDisabled,
  retryTitle,
  onRetry,
  runDisabled,
  runTitle,
  onRun,
  nested = false,
  extraAction,
  children,
}: {
  title: string
  count: number
  open: boolean
  onToggle: () => void
  clearDisabled: boolean
  clearTitle: string
  onClear: () => void
  retryDisabled?: boolean
  retryTitle?: string
  onRetry?: () => void
  runDisabled?: boolean
  runTitle?: string
  onRun?: () => void
  nested?: boolean
  extraAction?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className={`scrape-queue${nested ? ' scrape-queue-nested' : ''}`}>
      <div className="scrape-queue-bar">
        <button
          type="button"
          className="scrape-queue-toggle"
          aria-expanded={open}
          onClick={onToggle}
        >
          {title} ({count})
        </button>
        {onRun ? (
          <button
            type="button"
            className="btn btn-small btn-primary"
            onClick={onRun}
            disabled={runDisabled}
            title={runTitle}
          >
            {t('Run')}
          </button>
        ) : null}
        {onRetry ? (
          <button
            type="button"
            className="btn btn-small"
            onClick={onRetry}
            disabled={retryDisabled}
            title={retryTitle}
          >
            {t('Retry')}
          </button>
        ) : null}
        {extraAction}
        <button
          type="button"
          className="btn btn-small"
          onClick={onClear}
          disabled={clearDisabled}
          title={clearTitle}
        >
          {t('Clear')}
        </button>
      </div>
      {open ? children : null}
    </div>
  )
}

interface Props {
  panel: ScrapeSourcePanelData
  /** The Source/Site chosen in the shared form: this panel's Run uses it. */
  isFormSource: boolean
  /** Scraper name for the form source (shown on its status line). */
  scraperName?: string | null
  /** Label of the panel whose job is running right now, if any. */
  runningLabel: string | null
  canRun: boolean
  runTitle: string
  runLabel: string
  onRun: () => void
  canEnqueue?: boolean
  enqueueTitle?: string
  onEnqueue?: () => void
  onStop: () => void
  onClear: () => void
  onClearList: (which: ScrapeListName, skipReason?: string) => void
  onRetry: (which?: ScrapeRetryWhich, skipReason?: string) => void
  onDownloadIdentical: (url?: string) => void
  onRunQueue: () => void
  neverAutoRun: boolean
  onNeverAutoRunChange: (value: boolean) => void
  autoRetry: boolean
  onAutoRetryChange: (value: boolean) => void
  scrapeSettingsPending: boolean
  onOpenLibraryMedia?: (mediaId: number) => void
}

/** Run / Stop / Clear queues and the status + Skipped / Queue lists for one source. */
export default function ScrapeSourcePanel({
  panel,
  isFormSource,
  scraperName,
  runningLabel,
  canRun,
  runTitle,
  runLabel,
  onRun,
  canEnqueue = false,
  enqueueTitle,
  onEnqueue,
  onStop,
  onClear,
  onClearList,
  onRetry,
  onDownloadIdentical,
  onRunQueue,
  neverAutoRun,
  onNeverAutoRunChange,
  autoRetry,
  onAutoRetryChange,
  scrapeSettingsPending,
  onOpenLibraryMedia,
}: Props) {
  const [skippedOpen, setSkippedOpen] = useState(false)
  const [skippedReasonOpen, setSkippedReasonOpen] = useState<Record<string, boolean>>({})
  const [errorsOpen, setErrorsOpen] = useState(false)
  const [queueOpen, setQueueOpen] = useState(false)
  const [cancelledOpen, setCancelledOpen] = useState(false)

  const isLocal = panel.key === 'local'
  const cancelledUrls = panel.cancelled_urls
  const skippedItems = panel.skipped_items.filter(
    (item) => item.reason !== 'cancelled' && item.reason !== 'error',
  )
  const skippedByReason = useMemo(() => {
    const map = new Map<string, typeof skippedItems>()
    for (const item of skippedItems) {
      const key = scrapeSkipReasonGroupKey(item.reason)
      const bucket = map.get(key) ?? []
      bucket.push(item)
      map.set(key, bucket)
    }
    return map
  }, [skippedItems])
  const skipReasonKeys = useMemo(
    () => sortScrapeSkipReasons(skippedByReason.keys()),
    [skippedByReason],
  )
  const errorItems =
    panel.error_items && panel.error_items.length > 0
      ? panel.error_items
      : panel.errors.map((line) => {
          const idx = line.indexOf(': ')
          return idx >= 0
            ? { url: line.slice(0, idx), reason: 'error', detail: line.slice(idx + 2) }
            : { url: line, reason: 'error', detail: '' }
        })
  const queueUrls = panel.queue_urls
  const anyRunning = runningLabel !== null
  const hasActivity =
    panel.running ||
    panel.total > 0 ||
    panel.processed > 0 ||
    panel.downloaded > 0 ||
    skippedItems.length > 0 ||
    errorItems.length > 0 ||
    cancelledUrls.length > 0 ||
    queueUrls.length > 0 ||
    Boolean(panel.message)
  const percent =
    panel.total > 0 ? Math.min(100, Math.round((panel.processed / panel.total) * 100)) : 0
  const msgParts = statusMessageParts(
    panel.message || (panel.running ? t('Running...') : t('Idle')),
    panel.current_url,
  )

  return (
    <section
      className={`panel scrape-source-panel${isFormSource ? ' scrape-source-panel-active' : ''}`}
      aria-label={tf('{source} scrape', { source: panel.label })}
      data-source={panel.key}
    >
      <h3 className="scrape-source-panel-title">{panel.label}</h3>
      <div className="scrape-actions">
        <button type="button" className="btn btn-primary" onClick={onRun} disabled={!canRun} title={runTitle}>
          {runLabel}
        </button>
        <button
          type="button"
          className="btn btn-danger"
          onClick={onStop}
          disabled={!anyRunning && errorItems.length === 0}
          title={anyRunning ? tf('Stops the running {job} job', { job: runningLabel ?? '' }) : t('Nothing is running')}
        >
          {t('Stop')}
        </button>
        {onEnqueue ? (
          <button
            type="button"
            className="btn"
            onClick={onEnqueue}
            disabled={!canEnqueue}
            title={enqueueTitle ?? t('Find post URLs and add them to Queue to scrape')}
          >
            {t('Find URLs')}
          </button>
        ) : null}
        <button
          type="button"
          className="btn"
          onClick={onClear}
          disabled={
            panel.running ||
            (queueUrls.length === 0 &&
              skippedItems.length === 0 &&
              errorItems.length === 0 &&
              cancelledUrls.length === 0)
          }
          title={
            panel.running
              ? t('Stop the running job before clearing the queues')
              : tf('Empty {source}: Queue to scrape, Skipped, Errors, and Cancelled', { source: panel.label })
          }
        >
          {t('Clear queues')}
        </button>
        <label
          className="scrape-never-auto-run"
          title={t('Extension downloads wait in Queue to scrape until you press Run scrape. Turn this off to start downloading as soon as a link arrives.')}
        >
          <input
            type="checkbox"
            checked={neverAutoRun}
            disabled={scrapeSettingsPending}
            onChange={(e) => onNeverAutoRunChange(e.target.checked)}
          />{' '}
          {t('Never auto-run scrape')}
        </label>
        {neverAutoRun && (
          <label className="scrape-never-auto-run" title={t('Allow up to three attempts per failed or unavailable file after you start a scrape.')}>
            <input type="checkbox" checked={autoRetry} disabled={scrapeSettingsPending}
              onChange={(event) => onAutoRetryChange(event.target.checked)} />
            {t('Auto-retry failed downloads')}
          </label>
        )}
      </div>

      {hasActivity ? (
        <div className="scrape-progress">
          <div className="progress-bar">
            <div className="progress-bar-fill" style={{ width: `${percent}%` }} />
          </div>
          <div className="scrape-progress-meta">
            <strong className="scrape-source-panel-label">{panel.label}</strong>
            {' · '}
            {!isLocal && isFormSource && scraperName ? `${scraperName} · ` : ''}
            {msgParts.before}
            {msgParts.url ? (
              isLocal ? (
                <span title={msgParts.url}>{msgParts.url}</span>
              ) : (
                <a href={msgParts.url} target="_blank" rel="noreferrer">
                  {msgParts.url}
                </a>
              )
            ) : null}
            {msgParts.after}
            {panel.total > 0 && ` · ${panel.processed}/${panel.total}`}
            {` · ${isLocal ? t('added') : t('downloaded')} ${panel.downloaded}`}
            {` · ${t('skipped')} ${skippedItems.length}`}
            {errorItems.length > 0 && ` · ${t('errors')} ${errorItems.length}`}
            {panel.similar > 0 && ` · ${t('similar')} ${panel.similar}`}
            {cancelledUrls.length > 0 && ` · ${t('cancelled')} ${cancelledUrls.length}`}
          </div>
          {cancelledUrls.length > 0 && (
            <QueueSection
              title={t('Cancelled')}
              count={cancelledUrls.length}
              open={cancelledOpen}
              onToggle={() => setCancelledOpen((open) => !open)}
              clearDisabled={panel.running}
              clearTitle={
                panel.running
                  ? t('Stop the running job before clearing this list')
                  : tf('Empty {source} Cancelled', { source: panel.label })
              }
              onClear={() => onClearList('cancelled')}
              retryDisabled={anyRunning}
              retryTitle={
                anyRunning
                  ? tf('Wait for the running {job} job, or press Stop', { job: runningLabel ?? '' })
                  : t('Try the cancelled files again.')
              }
              onRetry={() => onRetry('cancelled')}
            >
              <ul className={queueListClass(cancelledUrls.length)}>
                {cancelledUrls.map((url) => (
                  <li key={url}>
                    <UrlLine url={url} />
                  </li>
                ))}
              </ul>
            </QueueSection>
          )}
          {errorItems.length > 0 && (
            <QueueSection
              title={t('Errors')}
              count={errorItems.length}
              open={errorsOpen}
              onToggle={() => setErrorsOpen((open) => !open)}
              clearDisabled={panel.running}
              clearTitle={
                panel.running
                  ? t('Stop the running job before clearing this list')
                  : tf('Empty {source} Errors', { source: panel.label })
              }
              onClear={() => onClearList('errors')}
              retryDisabled={anyRunning}
              retryTitle={
                anyRunning
                  ? tf('Wait for the running {job} job, or press Stop', { job: runningLabel ?? '' })
                  : t('Try the error files again. Skipped, Queue to scrape, and Cancelled stay.')
              }
              onRetry={() => onRetry('errors')}
            >
              <ul className={queueListClass(errorItems.length)}>
                {errorItems.map((item) => (
                  <li key={`${item.url}:${item.detail || ''}`}>
                    <UrlLine url={item.url} />
                    {item.detail ? (
                      <details className="scrape-skipped-error">
                        <summary>{t('Error')}</summary>
                        <pre>{item.detail}</pre>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ul>
            </QueueSection>
          )}
          {skippedItems.length > 0 && (
            <QueueSection
              title={t('Skipped')}
              count={skippedItems.length}
              open={skippedOpen}
              onToggle={() => setSkippedOpen((open) => !open)}
              clearDisabled={panel.running}
              clearTitle={
                panel.running
                  ? t('Stop the running job before clearing this list')
                  : tf('Empty {source} Skipped', { source: panel.label })
              }
              onClear={() => onClearList('skipped')}
              retryDisabled={anyRunning}
              retryTitle={
                anyRunning
                  ? tf('Wait for the running {job} job, or press Stop', { job: runningLabel ?? '' })
                  : t('Try the skipped files again. Errors, Queue to scrape, and Cancelled stay.')
              }
              onRetry={() => onRetry('skipped')}
            >
              <div className="scrape-skipped-groups">
                {skipReasonKeys.map((reason) => {
                  const group = skippedByReason.get(reason) ?? []
                  const label = scrapeSkipReasonLabel(reason)
                  const showLibraryDetail = reason === 'library_updated'
                  const showAlreadyInLibrarySubline = reason === 'already_have'
                  const open = skippedReasonOpen[reason] ?? false
                  const canOverrideIdentical = !isLocal && panel.key !== 'unsupported'
                  return (
                    <QueueSection
                      key={reason}
                      nested
                      title={label}
                      count={group.length}
                      open={open}
                      onToggle={() =>
                        setSkippedReasonOpen((prev) => ({
                          ...prev,
                          [reason]: !open,
                        }))
                      }
                      clearDisabled={panel.running}
                      clearTitle={
                        panel.running
                          ? t('Stop the running job before clearing this list')
                          : tf('Empty {source} Skipped — {reason}', { source: panel.label, reason: label })
                      }
                      onClear={() => onClearList('skipped', reason)}
                      retryDisabled={anyRunning}
                      retryTitle={
                        anyRunning
                          ? tf('Wait for the running {job} job, or press Stop', { job: runningLabel ?? '' })
                          : tf('Try only {reason} skips again. Other skip reasons stay.', { reason: label.toLowerCase() })
                      }
                      onRetry={() => onRetry('skipped', reason)}
                      extraAction={canOverrideIdentical && group.some((item) => item.reason === 'identical') ? (
                        <button
                          type="button"
                          className="btn btn-small"
                          disabled={anyRunning || !isFormSource}
                          onClick={() => onDownloadIdentical()}
                        >
                          {t('Download all identicals anyway')}
                        </button>
                      ) : null}
                    >
                      <ul className={queueListClass(group.length)}>
                        {group.map((item) => {
                          const librarySubline = showAlreadyInLibrarySubline
                            ? scrapeSkipReasonSublabel(item.reason)
                            : null
                          return (
                          <li key={`${item.url}:${item.reason}:${item.detail || ''}`}>
                            <UrlLine url={item.url} />
                            <SkippedLibraryLink item={item} onOpen={onOpenLibraryMedia} />
                            {canOverrideIdentical && item.reason === 'identical' ? (
                              <button
                                type="button"
                                className="btn btn-small"
                                disabled={anyRunning || !isFormSource}
                                onClick={() => onDownloadIdentical(item.url)}
                              >
                                {t('Download anyway')}
                              </button>
                            ) : null}
                            {showLibraryDetail ? (
                              <span className="scrape-skipped-reason">
                                {scrapeLibraryUpdatedLine(item)}
                              </span>
                            ) : librarySubline ? (
                              <span className="scrape-skipped-reason">{librarySubline}</span>
                            ) : item.detail &&
                              item.reason !== 'unavailable' &&
                              item.reason !== 'interrupted' ? (
                              <details className="scrape-skipped-error">
                                <summary>{t('Detail')}</summary>
                                <pre>{item.detail}</pre>
                              </details>
                            ) : null}
                          </li>
                          )
                        })}
                      </ul>
                    </QueueSection>
                  )
                })}
              </div>
            </QueueSection>
          )}
          {queueUrls.length > 0 && (
            <QueueSection
              title={t('Queue to scrape')}
              count={queueUrls.length}
              open={queueOpen}
              onToggle={() => setQueueOpen((open) => !open)}
              runDisabled={anyRunning || (panel.key !== 'unsupported' && !isFormSource)}
              runTitle={
                anyRunning
                  ? tf('Wait for the running {job} job, or press Stop', { job: runningLabel ?? '' })
                  : panel.key !== 'unsupported' && !isFormSource
                    ? tf('Choose {source} as the Source above to run the queue', { source: panel.label })
                    : t('Download only the URLs in this queue (not a gallery listing)')
              }
              onRun={onRunQueue}
              clearDisabled={panel.running}
              clearTitle={
                panel.running
                  ? t('Stop the running job before clearing this list')
                  : tf('Empty {source} Queue to scrape', { source: panel.label })
              }
              onClear={() => onClearList('queue')}
            >
              <ul className={queueListClass(queueUrls.length)}>
                {queueUrls.map((url) => (
                  <li key={url}>
                    <UrlLine url={url} />
                  </li>
                ))}
              </ul>
            </QueueSection>
          )}
        </div>
      ) : (
        <p className="settings-hint scrape-source-panel-idle">{tf('Nothing run for {source} yet.', { source: panel.label })}</p>
      )}
    </section>
  )
}
