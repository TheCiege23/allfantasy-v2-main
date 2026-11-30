/**
 * College basketball redraft, the whole season, at 4, 8, 10 and 12 teams and odd 9 (league median on).
 *
 * The league is the one creation builds. NCAAB has no redraft concept preset, so it is the sport
 * defaults (18 weeks from the 1 November opener) on DAILY lineups, which NCAAB leagues may use since
 * 2026-11-29 (each Eastern day scored on that day's starters, a bench guard moved into UTIL mid-week) and
 * the fitted bracket (`redraftPlayoffFit.ts`, NCAAB added 2026-11-29): 4 teams in weeks 17-18 under
 * ten teams, 6 with two byes in weeks 16-18 from ten — the final in the season's last week. Before that a
 * 6-team league sent every team and a 4-team final landed in week 17 with week 18 unplayed.
 *
 * Box lines are generated per day in the feed's NBA-shaped field names (fixtures/live.NCAABB.json,
 * GAPS G-03) and reach the scorer through the ingest's own `normalizeNcaabGameStats`.
 * Invariants: `__tests__/helpers/redraftFullSeasonInvariants.ts`.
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

import { redraftPlayoffShapeFor } from '@/lib/league-defaults/redraftPlayoffFit'
import { describeFullSeason } from '../helpers/redraftFullSeasonInvariants'

describe('NCAAB redraft bracket', () => {
  it('is sized to the league and its final lands in week 18', () => {
    for (const [leagueSize, teams, byes, start] of [[4, 4, 0, 17], [6, 4, 0, 17], [8, 4, 0, 17], [10, 6, 2, 16], [12, 6, 2, 16], [20, 6, 2, 16]] as const) {
      expect(redraftPlayoffShapeFor({ sport: 'NCAAB', leagueSize, leagueType: 'redraft' }), `${leagueSize} teams`).toMatchObject({
        playoffTeams: teams, firstRoundByes: byes, playoffStartWeek: start, championshipWeek: 18, seasonWeeks: 18,
      })
    }
  })
})

describeFullSeason('NCAAB redraft full season — 4 teams', { sport: 'NCAAB', teamCount: 4 })
describeFullSeason('NCAAB redraft full season — 8 teams', { sport: 'NCAAB', teamCount: 8 })
describeFullSeason('NCAAB redraft full season — 10 teams (6-team bracket, two byes)', { sport: 'NCAAB', teamCount: 10 })
describeFullSeason('NCAAB redraft full season — 12 teams', { sport: 'NCAAB', teamCount: 12 })
describeFullSeason('NCAAB redraft full season — 9 teams (odd: bye + league median)', { sport: 'NCAAB', teamCount: 9 })
