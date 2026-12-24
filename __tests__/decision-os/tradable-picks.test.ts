/**
 * Which picks a suggestion may use. For Sleeper, MFL and native leagues the saved table holds only picks that have
 * CHANGED HANDS, so these run the real inventory code over it: a team's own untraded pick must be in the list.
 */
import { beforeEach, expect, it, vi } from 'vitest'

const { db } = vi.hoisted(() => ({ db: {
  futureDraftPick: { findMany: vi.fn() }, draftFact: { groupBy: vi.fn() }, league: { findUnique: vi.fn() },
  roster: { findMany: vi.fn() }, redraftSeason: { findFirst: vi.fn() }, draftSession: { findFirst: vi.fn() }, dynastyLeagueConfig: { findUnique: vi.fn() },
} }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))

import { loadTradablePicks } from '@/lib/decision-os/trade/tradablePicks'

const team = (n: number) => ({ id: `t${n}`, externalId: String(n), legacyRosterId: `R${n}`, platformUserId: `u${n}`, claimedByUserId: null, teamName: `Team ${n}`,
  wins: 0, losses: 0, ties: 0, currentRank: n, pointsFor: 0, divisionId: null })
const roster = (n: number) => ({ id: `R${n}`, platformUserId: `u${n}`, redraftRosterId: null, playerData: { players: ['p'], source_team_id: String(n) } })
const league = { id: 'L', season: 2026, status: 'in_season', settings: { status: 'in_season' }, platform: 'sleeper', leagueType: 'dynasty', isDynasty: true, draftPickTrading: true }
const args = { league, rosters: [roster(1), roster(2)], teams: [team(1), team(2)] }
const moved = (round: number, originalRosterId: string, currentOwnerId: string, pickSeason = 2027) => ({ pickSeason, round, originalRosterId, currentOwnerId })
const names = (picks: Awaited<ReturnType<typeof loadTradablePicks>>, rosterId: string) => picks.filter((pick) => pick.rosterId === rosterId && pick.season === 2027).map((pick) => `${pick.round}${pick.fromTeam ? ` from ${pick.fromTeam}` : ''}`)

beforeEach(() => {
  vi.clearAllMocks()
  db.futureDraftPick.findMany.mockResolvedValue([])
  // Two teams, two rookie rounds, every season.
  db.draftFact.groupBy.mockResolvedValue([2024, 2025, 2026].map((season) => ({ season, _max: { round: 2 }, _count: { _all: 4 } })))
  db.redraftSeason.findFirst.mockResolvedValue({ season: 2026, status: 'active' })
  db.draftSession.findFirst.mockResolvedValue(null)
  db.dynastyLeagueConfig.findUnique.mockResolvedValue({ rookieDraftRounds: 2, futurePicksYearsOut: 2 })
  db.roster.findMany.mockResolvedValue([{ id: 'R1' }, { id: 'R2' }])
})

it('lists a team’s own picks in a league where no pick has ever been traded', async () => {
  const picks = await loadTradablePicks(args)
  expect(names(picks, 'R1')).toEqual(['1', '2'])
  expect(names(picks, 'R2')).toEqual(['1', '2'])
  // This season's draft is over: none of its picks is offered.
  expect(Math.min(...picks.map((pick) => pick.season))).toBe(2027)
})

it('moves a traded pick to the team that holds it now, and names where it came from', async () => {
  db.futureDraftPick.findMany.mockResolvedValue([moved(1, '2', '1')])
  const picks = await loadTradablePicks(args)
  expect(names(picks, 'R1')).toEqual(['1', '1 from Team 2', '2'])
  expect(names(picks, 'R2')).toEqual(['2'])
  expect(picks.find((pick) => pick.fromTeam)).toMatchObject({ id: 'fdp:2027:1:2', originalRosterId: '2', native: false })
})

it('lists only the saved rows when the league’s round count is unknown, rather than inventing picks', async () => {
  db.draftFact.groupBy.mockResolvedValue([])
  db.futureDraftPick.findMany.mockResolvedValue([moved(1, '2', '1')])
  expect((await loadTradablePicks(args)).map((pick) => pick.id)).toEqual(['fdp:2027:1:2'])
})

it('reads a native dynasty league by its own rosters, in the ids an offer sends', async () => {
  const native = { ...league, platform: 'manual' }
  db.league.findUnique.mockResolvedValue({ platform: 'manual', leagueType: 'dynasty', isDynasty: true, season: 2026 })
  db.futureDraftPick.findMany.mockImplementation(async ({ where }: { where: { status: string } }) => where.status === 'active' ? [moved(1, 'R2', 'R1')] : [])
  const picks = await loadTradablePicks({ ...args, league: native })
  expect(names(picks, 'R1')).toEqual(['1', '1 from Team 2', '2'])
  expect(picks[0]).toMatchObject({ id: 'fdp:2027:1:R1', native: true })
  expect(await loadTradablePicks({ ...args, league: { ...native, draftPickTrading: false } })).toEqual([])
})

it('never offers a later season’s pick in a league that keeps none, and offers nothing it cannot read', async () => {
  db.futureDraftPick.findMany.mockResolvedValue([moved(1, '2', '1')])
  expect(await loadTradablePicks({ ...args, league: { ...league, leagueType: 'redraft', isDynasty: false } })).toEqual([])
  expect(await loadTradablePicks({ ...args, league: { ...league, platform: 'espn' } })).toEqual([])
  db.futureDraftPick.findMany.mockRejectedValue(new Error('down'))
  expect(await loadTradablePicks(args)).toEqual([])
})
