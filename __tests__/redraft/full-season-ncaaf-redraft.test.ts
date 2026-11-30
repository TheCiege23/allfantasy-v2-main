/**
 * College football redraft, the whole season, at 4, 8, 10 and 12 teams and odd 9 (league median on).
 *
 * The league is the one creation builds: the football concept (no team defense, 8 bench), a 13-week
 * season whose bracket ENDS on week 13, the last full college slate (`ncaafPlayoffWindow.ts`, owner's
 * ruling 2026-09-28) — 4 teams in weeks 12-13 under ten teams, 6 with two byes in weeks 11-13 from ten.
 * Stat lines are generated as the CFBD ingest stores them (`category.STAT`) and reach the scorer through
 * the sync's own normalizer (`aggregateNcaafWeek`), so the CFBD → scoring-key mapping is under test too.
 *
 * Draft → every regular-season week (waivers, scoring, standings) → playoffs → champion → renewal,
 * through the DB-backed engines on the in-memory Prisma. Invariants: `__tests__/helpers/redraftFullSeasonInvariants.ts`.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', async () => {
  const { inMemoryPrisma } = await import('../helpers/inMemoryPrisma')
  return { prisma: inMemoryPrisma.client, default: inMemoryPrisma.client }
})
vi.mock('@/lib/events', () => ({
  // `emitInTx` is the trade settlement's outbox write (lib/redraft/tradeExecutionSnapshot.ts).
  getPlatformEvents: () => ({
    emit: async () => undefined,
    emitInTx: async (_tx: unknown, _type: string, args: { idempotencyKey?: string }) => ({ eventId: args.idempotencyKey ?? 'sim-event' }),
  }),
  EVENT: new Proxy({}, { get: (_t, key) => String(key) }),
}))

import { buildRedraftSettingsSnapshot } from '@/lib/league-concepts/redraftDefaults'
import { aggregateNcaafWeek } from '@/lib/scoring-runtime/ncaafStatNormalization'
import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { getDefaultLeagueSettings } from '@/lib/sport-defaults/LeagueDefaultSettingsService'
import { describeFullSeason } from '../helpers/redraftFullSeasonInvariants'

describe('NCAAF redraft creation shape and scoring keys', () => {
  it('the bracket ends on week 13 at every size', () => {
    for (const [teamCount, teams, start] of [[4, 4, 12], [8, 4, 12], [10, 6, 11], [12, 6, 11]] as const) {
      const ps = (buildRedraftSettingsSnapshot({ sport: 'NCAAF', teamCount } as never) as { playoffSettings: Record<string, number> }).playoffSettings
      expect(ps, `${teamCount} teams`).toMatchObject({ playoffTeams: teams, playoffStartWeek: start, championshipWeek: 13 })
    }
  })
  it('a CFBD box line scores under the default league scoring — kicker field goals included', () => {
    const settings = { ...(getDefaultLeagueSettings('NCAAF' as never) as object), ...(buildRedraftSettingsSnapshot({ sport: 'NCAAF', teamCount: 10 } as never) as object) }
    const score = buildLeagueStatScorer({ sport: 'NCAAF', settings } as never)!
    const k = aggregateNcaafWeek([{ 'kicking.FGM': 2, 'kicking.FGA': 2, 'kicking.XPM': 3, 'kicking.XPA': 3 }]).stats
    expect(score(k, 'K')).toBe(9)
    const qb = aggregateNcaafWeek([{ 'passing.YDS': 250, 'passing.TD': 2, 'passing.INT': 1, 'rushing.YDS': 20 }]).stats
    expect(score(qb, 'QB')).toBeGreaterThan(0)
  })
})

describeFullSeason('NCAAF redraft full season — 4 teams', { sport: 'NCAAF', teamCount: 4 })
describeFullSeason('NCAAF redraft full season — 8 teams', { sport: 'NCAAF', teamCount: 8 })
describeFullSeason('NCAAF redraft full season — 10 teams (6-team bracket, two byes)', { sport: 'NCAAF', teamCount: 10 })
describeFullSeason('NCAAF redraft full season — 12 teams', { sport: 'NCAAF', teamCount: 12 })
describeFullSeason('NCAAF redraft full season — 9 teams (odd: bye + league median)', { sport: 'NCAAF', teamCount: 9 })
