import { getDemoLeagueView, getDemoReplayForView, isDemoUnavailable } from '@/lib/demo-league/service'
import { DemoUnavailableCard } from '@/components/demo-league/DemoUnavailable'
import { demoPageMetadata } from '@/lib/demo-league/demoPageMetadata'
import { DemoFrozenMark, DemoReplayMark } from '@/components/demo-league/DemoBanner'
import { DemoLeagueExtras } from '@/components/demo-league/DemoScreens'
import { DemoReplayHome } from '@/components/demo-league/DemoReplayHome'
import { LeagueHome } from '@/components/core-app/screens/LeagueHome'
import { DEMO_HIDDEN_HOME_SECTIONS, demoLeagueHome } from '@/lib/demo-league/coreHome'

export const dynamic = 'force-dynamic'

/** The tab title says "live" or "finished week", whichever the banner on the page says. */
export async function generateMetadata() {
  return demoPageMetadata()
}

/** The app's own league Home, fed the anonymized demo view (lib/demo-league/coreHome.ts), then the
 *  demo's teams, League Health, alerts and trades, which the real Home has no panel for.
 *
 *  When the demo is frozen on a week that was recorded, the same Home gets a play button: the
 *  scoreboard replays that week (DemoReplayHome). Any other time it renders as it always has. */
export default async function DemoLeaguePage() {
  const view = await getDemoLeagueView()
  if (isDemoUnavailable(view)) return <DemoUnavailableCard />
  const replay = await getDemoReplayForView(view)
  const data = demoLeagueHome(view)
  const hidden = [...DEMO_HIDDEN_HOME_SECTIONS]
  return (
    <>
      <DemoFrozenMark week={view.frozenWeek} />
      {replay ? <DemoReplayMark week={replay.week} /> : null}
      {replay ? (
        <DemoReplayHome data={data} replay={replay} hiddenSections={hidden} />
      ) : (
        <LeagueHome data={data} hiddenSections={hidden} otherLeagueIssueCount={0} identityInShell />
      )}
      <DemoLeagueExtras view={view} />
    </>
  )
}
