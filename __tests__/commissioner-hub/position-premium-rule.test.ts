import { describe, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import { applyReplayedRule } from '@/lib/core-app/commissioner/scoringReplayService'
import { positionPremiumChoices, replayPositionPremiums } from '@/lib/core-app/commissioner/positionPremiumReplay'
import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { nativeSeatMap } from '@/lib/redraft/nativePlayerWeeklyScores'
import { scoringRulesFingerprint } from '@/lib/bestball/resultRuleStamp'

vi.mock('server-only', () => ({}))

const league = { id: 'league', platform: 'manual', sport: 'NBA', leagueType: 'redraft', settings: {} }
const preset = positionPremiumChoices(league.sport, league.settings)[0]

describe('Commissioner position premium rule', () => {
  it('applies the suggested scoring in the target season and preserves historical scores', () => {
    const basis = scoringRulesFingerprint(league)!
    const rule = { kind: 'position' as const, key: preset.key, label: preset.label, before: preset.before, after: preset.after, basis }
    const next = applyReplayedRule(league, rule, 2027)
    expect(next?.positionPremium).toEqual(preset.premium)
    expect(scoringRulesFingerprint({ ...league, settings: next })).not.toBe(basis)
    const original = buildLeagueStatScorer({ ...league, season: 2026 })!
    const past = buildLeagueStatScorer({ ...league, settings: next, season: 2026 })!
    const future = buildLeagueStatScorer({ ...league, settings: next, season: 2027 })!
    expect(past({ reb: 10 }, 'C')).toBe(original({ reb: 10 }, 'C'))
    expect(future({ reb: 10 }, 'C')).toBeCloseTo(original({ reb: 10 }, 'C') * 1.5)
    expect(future({ reb: 10 }, 'PG')).toBe(original({ reb: 10 }, 'PG'))
    expect(applyReplayedRule({ ...league, settings: next }, rule, 2028)).toBeNull()
  })

  it('simulates with the same scorer and rejects weeks that do not reconcile to the sealed results', async () => {
    const weeks = [1, 2, 3]
    const teams = ['one', 'two', 'three', 'four']
    const seats = new Map([...nativeSeatMap(teams)].map(([seat, id]) => [id, seat]))
    const score = buildLeagueStatScorer(league)!
    const lines = [[10, 'C'], [13, 'PG'], [10, 'SG'], [8, 'PF']] as const
    const players = weeks.flatMap((week) => lines.map(([reb, position], index) => ({
      week, playerId: teams[index], rosterId: seats.get(teams[index]), position, stats: { reb }, points: score({ reb }, position),
    })))
    const lineupSnapshots = { redraftScoring: { home: { starterCount: 1 }, away: { starterCount: 1 } } }
    const games = weeks.flatMap((week) => [0, 2].map((index) => ({
      week, homeRosterId: teams[index], awayRosterId: teams[index + 1],
      homeScore: score({ reb: lines[index][0] }, lines[index][1]),
      awayScore: score({ reb: lines[index + 1][0] }, lines[index + 1][1]), lineupSnapshots,
    })))
    const db = {
      leaguePlayerWeeklyScore: { findMany: async () => players },
      playerWeekPosition: { findMany: async () => players },
      playerWeeklyScore: { findMany: async () => players },
    } as unknown as Prisma.TransactionClient
    const [verified] = await replayPositionPremiums(db, league, { season: 2026 }, games, [preset.premium])
    expect(verified?.changedResults).toBe(3)
    players[0].points += 2
    const [partial] = await replayPositionPremiums(db, league, { season: 2026 }, games, [preset.premium])
    expect(partial).toBeNull()
  })
})
