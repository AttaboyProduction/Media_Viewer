import { t } from '../i18n'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchTagGroups } from '../api/client'
import { useTagSearch, type SearchableTag } from '../hooks/useTagSearch'
import { registerEscapeHandler } from '../utils/escapeStack'
import { tagBelongsToGroups, tagMatchesSearch } from '../utils/tagSort'
import TagSearchFilters, { GroupFilterPanel } from './TagSearchFilters'
import TagSearchSuggest from './TagSearchSuggest'
import FloatingPopover from './FloatingPopover'
import TagSearchSuggestFloating from './TagSearchSuggestFloating'

interface Props<T extends SearchableTag> {
  items: T[]
  children: (filteredItems: T[], filtersActive: boolean, textActive: boolean) => ReactNode
  placeholder?: string
  toolbarActions?: ReactNode
  underTagSearch?: ReactNode
  disabled?: boolean
  /** Shown only when the parent passes it (callers pass it while any tags are selected). */
  onClearSelected?: () => void
  /**
   * Media grids keep group filtering in its own panel.
   * Tag pickers leave this off and keep groups inside Search tags.
   */
  separateGroupSearch?: boolean
  /**
   * Full library tag list. Text search uses it immediately.
   * A group filter stays on `items` until Include all tags is turned on.
   */
  searchCatalog?: T[]
  /** When set, the toolbar shows AND / OR for how selected tags combine. */
  tagMode?: 'and' | 'or'
  onTagModeChange?: (mode: 'and' | 'or') => void
  /** Short labels for the viewer sidebar. */
  compact?: boolean
  onSuggestPick?: (name: string) => void
  /** Always show the search field on the toolbar row (no Search tags toggle). */
  pinnedSearch?: boolean
  /** With pinned search, float the suggest list under the field instead of a full-width row. */
  suggestOverlay?: boolean
  /** Tag names already selected in the parent — bold in the suggest list. */
  suggestSelectedNames?: string[]
}

/** Shared collapsible search + group-filter toolbar for tag lists and pickers. */
export default function TagListSearch<T extends SearchableTag>({
  items,
  children,
  placeholder = 'Search tags...',
  toolbarActions,
  underTagSearch,
  disabled = false,
  onClearSelected,
  separateGroupSearch = false,
  searchCatalog,
  tagMode = 'and',
  onTagModeChange,
  compact = false,
  onSuggestPick,
  pinnedSearch = false,
  suggestOverlay = false,
  suggestSelectedNames,
}: Props<T>) {
  const searchAnchorRef = useRef<HTMLDivElement>(null)
  const groupSearchBtnRef = useRef<HTMLButtonElement>(null)
  const [searchOpen, setSearchOpen] = useState(pinnedSearch)
  const [groupSearchOpen, setGroupSearchOpen] = useState(false)
  const [tagSuggestOpen, setTagSuggestOpen] = useState(false)
  const [includeAllGroupTags, setIncludeAllGroupTags] = useState(false)
  const { search, matchMode, groupFilterIds, matches, active, filterProps } = useTagSearch()
  const { data: groups = [] } = useQuery({
    queryKey: ['tag-groups'],
    queryFn: fetchTagGroups,
    staleTime: 60_000,
  })

  const searchExpanded = pinnedSearch || searchOpen
  const textActive = searchExpanded && search.trim().length > 0
  const groupActive = groupFilterIds.size > 0
  const filtersActive = separateGroupSearch
    ? textActive || groupActive
    : searchExpanded && active
  // Text search always uses the library. A group filter uses the current page until Include all tags.
  const useCatalog =
    Boolean(searchCatalog) &&
    (separateGroupSearch
      ? textActive || (includeAllGroupTags && groupActive)
      : filtersActive)
  const source = useCatalog && searchCatalog ? searchCatalog : items
  const filteredItems = useMemo(() => {
    if (!filtersActive) return items
    if (!separateGroupSearch) return source.filter(matches)
    return source.filter((tag) => {
      if (groupActive && !tagBelongsToGroups(tag, groupFilterIds)) return false
      if (textActive && !tagMatchesSearch(tag, search, matchMode)) return false
      return true
    })
  }, [
    items,
    source,
    filtersActive,
    separateGroupSearch,
    matches,
    groupActive,
    groupFilterIds,
    textActive,
    search,
    matchMode,
  ])

  useEffect(() => {
    if (!groupActive && includeAllGroupTags) setIncludeAllGroupTags(false)
  }, [groupActive, includeAllGroupTags])

  useEffect(() => {
    if (!searchOpen) return
    return registerEscapeHandler(() => setSearchOpen(false))
  }, [searchOpen])

  useEffect(() => {
    if (!groupSearchOpen) return
    return registerEscapeHandler(() => setGroupSearchOpen(false))
  }, [groupSearchOpen])

  useEffect(() => {
    if (textActive) setTagSuggestOpen(true)
  }, [search, textActive])

  const showGroupSearch = separateGroupSearch && groups.length > 0

  const suggestSelectedSet = useMemo(
    () => (suggestSelectedNames?.length ? new Set(suggestSelectedNames) : undefined),
    [suggestSelectedNames],
  )

  const suggestListItems = useMemo(
    () =>
      filteredItems.map((tag, index) => {
        const extra = tag as T & { id?: number; color?: string; usage_count?: number }
        return {
          id: extra.id ?? `${tag.name}-${index}`,
          name: tag.name,
          color: extra.color,
          usage_count: extra.usage_count,
        }
      }),
    [filteredItems],
  )

  const suggestDropdown =
    textActive && onSuggestPick && !disabled ? (
      <TagSearchSuggest
        query={search}
        items={suggestListItems}
        onPick={onSuggestPick}
        selectedNames={suggestSelectedSet}
      />
    ) : null

  return (
    <>
      <div
        className={`tag-filter-toolbar${pinnedSearch ? ' tag-filter-toolbar--pinned' : ''}`}
      >
        {pinnedSearch ? (
          !disabled && (
            <div
              ref={suggestOverlay ? searchAnchorRef : undefined}
              className={`tag-filter-toolbar-search-grow${
                suggestOverlay ? ' tag-filter-toolbar-search-anchor' : ''
              }`}
              onMouseDown={() => {
                if (suggestOverlay && textActive) setTagSuggestOpen(true)
              }}
            >
              <TagSearchFilters
                groups={groups}
                placeholder={t(placeholder)}
                showGroups={!separateGroupSearch}
                stackedSearch={false}
                {...filterProps}
                onSearchKeyDown={(event) => {
                  if (event.key !== 'Enter' || !onSuggestPick) return
                  event.preventDefault()
                  const first = filteredItems[0]
                  if (!first) return
                  onSuggestPick(first.name)
                  filterProps.onSearchChange('')
                }}
              />
            </div>
          )
        ) : (
          <button
            type="button"
            className={`btn btn-small${searchOpen ? ' btn-primary' : ''}`}
            disabled={disabled}
            onClick={() => setSearchOpen((open) => !open)}
            aria-expanded={searchOpen}
            aria-label={searchOpen ? t('Hide tag search') : compact ? t('Tag search') : t('Search tags')}
          >
            {compact ? (searchOpen ? t('Hide') : t('Tag search')) : searchOpen ? t('Hide search') : t('Search tags')}
          </button>
        )}
        {onTagModeChange && (
          <div className="search-match-toggle" role="group" aria-label={t('How selected tags combine')}>
            <button
              type="button"
              className={`search-match-btn${tagMode === 'and' ? ' active' : ''}`}
              onClick={() => onTagModeChange('and')}
              title={t('Media must include every selected tag')}
            >
              {t('AND')}
            </button>
            <button
              type="button"
              className={`search-match-btn${tagMode === 'or' ? ' active' : ''}`}
              onClick={() => onTagModeChange('or')}
              title={t('Media may include any selected tag')}
            >
              {t('OR')}
            </button>
          </div>
        )}
        {showGroupSearch && (
          <button
            ref={suggestOverlay ? groupSearchBtnRef : undefined}
            type="button"
            className={`btn btn-small${groupSearchOpen ? ' btn-primary' : ''}`}
            onClick={() => setGroupSearchOpen((open) => !open)}
            aria-expanded={groupSearchOpen}
            aria-label={groupSearchOpen ? t('Hide group search') : t('Search groups')}
          >
            {compact
              ? groupSearchOpen
                ? 'Hide'
                : 'Groups'
              : groupSearchOpen
                ? 'Hide groups'
                : t('Search groups')}
          </button>
        )}
        {toolbarActions && (
          <div className="tag-filter-toolbar-actions">{toolbarActions}</div>
        )}
        {filtersActive && (
          <span className="tag-filter-toolbar-hint">
            {filteredItems.length} of {source.length}
          </span>
        )}
        {onClearSelected && (
          <button
            type="button"
            className={`btn btn-small${compact ? ' tag-filter-clear-end' : ''}`}
            onClick={onClearSelected}
            title={t('Clear selected')}
            aria-label={t('Clear selected')}
          >
            {compact ? 'X' : 'Clear selected'}
          </button>
        )}
      </div>

      {(pinnedSearch || !searchOpen || disabled) && underTagSearch}

      {showGroupSearch && groupSearchOpen && suggestOverlay && (
        <FloatingPopover
          open
          anchorRef={groupSearchBtnRef}
          className="tag-filter-group-panel-floating tag-add-panel tag-filter-search-panel"
          minWidth={320}
          maxWidth={520}
          onClickOutside={() => setGroupSearchOpen(false)}
        >
          <GroupFilterPanel
            groups={groups}
            groupFilterIds={filterProps.groupFilterIds}
            onToggleGroup={filterProps.onToggleGroup}
            onClearGroups={filterProps.onClearGroups}
            stackedSearch={compact}
            includeAllTags={includeAllGroupTags}
            onIncludeAllTags={
              searchCatalog && !textActive && groupActive
                ? () => setIncludeAllGroupTags((on) => !on)
                : undefined
            }
          />
        </FloatingPopover>
      )}

      {showGroupSearch && groupSearchOpen && !suggestOverlay && (
        <div className="tag-add-panel tag-filter-search-panel">
          <GroupFilterPanel
            groups={groups}
            groupFilterIds={filterProps.groupFilterIds}
            onToggleGroup={filterProps.onToggleGroup}
            onClearGroups={filterProps.onClearGroups}
            stackedSearch={compact}
            includeAllTags={includeAllGroupTags}
            onIncludeAllTags={
              searchCatalog && !textActive && groupActive
                ? () => setIncludeAllGroupTags((on) => !on)
                : undefined
            }
          />
        </div>
      )}

      {!pinnedSearch && searchOpen && !disabled && (
        <div className="tag-add-panel tag-filter-search-panel">
          <TagSearchFilters
            groups={groups}
            placeholder={t(placeholder)}
            showGroups={!separateGroupSearch}
            stackedSearch={compact}
            {...filterProps}
            onSearchKeyDown={(event) => {
              if (event.key !== 'Enter' || !onSuggestPick) return
              event.preventDefault()
              const first = filteredItems[0]
              if (!first) return
              onSuggestPick(first.name)
              filterProps.onSearchChange('')
            }}
          />
          {underTagSearch}
          {textActive && onSuggestPick && (
            <TagSearchSuggest
              query={search}
              items={filteredItems.map((tag, index) => {
                const extra = tag as T & { id?: number; color?: string; usage_count?: number }
                return {
                  id: extra.id ?? `${tag.name}-${index}`,
                  name: tag.name,
                  color: extra.color,
                  usage_count: extra.usage_count,
                }
              })}
              onPick={onSuggestPick}
              selectedNames={suggestSelectedSet}
            />
          )}
        </div>
      )}

      {suggestOverlay && textActive && tagSuggestOpen && onSuggestPick && !disabled && (
        <TagSearchSuggestFloating
          anchorRef={searchAnchorRef}
          query={search}
          items={suggestListItems}
          onPick={onSuggestPick}
          onClickOutside={() => setTagSuggestOpen(false)}
          selectedNames={suggestSelectedSet}
        />
      )}

      {pinnedSearch && !suggestOverlay && suggestDropdown && (
        <div className="tag-filter-search-suggest-wrap">{suggestDropdown}</div>
      )}

      {children(filteredItems, filtersActive, textActive)}
    </>
  )
}
