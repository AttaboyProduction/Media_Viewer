import { useQuery } from '@tanstack/react-query'
import { fetchAppSettings, fetchTags } from '../api/client'
import { DEFAULT_APP_SETTINGS } from '../types/appSettings'

/**
 * Tag catalog shaped by Display tag aliases: raw stored rows when the setting is on,
 * canonical-collapsed rows otherwise. Keyed by mode so switching the setting refetches.
 */
export function useAppTags(staleTime?: number, contentGroupIds?: string) {
  const { data: appSettings } = useQuery({
    queryKey: ['app-settings'],
    queryFn: fetchAppSettings,
    staleTime: 60_000,
  })
  const raw = Boolean(appSettings?.display_tag_aliases ?? DEFAULT_APP_SETTINGS.display_tag_aliases)
  const query = useQuery({
    queryKey: ['tags', { raw, contentGroupIds }],
    queryFn: () => fetchTags(raw, contentGroupIds),
    staleTime,
  })
  return { tags: query.data ?? [], raw, ready: query.isSuccess }
}
