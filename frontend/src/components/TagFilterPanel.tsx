import { t } from '../i18n'
import { useMemo, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchAppSettings } from '../api/client'
import type { MediaItem, MediaTag } from '../types'
import { DEFAULT_APP_SETTINGS, type TagsSortMode } from '../types/appSettings'
import { mediaForPageTagList } from '../utils/contentHide'
import { arrangeBySelectDisplayMode } from '../utils/tagSelectDisplay'
import { sortTags, tagToMediaTag } from '../utils/tagSort'
import { useAppTags } from '../hooks/useAppTags'
import CollapsibleTagChipList from './CollapsibleTagChipList'
import TagListSearch from './TagListSearch'

function collectPageTags(
  items: MediaItem[],
  selectedTags: string[],
  mode: TagsSortMode,
  catalogByName: Map<string, MediaTag>,
  /** Canonical-name lookup for merging alias duplicates (Display tag aliases off). */
  canonicalByName?: Map<string, MediaTag>,
): MediaTag[] {
  const map = new Map<string, MediaTag>()
  for (const item of items) {
    for (const tag of item.tags) {
      const target = canonicalByName?.get(tag.name) ?? tag
      const key = target.name
      const existing = map.get(key)
      if (existing) continue
      map.set(key, {
        ...target,
        groups: target.groups ?? (target.group ? [target.group] : []),
        display_names: target.display_names?.length ? target.display_names : [target.name],
        sort_order: target.sort_order ?? 0,
      })
    }
  }
  for (const name of selectedTags) {
    const key = canonicalByName?.get(name)?.name ?? name
    if (!map.has(key)) {
      const known = catalogByName.get(name)
      const knownCanonical = known ? (canonicalByName?.get(known.name) ?? known) : undefined
      if (knownCanonical) {
        map.set(key, knownCanonical)
        continue
      }
      map.set(
        key,
        {
          id: -1,
          name: key,
          group: null,
          groups: [],
          display_names: [key],
          color: '#bdc3c7',
          is_manual: false,
          sort_order: 0,
        },
      )
    }
  }
  return sortTags([...map.values()], mode)
}

function withSelected(matches: MediaTag[], selected: MediaTag[]): MediaTag[] {
  const names = new Set(matches.map((tag) => tag.name))
  const extra = selected.filter((tag) => !names.has(tag.name))
  return extra.length ? [...matches, ...extra] : matches
}

interface Props {
  contentGroupIds?: string
  items: MediaItem[]
  selectedTags: string[]
  onToggle: (name: string) => void
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
  toolbarActions?: ReactNode
  underTagSearch?: ReactNode
  onClearSelected?: () => void
  tagMode: 'and' | 'or'
  onTagModeChange: (mode: 'and' | 'or') => void
  /** Hide page tag chips until Search tags is open and the query is non-empty. */
  chipsOnlyWhileSearching?: boolean
}

export default function TagFilterPanel({
  contentGroupIds,
  items,
  selectedTags,
  onToggle,
  expanded,
  onExpandedChange,
  toolbarActions,
  underTagSearch,
  onClearSelected,
  tagMode,
  onTagModeChange,
  chipsOnlyWhileSearching = false,
}: Props) {
  const { data: appSettings } = useQuery({
    queryKey: ['app-settings'],
    queryFn: fetchAppSettings,
    staleTime: 60_000,
  })
  const { tags: libraryTags, ready: catalogReady } = useAppTags(60_000, contentGroupIds)
  const prefs = appSettings ?? DEFAULT_APP_SETTINGS
  const sortMode = prefs.tags_sort_mode
  const displayMode = prefs.tags_select_display_mode
  const hideRules = prefs.content_hide_rules
  const revealedRuleIds = prefs.content_hide_revealed_rule_ids

  const catalog = useMemo(
    () =>
      sortTags(
        (libraryTags ?? []).filter((tag) => !tag.is_deleted).map((tag) => tagToMediaTag(tag)),
        sortMode,
      ),
    [libraryTags, sortMode],
  )
  const catalogByName = useMemo(() => {
    const map = new Map<string, MediaTag>()
    for (const tag of catalog) map.set(tag.name, tag)
    return map
  }, [catalog])
  /** Alias row -> canonical row (by name) when the setting is off; identity map otherwise. */
  const canonicalByName = useMemo(() => {
    const map = new Map<string, MediaTag>()
    if (prefs.display_tag_aliases) return map
    for (const tag of catalog) {
      map.set(tag.name, tag)
      for (const alias of tag.display_names.slice(1)) map.set(alias, tag)
    }
    return map
  }, [catalog, prefs.display_tag_aliases])

  const tags = useMemo(() => {
    const visible = mediaForPageTagList(items, hideRules, revealedRuleIds)
    return collectPageTags(
      visible,
      selectedTags,
      sortMode,
      catalogByName,
      prefs.display_tag_aliases ? undefined : canonicalByName,
    )
  }, [items, hideRules, revealedRuleIds, selectedTags, sortMode, catalogByName, canonicalByName, prefs.display_tag_aliases])

  const { list, panel } = useMemo(
    () => arrangeBySelectDisplayMode(tags, selectedTags, (t) => t.name, displayMode),
    [tags, selectedTags, displayMode],
  )

  const hasTags = tags.length > 0 || catalog.length > 0
  if (!hasTags && !toolbarActions && !underTagSearch) return null
  /** Selected names mapped into the displayed rows (alias selections map to the canonical row). */
  const selectedDisplayNames = new Set(
    selectedTags.map((name) => canonicalByName.get(name)?.name ?? name),
  )
  const selectedOnPage = tags.filter((tag) => selectedDisplayNames.has(tag.name))

  return (
    <div className="viewer-tag-filter">
      <TagListSearch
        items={list}
        searchCatalog={catalogReady ? catalog : undefined}
        placeholder={t('Search all tags...')}
        toolbarActions={toolbarActions}
        underTagSearch={underTagSearch}
        disabled={!hasTags}
        separateGroupSearch
        tagMode={tagMode}
        onTagModeChange={onTagModeChange}
        onClearSelected={selectedTags.length > 0 ? onClearSelected : undefined}
        onSuggestPick={onToggle}
      >
        {(filteredList, filtersActive, textActive) => {
          if (chipsOnlyWhileSearching && !textActive) return null
          const shown = filtersActive
            ? arrangeBySelectDisplayMode(
                withSelected(filteredList, selectedOnPage),
                selectedTags,
                (tag) => tag.name,
                displayMode,
              )
            : { list: filteredList, panel }
          if (shown.list.length === 0 && shown.panel.length === 0 && !filtersActive) return null
          return (
            <CollapsibleTagChipList
              tags={shown.list}
              selectedPanelTags={shown.panel}
              onTagClick={onToggle}
              activeNames={selectedTags}
              expanded={expanded}
              onExpandedChange={onExpandedChange}
              emptyMessage={filtersActive ? t('No tags match this search') : t('No tags match')}
            />
          )
        }}
      </TagListSearch>
    </div>
  )
}
