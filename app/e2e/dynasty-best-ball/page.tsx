'use client'

import { useState } from 'react'
import { LeagueBasicsStep } from '@/components/create-league-v2/CreateLeagueWizard'
import { GeneralTab } from '@/components/league-settings/tabs/GeneralTab'
import { DEFAULT_V2_STATE, getDefaultDynastySetup, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import type { LeagueSettingsTabProps } from '@/components/league-settings/league-settings-tabs-types'

/*
 * Dynasty best ball harness (2026-12-03). The /e2e layout makes this route unavailable in production.
 * Renders the real components: the create wizard's basics step for a dynasty league (with the "Best ball
 * lineups" box), and League Settings → General for a dynasty best ball league before and after its draft.
 */
function settingsCtx(status: string): LeagueSettingsTabProps['ctx'] {
  const league = {
    id: `e2e-dynasty-bb-${status}`, name: 'Forever Best Ball', sport: 'NFL', season: 2026, leagueSize: 12,
    timezone: 'America/New_York', logoUrl: null, platform: 'allfantasy', leagueType: 'dynasty', isDynasty: true,
    leagueVariant: null, bestBallMode: false, guillotineMode: false, status,
    settings: { best_ball: true, dynasty_best_ball: true }, teams: [], invites: [],
  }
  return {
    league, displayLeague: league, userId: 'u1', userTeam: null, sleeperLeagueId: null, platformLeagueId: league.id,
    isCommissioner: true, isHeadCommissioner: true, sleeperMemberMap: {}, onGoToDraftTab: () => {},
  } as unknown as LeagueSettingsTabProps['ctx']
}

export default function DynastyBestBallHarness() {
  const [state, setState] = useState<CreateLeagueV2State>(() => ({
    ...DEFAULT_V2_STATE,
    sport: 'NFL',
    leagueType: 'dynasty',
    leagueTypeTouched: true,
    teamCount: 12,
    draftType: 'snake',
    name: 'Forever Best Ball',
    dynasty: getDefaultDynastySetup('NFL', 'snake'),
    dynastyBestBall: true,
  }))
  const onChange = (patch: Partial<CreateLeagueV2State>) => setState((s) => ({ ...s, ...patch }))
  return (
    <main className="min-h-screen space-y-6 bg-[#040915] p-3 text-white">
      <section data-testid="dbb-harness-create" className="max-w-xl rounded-2xl bg-white p-4 text-slate-900 dark:bg-slate-900 dark:text-white">
        <h2 className="mb-2 text-base font-bold">Create → Dynasty</h2>
        <LeagueBasicsStep state={state} onChange={onChange} fieldErrors={null} />
      </section>
      <section data-testid="dbb-harness-settings-open" className="max-w-xl">
        <h2 className="mb-2 text-base font-bold">League Settings → General, before the draft</h2>
        <GeneralTab ctx={settingsCtx('pre_draft')} canEdit hasAfCommissionerSub={false} showWaivers={false} />
      </section>
      <section data-testid="dbb-harness-settings-locked" className="max-w-xl">
        <h2 className="mb-2 text-base font-bold">League Settings → General, after the draft</h2>
        <GeneralTab ctx={settingsCtx('in_season')} canEdit hasAfCommissionerSub={false} showWaivers={false} />
      </section>
    </main>
  )
}
