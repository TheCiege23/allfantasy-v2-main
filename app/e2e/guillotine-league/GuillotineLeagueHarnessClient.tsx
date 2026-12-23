'use client'

import { useState } from 'react'
import type { UserLeague } from '@/app/dashboard/types'
import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'
import { SpecialtyLeagueAtmosphere } from '@/components/league-atmosphere/SpecialtyLeagueAtmosphere'
import { GuillotineTab } from '@/app/league/[leagueId]/tabs/GuillotineTab'
/*
 * The Guillotine panel, not the whole WarRoomTab (2026-11-23): WarRoomTab's import graph reaches lib/prisma.ts
 * (hooks/useLeagueWarRoomCompanion → lib/draft-room), which throws at module load on a dev server with no
 * DATABASE_URL — and a harness server must have none, so both tabs here 500'd. WarRoomTab mounts exactly this
 * panel for a guillotine league.
 */
import { GuillotineWarRoomPanel } from '@/app/league/[leagueId]/tabs/guillotine/GuillotineWarRoomPanel'
import { GUILLOTINE_LEAGUE_ID, GUILLOTINE_WEEK, installGuillotineHarnessFetch, type GuillotineHarnessMood, type GuillotineHarnessTab } from './fixtures'
// LeagueShell loads /core's palette itself (the workspace does not), so the harness must too.
import '@/components/core-app/af-core.css'
import SkinPreviewFrame from '../_skin/SkinPreviewFrame'

const TABS = [
  { id: 'guillotine', label: 'Chop' }, { id: 'native_home', label: 'League home' }, { id: 'scores', label: 'Live scores' }, { id: 'war_room', label: 'War Room' },
  { id: 'roster', label: 'My team' }, { id: 'standings', label: 'Standings' },
]

// The shapes lib/guillotine/guillotineAtmosphere.ts guillotineBannerLine really writes, so the header reads as it does live.
const BANNER_LINE: Record<GuillotineHarnessMood, string> = {
  calm: '9 alive · Last chop wk 11',
  chop_week: 'Chop week 4 · 9 alive',
  final: 'Final chop · wk 11 · 2 alive',
  eliminated: 'Chopped wk 3 · 9 alive',
}

/**
 * Harness only (app/e2e is 404 in production). Real components; data from ./fixtures.ts.
 *
 * `selectInitialTab={false}`: the workspace otherwise opens a league on its landing tab unless the link carries
 * `?tab=` or `?view=`, which moved `/e2e/guillotine-league/war_room` to the Chop page on every load. That read as
 * "the preview cannot show the War Room" for several rounds of device checks (2026-12-22). Here the path names the tab.
 */
export default function GuillotineLeagueHarnessClient({ tab, mood }: { tab: GuillotineHarnessTab; mood: GuillotineHarnessMood }) {
  // Synchronously, during the first render, so it is in place before any child effect fetches.
  useState(() => installGuillotineHarnessFetch(mood))
  const [activeTab, setActiveTab] = useState<string>(tab)
  const league: UserLeague = {
    id: GUILLOTINE_LEAGUE_ID,
    name: 'Last Team Standing',
    platform: 'allfantasy',
    sport: 'NFL',
    format: 'redraft',
    scoring: 'Half PPR',
    teamCount: 12,
    season: 2026,
    lifecycleState: 'in_season',
    currentWeek: GUILLOTINE_WEEK,
    leagueType: 'redraft',
    leagueVariant: 'guillotine',
    isDynasty: false,
    guillotineMode: true,
    isCommissioner: true,
  }
  const body =
    activeTab === 'guillotine' ? <GuillotineTab leagueId={league.id} sport="NFL" leagueName={league.name} />
    : activeTab === 'war_room' ? <div className="p-4"><GuillotineWarRoomPanel leagueId={league.id} /></div>
    : <p data-testid="gl-harness-other-tab">Not part of this harness.</p>
  return (
    <>
      <SpecialtyLeagueAtmosphere variant="guillotine" mood={mood} />
      <SkinPreviewFrame type="guillotine" league={league}>
      <NativeLeagueWorkspace
        native
        selectInitialTab={false}
        league={league}
        leagues={[league]}
        tabs={TABS}
        activeTab={activeTab}
        isCommissioner
        onSelectTab={setActiveTab}
        onOpenSettings={() => setActiveTab('guillotine')}
        guillotineBanner={{ line: BANNER_LINE[mood], mood }}
        seasonFacts={{ totalWeeks: 17, playoffStartWeek: 15, draftComplete: true }}
        leftPanel={null}
        rightPanel={null}
      >
        {body}
      </NativeLeagueWorkspace>
      </SkinPreviewFrame>
    </>
  )
}
