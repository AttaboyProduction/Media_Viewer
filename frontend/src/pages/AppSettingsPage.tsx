import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import {
  fetchAppSettings,
  fetchSiteApiAuth,
  patchAppSettings,
  putSiteApiAuth,
  recalculateTagUsage,
  type AppSettings,
} from '../api/client'
import type { SiteApiAuth } from '../types'

import ContentHideRulesEditor from '../components/ContentHideRulesEditor'
import ExcludeTagsPicker from '../components/ExcludeTagsPicker'
import HiddenTagsPicker from '../components/HiddenTagsPicker'
import { ScrapeBrowserList } from '../components/ScrapeBrowsers'
import { SettingsNumberInput } from '../components/SettingsNumberInput'
import { SettingsOption } from '../components/SettingsOption'
import { SettingsPageSizeListEditor } from '../components/SettingsPageSizeListEditor'
import { useSaveFeedback, withSavedFeedback } from '../context/SaveFeedbackContext'
import { useResolveDuplicates } from '../context/ResolveDuplicatesContext'
import { useDevicePref } from '../hooks/useDevicePref'

import { applyDisplayMode, syncDisplayModeFromServer } from '../utils/displayMode'

import { registerEscapeHandler } from '../utils/escapeStack'

import { applyThemePreference } from '../utils/theme'
import { shortcutGroups } from '../utils/keyboardShortcuts'

import {
  DEFAULT_APP_SETTINGS,
  TAGS_PAGE_SIZE_MAX,
  TAGS_PAGE_SIZE_MIN,
  TAGS_PAGE_SIZES,
  VIEWER_PAGE_SIZE_MAX,
  VIEWER_PAGE_SIZE_MIN,
  VIEWER_PAGE_SIZES,
} from '../types/appSettings'

export default function AppSettingsPage() {
  const queryClient = useQueryClient()
  const { notifySaved } = useSaveFeedback()
  const [otherOpen, setOtherOpen] = useState(false)
  const [generalOpen, setGeneralOpen] = useState(true)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [tagsOpen, setTagsOpen] = useState(true)
  const [viewerOpen, setViewerOpen] = useState(true)

  useEffect(() => {
    if (!otherOpen) return
    return registerEscapeHandler(() => setOtherOpen(false))
  }, [otherOpen])

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['app-settings'],
    queryFn: fetchAppSettings,
    retry: 2,
  })

  const settings = { ...DEFAULT_APP_SETTINGS, ...data }
  const settingsReady = Boolean(data)
  const [tagLayout, setTagLayout] = useDevicePref('viewer_tag_layout', {
    ready: settingsReady,
  })
  const [gridThumbnailSize, setGridThumbnailSize] = useDevicePref('grid_thumbnail_size', {
    ready: settingsReady,
    seed: data?.grid_thumbnail_size,
  })

  const mutation = useMutation({
    mutationFn: patchAppSettings,
    onSuccess: (result, patch) => {
      // Only open/switch shells when Display mode itself changed — other toggles
      // (e.g. start minimized) used to call applyDisplayMode and spawn another window.
      if (patch.display_mode !== undefined) {
        applyDisplayMode(result.display_mode)
      } else {
        syncDisplayModeFromServer(result.display_mode)
      }
      applyThemePreference(result.theme)
      queryClient.setQueryData(['app-settings'], result)
      queryClient.invalidateQueries({ queryKey: ['media'] })
      queryClient.invalidateQueries({ queryKey: ['tags'] })
      queryClient.invalidateQueries({ queryKey: ['app-browsers'] })
    },
  })

  const save = async (patch: Partial<AppSettings>) => {
    await withSavedFeedback(notifySaved, () => mutation.mutateAsync(patch))
  }

  const saveOnThisDevice = (apply: () => void) => {
    apply()
    notifySaved()
  }

  const recalc = useMutation({
    mutationFn: recalculateTagUsage,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tags'] })
    },
  })

  if (isLoading && !data) {
    return (
      <div className="page">
        <div className="empty">Loading settings...</div>
      </div>
    )
  }

  return (
    <div className="page">
      {isError && (
        <div className="banner error">
          Could not load settings. Using defaults for now.{' '}
          <button type="button" className="btn btn-small" onClick={() => refetch()}>
            Retry
          </button>
        </div>
      )}

      <div className="panel panel-collapsible">
        <button
          type="button"
          className="panel-collapse-header"
          onClick={() => setGeneralOpen((v) => !v)}
          aria-expanded={generalOpen}
        >
          <h2>General</h2>
          <span className="panel-collapse-toggle" aria-hidden="true">
            {generalOpen ? '^' : 'v'}
          </span>
        </button>
        {generalOpen && (
          <div className="panel-collapse-body">
      <div className="panel">
        <h2>Theme</h2>
        <p className="settings-hint">
          Choose light or dark appearance, or match your operating system. System follows light or
          dark mode from Windows or browser settings.
        </p>
        <div className="settings-options">
          <label className="settings-radio">
            <input
              type="radio"
              name="theme"
              checked={settings.theme === 'dark'}
              onChange={() => save({ theme: 'dark' })}
            />
            Dark
          </label>
          <label className="settings-radio">
            <input
              type="radio"
              name="theme"
              checked={settings.theme === 'light'}
              onChange={() => save({ theme: 'light' })}
            />
            Light
          </label>
          <label className="settings-radio">
            <input
              type="radio"
              name="theme"
              checked={settings.theme === 'system'}
              onChange={() => save({ theme: 'system' })}
            />
            System (default)
          </label>
        </div>
      </div>

      <div className="panel">
        <h2>Display</h2>
        <p className="settings-hint">
          Choose how the viewer opens. Window mode uses a native app window (Windows title bar with
          minimize / maximize / close; no browser chrome). Browser mode opens a normal tab.
        </p>
        <div className="settings-options">
          <label className="settings-radio">
            <input
              type="radio"
              name="display_mode"
              checked={settings.display_mode === 'browser'}
              onChange={() => save({ display_mode: 'browser' })}
            />
            Browser tab (default)
          </label>
          <label className="settings-radio">
            <input
              type="radio"
              name="display_mode"
              checked={settings.display_mode === 'window'}
              onChange={() => save({ display_mode: 'window' })}
            />
            Separate window (app-style)
          </label>
        </div>
        <SettingsOption
          label="Launch on startup"
          hint="Starts the app when you sign in to Windows (system tray)."
        >
          <label className="settings-checkbox">
            <input
              type="checkbox"
              checked={settings.launch_on_startup}
              onChange={(e) => save({ launch_on_startup: e.target.checked })}
            />
            Open MediaViewer when Windows starts
          </label>
        </SettingsOption>
        <SettingsOption
          label="Start minimized"
          hint="When on, launching the app starts the server and tray only — no browser/window until you open it from the tray."
        >
          <label className="settings-checkbox">
            <input
              type="checkbox"
              checked={settings.start_minimized}
              onChange={(e) => save({ start_minimized: e.target.checked })}
            />
            Do not open the viewer on launch (default)
          </label>
        </SettingsOption>
      </div>
          </div>
        )}
      </div>

      <div className="panel panel-collapsible">
        <button
          type="button"
          className="panel-collapse-header"
          onClick={() => setShortcutsOpen((v) => !v)}
          aria-expanded={shortcutsOpen}
        >
          <h2>Shortcuts</h2>
          <span className="panel-collapse-toggle" aria-hidden="true">
            {shortcutsOpen ? '^' : 'v'}
          </span>
        </button>
        {shortcutsOpen && (
          <div className="panel-collapse-body">
            <div className="panel">
              <h2>Keyboard shortcuts</h2>
              <p className="settings-hint">
                Built-in keys for the viewer and overlays. Main navigation (←/→ between files, page
                Previous/Next, and wheel tilt paging) is omitted here for now. Bindings are not
                editable yet.
              </p>
              <div className="settings-shortcuts">
                {shortcutGroups().map(({ group, items }) => (
                  <div key={group} className="settings-shortcuts-group">
                    <h3 className="settings-shortcuts-group-title">{group}</h3>
                    <ul className="settings-shortcuts-list">
                      {items.map((item) => (
                        <li key={`${item.group}-${item.keys}-${item.action}`}>
                          <kbd className="settings-shortcut-keys">{item.keys}</kbd>
                          <span className="settings-shortcut-action">{item.action}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="panel panel-collapsible">
        <button
          type="button"
          className="panel-collapse-header"
          onClick={() => setTagsOpen((v) => !v)}
          aria-expanded={tagsOpen}
        >
          <h2>Tags</h2>
          <span className="panel-collapse-toggle" aria-hidden="true">
            {tagsOpen ? '^' : 'v'}
          </span>
        </button>
        {tagsOpen && (
          <div className="panel-collapse-body">
      <div className="panel">
        <h2>Tags</h2>
        <p className="settings-hint">
          When enabled, media and the Tags list show every stored tag row as is, ignoring
          aliases. When disabled, a tag that is an alias of another tag is displayed as the
          tag that carries the alias, and duplicates merge into one.
        </p>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={settings.display_tag_aliases}
            onChange={(e) => save({ display_tag_aliases: e.target.checked })}
          />
          Display tag aliases
        </label>
        <SettingsPageSizeListEditor
          label="Tags per page options"
          hint="Numbers shown in the Tags page dropdown. All is always available and is not listed here. The live size is chosen on Tags and saved on that device only."
          values={settings.tags_page_sizes}
          min={TAGS_PAGE_SIZE_MIN}
          max={TAGS_PAGE_SIZE_MAX}
          addStep={25}
          fallback={TAGS_PAGE_SIZES}
          onSave={(next) => save({ tags_page_sizes: next })}
        />
      </div>

      <div className="panel">
        <h2>Hidden tags</h2>
        <p className="settings-hint">
          Hide media in the viewer by tag group or individual tag. The Hide hidden tags button on the
          viewer toggles visibility; its on/off state is saved automatically.
        </p>
        <HiddenTagsPicker
          tagValue={settings.viewer_exclude_tags}
          groupValue={settings.viewer_exclude_tag_groups}
          onChange={(tags, groups) =>
            save({ viewer_exclude_tags: tags, viewer_exclude_tag_groups: groups })
          }
        />
        <button
          type="button"
          className="btn btn-small"
          disabled={recalc.isPending}
          onClick={() => void recalc.mutateAsync()}
        >
          {recalc.isPending ? 'Recalculating…' : 'Recalculate tag counts'}
        </button>
      </div>

      <div className="panel">
        <h2>Hide content</h2>
        <p className="settings-hint">
          Blur previews and full views for media that have any tag in a rule. Reveal is saved in
          settings (Viewer Show hidden content or tap a blurred card). Use Hide again here to
          re-blur a rule or all rules.
        </p>
        <ContentHideRulesEditor
          rules={settings.content_hide_rules}
          revealedRuleIds={settings.content_hide_revealed_rule_ids}
          onChange={(content_hide_rules) => {
            const keep = new Set(content_hide_rules.map((r) => r.id))
            const content_hide_revealed_rule_ids =
              settings.content_hide_revealed_rule_ids.filter((id) => keep.has(id))
            save({ content_hide_rules, content_hide_revealed_rule_ids })
          }}
          onRevealedChange={(content_hide_revealed_rule_ids) =>
            save({ content_hide_revealed_rule_ids })
          }
        />
      </div>
          </div>
        )}
      </div>

      <div className="panel panel-collapsible">
        <button
          type="button"
          className="panel-collapse-header"
          onClick={() => setViewerOpen((v) => !v)}
          aria-expanded={viewerOpen}
        >
          <h2>Viewer</h2>
          <span className="panel-collapse-toggle" aria-hidden="true">
            {viewerOpen ? '^' : 'v'}
          </span>
        </button>
        {viewerOpen && (
          <div className="panel-collapse-body">
            <div className="panel settings-subpanel">
              <h3 className="settings-subpanel-title">UI</h3>
              <SettingsOption
                label="Tag layout"
                hint="Chips keeps the tag filter above the grid. Sidebar lists current-page tags on the left. Saved on this device only."
              >
                <select
                  value={tagLayout}
                  onChange={(e) =>
                    saveOnThisDevice(() =>
                      setTagLayout(e.target.value as AppSettings['viewer_tag_layout']),
                    )
                  }
                >
                  <option value="sidebar">Left sidebar</option>
                  <option value="chips">Chips above the grid</option>
                </select>
              </SettingsOption>
            </div>
            <div className="panel settings-subpanel">
              <h3 className="settings-subpanel-title">Viewer</h3>
              <SettingsOption label="Default sort">
                <select
                  value={settings.viewer_sort}
                  onChange={(e) => save({ viewer_sort: e.target.value as AppSettings['viewer_sort'] })}
                >
                  <option value="date_desc">Newest</option>
                  <option value="date_asc">Oldest</option>
                  <option value="rating_desc">Highest rated</option>
                  <option value="rating_asc">Lowest rated</option>
                  <option value="random">Random</option>
                </select>
              </SettingsOption>
              <SettingsOption label="Show discarded">
                <label className="settings-checkbox">
                  <input
                    type="checkbox"
                    checked={settings.viewer_include_discarded}
                    onChange={(e) => save({ viewer_include_discarded: e.target.checked })}
                  />
                  Include discarded media by default
                </label>
              </SettingsOption>
              <SettingsOption
                label="Grid thumbnail size"
                hint="Saved on this device only."
              >
                <select
                  value={gridThumbnailSize}
                  onChange={(e) =>
                    saveOnThisDevice(() =>
                      setGridThumbnailSize(
                        e.target.value as AppSettings['grid_thumbnail_size'],
                      ),
                    )
                  }
                >
                  <option value="compact">Compact</option>
                  <option value="normal">Normal</option>
                  <option value="large">Large</option>
                </select>
              </SettingsOption>
              <SettingsOption
                label="Grid videos"
                hint="When off, videos play only while the pointer hovers the preview."
              >
                <label className="settings-checkbox">
                  <input
                    type="checkbox"
                    checked={settings.grid_video_autoplay}
                    onChange={(e) => save({ grid_video_autoplay: e.target.checked })}
                  />
                  Autoplay all videos in grid (loop)
                </label>
              </SettingsOption>
              <SettingsOption label="Open media detail">
                <label className="settings-checkbox">
                  <input
                    type="checkbox"
                    checked={settings.media_open_on_double_click}
                    onChange={(e) => save({ media_open_on_double_click: e.target.checked })}
                  />
                  Require double-click to open (single-click when off)
                </label>
              </SettingsOption>
              <SettingsOption
                label="Media number"
                hint="Source = site post id. Database = internal row id."
              >
                <select
                  value={settings.viewer_media_numbering}
                  onChange={(e) =>
                    save({
                      viewer_media_numbering: e.target.value as AppSettings['viewer_media_numbering'],
                    })
                  }
                >
                  <option value="source">Source post number</option>
                  <option value="db">Database ID</option>
                </select>
              </SettingsOption>
              <SettingsOption
                label="Media detail tags"
                hint="When on, media detail shows the first 25 tags and a dark Show more (+N) chip."
              >
                <label className="settings-checkbox">
                  <input
                    type="checkbox"
                    checked={settings.media_detail_tags_collapsed}
                    onChange={(e) => save({ media_detail_tags_collapsed: e.target.checked })}
                  />
                  Collapse tags by default
                </label>
              </SettingsOption>
              <SettingsPageSizeListEditor
                label="Items per page options"
                hint="Numbers shown in the Viewer page-size dropdown. The live size is chosen on the Viewer and saved on that device only."
                values={settings.viewer_page_sizes}
                min={VIEWER_PAGE_SIZE_MIN}
                max={VIEWER_PAGE_SIZE_MAX}
                addStep={12}
                fallback={VIEWER_PAGE_SIZES}
                onSave={(next) => save({ viewer_page_sizes: next })}
              />
            </div>
          </div>
        )}
      </div>

      <div className="panel panel-collapsible">
        <button
          type="button"
          className="panel-collapse-header"
          onClick={() => setOtherOpen((v) => !v)}
          aria-expanded={otherOpen}
        >
          <h2>Other</h2>
          <span className="panel-collapse-toggle" aria-hidden="true">
            {otherOpen ? '^' : 'v'}
          </span>
        </button>
        {otherOpen && (
          <div className="panel-collapse-body">
            <div className="panel settings-subpanel">
              <h3 className="settings-subpanel-title">Scrape</h3>
              <SettingsOption
                label="Hide Scrape page"
                hint="While hidden, scraping is off: no Rescrape or Update tags in media detail, and scrape browsers are not checked or updated at startup."
              >
                <label className="settings-checkbox">
                  <input
                    type="checkbox"
                    checked={settings.hide_scrape_page}
                    onChange={(e) => save({ hide_scrape_page: e.target.checked })}
                  />
                  Hide Scrape page in navigation (default)
                </label>
              </SettingsOption>
              {!settings.hide_scrape_page && (
                <>
                  <SettingsOption
                    label="Never auto-run scrape"
                    hint="Extension downloads wait in Queue to scrape until you press Run scrape. Turn this off to start downloading as soon as a link arrives."
                  >
                    <label className="settings-checkbox">
                      <input
                        type="checkbox"
                        checked={settings.never_auto_run_scrape}
                        onChange={(e) => save({ never_auto_run_scrape: e.target.checked })}
                      />
                      Never auto-run scrape
                    </label>
                  </SettingsOption>
                  <SettingsOption
                    label="Local files"
                    hint="Where a Local scrape stores files. Keep in the original folder links them in place. Copy into the app folder saves a copy under media/ and leaves the original. Default is the original folder. The Local scrape page has the same choice."
                  >
                    <select
                      value={settings.local_import_storage}
                      onChange={(e) =>
                        save({
                          local_import_storage: e.target.value as AppSettings['local_import_storage'],
                        })
                      }
                    >
                      <option value="link">Keep in the original folder</option>
                      <option value="copy">Copy into the app folder</option>
                    </select>
                  </SettingsOption>
                  <SettingsOption
                    label="Skip identical files"
                    hint="A new post that matches a library file in the identical band is not downloaded. Its tags and URL are added to the kept file. Similar files are still downloaded."
                  >
                    <label className="settings-checkbox">
                      <input
                        type="checkbox"
                        checked={settings.scrape_skip_identical}
                        onChange={(e) => save({ scrape_skip_identical: e.target.checked })}
                      />
                      Skip identical downloads
                    </label>
                  </SettingsOption>
                  <SettingsOption
                    label="Downloads at once"
                    hint="How many media files download at the same time. 1 waits for each file to finish. Default 2, maximum 6. Applies to the next scrape."
                  >
                    <SettingsNumberInput
                      value={settings.scrape_concurrency}
                      min={1}
                      max={6}
                      onCommit={(n) => save({ scrape_concurrency: n })}
                    />
                  </SettingsOption>
                  <SettingsOption label="Default limit">
                    <SettingsNumberInput
                      value={settings.scrape_default_limit}
                      min={0}
                      max={500}
                      onCommit={(n) => save({ scrape_default_limit: n })}
                    />
                  </SettingsOption>
                  <SettingsOption label="Default sort">
                    <select
                      value={settings.scrape_default_sort}
                      onChange={(e) =>
                        save({ scrape_default_sort: e.target.value as AppSettings['scrape_default_sort'] })
                      }
                    >
                      <option value="date_desc">Newest first</option>
                      <option value="date_asc">Oldest first</option>
                    </select>
                  </SettingsOption>
                  <SettingsOption label="Default exclude tags">
                    <ExcludeTagsPicker
                      value={settings.scrape_default_exclude_tags}
                      onChange={(next) => save({ scrape_default_exclude_tags: next })}
                      searchToolbarOnly
                    />
                  </SettingsOption>
                  <SiteApiAuthSettingsBlock />
                  <div className="panel settings-subpanel">
                    <h3 className="settings-subpanel-title">Scrape browser</h3>
                    <p className="settings-hint">
                      Browser used to open site pages while scraping. Auto picks Obscura when it is
                      installed and Playwright Chromium otherwise.
                    </p>
                    <SettingsOption
                      label="Check for updates on start"
                      hint="Installed scrape browsers, at most once a day. Off by default when Windows reports a metered connection."
                    >
                      <label className="settings-checkbox">
                        <input
                          type="checkbox"
                          checked={settings.check_browser_updates_on_start}
                          onChange={(e) => save({ check_browser_updates_on_start: e.target.checked })}
                        />
                        Check for browser updates when the app starts
                      </label>
                    </SettingsOption>
                    <ScrapeBrowserList
                      value={settings.scrape_browser}
                      onChange={(next) => save({ scrape_browser: next })}
                    />
                  </div>
                </>
              )}
            </div>

            <div className="panel settings-subpanel">
              <h3 className="settings-subpanel-title">Tags &amp; duplicates</h3>
              <SettingsOption
                label="Untyped site tags"
                hint="When the site does not send a tag type (or HTML has no group class), assign the current default tag group or Unknown."
              >
                <select
                  value={settings.tags_untyped_group}
                  onChange={(e) =>
                    save({
                      tags_untyped_group: e.target.value as AppSettings['tags_untyped_group'],
                    })
                  }
                >
                  <option value="default">Default tag group</option>
                  <option value="unknown">Unknown group</option>
                </select>
              </SettingsOption>
              <SettingsOption
                label="Sort tags within groups"
                hint="Viewer and tag lists: order by tag name or by each tag’s order number."
              >
                <select
                  value={settings.tags_sort_mode}
                  onChange={(e) =>
                    save({
                      tags_sort_mode: e.target.value as AppSettings['tags_sort_mode'],
                    })
                  }
                >
                  <option value="order">Order</option>
                  <option value="name">Name</option>
                </select>
              </SettingsOption>
              <SettingsOption
                label="Selected tags display"
                hint="Viewer filters and tag/group pickers: how selected chips are shown."
              >
                <select
                  value={settings.tags_select_display_mode}
                  onChange={(e) =>
                    save({
                      tags_select_display_mode: e.target
                        .value as AppSettings['tags_select_display_mode'],
                    })
                  }
                >
                  <option value="panel">Move to panel above list</option>
                  <option value="front">Highlight and move to front of list</option>
                  <option value="highlight">Highlight in list only</option>
                </select>
              </SettingsOption>
              <SettingsOption
                label="New tag / group order"
                hint="When Order is left empty on Add tags or Add tag group: insert alphabetically by name (with shift), or append at the end."
              >
                <select
                  value={settings.tags_auto_order_mode}
                  onChange={(e) =>
                    save({
                      tags_auto_order_mode: e.target.value as AppSettings['tags_auto_order_mode'],
                    })
                  }
                >
                  <option value="by_name">Insert by name</option>
                  <option value="end">Add at end</option>
                </select>
              </SettingsOption>
              <SettingsOption
                label="Similar image sensitivity"
                hint="Hamming distance. 0–1 (within this cap) counts as Identical (same picture, including different resolution). 2 up to this value counts as Similar (crops, watermarks)."
              >
                <SettingsNumberInput
                  value={settings.phash_threshold}
                  min={1}
                  max={32}
                  onCommit={(n) => save({ phash_threshold: n })}
                />
              </SettingsOption>
              <ResolveSimilarFilesSetting />
            </div>
          </div>
        )}
      </div>

      {mutation.isError && (
        <div className="error">
          {mutation.error instanceof Error ? mutation.error.message : 'Failed to save settings'}
        </div>
      )}
    </div>
  )
}

function ResolveSimilarFilesSetting() {
  const { openResolveDuplicates } = useResolveDuplicates()
  return (
    <SettingsOption
      label="Resolve similar files"
      hint="Opens a panel that walks identical groups one by one (auto-merge into the larger file), then similar groups (keep one or several)."
    >
      <button type="button" className="btn" onClick={openResolveDuplicates}>
        Resolve similar files
      </button>
    </SettingsOption>
  )
}

function SiteApiAuthSettingsBlock() {
  const queryClient = useQueryClient()
  const { notifySaved } = useSaveFeedback()
  const { data: rows = [] } = useQuery({
    queryKey: ['site-api-auth'],
    queryFn: fetchSiteApiAuth,
  })
  const [drafts, setDrafts] = useState<Record<string, { api_user_id: string; api_key: string }>>({})
  const [apiKeyVisible, setApiKeyVisible] = useState<Record<string, boolean>>({})

  useEffect(() => {
    const next: Record<string, { api_user_id: string; api_key: string }> = {}
    for (const row of rows) {
      next[row.site_id] = { api_user_id: row.api_user_id, api_key: row.api_key }
    }
    setDrafts(next)
  }, [rows])

  const saveRow = async (row: SiteApiAuth) => {
    const draft = drafts[row.site_id] ?? { api_user_id: row.api_user_id, api_key: row.api_key }
    await withSavedFeedback(notifySaved, () =>
      putSiteApiAuth(row.site_id, {
        api_user_id: draft.api_user_id,
        api_key: draft.api_key,
      }),
    )
    await queryClient.invalidateQueries({ queryKey: ['site-api-auth'] })
    await queryClient.invalidateQueries({ queryKey: ['scrape-session'] })
  }

  if (rows.length === 0) return null

  return (
    <div className="panel settings-subpanel">
      <h3 className="settings-subpanel-title">Source API credentials</h3>
      <p className="settings-hint">
        Some gallery Sources need an API User ID and API key from that site&apos;s account options.
        Values stay in a local secrets file next to the installed adapter (not in git).
      </p>
      {rows.map((row) => {
        const draft = drafts[row.site_id] ?? { api_user_id: row.api_user_id, api_key: row.api_key }
        return (
          <div key={row.site_id} className="settings-site-auth">
            <h4 className="settings-subpanel-title">{row.name}</h4>
            <p className="settings-hint">
              On {row.name}, open Account → Options, copy User ID and API key, then paste here.
            </p>
            <SettingsOption label="User ID">
              <input
                type="text"
                autoComplete="off"
                value={draft.api_user_id}
                onChange={(e) =>
                  setDrafts((prev) => ({
                    ...prev,
                    [row.site_id]: { ...draft, api_user_id: e.target.value },
                  }))
                }
                onBlur={() => void saveRow(row)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur()
                  }
                }}
              />
            </SettingsOption>
            <SettingsOption label="API key">
              <div className="settings-secret-input">
                <input
                  type={apiKeyVisible[row.site_id] ? 'text' : 'password'}
                  autoComplete="off"
                  value={draft.api_key}
                  onChange={(e) =>
                    setDrafts((prev) => ({
                      ...prev,
                      [row.site_id]: { ...draft, api_key: e.target.value },
                    }))
                  }
                  onBlur={() => void saveRow(row)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur()
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-small settings-secret-toggle"
                  aria-label={apiKeyVisible[row.site_id] ? 'Hide API key' : 'Show API key'}
                  aria-pressed={Boolean(apiKeyVisible[row.site_id])}
                  onClick={() =>
                    setApiKeyVisible((prev) => ({
                      ...prev,
                      [row.site_id]: !prev[row.site_id],
                    }))
                  }
                >
                  <span className="settings-secret-toggle-icon" aria-hidden>
                    {apiKeyVisible[row.site_id] ? (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M3 3l18 18" />
                        <path d="M10.58 10.58a2 2 0 0 0 2.84 2.84" />
                        <path d="M9.88 5.09A10.9 10.9 0 0 1 12 5c5.5 0 9.5 4.5 10.5 7a11.6 11.6 0 0 1-2.2 3.6M6.6 6.6A11.6 11.6 0 0 0 1.5 12c1 2.5 5 7 10.5 7 .7 0 1.38-.07 2.05-.2" />
                      </svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M1.5 12s4-7 10.5-7 10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </span>
                </button>
              </div>
            </SettingsOption>
          </div>
        )
      })}
    </div>
  )
}
