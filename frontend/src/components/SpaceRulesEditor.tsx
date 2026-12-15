import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchTagGroups, fetchTags, saveContentGroup } from '../api/client'
import { useAppTags } from '../hooks/useAppTags'
import { t } from '../i18n'
import type { ContentGroup, DynamicSpaceRule } from '../types'
import { SearchableGroupMultiSelect } from './GroupChipSelect'
import ScrapeSelect from './ScrapeSelect'
import { SearchableTagMultiSelect } from './TagChipSelect'

export default function SpaceRulesEditor({ space, spaces, onClose }: {
  space: ContentGroup
  spaces: ContentGroup[]
  onClose: () => void
}) {
  const [dynamic, setDynamic] = useState(space.dynamic_rule !== null)
  const [rule, setRule] = useState<DynamicSpaceRule>(space.dynamic_rule ?? { tag_names: [], tag_group_keys: [] })
  const { tags, ready: tagsReady } = useAppTags(60_000)
  const groups = useQuery({ queryKey: ['tag-groups'], queryFn: fetchTagGroups })
  const queryClient = useQueryClient()
  const copy = useMutation({
    mutationFn: async (id: string): Promise<DynamicSpaceRule> => {
      const source = spaces.find((candidate) => String(candidate.id) === id)
      if (!source) throw new Error(t('Could not copy Space tags'))
      if (source.dynamic_rule) return source.dynamic_rule
      const sourceTags = await fetchTags(false, String(source.id))
      return { tag_names: sourceTags.map((tag) => tag.name), tag_group_keys: [] }
    },
    onSuccess: setRule,
  })
  const save = useMutation({
    mutationFn: () => saveContentGroup(space.name, space.id, space.use_all_tags, space.hidden, dynamic ? rule : null),
    onSuccess: async () => {
      await Promise.all(['content-groups', 'content-group-memberships', 'media', 'tags'].map(
        (key) => queryClient.invalidateQueries({ queryKey: [key] }),
      ))
      onClose()
    },
  })
  const busy = save.isPending || copy.isPending
  const tagGroups = groups.data ?? []

  return (
    <form className="space-rules-editor" onSubmit={(event) => {
      event.preventDefault()
      if (!busy) save.mutate()
    }}>
      <fieldset disabled={busy}>
        <ScrapeSelect
          label={t('Space membership')}
          value={dynamic ? 'dynamic' : 'manual'}
          options={[
            { id: 'manual', label: t('Manual') },
            { id: 'dynamic', label: t('Dynamic') },
          ]}
          disabled={busy}
          onChange={(value) => setDynamic(value === 'dynamic')}
        />
        <p className="settings-hint">
          {dynamic
            ? t('Files join automatically when they match any selected tag or tag group. File assignment is disabled.')
            : t('Add files from the Viewer. Existing manual assignments are kept while a Space is dynamic.')}
        </p>
        {dynamic && (
          <>
            <ScrapeSelect label={t('Copy tags from another Space')} value="" disabled={busy}
              options={spaces.filter((candidate) => candidate.id !== space.id).map((candidate) => ({
                id: String(candidate.id), label: candidate.name,
              }))}
              onChange={(id) => copy.mutate(id)} />
            <h4>{t('Tags from the shared library')}</h4>
            <SearchableTagMultiSelect tags={tags}
              selectedIds={tags.filter((tag) => rule.tag_names.includes(tag.name)).map((tag) => tag.id)}
              onChange={(ids) => setRule((current) => ({
                ...current, tag_names: tags.filter((tag) => ids.includes(tag.id)).map((tag) => tag.name),
              }))} />
            <h4>{t('Tag groups')}</h4>
            <SearchableGroupMultiSelect groups={tagGroups}
              selectedIds={tagGroups.filter((group) => rule.tag_group_keys.includes(group.key)).map((group) => group.id)}
              onChange={(ids) => setRule((current) => ({
                ...current, tag_group_keys: tagGroups.filter((group) => ids.includes(group.id)).map((group) => group.key),
              }))} />
            {tagsReady && groups.isSuccess && rule.tag_names.length + rule.tag_group_keys.length === 0 && (
              <p className="settings-hint">{t('A Dynamic Space with no rules shows no files.')}</p>
            )}
          </>
        )}
        <div className="viewer-content-group-tools">
          <button type="submit" className="btn btn-small btn-primary">{t('Save')}</button>
          <button type="button" className="btn btn-small" onClick={onClose}>{t('Cancel')}</button>
        </div>
      </fieldset>
      {copy.isError && <p className="error">{t('Could not copy Space tags')}</p>}
      {save.isError && <p className="error">{t('Could not update Spaces or selection')}</p>}
    </form>
  )
}
