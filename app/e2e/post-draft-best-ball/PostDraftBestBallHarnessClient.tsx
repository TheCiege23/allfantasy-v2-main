'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { PostDraftView } from '@/components/app/draft-room/PostDraftView'
import { builtInBestBallTemplate } from '@/lib/bestball/sportTemplates'
import { buildBestBallDraftRecap } from '@/lib/post-draft/bestBallRecap'
import type { DraftPickSnapshot, DraftSessionSnapshot, SlotOrderEntry } from '@/lib/live-draft-engine/types'

/*
 * A finished 10-team, 21-round NFL best ball draft. Made-up players. Each team drafts by its own plan, so the recap has
 * something to say: full depth with a Kansas City stack (you), a team that never took a second QB, one that took one
 * tight end, and one with five players off in week 7.
 */
const TEAMS = ['Gridiron Gang', 'Bench Mob', 'Zero RB Club', 'Late Round QB', 'Stack Attack', 'Bye Week Blues', 'Depth Chart', 'Waiver Hawks', 'Fourth Down', 'Red Zone']
const FIRST = ['Atlas', 'Bryce', 'Cole', 'Dante', 'Eli', 'Felix', 'Grant', 'Hayes', 'Isaac', 'Jalen', 'Kade', 'Luca', 'Mason', 'Nico', 'Owen', 'Pierce', 'Quinn', 'Reid', 'Silas', 'Tate', 'Uri']
const LAST = ['Runner', 'Ramsey', 'Hollis', 'Mercer', 'Banks', 'Calloway', 'Dorsey', 'Easton', 'Fowler', 'Garrison', 'Holt']
const CLUBS = ['BUF', 'MIA', 'NYJ', 'NE', 'BAL', 'CIN', 'CLE', 'PIT', 'HOU', 'IND', 'JAX', 'TEN', 'DEN', 'LV', 'LAC', 'DAL', 'NYG', 'PHI', 'WAS', 'CHI', 'DET', 'GB', 'MIN', 'ATL', 'CAR', 'NO', 'TB', 'ARI', 'LAR', 'SF', 'SEA']
const BYES: Record<string, number> = Object.fromEntries(CLUBS.map((c, i) => [c, 5 + (i % 10)]))
BYES.KC = 10
// Bye Week Blues stacked week 7: these four clubs all sit then.
for (const c of ['DAL', 'NYG', 'PHI', 'WAS']) BYES[c] = 7

// Each team's 21 positions in draft order, and the club for each (null = spread across the league).
const PLANS: Record<number, { positions: string[]; clubs?: (string | null)[] }> = {
  0: {
    positions: ['WR', 'QB', 'WR', 'RB', 'TE', 'RB', 'WR', 'QB', 'RB', 'WR', 'RB', 'TE', 'WR', 'RB', 'WR', 'RB', 'WR', 'TE', 'QB', 'RB', 'WR'],
    clubs: ['KC', 'KC', null, null, 'KC'],
  },
  1: { positions: ['RB', 'RB', 'WR', 'RB', 'WR', 'QB', 'RB', 'WR', 'RB', 'WR', 'WR', 'TE', 'RB', 'WR', 'RB', 'WR', 'TE', 'RB', 'WR', 'RB', 'WR'] },
  2: { positions: ['WR', 'WR', 'WR', 'TE', 'QB', 'WR', 'WR', 'RB', 'WR', 'QB', 'RB', 'WR', 'RB', 'TE', 'RB', 'QB', 'RB', 'WR', 'RB', 'TE', 'WR'] },
  3: { positions: ['RB', 'WR', 'RB', 'WR', 'TE', 'RB', 'WR', 'RB', 'WR', 'RB', 'WR', 'RB', 'WR', 'QB', 'WR', 'RB', 'QB', 'WR', 'RB', 'WR', 'RB'] },
  4: {
    positions: ['QB', 'WR', 'WR', 'RB', 'TE', 'RB', 'WR', 'QB', 'RB', 'WR', 'RB', 'TE', 'WR', 'RB', 'WR', 'QB', 'WR', 'RB', 'TE', 'WR', 'RB'],
    clubs: ['CIN', 'CIN', 'CIN', null, null, null, null, 'DET', null, 'DET'],
  },
  5: {
    positions: ['RB', 'WR', 'WR', 'RB', 'QB', 'TE', 'WR', 'RB', 'WR', 'QB', 'RB', 'WR', 'TE', 'RB', 'WR', 'RB', 'WR', 'QB', 'TE', 'WR', 'RB'],
    clubs: ['DAL', 'NYG', 'PHI', 'WAS', null, null, 'DAL'],
  },
}
const DEFAULT_PLAN = ['WR', 'RB', 'WR', 'RB', 'QB', 'TE', 'WR', 'RB', 'WR', 'QB', 'RB', 'WR', 'TE', 'RB', 'WR', 'RB', 'WR', 'QB', 'TE', 'RB', 'WR']

function buildSession(): { session: DraftSessionSnapshot; slotOrder: SlotOrderEntry[] } {
  const teamCount = 10
  const rounds = 21
  const slotOrder = TEAMS.map((displayName, i) => ({ slot: i + 1, rosterId: `r${i + 1}`, displayName })) as unknown as SlotOrderEntry[]
  const picks: DraftPickSnapshot[] = []
  let serial = 0
  for (let round = 1; round <= rounds; round++) {
    for (let i = 0; i < teamCount; i++) {
      const slot = round % 2 === 1 ? i + 1 : teamCount - i
      const overall = (round - 1) * teamCount + i + 1
      const plan = PLANS[slot - 1]
      const position = (plan?.positions ?? DEFAULT_PLAN)[round - 1]!
      const team = plan?.clubs?.[round - 1] ?? CLUBS[(serial * 7 + slot * 3) % CLUBS.length]!
      serial += 1
      picks.push({
        id: `p${overall}`, overall, round, slot, rosterId: `r${slot}`, displayName: TEAMS[slot - 1]!,
        playerName: `${FIRST[(overall * 5) % FIRST.length]} ${LAST[(overall * 3) % LAST.length]}`,
        position, team, byeWeek: BYES[team] ?? null, playerId: `pl${overall}`, tradedPickMeta: null, source: 'user',
        pickLabel: `${round}.${String(i + 1).padStart(2, '0')}`,
      } as DraftPickSnapshot)
    }
  }
  const session = {
    id: 'ds1', leagueId: 'e2e-bb', status: 'completed', draftType: 'snake', rounds, teamCount, thirdRoundReversal: false,
    reversalRound: null, onClockTradeTimerBehavior: 'inherit_remaining', inDraftPlayerTradesEnabled: false, customRankingsEnabled: false,
    timerSeconds: null, timerEndAt: null, pausedRemainingSeconds: null, slotOrder, tradedPicks: [], version: 1, picks,
    currentPick: null, timer: { state: 'none' }, updatedAt: '2026-09-01T00:00:00.000Z',
  } as unknown as DraftSessionSnapshot
  return { session, slotOrder }
}

function recapSections(session: DraftSessionSnapshot, withBestBall: boolean) {
  const teams = TEAMS.map((displayName, i) => ({
    rosterId: `r${i + 1}`,
    displayName,
    picks: session.picks.filter((p) => p.rosterId === `r${i + 1}`).map((p) => ({ playerName: p.playerName, position: p.position, team: p.team })),
  }))
  const bestBallRecap = withBestBall
    ? buildBestBallDraftRecap({
        sport: 'NFL',
        teams,
        template: builtInBestBallTemplate('NFL', 'private_league')!,
        seatedPositions: ['QB', 'RB', 'WR', 'TE'],
        byeWeekFor: (club) => (club ? BYES[club] ?? null : null),
      })
    : null
  return {
    leagueNarrativeRecap: 'Sunday Best Ball completed a 21-round NFL draft with 210 picks. Draft format: snake. Position distribution: WR (79), RB (70), QB (32), TE (29).',
    strategyRecap: 'Top drafted positions were WR (79), RB (70), QB (32). First 20 picks established the league build trend. Early board pressure stayed balanced across positions.',
    bestWorstValueExplanation: 'Value/reach outcomes were stable with no extreme ADP outliers.',
    chimmyDraftDebrief: 'Chimmy debrief: Draft grades are still syncing, but the board is finalized. Next step: review your bench-value spots and queue waiver contingency targets before Week 1 lock.',
    teamGradeExplanations: [],
    ...(bestBallRecap ? { bestBallRecap } : {}),
  }
}

export function PostDraftBestBallHarnessClient() {
  const params = useSearchParams()
  const withBestBall = params.get('state') !== 'before'
  const [{ session, slotOrder }] = useState(() => {
    const built = buildSession()
    if (typeof window !== 'undefined') {
      // Answer the recap here, from the real builder; every other request goes out as usual.
      const realFetch = window.fetch.bind(window)
      window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (url.includes('/draft/recap')) {
          return new Response(JSON.stringify({ sections: recapSections(built.session, withBestBall) }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        return realFetch(input, init)
      }) as typeof window.fetch
    }
    return built
  })
  return (
    <div className="af-draft-dark min-h-screen bg-[#070b16] p-3 text-white">
      <PostDraftView leagueId="e2e-bb" leagueName="Sunday Best Ball" sport="NFL" session={session} currentUserRosterId="r1" slotOrder={slotOrder} />
    </div>
  )
}
