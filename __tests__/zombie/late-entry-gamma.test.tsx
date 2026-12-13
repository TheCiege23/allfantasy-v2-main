import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyLateEntryPlacement, entryLevelOf, movementRecordReason, planUniverseMovement, type MovementStanding,
} from '@/lib/zombie/universeMovementPlan'
import { planUniverseRenewal } from '@/lib/zombie/universeRenewalPlan'
import { loadLateEntryUserIds } from '@/lib/zombie/lateEntryOwners'
import { ZombieUniverseAllocationEditor } from '@/components/zombie/ZombieUniverseAllocationEditor'

/**
 * 2025 rules, pp. 17-19: an owner who took over a team after Week 9 starts next season in Gamma. Until
 * 2026-12-12 the automatic renewal refused whenever one was not already headed there, and sent the
 * commissioner to the placement editor to fix it by hand.
 */

const levels = [
  { id: 'g', name: 'Gamma', rankOrder: 1 },
  { id: 'b', name: 'Beta', rankOrder: 2 },
  { id: 'a', name: 'Alpha', rankOrder: 3 },
]
const policy = { promotionEnabled: true, relegationEnabled: true, promotionCount: 1, relegationCount: 1 }
/** Four per level; index 0 is first in its level, 3 is last. */
const standings: MovementStanding[] = levels.flatMap(l => [0, 1, 2, 3].map(i => ({
  rosterId: l.id + i, leagueId: l.id + 'L', levelId: l.id, wins: 10 - i, losses: i, ties: 0, totalPoints: 1000 - i * 50,
})))
const baseline = () => planUniverseMovement(standings, levels, policy)
const at = (rows: Array<{ rosterId: string; projectedLevelId: string }>, level: string) =>
  rows.filter(r => r.projectedLevelId === level).map(r => r.rosterId).sort()
const counts = (rows: Array<{ projectedLevelId: string }>) =>
  Object.fromEntries(levels.map(l => [l.id, rows.filter(r => r.projectedLevelId === l.id).length]))

describe('applyLateEntryPlacement', () => {
  it('sends a late Alpha owner to Gamma and moves the next-best staying manager up at each level', () => {
    const rows = applyLateEntryPlacement(baseline(), levels, new Set(['a1']))
    expect(rows.find(r => r.rosterId === 'a1')).toMatchObject({ projectedLevelId: 'g', toTierLabel: 'Gamma', reason: 'relegation', lateEntry: 'entry_level' })
    // b1 is Beta's best manager still staying (b0 is already promoted); g1 likewise in Gamma.
    expect(rows.find(r => r.rosterId === 'b1')).toMatchObject({ projectedLevelId: 'a', reason: 'promotion', lateEntry: 'backfill' })
    expect(rows.find(r => r.rosterId === 'g1')).toMatchObject({ projectedLevelId: 'b', reason: 'promotion', lateEntry: 'backfill' })
    expect(counts(rows)).toEqual(counts(baseline()))
    expect(at(rows, 'a')).toEqual(['a0', 'a2', 'b0', 'b1'])
  })

  it('keeps a late Gamma owner out of a promotion they earned; the next Gamma manager goes up instead', () => {
    const rows = applyLateEntryPlacement(baseline(), levels, new Set(['g0']))
    expect(rows.find(r => r.rosterId === 'g0')).toMatchObject({ projectedLevelId: 'g', reason: 'watch', lateEntry: 'entry_level' })
    expect(rows.find(r => r.rosterId === 'g1')).toMatchObject({ projectedLevelId: 'b', lateEntry: 'backfill' })
    expect(counts(rows)).toEqual(counts(baseline()))
  })

  it('leaves a late owner already headed for Gamma, and everyone else, as the record says', () => {
    expect(applyLateEntryPlacement(baseline(), levels, new Set(['b3']))).toEqual(baseline())
    expect(applyLateEntryPlacement(baseline(), levels, new Set())).toEqual(baseline())
  })

  it('never lifts a manager relegated into the level below straight back up', () => {
    // a3 is relegated into Beta and must not be lifted straight back; b1 is late too, so b2 fills Alpha.
    const rows = applyLateEntryPlacement(baseline(), levels, new Set(['a1', 'b1']))
    expect(rows.find(r => r.rosterId === 'a3')).toMatchObject({ projectedLevelId: 'b', reason: 'relegation' })
    expect(rows.find(r => r.rosterId === 'b2')).toMatchObject({ projectedLevelId: 'a', lateEntry: 'backfill' })
    expect(at(rows, 'g')).toEqual(expect.arrayContaining(['a1', 'b1']))
    expect(counts(rows)).toEqual(counts(baseline()))
    // With Beta's other stayers late as well, only the relegated a3 is left, and it may not be used.
    expect(() => applyLateEntryPlacement(baseline(), levels, new Set(['a1', 'b1', 'b2']))).toThrow('RENEWAL_LATE_ENTRY_BACKFILL_UNAVAILABLE')
  })

  it('refuses when nobody in the level below can move up', () => {
    const two = [{ id: 'g', name: 'Gamma', rankOrder: 1 }, { id: 'a', name: 'Alpha', rankOrder: 2 }]
    const rows: MovementStanding[] = [
      { rosterId: 'g0', leagueId: 'gL', levelId: 'g', wins: 9, losses: 1, ties: 0, totalPoints: 900 },
      { rosterId: 'a0', leagueId: 'aL', levelId: 'a', wins: 9, losses: 1, ties: 0, totalPoints: 900 },
      { rosterId: 'a1', leagueId: 'aL', levelId: 'a', wins: 1, losses: 9, ties: 0, totalPoints: 500 },
    ]
    expect(() => applyLateEntryPlacement(planUniverseMovement(rows, two, policy), two, new Set(['a0'])))
      .toThrow('RENEWAL_LATE_ENTRY_BACKFILL_UNAVAILABLE')
  })

  it('treats the lowest level as Gamma, and names the movement-record reason', () => {
    expect(entryLevelOf([{ id: 'top', name: 'Alpha', rankOrder: 5 }, { id: 'low', name: 'Beta', rankOrder: 2 }])?.id).toBe('low')
    expect(movementRecordReason({ lateEntry: 'entry_level' }, 'record_performance')).toBe('late_entry_gamma')
    expect(movementRecordReason({ lateEntry: 'backfill' }, 'record_performance')).toBe('late_entry_backfill')
    expect(movementRecordReason({}, 'record_performance')).toBe('record_performance')
  })
})

describe('planUniverseRenewal with late owners', () => {
  const pools = levels.map((l, i) => ({ leagueId: l.id + 'L', levelId: l.id, name: l.name, seats: 4, orderInLevel: i }))
  const managers = standings.map(s => ({ ...s, userId: 'u-' + s.rosterId, displayName: s.rosterId, teamName: s.rosterId, avatarUrl: null }))

  it('places the late owner in a Gamma league and still fills every league exactly', () => {
    const plan = planUniverseRenewal(managers, levels, policy, pools, 'u:2027', new Set(['u-a1']))
    expect(plan.assignments.find(a => a.userId === 'u-a1')).toMatchObject({ destinationLeagueId: 'gL', destinationLevelId: 'g' })
    for (const p of pools) expect(plan.assignments.filter(a => a.destinationLeagueId === p.leagueId)).toHaveLength(4)
  })

  it('[control] without late owners the Alpha owner stays in Alpha', () => {
    expect(planUniverseRenewal(managers, levels, policy, pools, 'u:2027').assignments.find(a => a.userId === 'u-a1'))
      .toMatchObject({ destinationLevelId: 'a' })
  })
})

describe('loadLateEntryUserIds', () => {
  it('returns current owners whose replacement started after Week 9', async () => {
    const findMany = vi.fn(async () => [
      { payload: { newUserId: 'late', mustStartGamma: true } },
      { payload: { newUserId: 'early', mustStartGamma: false } },
      { payload: { newUserId: 'gone', mustStartGamma: true } },
      { payload: null },
    ])
    const late = await loadLateEntryUserIds({ zombieOperationsRecord: { findMany } } as never, ['L1', 'L2'], 2026, ['late', 'early'])
    expect([...late]).toEqual(['late'])
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { scope: { in: ['l:L1', 'l:L2'] }, season: 2026, kind: 'replacement' } }))
  })
})

describe('placement editor', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })
  it('marks a late owner, defaults them into Gamma and offers only Gamma leagues', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({
      completed: false, savedProposal: null, recordedMovementCount: 0, entryLevelId: 'g',
      levels: [{ id: 'g', name: 'Gamma', maxLeagues: 3 }, { id: 'a', name: 'Alpha', maxLeagues: 1 }],
      pools: [{ leagueId: 'alpha', levelId: 'a', name: 'Alpha League', seats: 8 }, { leagueId: 'gamma', levelId: 'g', name: 'Gamma League', seats: 8 }],
      managers: [
        { userId: 'late', displayName: 'Late Owner', leagueId: 'alpha', levelId: 'a', mustStartGamma: true },
        { userId: 'vet', displayName: 'Veteran', leagueId: 'alpha', levelId: 'a' },
      ],
    }) })))
    render(<ZombieUniverseAllocationEditor universeId="U" season={2026} onInvalidate={() => {}} onPreview={() => {}} />)
    const late = await screen.findByLabelText('Destination for Late Owner')
    expect(late).toHaveValue('gamma')
    expect(within(late).queryByRole('option', { name: /Alpha League/ })).toBeNull()
    expect(screen.getByText('Took over after Week 9, so starts next season in Gamma')).toBeInTheDocument()
    const vet = screen.getByLabelText('Destination for Veteran')
    expect(vet).toHaveValue('alpha')
    expect(within(vet).getByRole('option', { name: /Alpha League/ })).toBeInTheDocument()
    fireEvent.change(vet, { target: { value: 'gamma' } })
    expect(vet).toHaveValue('gamma')
  })
})
