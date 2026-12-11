import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'
import {
  fetchTagGroups,
  fetchTags,
  mergeTagGroups,
  mergeTags,
  reindexTagGroupOrder,
  reindexTagOrder,
} from '../api/client'
import AliasLinkForm from '../components/AliasLinkForm'
import FormField from '../components/FormField'
import {
  SearchableGroupMultiSelect,
  SearchableGroupSingleSelect,
} from '../components/GroupChipSelect'
import { SearchableTagMultiSelect, SearchableTagSingleSelect } from '../components/TagChipSelect'
import { useConfirm } from '../context/ConfirmContext'
import { useSaveFeedback } from '../context/SaveFeedbackContext'
import { t, tf } from '../i18n'

type SettingsKind = 'tags' | 'groups'

function settingsKindFromPath(pathname: string): SettingsKind {
  return pathname.includes('/groups/') ? 'groups' : 'tags'
}

export default function TagSettingsPage() {
  const location = useLocation()
  const kind = settingsKindFromPath(location.pathname)
  const isGroups = kind === 'groups'

  const queryClient = useQueryClient()
  const { notifySaved } = useSaveFeedback()
  const { confirm } = useConfirm()

  const [mergeSelected, setMergeSelected] = useState<number[]>([])
  const [mergeTargetId, setMergeTargetId] = useState<number | ''>('')

  useEffect(() => {
    setMergeSelected([])
    setMergeTargetId('')
  }, [kind])

  const { data: tags = [] } = useQuery({
    queryKey: ['tags'],
    queryFn: () => fetchTags(),
    enabled: !isGroups,
  })
  const { data: groups = [] } = useQuery({
    queryKey: ['tag-groups'],
    queryFn: fetchTagGroups,
    enabled: isGroups,
  })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['tags'] })
    queryClient.invalidateQueries({ queryKey: ['tag-groups'] })
    queryClient.invalidateQueries({ queryKey: ['media'] })
  }

  const mergeTagsMutation = useMutation({
    mutationFn: () => mergeTags(mergeSelected, mergeTargetId ? Number(mergeTargetId) : undefined),
    onSuccess: () => {
      invalidate()
      notifySaved()
      setMergeSelected([])
      setMergeTargetId('')
    },
  })

  const mergeGroupsMutation = useMutation({
    mutationFn: () => mergeTagGroups(mergeSelected, Number(mergeTargetId)),
    onSuccess: () => {
      invalidate()
      notifySaved()
      setMergeSelected([])
      setMergeTargetId('')
    },
  })

  const reindexMutation = useMutation({
    mutationFn: () => (isGroups ? reindexTagGroupOrder() : reindexTagOrder()),
    onSuccess: () => {
      invalidate()
      notifySaved()
    },
  })

  const mergeTargetExclude = mergeTargetId ? [Number(mergeTargetId)] : []
  const mergePending = isGroups ? mergeGroupsMutation.isPending : mergeTagsMutation.isPending
  const mergeError = isGroups ? mergeGroupsMutation.error : mergeTagsMutation.error
  const backTo = isGroups ? '/tags/groups' : '/tags'
  const backLabel = isGroups ? t('← Back to tag groups') : t('← Back to tags')

  return (
    <div className="page">
      <div className="page-header">
        <Link to={backTo} className="btn btn-small">
          {backLabel}
        </Link>
        <h2 className="page-title">{isGroups ? t('Tag group settings') : t('Tag settings')}</h2>
      </div>

      {isGroups ? (
        <div className="panel">
          <h2>{t('Merge tag groups')}</h2>
          <p className="settings-hint">
            {t('Select one or more groups to remove, then pick the group their tags should move into. Source groups are deleted after merge. The Unknown group cannot be merged away.')}
          </p>
          <FormField label={t('Groups to merge (will be removed)')}>
            <SearchableGroupMultiSelect
              groups={groups.filter((g) => g.key !== 'unknown')}
              selectedIds={mergeSelected}
              onChange={setMergeSelected}
              excludeIds={mergeTargetExclude}
              searchPlaceholder={t('Search groups to merge...')}
            />
          </FormField>
          <FormField label={t('Merge into (kept)')}>
            <SearchableGroupSingleSelect
              groups={groups}
              selectedId={mergeTargetId}
              onChange={setMergeTargetId}
              excludeIds={mergeSelected}
              searchPlaceholder={t('Search target group...')}
            />
          </FormField>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={mergeSelected.length < 1 || !mergeTargetId || mergePending}
              onClick={() => mergeGroupsMutation.mutate()}
            >
              {tf('Merge {count} groups into target', { count: mergeSelected.length })}
            </button>
          </div>
          {mergeGroupsMutation.isError && (
            <div className="error">
              {mergeError instanceof Error ? mergeError.message : t('Merge failed')}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="panel">
            <h2>{t('Merge tags')}</h2>
            <p className="settings-hint">
              {t('Select one or more tags to remove, then pick the tag they should become on all media. Source tags are deleted after merge; every media item will use the target tag instead.')}
            </p>
            <FormField label={t('Tags to merge (will be removed)')}>
              <SearchableTagMultiSelect
                tags={tags}
                selectedIds={mergeSelected}
                onChange={setMergeSelected}
                excludeIds={mergeTargetExclude}
                searchPlaceholder={t('Search tags to merge...')}
              />
            </FormField>
            <FormField label={t('Merge into (kept on media)')}>
              <SearchableTagSingleSelect
                tags={tags}
                selectedId={mergeTargetId}
                onChange={setMergeTargetId}
                excludeIds={mergeSelected}
                searchPlaceholder={t('Search target tag...')}
              />
            </FormField>
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={mergeSelected.length < 1 || !mergeTargetId || mergePending}
                onClick={() => mergeTagsMutation.mutate()}
              >
                {tf('Merge {count} tags into target', { count: mergeSelected.length })}
              </button>
            </div>
            {mergeTagsMutation.isError && (
              <div className="error">
                {mergeError instanceof Error ? mergeError.message : t('Merge failed')}
              </div>
            )}
          </div>

          <div className="panel">
            <h2>{t('Tag aliases')}</h2>
            <p className="settings-hint">
              {t('Link similar tags without merging them on media. Pick two or more tags — the first one is the main tag, the rest become its alternate names (shown in lists when Display tag aliases is on in Settings).')}
            </p>
            <AliasLinkForm tags={tags} />
          </div>
        </>
      )}

      <div className="panel">
        <h2>{t('Reset order by name')}</h2>
        <p className="settings-hint">
          {isGroups
            ? t('Reassign group order alphabetically by label. Unknown stays last.')
            : t('Reassign every tag’s order alphabetically by name within its group.')}
        </p>
        <div className="form-actions">
          <button
            type="button"
            className="btn"
            disabled={reindexMutation.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: isGroups ? t('Reset group order by name') : t('Reset tag order by name'),
                message: isGroups
                  ? t('Reassign tag group order alphabetically by label? Unknown stays last.')
                  : t('Reassign every tag’s order alphabetically by name within its group?'),
                confirmLabel: t('Reset order'),
              })
              if (ok) reindexMutation.mutate()
            }}
          >
            {t('Reset order by name')}
          </button>
        </div>
      </div>
    </div>
  )
}
