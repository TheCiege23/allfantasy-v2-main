'use client'

import AfCoreShell from '@/components/core-app/AfCoreShell'
import { LeagueHome } from '@/components/core-app/screens/LeagueHome'
import { LeagueHomeActions } from '@/components/league-home/LeagueHomeActions'
import { PirateActionLauncher } from '@/components/pirate/PirateActionLauncher'
import type { RailMatchup } from '@/lib/core-app/railMatchups'
import { DEMO_WEEK, publicPirateWeek } from '@/lib/pirate/publicDemo'
import { homeFixture } from '../redraft-core/home/fixture'

/** SAMPLE data: the redraft-core fixture without the redraft deck (a keeper-style import), plus a rail row. */
const GUILLOTINE_RAIL = {
  leagueId: 'e2e-redraft-core-home',
  unpaired: true,
  eliminated: false,
  standing: { rank: 6, outOf: 7, overCut: 12.4, basis: 'points', placesAboveCut: 3, cutLine: 61.2, elimination: true },
} as unknown as RailMatchup

export default function LeagueOverviewGuideHarnessClient({ format, member = false }: { format: 'h2h' | 'guillotine' | 'pirate'; member?: boolean }) {
  const base = homeFixture('nfl', format === 'pirate' ? { identity: true } : { identity: false, leagueType: 'keeper' }).data
  // SAMPLE: the fixture prices no lineups; give this week a win chance so the chip shows.
  const data = base.matchup.available
    ? { ...base, matchup: { ...base.matchup, data: { ...base.matchup.data, winProbability: { pWin: 0.54, detail: 'sample', confidence: 'medium' } } } }
    : base
  const league = { id: data.league.id, name: data.league.name, platform: 'sleeper', mark: 'SK', sport: data.league.sport, isCommissioner: format === 'pirate' && !member }
  return (
    <AfCoreShell
      active="home"
      // The Pirate view stacks what a signed-in commissioner sees above the headline (`&role=member` for everyone else).
      journeyViewerId={format === 'pirate' ? 'sample-viewer' : undefined}
      welcomeUsername="SampleCaptain"
      leagueActions={format === 'pirate' ? <LeagueHomeActions leagueId={league.id} name={league.name} commissioner={!member} dynasty={false} sleeperBoard={false} /> : undefined}
      homeFeature={format === 'pirate' ? <PirateActionLauncher home leagueId={league.id} primary="protections" live={false} /> : undefined}
      leagues={[league]}
      selectedLeagueId={league.id}
      nativeLeague={false}
      syncAge={{ label: 'just now', stale: false }}
      syncEligibleCount={0}
      scope={{ value: league.id, label: league.name, favoriteIds: [], leagues: [league] }}
      comms={{ leagues: [], chimmyTokenCost: null, dockable: false, supportEmail: null }}
    >
      <LeagueHome data={format === 'pirate' ? { ...data, pirateMirror: publicPirateWeek(DEMO_WEEK) } : data} otherLeagueIssueCount={0} identityInShell rail={format === 'guillotine' ? GUILLOTINE_RAIL : null} />
    </AfCoreShell>
  )
}
