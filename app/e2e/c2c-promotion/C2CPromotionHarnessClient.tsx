'use client'

import { useState } from 'react'
import type { UserLeague } from '@/app/dashboard/types'
import { DynastyTeam } from '@/components/core-app/screens/DynastyTeam'
import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'
import { installC2CPromotionFetch, LEAGUE_ID, type C2CPromotionMood } from './fixtures'
// LeagueShell loads /core's palette itself (the workspace does not), so the harness must too.
import '@/components/core-app/af-core.css'

const TABS = [
  { id: 'native_home', label: 'League home' }, { id: 'matchups', label: 'Matchups' }, { id: 'roster', label: 'My Team' },
  { id: 'waivers', label: 'Waivers' }, { id: 'trades', label: 'Trades' }, { id: 'standings', label: 'Standings' },
  { id: 'league_chat', label: 'League Chat' }, { id: 'settings', label: 'Settings' },
]

export default function C2CPromotionHarnessClient({ mood }: { mood: C2CPromotionMood }) {
  useState(() => installC2CPromotionFetch(mood))
  const league: UserLeague = {
    id: LEAGUE_ID, name: 'Saturday to Sunday', platform: 'allfantasy', sport: 'NFL', format: 'dynasty', scoring: 'Half PPR',
    teamCount: 12, season: 2026, lifecycleState: 'offseason', currentWeek: null,
    leagueType: 'c2c', leagueVariant: 'merged_devy_c2c', isDynasty: true, isCommissioner: mood === 'commissioner',
  }
  return (
    <NativeLeagueWorkspace
      native league={league} leagues={[league]} tabs={TABS} activeTab="roster" isCommissioner={mood === 'commissioner'}
      onSelectTab={() => {}} onOpenSettings={() => {}}
      seasonFacts={{ totalWeeks: 17, playoffStartWeek: 15, currentWeek: null, draftComplete: true }}
      leftPanel={null} rightPanel={null}
    >
      <DynastyTeam leagueId={league.id} pirate={false} campusToCanton manager={<p>Not part of this harness.</p>} />
    </NativeLeagueWorkspace>
  )
}
