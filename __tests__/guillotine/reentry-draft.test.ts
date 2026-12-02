/**
 * The re-entry draft (lib/guillotine/reentryDraft.ts timing + record, lib/dispersal-draft/reentryAutoPick.ts the
 * clock's pick): Redemption's comeback runs ONCE, after the chop before the redemption week and before that week is
 * chopped, and the clock fills the roster by need rather than stacking one position.
 */
import { describe, expect, it } from 'vitest'
import { filterReentryPool, readReentryRun, redemptionLocked, reentryDraftDecision, reentryFaab, REENTRY_RUN_KEY } from '@/lib/guillotine/reentryDraft'
import { DEFAULT_REDEMPTION, type GuillotineRedemption } from '@/lib/guillotine/redemption'
import { orderByRosterNeed } from '@/lib/dispersal-draft/reentryAutoPick'
import { isFreeAgentDraftScenario, type DispersalAsset } from '@/lib/dispersal-draft/types'

const ON: GuillotineRedemption = { enabled: true, week: 8, lookbackWeeks: 2, returningTeams: 1, pickSeconds: 120 }
const run = (week: number, status: 'opened' | 'nobody' | 'missed' = 'opened') => ({ week, status, draftId: 'd1', rosterIds: ['a'], at: '2026-12-02T00:00:00.000Z' })

describe('when the comeback runs', () => {
  const decide = (currentScoringPeriod: number, over: Partial<Parameters<typeof reentryDraftDecision>[0]> = {}) =>
    reentryDraftDecision({ redemption: ON, run: null, currentScoringPeriod, seasonComplete: false, ...over })

  it('🛑 after the chop before the redemption week (week 7 for week 8), never earlier', () => {
    expect(decide(5)).toBe('wait')
    expect(decide(6)).toBe('wait')
    expect(decide(7)).toBe('open')
  })
  it('too late once the redemption week itself has been chopped', () => {
    expect(decide(8)).toBe('missed')
    expect(decide(11)).toBe('missed')
  })
  it('once: a run recorded for this week is done, whatever it found; a run for another week is not this one', () => {
    expect(decide(7, { run: run(8) })).toBe('done')
    expect(decide(9, { run: run(8, 'nobody') })).toBe('done')
    expect(decide(7, { run: run(5) })).toBe('open')
  })
  it('off, or the season finished: nothing to do', () => {
    expect(decide(7, { redemption: DEFAULT_REDEMPTION })).toBe('off')
    expect(decide(7, { seasonComplete: true })).toBe('off')
  })
})

describe('the record', () => {
  it('reads back what was stored, and nothing malformed', () => {
    expect(readReentryRun({ [REENTRY_RUN_KEY]: run(8) })).toEqual(run(8))
    expect(readReentryRun({ [REENTRY_RUN_KEY]: { week: 8, status: 'weird' } })).toBeNull()
    expect(readReentryRun({ [REENTRY_RUN_KEY]: { status: 'opened' } })).toBeNull()
    expect(readReentryRun(null)).toBeNull()
  })
  it('the rule is fixed once its week has run', () => {
    expect(redemptionLocked({ [REENTRY_RUN_KEY]: run(8) }, ON)).toBe(true)
    expect(redemptionLocked({ [REENTRY_RUN_KEY]: run(6) }, ON)).toBe(false)
    expect(redemptionLocked({}, ON)).toBe(false)
  })
})

describe('the pool and the FAAB', () => {
  it('free agents only: excluded players and repeats are dropped, the board order is kept', () => {
    const board = [{ playerId: '1' }, { playerId: '2' }, { playerId: '1' }, { playerId: '3' }, { playerId: '' }, { playerId: '4' }]
    expect(filterReentryPool(board, new Set(['2', '4'])).map((e) => e.playerId)).toEqual(['1', '3'])
  })
  it('the survivors’ lowest balance, so a comeback buys no edge', () => {
    expect(reentryFaab([80, 12, 45])).toBe(12)
    expect(reentryFaab([null, undefined, 30, -5])).toBe(30)
    expect(reentryFaab([])).toBe(0)
  })
})

describe('the clock’s pick', () => {
  const p = (id: string, pos: string): DispersalAsset => ({ id, assetType: 'player', sourceRosterId: '', freeAgent: true, playerId: id, playerName: id, playerPosition: pos, isAvailable: true })

  it('🛑 an empty roster takes the best player; a filled position gives way to a need', () => {
    const board = [p('c1', 'C'), p('c2', 'C'), p('pg1', 'PG'), p('sf1', 'SF')]
    expect(orderByRosterNeed(board, [], 'NBA')[0]!.id).toBe('c1')
    // Two centres already: the best player at a needed position goes first.
    const next = orderByRosterNeed(board, ['C', 'C', 'C'], 'NBA')
    expect(next[0]!.playerPosition).not.toBe('C')
    expect(next.map((a) => a.id).sort()).toEqual(['c1', 'c2', 'pg1', 'sf1'])
  })
  it('only the top of the board is weighed: need never reaches past the window', () => {
    const board = [p('qb1', 'QB'), p('qb2', 'QB'), p('k1', 'K')]
    expect(orderByRosterNeed(board, ['QB', 'QB', 'QB'], 'NFL', 2).map((a) => a.id)).toEqual(['qb1', 'qb2', 'k1'])
  })
  it('a re-entry draft is a free-agent draft, like a supplemental one', () => {
    expect(isFreeAgentDraftScenario('reentry')).toBe(true)
    expect(isFreeAgentDraftScenario('supplemental')).toBe(true)
    expect(isFreeAgentDraftScenario('orphan_teams')).toBe(false)
  })
})
