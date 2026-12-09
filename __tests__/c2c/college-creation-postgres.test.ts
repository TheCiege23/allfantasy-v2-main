// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

const { nbaScore } = vi.hoisted(() => ({ nbaScore: vi.fn() }))
const hour = 3_600_000
const first = Date.UTC(2026, 8, 5, 16)

vi.mock('@/lib/c2c/campusScoring', () => ({
  campusPointsForCfbWeek: async () => ({ cfbWeeks: [1], home: { points: 105, players: [] }, away: { points: 90, players: [] } }),
}))
vi.mock('@/lib/c2c/nbaCampusMatchupScoring', () => ({ nbaCampusPointsForMatchup: nbaScore }))
vi.mock('@/lib/c2c/campusSeason/basketballCollegeCalendar', () => ({
  loadBasketballCollegeCalendar: async () => new Map([1, 2].map((week) => [
    week,
    { week, firstStart: first + (week - 1) * 168 * hour, lastStart: first + ((week - 1) * 168 + 1) * hour, proWeek: week + 2, gamesFinal: true },
  ])),
}))
vi.mock('@/lib/league/divisions/loadLeagueDivisions', () => ({ loadSeasonRosterDivisions: async () => null }))

import { prisma } from '@/lib/prisma'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { createCanonicalLeagueInTransaction } from '@/lib/league-creation/canonical/createCanonicalLeagueInTransaction'
import { openStartupCollegeDraftInTransaction } from '@/lib/draft-defaults/startupCollegeDraft'
import { runCampusSeasonTick } from '@/lib/c2c/campusSeason/runCampusSeason'

const local = process.env.AF_COLLEGE_CREATION_POSTGRES === '1' ? describe : describe.skip

local('C2C and Devy creation through the independent College champion on local PostgreSQL', () => {
  it.each([
    { concept: 'c2c' as const, sport: 'NBA' as const, scoringPreset: 'nba_points', teams: 140 },
    { concept: 'devy' as const, sport: 'NFL' as const, scoringPreset: 'fb_half_ppr', teams: 8 },
  ])('creates $concept $sport with $teams teams, advances the second draft, and seals the College competition separately', async ({ concept, sport, scoringPreset, teams }) => {
    const target = new URL(process.env.DATABASE_URL!)
    expect(target.hostname).toBe('127.0.0.1')
    expect(target.port).toBe('55438')
    const owner = 'college-flow-' + randomUUID()
    let leagueId: string | null = null
    try {
      await prisma.appUser.create({ data: { id: owner, username: owner, email: owner + '@example.invalid' } })
      const body = {
        concept, sport, draftType: 'snake' as const, teamCount: teams, scoringPreset,
        leagueName: owner, language: 'en' as const, tradeReviewMode: 'commissioner' as const,
        conceptSetup: { standingsModel: 'separate', collegeRegularSeasonWeeks: 1, collegePlayoffTeams: 2 },
      }
      const validated = validateCreatePayload(body, { importedTeamCount: teams })
      if (!validated.ok) throw Error(JSON.stringify(validated.errors))
      const engine = runPresetEngine({ ...validated.data, commissionerId: owner })
      const created = await prisma.$transaction((tx) =>
        createCanonicalLeagueInTransaction(tx, owner, validated.data, engine, undefined, { tenantId: 'allfantasy', season: 2026 }),
        { timeout: 45_000 },
      )
      leagueId = created.leagueId
      const session = await prisma.draftSession.findFirstOrThrow({ where: { leagueId } })
      expect(session.draftModeLabel).toBe('startup_pro')
      const collegeDraftId = await prisma.$transaction(async (tx) => {
        const completed = await tx.draftSession.update({ where: { id: session.id }, data: { status: 'completed' } })
        return openStartupCollegeDraftInTransaction(tx, completed.leagueId, completed)
      })
      expect(collegeDraftId).toBeTruthy()
      expect(await prisma.draftSession.findUnique({ where: { id: collegeDraftId! } })).toMatchObject({ draftModeLabel: 'college', status: 'pre_draft' })

      const season = await prisma.redraftSeason.create({ data: { leagueId, sport, season: 2026, status: 'active', totalWeeks: 14, playoffStartWeek: 15 } })
      const home = await prisma.redraftRoster.create({ data: { leagueId, seasonId: season.id, ownerId: owner, ownerName: 'Home' } })
      await prisma.redraftRoster.createMany({ data: Array.from({ length: teams - 1 }, (_, i) => ({
        leagueId: created.leagueId, seasonId: season.id, ownerId: `${owner}-${i}`, ownerName: `Team ${i + 2}`,
      })) })
      if (sport === 'NFL') {
        for (let week = 1; week <= 2; week++) {
          await prisma.sportsGame.create({ data: { sport: 'NCAAF', source: 'cfbd', externalId: owner + '-' + week, season: 2026, seasonType: 'regular', week,
            homeTeam: 'Home', awayTeam: 'Away', status: 'final', startTime: new Date(first + (week - 1) * 168 * hour), expiresAt: new Date('2028-01-01') } })
        }
      }
      nbaScore.mockResolvedValue({ home: { points: 105, missingPlayerIds: [], allFinal: true }, away: { points: 90, missingPlayerIds: [], allFinal: true } })
      const tick = (at: number) => runCampusSeasonTick(created.leagueId, { now: new Date(at) })
      expect(await tick(first - hour)).toMatchObject({ status: 'ok', created: true })
      expect(await tick(first + 72 * hour)).toMatchObject({ weeksSealed: [1], playoffRoundCreated: 1 })
      await tick(first + (168 + 72) * hour)
      const campus = await prisma.c2CCampusSeason.findUniqueOrThrow({ where: { leagueId_season: { leagueId, season: 2026 } } })
      expect(campus).toMatchObject({ status: 'complete', championRosterId: expect.any(String) })
      expect(await prisma.c2CCampusStanding.count({ where: { campusSeasonId: campus.id } })).toBe(teams)
      expect(await prisma.c2CCampusMatchup.count({ where: { campusSeasonId: campus.id, kind: 'regular', status: 'final' } })).toBe(teams / 2)
      expect(await prisma.c2CCampusMatchup.count({ where: { campusSeasonId: campus.id, kind: 'playoff' } })).toBe(1)
      expect(await prisma.redraftSeason.findUnique({ where: { id: season.id } })).toMatchObject({ status: 'active' })
      expect(await prisma.redraftRoster.findUnique({ where: { id: home.id } })).toMatchObject({ wins: 0 })
    } finally {
      await prisma.sportsGame.deleteMany({ where: { externalId: { in: [owner + '-1', owner + '-2'] } } })
      if (leagueId) await prisma.league.deleteMany({ where: { id: leagueId } })
      await prisma.appUser.deleteMany({ where: { id: owner } })
    }
  }, 120_000)
})
