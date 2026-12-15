import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { saveContentGroup } from '../api/client'
import { t } from '../i18n'
import type { ContentGroup } from '../types'

interface Props {
  groups: ContentGroup[]
  activeIds: number[]
  spacesHidden: boolean
  onSelect: (id: number | null) => void
}

export default function ContentGroupTabs({ groups, activeIds, spacesHidden, onSelect }: Props) {
  const [name, setName] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const create = useMutation({
    mutationFn: (value: string) => saveContentGroup(value),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['content-groups'] })
      setName(null)
    },
  })
  if (spacesHidden) return null

  return (
    <nav className="viewer-content-groups" aria-label={t('Switch Space')}>
      <div className="viewer-content-group-tabs">
        <button type="button" className={`btn${activeIds.length === 0 ? ' btn-primary' : ''}`}
          aria-pressed={activeIds.length === 0} onClick={() => onSelect(null)}>
          {t('All media')}
        </button>
        {groups.filter((group) => !group.hidden).map((group) => (
          <button key={group.id} type="button" className={`btn${activeIds.includes(group.id) ? ' btn-primary' : ''}`}
            aria-pressed={activeIds.includes(group.id)} onClick={() => onSelect(group.id)}>
            {group.name}
          </button>
        ))}
        <button type="button" className="btn" aria-expanded={name !== null} disabled={create.isPending}
          onClick={() => { create.reset(); setName(name === null ? '' : null) }}>
          + {t('New Space')}
        </button>
      </div>
      {name !== null && (
        <form className="viewer-content-group-tools" onSubmit={(event) => {
          event.preventDefault()
          if (name.trim() && !create.isPending) create.mutate(name.trim())
        }}>
          <input autoFocus maxLength={100} aria-label={t('Space name')} placeholder={t('Space name')}
            value={name} disabled={create.isPending} onChange={(event) => setName(event.target.value)} />
          <button type="submit" className="btn btn-small btn-primary" disabled={create.isPending || !name.trim()}>{t('Save')}</button>
          <button type="button" className="btn btn-small" disabled={create.isPending} onClick={() => setName(null)}>{t('Cancel')}</button>
          {create.isError && <span className="error" role="alert">{t('Could not update Spaces or selection')}</span>}
        </form>
      )}
    </nav>
  )
}
