import 'server-only'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { readFutureWeekProjections } from '@/lib/projections/futureWeekProjections'
import { nflFeeds } from '../data/feeds'
import { studyPlayerWeek } from './playerStudy'

const normalized = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

// Trusted internal validation only. Never accept a client-supplied player pool,
// substitute another week, call a provider, or change the member forecast.
export async function readPlayerStudy(leagueId: string) {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { platform: true, season: true, sport: true, leagueType: true, leagueVariant: true, settings: true },
  })
  if (!league || league.sport !== 'NFL' || !isNativePlatform(league.platform) ||
    league.leagueType !== 'redraft' || !['', 'standard', 'redraft'].includes(league.leagueVariant ?? '')) return null
  const { season, settings } = league
  const s = await prisma.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId, season } },
    select: { id: true, sport: true, currentWeek: true, status: true, totalWeeks: true, rosters: { select: { id: true } } },
  })
  if (!s || s.sport !== 'NFL' || s.status !== 'active' || s.currentWeek < 1 ||
    s.currentWeek >= Math.min(s.totalWeeks, 18) || s.rosters.length > 20) return null
  const week = s.currentWeek + 1
  const rosterIds = s.rosters.map(r => r.id)
  const members = await prisma.redraftRosterPlayer.findMany({
    where: { rosterId: { in: rosterIds }, sport: 'NFL', droppedAt: null },
    select: { playerId: true, playerName: true, team: true, position: true, slotType: true,
      injuryStatus: true, byeWeek: true, rosterId: true },
  })
  if (!members.length || members.length > 600) return null
  const playerIds = members.map(p => p.playerId)
  const asOf = new Date()
  const [identity, board, lines] = await Promise.all([
    prisma.playerIdentityMap.findMany({
      where: { sleeperId: { in: playerIds }, sport: 'NFL' },
      select: { sleeperId: true, canonicalName: true, position: true, currentTeam: true },
    }),
    readFutureWeekProjections({ playerIds, sport: 'NFL', season: String(season),
      afterWeek: s.currentWeek, throughWeek: week }),
    nflFeeds().lines({ sport: 'NFL', season, week, asOf }, playerIds),
  ])
  if (!board.available || board.season !== String(season)) return null
  const status = board.weeks.get(week)
  if (status?.state !== 'published' || status.stale || status.lastCheckFailed ||
    !(Date.parse(status.confirmedAt) <= asOf.getTime())) return null
  const linked = new Map(identity.map(p => [p.sleeperId, p]))
  const result = studyPlayerWeek({
    season, week, settings, rosterIds,
    players: members.map(p => {
      const id = p.playerId
      const person = linked.get(id)
      const line = board.lines.get(id)?.get(week)
      const projection = line?.playerId === id && line.week === week && line.asOf === status.confirmedAt &&
        Date.parse(line.lineFetchedAt) <= asOf.getTime() ? line.componentStats : null
      return {
        id, rosterId: p.rosterId, position: p.position,
        verified: !!person && !!p.team && person.currentTeam === p.team && person.position === p.position &&
          !!normalized(p.playerName) && normalized(person.canonicalName) === normalized(p.playerName),
        unavailable: p.byeWeek === week || ['IR', 'TAXI', 'DEVY', 'RESERVE'].includes(p.slotType.toUpperCase()) ||
          ['IR', 'OUT', 'SUSPENDED', 'PUP'].includes(p.injuryStatus?.toUpperCase() ?? ''),
        projection,
        finals: lines.filter(l => l.playerId === id && l.updatedAt <= asOf && l.fetchedAt <= asOf),
      }
    }),
  })
  return result && { season, week, ...result }
}
