import { t } from '../i18n'
import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { aliasTagsBatch } from '../api/client'
import type { Tag } from '../types'
import FormField from './FormField'
import { SearchableTagMultiSelect } from './TagChipSelect'
import { useSaveFeedback } from '../context/SaveFeedbackContext'

interface AliasLinkFormProps {
  tags: Tag[]
  /** When set, this tag is the main tag and the main-tag picker is not rendered. */
  lockedCanonicalId?: number
}

export default function AliasLinkForm({ tags, lockedCanonicalId }: AliasLinkFormProps) {
  const queryClient = useQueryClient()
  const { notifySaved } = useSaveFeedback()
  const [aliasSelectedIds, setAliasSelectedIds] = useState<number[]>([])

  const locked = lockedCanonicalId !== undefined
  const canonicalId = locked
    ? lockedCanonicalId
    : (aliasSelectedIds[0] ?? null)
  const hasCanonical = canonicalId !== null

  useEffect(() => {
    setAliasSelectedIds([])
  }, [lockedCanonicalId])

  const aliasMutation = useMutation({
    mutationFn: () => aliasTagsBatch(aliasSelectedIds, canonicalId as number),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tags'] })
      queryClient.invalidateQueries({ queryKey: ['tag-groups'] })
      queryClient.invalidateQueries({ queryKey: ['media'] })
      notifySaved()
      setAliasSelectedIds([])
    },
  })

  const canonicalExclude = hasCanonical ? [canonicalId as number] : []

  return (
    <>
      <FormField label={t('Alternate tag names')}>
        <SearchableTagMultiSelect
          tags={tags}
          selectedIds={aliasSelectedIds}
          onChange={setAliasSelectedIds}
          excludeIds={canonicalExclude}
          searchPlaceholder={t('Search alternate tags...')}
          expandedMaxHeight="min(40rem, 45vh)"
        />
      </FormField>
      {!locked && (
        <p className="settings-hint">
          The first picked tag is the main tag; the rest become its alternate names.
        </p>
      )}
      <div className="form-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={
            !hasCanonical ||
            aliasSelectedIds.length < 1 ||
            aliasMutation.isPending
          }
          onClick={() => aliasMutation.mutate()}
        >
          Link {aliasSelectedIds.length} tag
          {aliasSelectedIds.length === 1 ? '' : 's'}
        </button>
      </div>
      {aliasMutation.isError && (
        <div className="error">
          {aliasMutation.error instanceof Error
            ? aliasMutation.error.message
            : 'Failed to set aliases'}
        </div>
      )}
    </>
  )
}
