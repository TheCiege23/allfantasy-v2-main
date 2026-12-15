import 'server-only'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { readFutureWeekProjections } from '@/lib/projections/futureWeekProjections'
import { nflFeeds, storedFeeds } from '../data/feeds'
import { studyPlayerWeek } from './playerStudy'
import { corroboratedStats, missingLineContext, studyKeys, verifyStudyIdentity } from './studyEvidence'
import { readStudyCandidates } from './readStudyCandidates'

// Trusted internal validation only. Never accept a client-supplied player pool,
// substitute another week, call a provider, or change the member forecast.
export async function readPlayerStudy(leagueId: string, corroborate = false) {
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
  const keys = members.map(studyKeys)
  const playerIds = keys.map(k => k.id)
  const scoreIds = keys.map(k => k.scoreId)
  if (new Set(playerIds).size !== members.length) return null
  const asOf = new Date()
  const [identity, board, lines, catalog] = await Promise.all([
    prisma.playerIdentityMap.findMany({
      where: { sleeperId: { in: playerIds }, sport: 'NFL' },
      select: { sleeperId: true, canonicalName: true, position: true, currentTeam: true },
    }),
    readFutureWeekProjections({ playerIds, sport: 'NFL', season: String(season),
      afterWeek: s.currentWeek, throughWeek: week }),
    nflFeeds().lines({ sport: 'NFL', season, week, asOf }, scoreIds),
    storedFeeds('sleeper').players({ sport: 'NFL', season, week, asOf }, playerIds),
  ])
  if (!board.available || board.season !== String(season)) return null
  const status = board.weeks.get(week)
  if (status?.state !== 'published' || status.stale || status.lastCheckFailed ||
    !(Date.parse(status.confirmedAt) <= asOf.getTime())) return null
  const players = members.map((p, i) => {
    const { id, scoreId } = keys[i]
    const line = board.lines.get(id)?.get(week)
    const projection = line?.playerId === id && line.week === week && line.asOf === status.confirmedAt &&
      Date.parse(line.lineFetchedAt) <= Date.parse(status.confirmedAt) ? line.componentStats : null
    return {
      id, rosterId: p.rosterId, position: p.position,
      verified: verifyStudyIdentity(p, identity.filter(r => r.sleeperId === id), catalog.filter(r => r.externalId === id)),
      unavailable: p.byeWeek === week || ['IR', 'TAXI', 'DEVY', 'RESERVE'].includes(p.slotType.toUpperCase()) ||
        ['IR', 'OUT', 'SUSPENDED', 'PUP'].includes(p.injuryStatus?.toUpperCase() ?? ''),
      projection,
      finals: lines.filter(l => l.playerId === scoreId && l.updatedAt <= asOf && l.fetchedAt <= asOf)
        .map(l => ({ week: l.week, stats: l.stats })),
    }
  })
  const input = { season, week, settings, rosterIds, players }
  const result = studyPlayerWeek(input)
  if (!result) return null
  const baseline = { season, week, ...result }
  if (!corroborate) return { ...baseline, recovery: null }

  const absent = players.filter(p => p.verified && !p.unavailable && !board.lines.get(p.id)?.has(week))
  const absentIds = new Set(absent.map(p => p.id))
  const [candidates, reports] = await Promise.all([
    readStudyCandidates(season, week, scoreIds, asOf),
    absent.length ? prisma.sportsInjury.findMany({
      where: {
        sport: 'NFL', source: 'sleeper_live', playerId: { in: [...absentIds] },
        fetchedAt: { lte: asOf }, updatedAt: { lte: asOf }, expiresAt: { gt: asOf },
        AND: [{ OR: [{ season }, { season: null }] }, { OR: [{ date: null }, { date: { lte: asOf } }] },
          { OR: [{ week: null }, { week: s.currentWeek }, { week }] }],
      },
      select: { playerId: true, playerName: true, team: true, position: true, status: true },
    }) : [],
  ])
  const missingLines = missingLineContext(members.filter((_, i) => absentIds.has(keys[i].id)), catalog, reports)
  let agreed = 0
  const supplemented = players.map(p => {
    const finals = [...p.finals]
    for (const row of candidates) {
      if (row.id !== p.id || !p.verified || p.unavailable || row.week < 1 || row.week >= week ||
        finals.some(f => f.week === row.week)) continue
      const stats = corroboratedStats(row, p.position)
      if (!stats) continue
      agreed++
      finals.push({ week: row.week, stats })
    }
    return { ...p, finals }
  })
  const trial = studyPlayerWeek({ ...input, players: supplemented })
  // Never return team estimates or a readiness flag from the supplemented run.
  const recovery = { candidates: candidates.length, agreed, missingLines, trialCounts: trial?.counts ?? null }
  return { ...baseline, recovery }
}
