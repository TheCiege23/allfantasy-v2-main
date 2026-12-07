import 'server-only'

import { prisma } from '@/lib/prisma'
import { readWeekGames } from '@/lib/redraft/weekGames'
import { providerIdentityColumn } from '@/lib/player-identity/resolveProviderRosterPlayers'
import { normalizeTeamToken } from '@/lib/sport-teams/collegeTeamIdentity'
import { playerIdSpaceFor } from './tradePlayers'
import { fillLineup, type ImpactPlayer, type SlotEligibility } from './rosterImpact'

/** A period delta from the saved college slate. Unresolved college affiliations and byes are withheld. */
export async function loadCollegeFootballTradeWeek(args: {
  league: { sport: string; season: number; platform: string }
  week: number
  groups: { before: ImpactPlayer[]; after: ImpactPlayer[] }[]
  slots: string[]
  eligibility: SlotEligibility
  now?: Date
}) {
  const { league, week, groups, slots, eligibility } = args
  if (league.sport !== 'NCAAF' || !slots.length || groups.length === 0) return null
  const players = groups.flatMap(({ before, after }) => [...before, ...after])
  if (!players.length || players.some((player) => player.projectedPoints == null || !Number.isFinite(player.projectedPoints))) return null
  const space = playerIdSpaceFor(league)
  const column = typeof space === 'object' ? providerIdentityColumn(space.provider) : space === 'rolling_insights' ? 'rollingInsightsId' : null
  if (!column) return null
  const ids = [...new Set(players.map((player) => player.playerId))]
  const now = args.now ?? new Date()
  const [fixtures, teams] = await Promise.all([
    readWeekGames(prisma, { sport: 'NCAAF', season: league.season, week, seasonType: 'regular', now }),
    prisma.playerIdentityMap.findMany({ where: { sport: 'NCAAF', [column]: { in: ids } },
      select: { [column]: true, currentTeam: true } }) as Promise<Array<Record<string, string | null>>>,
  ])
  const scheduled = fixtures.filter((game) => !/postpon|cancel|suspend/i.test(game.status ?? ''))
  if (!scheduled.length || scheduled.some((game) => game.seasonType !== 'regular' || !game.startTime || game.startTime <= now)) return null
  const clubFixture = new Map<string, number>()
  for (const game of scheduled) {
    for (const value of [game.homeTeam, game.awayTeam]) {
      const club = normalizeTeamToken(value)
      if (!club) return null
      clubFixture.set(club, (clubFixture.get(club) ?? 0) + 1)
    }
  }
  const verified = new Map<string, Set<string>>()
  for (const row of teams) {
    const id = row[column]
    const club = normalizeTeamToken(row.currentTeam)
    if (!id || !club) continue
    const existing = verified.get(id) ?? new Set<string>()
    existing.add(club)
    verified.set(id, existing)
  }
  if (ids.some((id) => {
    const clubs = verified.get(id)
    return clubs?.size !== 1 || clubFixture.get([...clubs][0]!) !== 1
  })) return null
  const scores = groups.map(({ before, after }) => [fillLineup(before, slots, eligibility), fillLineup(after, slots, eligibility)])
  if (scores.flat().some((score) => score.unknownSlots.length || score.unfilledSlots.length)) return null
  return scores.map(([before, after]) => ({ before: before!.points, after: after!.points }))
}
