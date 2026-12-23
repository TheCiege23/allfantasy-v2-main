import { getDemoLeagueView, isDemoUnavailable } from '@/lib/demo-league/service'
import { DemoUnavailableCard } from '@/components/demo-league/DemoUnavailable'
import { demoPageMetadata } from '@/lib/demo-league/demoPageMetadata'
import { DemoFrozenMark } from '@/components/demo-league/DemoBanner'
import { Standings } from '@/components/core-app/screens/Standings'
import { DEMO_CORE_LEAGUE_ID } from '@/lib/demo-league/coreHome'
import { demoLeagueStandings } from '@/lib/demo-league/coreStandings'

export const dynamic = 'force-dynamic'

/** The tab title says "live" or "finished week", whichever the banner on the page says. */
export async function generateMetadata() {
  return demoPageMetadata()
}

/** The app's own Standings screen, on the anonymized demo view (lib/demo-league/coreStandings.ts). */
export default async function DemoStandingsPage() {
  const view = await getDemoLeagueView()
  if (isDemoUnavailable(view)) return <DemoUnavailableCard />
  return (
    <>
      <DemoFrozenMark week={view.frozenWeek} />
      <Standings data={demoLeagueStandings(view, { id: DEMO_CORE_LEAGUE_ID, name: view.leagueName })} />
    </>
  )
}
