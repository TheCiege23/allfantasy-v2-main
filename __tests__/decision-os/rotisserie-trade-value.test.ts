import { describe, expect, it, vi } from 'vitest'
import { loadRotoTradeValue } from '@/lib/decision-os/trade/loadRotoTradeValue'
import type { CategoryDefinition } from '@/lib/category-scoring'
import { valueRotoTrade } from '@/lib/decision-os/trade/rotisserieTradeValue'
import { tradeAdviceFor, tradeAdviceSchema, type TradeAdviceTeam } from '@/lib/decision-os/trade/tradeAdvice'

const records = vi.hoisted(() => ({ season: vi.fn(), schedule: vi.fn(), project: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { redraftSeason: { findUnique: records.season }, redraftMatchup: { findMany: records.schedule } } }))
vi.mock('@/lib/decision-os/trade/dailyTradeSchedule', () => ({ readDailyTradeProjections: records.project }))

const hr: CategoryDefinition = { id: 'hr', label: 'HR', direction: 'higher', computation: { kind: 'sum', statKey: 'hr' } }
const era: CategoryDefinition = { id: 'era', label: 'ERA', direction: 'lower',
  computation: { kind: 'ratio', numeratorStatKey: 'er', denominatorStatKey: 'outs', multiplier: 27 } }

describe('rotisserie trade value', () => {
  it('only values counting gains that change a category rank, including averaged points for ties', () => {
    const result = valueRotoTrade([
      { id: 'a', actual: { hr: 20 }, before: { hr: 2 }, after: { hr: 4 } },
      { id: 'b', actual: { hr: 23 }, before: { hr: 1 }, after: { hr: 1 } },
      { id: 'c', actual: { hr: 50 }, before: { hr: 0 }, after: { hr: 10 } },
    ], [hr])
    expect(result?.get('a')).toMatchObject({ beforePoints: 1, afterPoints: 1.5, delta: 0.5, beforeRank: 3, afterRank: 2,
      categories: [{ label: 'HR', before: 1, after: 1.5 }] })
    expect(result?.get('c')?.delta).toBe(0)
  })

  it('adds raw components to settled totals before ranking lower-is-better ratios', () => {
    const result = valueRotoTrade([
      { id: 'a', actual: { er: 30, outs: 150 }, before: { er: 0, outs: 3 }, after: { er: 2, outs: 30 } },
      { id: 'b', actual: { er: 18, outs: 100 }, before: {}, after: {} },
    ], [era])
    expect(result?.get('a')).toMatchObject({ beforeRank: 2, afterRank: 1, delta: 1 })
    expect(result?.get('b')?.delta).toBe(-1)
  })

  it('uses the saved game cap and carries it forward across projected periods', async () => {
    const league = { id: 'league', sport: 'NBA', season: 2026, platform: 'manual', platformLeagueId: 'manual-league', leagueSize: 2,
      settings: { scoring_mode: 'roto', category_preset_id: 'nba_9cat', category_record_mode: 'roto',
        starter_slots: { PG: 1 }, games_limits: { gamesPlayedCaps: { PG: 2 } } } }
    const matchup = { homeRosterId: 'a', awayRosterId: 'b' }
    const snapshot = (pts: number, used: number) => ({ statTotals: { pts }, gamesLimits: { caps: [{ slot: 'PG', used, cap: 2 }] } })
    records.season.mockResolvedValue({ id: 'season', totalWeeks: 3, currentWeek: 2, status: 'active' })
    records.schedule.mockResolvedValue([
      { ...matchup, week: 1, status: 'final', lineupSnapshots: { categoryRecordMode: 'roto',
        redraftScoring: { home: snapshot(5, 1), away: snapshot(18, 2) } } },
      { ...matchup, week: 2, status: 'scheduled' }, { ...matchup, week: 3, status: 'scheduled' },
    ])
    const score = (pts: number, day: string) => ({ totals: { pts }, ledger: [{ day, playerId: 'player',
      slot: 'PG', positions: ['PG'], gamesPlayed: 1, stats: { pts } }] })
    const project = (week: number, day: string, before: number, after: number) => ({ week, deferOffer: false, scored: [
      { id: 'a', before: score(before, day), after: score(after, day) },
      { id: 'b', before: score(200, day), after: score(200, day) },
    ] })
    records.project.mockResolvedValue({ periods: [project(2, '2026-10-27', 5, 20), project(3, '2026-11-03', 100, 1)] })
    const args = { league, sides: ['a', 'b'].map((redraftRosterId) => ({ before: [], after: [], redraftRosterId })),
      slots: ['PG'], eligibility: { PG: ['PG'] } }
    const result = await loadRotoTradeValue(args)
    expect(result).toMatchObject({ throughWeek: 3, tradeWeek: 2 })
    expect(result.impact?.get('a')?.categories).toContainEqual({ label: 'PTS', before: 1, after: 2 })
  })

  it('uses roto points for redraft recommendations even if a generic category price points the other way', () => {
    const generic = { graded: true, percentDiff: 30 } as Parameters<typeof tradeAdviceFor>[0]['grade']
    const team: TradeAdviceTeam = { name: 'Team', lineup: { before: 10, after: 20, delta: 10,
      unit: 'category index units per game', period: 'per game', starts: [], leaves: [] },
    season: null, futureAssets: 0, rosterGap: null,
    roto: { beforeRank: 1, afterRank: 2, beforePoints: 2, afterPoints: 1, delta: -1, tradeWeek: 18, throughWeek: 25, categories: [] } }
    const arguments_ = { grade: generic, partner: null, canBuild: false, rotisserie: true, rotoPlayersOnly: true }
    const result = tradeAdviceFor({ ...arguments_, you: team })
    expect(result.action).toBe('counter')
    expect(result.leagueValuePct).toBeNull()
    expect(result.reasons).toContain('The offer costs 1 projected roto standings point through Week 25.')
    expect(tradeAdviceSchema.parse(result).you?.roto?.delta).toBe(-1)
    expect(tradeAdviceFor({ ...arguments_, you: { ...team, roto: { ...team.roto!, delta: 1 } } }).action).toBe('accept')
    expect(tradeAdviceFor({ ...arguments_, you: { ...team, roto: undefined } }).action).toBe('review')
  })
})
