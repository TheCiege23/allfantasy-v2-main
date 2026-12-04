'use client'

import { useState } from 'react'
import { DraftBoard } from '@/components/app/draft-room/DraftBoard'
import { QuickCreate } from '@/components/create-league-v2/QuickCreate'
import { ReversalRoundPicker, freshCreateLeagueState } from '@/components/create-league-v2/CreateLeagueWizard'
import { DEFAULT_V2_STATE, getDefaultBestBallSetup, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { slotForOverall } from '@/lib/draft-order/pickOrder'
import type { DraftPickSnapshot } from '@/lib/live-draft-engine/types'

/*
 * Best ball audit harness (2026-12-03). The /e2e layout makes this route unavailable in production.
 * Renders the real components: the create wizard's reversal picker (Off · 3RR–7RR), Quick Create's
 * best ball rules on its last step, and a 5RR draft board, so each can be seen without a database.
 */
const TEAMS = 10
const ROUNDS = 7
const slotOrder = Array.from({ length: TEAMS }, (_, i) => ({ slot: i + 1, rosterId: String(i + 1), displayName: `Team ${i + 1}` }))
const POSITIONS = ['WR', 'RB', 'QB', 'TE'] as const

function boardPicks(reversalRound: number | null): DraftPickSnapshot[] {
  return Array.from({ length: TEAMS * 5 }, (_, i) => {
    const overall = i + 1
    const slot = slotForOverall(overall, TEAMS, { snake: true, reversalRound })
    return {
      id: String(overall), overall, round: Math.ceil(overall / TEAMS), slot, rosterId: String(slot),
      displayName: `Team ${slot}`, playerName: `Example Player ${overall}`, position: POSITIONS[i % POSITIONS.length]!,
      team: 'FA', playerId: null, byeWeek: null, source: 'mock', tradedPickMeta: null,
      pickLabel: `${Math.ceil(overall / TEAMS)}.${String(((overall - 1) % TEAMS) + 1).padStart(2, '0')}`, createdAt: '', amount: null,
    }
  })
}

export default function BestBallCreateHarness() {
  const [state, setState] = useState<CreateLeagueV2State>(() => ({
    ...freshCreateLeagueState(DEFAULT_V2_STATE),
    sport: 'NFL',
    leagueType: 'best_ball',
    draftType: 'snake',
    name: 'Sunday Best Ball',
    bestBall: getDefaultBestBallSetup('NFL', 'standard', 'snake'),
    reversalRound: 5,
    thirdRoundReversal: true,
  }))
  const onChange = (patch: Partial<CreateLeagueV2State>) => setState((s) => ({ ...s, ...patch }))
  const reversal = state.reversalRound ?? (state.thirdRoundReversal ? 3 : null)
  return (
    <main className="min-h-screen space-y-6 bg-[#040915] p-3 text-white">
      <section data-testid="bb-harness-picker" className="max-w-xl rounded-2xl bg-white p-4 text-slate-900 dark:bg-slate-900 dark:text-white">
        <h2 className="mb-2 text-base font-bold">Create → Draft: round reversal</h2>
        <ReversalRoundPicker state={state} onChange={onChange} />
      </section>
      <section data-testid="bb-harness-quick" className="max-w-xl rounded-2xl bg-white p-4 text-slate-900 dark:bg-slate-900 dark:text-white">
        <QuickCreate
          state={state}
          onChange={onChange}
          completionIssues={[]}
          submitting={false}
          submitError={null}
          fieldErrors={null}
          onSubmit={() => {}}
          onOpenWizard={() => {}}
          initialStep="name"
        />
      </section>
      <section data-testid="bb-harness-board">
        <h2 className="mb-2 text-base font-bold">Draft board, {reversal ? `${reversal}RR` : 'plain snake'}</h2>
        <DraftBoard picks={boardPicks(reversal)} slotOrder={slotOrder} teamCount={TEAMS} rounds={ROUNDS}
          sport="NFL" draftType="snake" thirdRoundReversal={reversal != null} reversalRound={reversal} currentOverallPick={51} />
      </section>
    </main>
  )
}
