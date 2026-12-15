import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { deleteContentGroup, fetchContentGroups, saveContentGroup } from '../api/client'
import { useConfirm } from '../context/ConfirmContext'
import { useDevicePref } from '../hooks/useDevicePref'
import { t } from '../i18n'
import type { ContentGroup } from '../types'
import { SettingsOption } from './SettingsOption'
import SpaceRulesEditor from './SpaceRulesEditor'

export default function SpacesSettingsPanel() {
  const [open, setOpen] = useState(true)
  const [editor, setEditor] = useState<{ id?: number; name: string } | null>(null)
  const [rulesSpace, setRulesSpace] = useState<number | null>(null)
  const [hidden, setHidden] = useDevicePref('viewer_spaces_hidden')
  const queryClient = useQueryClient()
  const { confirm } = useConfirm()
  const groups = useQuery({ queryKey: ['content-groups'], queryFn: fetchContentGroups, enabled: open })
  const update = useMutation({
    mutationFn: (change: Partial<ContentGroup> & { name: string }) =>
      saveContentGroup(change.name, change.id, change.use_all_tags, change.hidden),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['content-groups'] }),
  })
  const remove = useMutation({
    mutationFn: deleteContentGroup,
    onSuccess: () => Promise.all(['content-groups', 'content-group-memberships', 'media', 'tags'].map(
      (key) => queryClient.invalidateQueries({ queryKey: [key] }),
    )),
  })
  const busy = update.isPending || remove.isPending

  return (
    <div className="panel panel-collapsible">
      <button type="button" className="panel-collapse-header" aria-expanded={open} onClick={() => setOpen(!open)}>
        <h2>{t('Spaces')}</h2>
        <span className="panel-collapse-toggle" aria-hidden="true">{open ? '^' : 'v'}</span>
      </button>
      {open && (
        <div className="panel-collapse-body">
          <SettingsOption label={t('Space visibility')} hint={t('Saved on this device only.')}>
            <label className="settings-checkbox">
              <input type="checkbox" checked={!hidden} onChange={(event) => setHidden(!event.target.checked)} />
              {t('Show Spaces')}
            </label>
          </SettingsOption>
          {!!groups.data?.length && (
            <details className="panel settings-subpanel spaces-settings-entry">
              <summary>{t('Custom Spaces')} ({groups.data.length})</summary>
                {groups.data?.map((group) => (
                  <details className="panel settings-subpanel spaces-settings-entry" key={group.id}>
                    <summary>{group.name} · {t(group.dynamic_rule ? 'Dynamic' : 'Manual')}</summary>
                    <SettingsOption label={t('Space visibility')}>
                      <label className="settings-checkbox">
                        <input type="checkbox" checked={!group.hidden} disabled={busy}
                          onChange={(event) => update.mutate({ ...group, hidden: !event.target.checked })} />
                        {t('Show in Viewer')}
                      </label>
                    </SettingsOption>
                    <div className="viewer-content-group-tools">
                      <button type="button" className="btn btn-small" disabled={busy} aria-expanded={rulesSpace === group.id}
                        onClick={() => setRulesSpace(rulesSpace === group.id ? null : group.id)}>
                        {t('Space membership')}
                      </button>
                      <button type="button" className="btn btn-small" disabled={busy} onClick={() => setEditor(group)}>
                        {t('Rename Space')}
                      </button>
                      <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={async () => {
                        if (await confirm({
                          title: t('Delete Space?'),
                          message: t('The files will stay in your library.'),
                          confirmLabel: t('Delete Space'),
                          danger: true,
                        })) {
                          if (editor?.id === group.id) setEditor(null)
                          remove.mutate(group.id)
                        }
                      }}>
                        {t('Delete Space')}
                      </button>
                    </div>
                    {rulesSpace === group.id && (
                      <SpaceRulesEditor space={group} spaces={groups.data ?? []} onClose={() => setRulesSpace(null)} />
                    )}
                  </details>
                ))}
            </details>
          )}
          {editor ? (
            <form className="viewer-content-group-tools" onSubmit={(event) => {
              event.preventDefault()
              if (!editor.name.trim() || busy) return
              const previous = groups.data?.find((group) => group.id === editor.id)
              update.mutate({ ...previous, id: editor.id, name: editor.name.trim() }, {
                onSuccess: () => setEditor(null),
              })
            }}>
              <input autoFocus maxLength={100} aria-label={t('Space name')} placeholder={t('Space name')}
                value={editor.name} disabled={busy} onChange={(event) => setEditor({ ...editor, name: event.target.value })} />
              <button type="submit" className="btn btn-small btn-primary" disabled={busy || !editor.name.trim()}>{t('Save')}</button>
              <button type="button" className="btn btn-small" disabled={busy} onClick={() => setEditor(null)}>{t('Cancel')}</button>
            </form>
          ) : (
            <button type="button" className="btn btn-small" disabled={busy} onClick={() => setEditor({ name: '' })}>
              + {t('New Space')}
            </button>
          )}
          {(groups.isError || update.isError || remove.isError) && (
            <p className="error" role="alert">{t('Could not update Spaces or selection')}</p>
          )}
        </div>
      )}
    </div>
  )
}
