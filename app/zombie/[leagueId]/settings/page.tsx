import { redirect } from 'next/navigation'
import { zombieToolView } from '@/lib/zombie/zombieToolViews'

/**
 * Zombie's commissioner tools live on the league's Commissioner Hub now (2026-12-02), the one every format shares:
 * its Zombie card opens weekly status, updates, automation, overrides, the audit log and paid mode in place
 * (hub/ZombieEditors `zombie-tools:<view>`). This route forwards there, keeping `?tab=`, so a bookmark, the weekly
 * checklist or an old link still lands on the same tool.
 */
export default async function ZombieSettingsPage(props: {
  params: Promise<{ leagueId: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const { leagueId } = await props.params
  const search = (await props.searchParams) ?? {}
  const tab = Array.isArray(search.tab) ? search.tab[0] : search.tab
  // No tab named: the page opened on its first tab, weekly updates.
  const view = tab ? zombieToolView(tab) : 'updates'
  redirect(`/league/${encodeURIComponent(leagueId)}?view=commissioner&settingsPanel=${encodeURIComponent(`zombie-tools:${view}`)}`)
}
