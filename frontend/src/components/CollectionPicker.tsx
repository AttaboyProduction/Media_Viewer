import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addToMediaGroup, createMediaGroup, fetchMediaGroups } from '../api/client'
import { t } from '../i18n'
import RelatedMediaPicker from './RelatedMediaPicker'

export default function CollectionPicker({ mediaId, loadSuggestions, onSaved }: {
  mediaId: number
  loadSuggestions?: (id: number, limit: number, direction: 'after' | 'before') => Promise<number[]>
  onSaved: () => void
}) {
  const queryClient = useQueryClient()
  const [groupId, setGroupId] = useState<number>()
  const groups = useQuery({ queryKey: ['media-groups'], queryFn: fetchMediaGroups })
  const save = useMutation({
    mutationFn: (selected: number[]) => groupId === undefined
      ? createMediaGroup([mediaId, ...selected])
      : addToMediaGroup(groupId, [mediaId, ...selected]),
    onSuccess: async () => {
      await Promise.all(['media', 'media-group', 'media-groups', 'duplicates'].map(
        (key) => queryClient.invalidateQueries({ queryKey: [key] }),
      ))
      onSaved()
    },
  })
  return (
    <div className="duplicate-detail">
      <h3>{t('Add to collection')}</h3>
      {groups.isError && <p className="error">{t('Could not load collections')}</p>}
      <RelatedMediaPicker key={groupId ?? 'new'} sourceId={mediaId} initialTags={[]} collection={{
        id: groupId,
        loadSuggestions: groupId === undefined ? loadSuggestions : undefined,
        busy: save.isPending,
        selector: (
          <label>
            {t('Collection')}{' '}
            <select
              value={groupId ?? ''}
              disabled={save.isPending}
              onChange={(event) => {
                setGroupId(event.target.value ? Number(event.target.value) : undefined)
              }}
            >
              <option value="">{t('New collection')}</option>
              {groups.data?.groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name || `${t('Collection')} #${group.id}`} ({group.items.length} {t('files')})
                </option>
              ))}
            </select>
          </label>
        ),
        actionLabel: t(groupId === undefined ? 'Create collection' : 'Add to collection'),
        onSave: (ids) => save.mutate(ids),
      }} />
      {save.isError && <p className="error">{t('Collection update failed')} · {save.error.message}</p>}
    </div>
  )
}
