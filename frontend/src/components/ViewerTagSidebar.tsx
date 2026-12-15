import { useMemo, useState, type ReactNode } from 'react'
import { t, tf, translateGroupLabel } from '../i18n'
import type { MediaItem, Tag, TagGroup } from '../types'
import { DEFAULT_APP_SETTINGS } from '../types/appSettings'
import { readableTagColor, themeSurfaceColors } from '../utils/colorContrast'
import { mediaForPageTagList } from '../utils/contentHide'
import { decodeHtmlEntities } from '../utils/htmlEntities'
import { fetchAppSettings } from '../api/client'
import { useAppTags } from '../hooks/useAppTags'
import { useQuery } from '@tanstack/react-query'
import TagListSearch from './TagListSearch'

const PER_GROUP = 10

interface Row {
  name: string
  color: string
  count: number
  group: TagGroup | null
}

function pageRows(
  items: MediaItem[],
  catalog: Map<string, Tag>,
  selected: string[],
  recentlyDeselected: string | null,
  /** Alias row -> canonical row when Display tag aliases is off; identity otherwise. */
  canonicalByName: Map<string, Tag>,
): Row[] {
  const map = new Map<string, Row>()
  const add = (name: string, color: string, group: TagGroup | null) => {
    const canonical = canonicalByName.get(name)
    const key = canonical?.name ?? name
    if (map.has(key)) return
    const known = canonical ?? catalog.get(name)
    map.set(key, {
      name: key,
      color: known?.color || color,
      count: known?.usage_count ?? 0,
      group: known?.group ?? group,
    })
  }
  for (const item of items) {
    for (const tag of item.tags) add(tag.name, tag.color, tag.group)
  }
  for (const name of recentlyDeselected ? [...selected, recentlyDeselected] : selected) {
    const canonical = canonicalByName.get(name)
    const key = canonical?.name ?? name
    const known = canonical ?? catalog.get(name)
    if (!map.has(key)) {
      map.set(key, {
        name: key,
        color: known?.color ?? '#bdc3c7',
        count: known?.usage_count ?? 0,
        group: known?.group ?? null,
      })
    }
  }
  return [...map.values()]
}

export default function ViewerTagSidebar({
  contentGroupIds,
  underTagSearch,
  items,
  selectedTags,
  recentlyDeselected,
  onToggle,
  onClear,
  tagMode,
  onTagModeChange,
}: {
  contentGroupIds?: string
  underTagSearch?: ReactNode
  items: MediaItem[]
  selectedTags: string[]
  recentlyDeselected: string | null
  onToggle: (name: string) => void
  onClear: () => void
  tagMode: 'and' | 'or'
  onTagModeChange: (mode: 'and' | 'or') => void
}) {
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set())
  const { tags, raw } = useAppTags(30_000, contentGroupIds)
  const { data: appSettings } = useQuery({
    queryKey: ['app-settings'],
    queryFn: fetchAppSettings,
    staleTime: 30_000,
  })
  const prefs = appSettings ?? DEFAULT_APP_SETTINGS
  const catalog = useMemo(() => new Map(tags.map((tag) => [tag.name, tag])), [tags])
  const canonicalByName = useMemo(() => {
    const map = new Map<string, Tag>()
    if (raw) return map
    for (const tag of tags) {
      map.set(tag.name, tag)
      for (const alias of tag.aliases ?? []) map.set(alias, tag)
    }
    return map
  }, [tags, raw])
  const rows = useMemo(() => {
    const visible = mediaForPageTagList(
      items,
      prefs.content_hide_rules,
      prefs.content_hide_revealed_rule_ids,
    )
    return pageRows(visible, catalog, selectedTags, recentlyDeselected, canonicalByName)
  }, [
    items,
    catalog,
    selectedTags,
    recentlyDeselected,
    canonicalByName,
    prefs.content_hide_rules,
    prefs.content_hide_revealed_rule_ids,
  ])
  const selected = useMemo(() => new Set(selectedTags), [selectedTags])
  const surface = themeSurfaceColors()

  return (
    <aside className="viewer-tag-sidebar">
      <TagListSearch
        underTagSearch={underTagSearch}
        compact
        items={rows}
        searchCatalog={tags.map((tag) => ({
          id: tag.id,
          name: tag.name,
          group: tag.group,
          color: tag.color,
          count: tag.usage_count,
          usage_count: tag.usage_count,
        }))}

        separateGroupSearch
        tagMode={tagMode}
        onTagModeChange={onTagModeChange}
        onClearSelected={selectedTags.length > 0 ? onClear : undefined}
        onSuggestPick={onToggle}
      >
        {(filtered, filtersActive) => {
          const groups = new Map<string, { label: string; order: number; rows: Row[] }>()
          for (const tag of filtered) {
            const extra = tag as Row & { usage_count?: number }
            const row: Row = {
              name: extra.name,
              color: extra.color || '#bdc3c7',
              count: extra.count ?? extra.usage_count ?? 0,
              group: extra.group,
            }
            const key = row.group ? String(row.group.id) : 'none'
            const bucket = groups.get(key) ?? {
              label: row.group?.label ?? 'Ungrouped',
              order: row.group?.sort_order ?? 9999,
              rows: [],
            }
            bucket.rows.push(row)
            groups.set(key, bucket)
          }
          const ordered = [...groups.entries()].sort((a, b) => a[1].order - b[1].order)
          if (ordered.length === 0) {
            return <p className="settings-hint">{t('No tags on this page.')}</p>
          }
          return (
            <div className="viewer-tag-groups">
              {ordered.map(([key, group]) => {
                const ranked = [...group.rows].sort(
                  (a, b) =>
                    Number(selected.has(b.name)) - Number(selected.has(a.name)) ||
                    Number(b.name === recentlyDeselected) - Number(a.name === recentlyDeselected) ||
                    b.count - a.count ||
                    a.name.localeCompare(b.name),
                )
                const expanded = filtersActive || openGroups.has(key)
                const visible = expanded ? ranked : ranked.slice(0, PER_GROUP)
                return (
                  <section key={key}>
                    <h3 className="viewer-tag-group-title">{decodeHtmlEntities(translateGroupLabel(group.label))}</h3>
                    <ul>
                      {visible.map((row) => (
                        <li key={row.name}>
                          <button
                            type="button"
                            className={`viewer-tag-row${selected.has(row.name) ? ' selected' : ''}`}
                            onClick={() => onToggle(row.name)}
                          >
                            <span
                              className="viewer-tag-name"
                              style={{
                                color: readableTagColor(row.color, surface.background, surface.ink),
                              }}
                            >
                              {decodeHtmlEntities(row.name)}
                            </span>
                            <span className="viewer-tag-count" title={t('Tag usage across the library')}>({row.count})</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {!filtersActive && ranked.length > PER_GROUP && (
                      <button
                        type="button"
                        className="btn btn-small"
                        onClick={() =>
                          setOpenGroups((prev) => {
                            const next = new Set(prev)
                            if (next.has(key)) next.delete(key)
                            else next.add(key)
                            return next
                          })
                        }
                      >
                        {expanded ? t('Show less') : tf('Show more (+{count})', { count: ranked.length - PER_GROUP })}
                      </button>
                    )}
                  </section>
                )
              })}
            </div>
          )
        }}
      </TagListSearch>
    </aside>
  )
}
