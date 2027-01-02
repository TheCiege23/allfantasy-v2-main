/**
 * One starter with no projection must not switch off the advice for everyone else.
 *
 * All three league cases were seen live on 2027-01-01, title-game weekend: a team defense or a kicker had no projection,
 * so My Team named nobody from the bench for the starters who were out, and offered free agents instead.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core/my-team',
  useSearchParams: () => new URLSearchParams(),
}))

import { LineupPlanCard } from '@/components/core-app/myteam/LineupPlanCard'
import { summariseLineupCheck } from '@/lib/core-app/lineupCheck'
import { lineupPlan } from '@/lib/core-app/lineupPlan'
import { myTeamGuideMessages } from '@/lib/core-app/messages/myTeamGuide'
import { homeTodayMessages } from '@/lib/core-app/messages/homeToday'
import type { LineupPlayer, LineupSlot, MyTeamData } from '@/lib/core-app/myTeam'
import { lineupOptimizationFromMyTeam } from '@/lib/chimmy-alerts/myTeamLineupOptimization'
import { optimizeLineup } from '@/lib/decision-os/lineup/bestLineup'
import { lineupReviewAt } from '@/lib/decision-os/lineup/lineupReview'

const NOW = new Date('2027-01-02T07:00:00Z')
const SUNDAY = new Date('2027-01-03T18:00:00Z')
const THURSDAY = new Date('2027-01-01T01:15:00Z')
const OUT = { ruledOut: true, injuryStatus: 'Out' }

const player = (name: string, position: string, proj: number | null, extra: Partial<LineupPlayer> = {}) => ({
  sleeperId: name, name, position, team: 'BUF', sport: 'NFL', imageUrl: null, gameContext: null, kickoff: SUNDAY, preseason: false, venue: null,
  injuryStatus: null, ruledOut: false, afProjectedPoints: proj, projectedPoints: proj, indoors: null, market: null, weather: null, onBye: false, ...extra,
}) as LineupPlayer
const slot = (slotLabel: string, p: LineupPlayer | null): LineupSlot => ({ slotLabel, benchCheck: null, player: p, empty: p == null, unresolvedId: null })

function answer(starters: LineupSlot[], bench: LineupPlayer[], sport = 'NFL') {
  const result = optimizeLineup({ starters, bench, sport, now: NOW })
  const plan = lineupPlan(starters, summariseLineupCheck(starters, NOW.getTime()), result, bench, sport, NOW.getTime())
  return {
    result, plan,
    steps: plan.steps.map((s) => `${s.slotLabel}: ${s.start.name} for ${s.sit?.name ?? 'nobody'}${s.moves.map((m) => `, ${m.name} to ${m.toSlot}`).join('')}`),
  }
}

const team = (starters: LineupSlot[], bench: LineupPlayer[], sport = 'NFL') => ({
  league: { id: 'lg', name: 'Title game', sport, platform: 'sleeper' }, lineupReadAt: NOW.getTime(),
  starters: { available: true, data: starters }, bench: { available: true, data: bench },
  projections: { available: true, data: { week: 17, season: 2026 } },
  lineupOptimizer: optimizeLineup({ starters, bench, sport, now: NOW }),
}) as unknown as MyTeamData

const ESPN = {
  starters: [
    slot('QB', player('QB One', 'QB', 20)), slot('RB', player('RB One', 'RB', 15)), slot('RB', player('Kyle Monangai', 'RB', 9, OUT)),
    slot('WR', player('WR One', 'WR', 14)), slot('WR', player('WR Two', 'WR', 13)), slot('TE', player('TE One', 'TE', 9)),
    slot('FLEX', player('DeVonta Smith', 'WR', 12, OUT)), slot('D/ST', player('Tampa Bay Buccaneers', 'DEF', null)), slot('K', player('K One', 'K', null)),
  ],
  bench: [player('Tyler Allgeier', 'RB', 10.8), player('Braelon Allen', 'RB', 11.8)],
}
const JEEPERS = {
  starters: [
    slot('QB', player('QB One', 'QB', 20)), slot('RB', player('RB One', 'RB', 15)), slot('RB', player('RB Two', 'RB', 13)),
    slot('WR', player('DJ Moore', 'WR', 12, OUT)), slot('WR', player('WR Two', 'WR', 14)), slot('TE', player('TE One', 'TE', 9)),
    slot('FLEX', player('Garrett Wilson', 'WR', 13.5)), slot('K', null), slot('DEF', player('Detroit Lions', 'DEF', null)),
  ],
  bench: [player('Quentin Johnston', 'WR', 8.1), player('RJ Harvey', 'RB', 12.4), player('Tyler Bass', 'K', null)],
}
const KOTH = {
  starters: [slot('QB', player('QB One', 'QB', 20)), slot('WR', player('DJ Moore', 'WR', 12, OUT)), slot('FLEX', player('RB Two', 'RB', 13)), slot('K', player('Jake Bates', 'K', null))],
  bench: [player('Jalen Coker', 'WR', 11)],
}

describe('the three live leagues', () => {
  it('a defense with no projection keeps its spot, and both starters who are out are replaced', () => {
    const { steps, plan, result } = answer(ESPN.starters, ESPN.bench)
    expect(steps).toEqual(['RB: Braelon Allen for Kyle Monangai', 'FLEX: Tyler Allgeier for DeVonta Smith'])
    expect(plan.holes).toEqual([])
    expect(result).toMatchObject({ state: 'improve', verdict: 'swap', currentTotal: 71, bestTotal: 93.6, gain: 22.6, noProjection: ['Tampa Bay Buccaneers', 'K One'] })
  })

  it('the best fix moves the flex starter, and the empty kicker spot gets the kicker on the bench', () => {
    const { steps, plan, result } = answer(JEEPERS.starters, JEEPERS.bench)
    expect(steps).toEqual(['FLEX: RJ Harvey for DJ Moore, Garrett Wilson to WR', 'K: Tyler Bass for nobody'])
    expect(plan.holes).toEqual([])
    // He is offered with no number, and no total counts him.
    expect(plan.steps[1]).toMatchObject({ start: { name: 'Tyler Bass', projected: null }, gain: null })
    expect(result).toMatchObject({ gain: 12.4, noProjection: ['Detroit Lions', 'Tyler Bass'] })
  })

  it('a kicker with no projection does not hide the receiver on the bench', () => {
    const { steps, plan } = answer(KOTH.starters, KOTH.bench)
    expect(steps).toEqual(['WR: Jalen Coker for DJ Moore'])
    expect(plan.holes).toEqual([])
  })
})

describe('who may be left out of the answer, and who may not', () => {
  const blocked = { starters: [slot('WR', player('Mystery', 'WR', null)), slot('RB', player('Hurt Back', 'RB', 9, OUT)), slot('FLEX', player('Flex Back', 'RB', 9))], bench: [player('Bench Back', 'RB', 8)] }

  it('still refuses when a receiver in a league with a flex has none, and names him', () => {
    expect(answer(blocked.starters, blocked.bench).result).toBeNull()
    expect(lineupReviewAt({ ...team(blocked.starters, blocked.bench), lineupOptimizer: { state: 'optimal', currentTotal: 0, lockedSeats: 0 } } as MyTeamData, NOW.getTime()))
      .toMatchObject({ result: null, reason: 'projection', missing: 'Mystery' })
  })

  it('names the receiver, not the defense beside him, as what is missing', () => {
    const starters = [slot('DEF', player('Some Defense', 'DEF', null)), ...blocked.starters]
    expect(lineupReviewAt({ ...team(starters, blocked.bench), lineupOptimizer: { state: 'optimal', currentTotal: 0, lockedSeats: 0 } } as MyTeamData, NOW.getTime()).missing).toBe('Mystery')
  })

  it('even then it does not send you to free agents while somebody on the bench fits', () => {
    expect(answer(blocked.starters, blocked.bench).plan.holes).toMatchObject([{ slotLabel: 'RB', bench: [{ name: 'Bench Back', projected: 8 }] }])
  })

  it('asks for a free agent only when nobody on the bench fits', () => {
    const { plan } = answer([slot('QB', player('QB One', 'QB', 20)), slot('K', null)], [player('Bench Back', 'RB', 8)])
    expect(plan.holes).toHaveLength(1)
    expect(plan.holes[0]!.bench).toBeUndefined()
  })

  it.each([
    ['his game is over', { kickoff: THURSDAY }], ['he is out', OUT], ['he is on a bye', { onBye: true }], ['he is on no team', { noTeam: true }], ['he is doubtful', { injuryStatus: 'Doubtful' }],
  ])('never offers a kicker when %s', (_why, extra) => {
    const { steps } = answer([slot('QB', player('QB One', 'QB', 20)), slot('K', null)], [player('Late Kicker', 'K', null, extra)])
    expect(steps).toEqual([])
  })

  it('never moves a starter whose game is over, and still fixes the rest', () => {
    const starters = [slot('WR', player('Thursday Man', 'WR', 2, { ...OUT, kickoff: THURSDAY })), slot('RB', player('Hurt Back', 'RB', 9, OUT)), slot('K', player('Jake Bates', 'K', null))]
    expect(answer(starters, [player('Bench Receiver', 'WR', 20), player('Bench Back', 'RB', 8)]).steps).toEqual(['RB: Bench Back for Hurt Back'])
  })

  it.each([
    ['NHL', 'a goalie', [slot('C', player('Center', 'C', 3)), slot('D', player('Hurt D', 'D', 2, OUT)), slot('G', player('Goalie', 'G', null))], [player('Bench D', 'D', 2.5)], ['D: Bench D for Hurt D']],
    ['MLB', 'a pitcher', [slot('OF', player('Hurt OF', 'OF', 5, OUT)), slot('SP', player('Starter', 'SP', null))], [player('Bench OF', 'OF', 6)], ['OF: Bench OF for Hurt OF']],
    ['NCAAF', 'a kicker', [slot('QB', player('QB One', 'QB', 20)), slot('RB', player('Hurt Back', 'RB', 9, OUT)), slot('K', player('Kicker', 'K', null))], [player('Bench Back', 'RB', 7)], ['RB: Bench Back for Hurt Back']],
  ])('%s: %s with no projection keeps his spot', (sport, _who, starters, bench, expected) => {
    expect(answer(starters as LineupSlot[], bench as LineupPlayer[], sport as string).steps).toEqual(expected)
  })

  it('NBA: a guard shares his spot with the utility seat, so it still refuses', () => {
    expect(answer([slot('PG', player('Guard', 'PG', null)), slot('UTIL', player('Center', 'C', 20))], [player('Bench Guard', 'PG', 25)], 'NBA').result).toBeNull()
  })

  it('MLB: a pitcher with no projection still refuses when a projected one is waiting', () => {
    expect(answer([slot('OF', player('OF One', 'OF', 5)), slot('SP', player('Starter', 'SP', null))], [player('Bench SP', 'SP', 9)], 'MLB').result).toBeNull()
  })
})

describe('what the card says', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ state: 'ok', candidates: [] }) }))))
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })
  function card({ starters, bench }: { starters: LineupSlot[]; bench: LineupPlayer[] }) {
    const data = team(starters, bench)
    const review = lineupReviewAt(data, NOW.getTime())
    const check = summariseLineupCheck(starters, NOW.getTime())
    const view = render(<LineupPlanCard plan={lineupPlan(starters, check, review.result, bench, 'NFL', NOW.getTime())} check={check} review={review} data={data} platform="Sleeper" checkedAt={null} />)
    return view.container.querySelector<HTMLElement>('.af-plan')!
  }

  it('says who the totals leave out, and that the kicker has no projection', () => {
    const text = card(JEEPERS).textContent!
    expect(text).toContain('No projection for Detroit Lions, Tyler Bass, so the totals don’t include them.')
    expect(text).toContain('at K, no projection')
    expect(text).not.toContain('Still needs a player')
    expect(text).not.toContain('Check again when projections update')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('lists the bench instead of free agents while another starter has no projection', () => {
    const starters = [slot('WR', player('Mystery', 'WR', null)), slot('RB', player('Hurt Back', 'RB', 9, OUT)), slot('FLEX', player('Flex Back', 'RB', 9))]
    const el = card({ starters, bench: [player('Bench Back', 'RB', 8)] })
    expect(within(el).getByTestId('mt-plan-cover').textContent).toContain('On your bench: Bench Back (8.0)')
    expect(within(el).queryByTestId('mt-plan-holes')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('has every new line in Spanish', () => {
    const es = { ...myTeamGuideMessages.es }
    expect(es.planLeftOut('Detroit Lions')).toBe('Fuera de los totales por no tener proyección: Detroit Lions.')
    expect(es.planNoProjection).toBe('sin proyección')
    expect(es.planCoverBy('Bench Back (8.0)')).toBe('En tu banca: Bench Back (8.0)')
    expect(homeTodayMessages.es.onBenchNoProjection).toBe('En tu banca, sin proyección')
    expect(homeTodayMessages.es.slideThen('Ana', 'FLEX', 'WR')).toBe('Después mueve a Ana de FLEX a WR.')
  })
})

it('the lineup alert gives the same answer, and lists the kicker spot as filled', () => {
  const r = lineupOptimizationFromMyTeam(team(JEEPERS.starters, JEEPERS.bench), NOW)
  expect(r).toMatchObject({ status: 'ready', gain: 12.4, unfilledSlots: [] })
  expect(r.status === 'ready' ? r.startInstead.map((p) => [p.name, p.points]) : null).toEqual([['RJ Harvey', 12.4], ['Tyler Bass', null]])
})
