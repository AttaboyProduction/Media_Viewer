import { t } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { removeTagAlias } from '../api/client'
import type { Tag } from '../types'
import { registerEscapeHandler } from '../utils/escapeStack'
import { useSaveFeedback } from '../context/SaveFeedbackContext'
import FloatingPopover from './FloatingPopover'
import AliasLinkForm from './AliasLinkForm'
import TagChip from './TagChip'

interface Props {
  tag: Tag
  allTags: Tag[]
}

/** Aliases cell for the Tags list: removable chips + an add-alias popover. */
export default function TagAliasCell({ tag, allTags }: Props) {
  const queryClient = useQueryClient()
  const { notifySaved } = useSaveFeedback()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const addBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const unregisterEsc = registerEscapeHandler(() => setOpen(false))
    return () => unregisterEsc()
  }, [open])

  const removeMutation = useMutation({
    mutationFn: removeTagAlias,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tags'] })
      queryClient.invalidateQueries({ queryKey: ['tag-groups'] })
      queryClient.invalidateQueries({ queryKey: ['media'] })
      notifySaved()
      setError(null)
    },
    onError: (err: unknown) => {
      setError(err instanceof Error ? err.message : 'Failed to remove alias')
    },
  })

  const aliasIds = tag.alias_ids ?? []
  const hasAliases = tag.aliases?.length > 0

  return (
    <div className="tag-alias-cell">
      {hasAliases ? (
        <span className="tag-alias-list">
          {tag.aliases.map((name, index) => (
            <TagChip
              key={name}
              tag={{ name, color: tag.color, group: tag.group, is_manual: false }}
              onRemove={
                aliasIds[index] !== undefined
                  ? () => removeMutation.mutate(aliasIds[index])
                  : undefined
              }
            />
          ))}
        </span>
      ) : (
        <>—</>
      )}
      <div className="tag-group-add-wrap">
        <button
          ref={addBtnRef}
          type="button"
          className="btn btn-small tag-group-add-btn"
          onClick={() => setOpen((current) => !current)}
          aria-label={`Add alias for ${tag.name}`}
          aria-expanded={open}
          title={t('Add aliases (alternate names shown as this tag)')}
        >
          +
        </button>
      </div>
      {error && <span className="keybind-error">{error}</span>}
      <FloatingPopover
        open={open}
        anchorRef={addBtnRef}
        className="tag-alias-add-menu"
        minWidth={320}
        maxWidth={448}
        maxHeightPx={Math.round(window.innerHeight * 0.75)}
        onClickOutside={() => setOpen(false)}
      >
        <div className="tag-alias-menu-hint">Add aliases for “{tag.name}”</div>
        <AliasLinkForm tags={allTags} lockedCanonicalId={tag.id} />
      </FloatingPopover>
    </div>
  )
}
