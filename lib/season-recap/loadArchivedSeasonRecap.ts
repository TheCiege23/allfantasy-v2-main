import type { PrismaClient } from '@prisma/client'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { seasonIsComplete } from '@/lib/league-import/seasonPlacement'
import { seasonPlayerHonors } from './seasonPlayerHonors'
import { normalizeStoryTransactions } from '@/lib/storyline-studio/transactionStories'
import { readVerifiedFantraxTrades } from '@/lib/league-import/fantrax/readVerifiedTrades'
import type { SeasonRecapInput } from './computeSeasonRecap'

type Team = SeasonRecapInput['teams'][number]
const rowsOf = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => !!row && typeof row === 'object' && !Array.isArray(row)) : []
const string = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const id = (value: unknown) => typeof value === 'number' ? String(value) : string(value)
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0

export async function loadArchivedSeasonRecap(db: PrismaClient, leagueId: string, season: number, now: Date): Promise<SeasonRecapInput | null> {
  const archive = await db.leagueSeason.findUnique({
    where: { leagueId_season: { leagueId, season } },
    include: { league: { select: { sport: true, platform: true, platformLeagueId: true, season: true, status: true } } },
  })
  if (!archive) return null
  const { league } = archive
  const isCurrent = league.season === season && league.platformLeagueId === archive.platformLeagueId
  if (!seasonIsComplete(archive.status) && !(isCurrent && seasonIsComplete(league.status))) return null

  const archived = rowsOf(archive.teamRecords).filter((row) => id(row.rosterId) && (string(row.teamName) || string(row.managerName) || string(row.franchiseName)))
  const teams: Team[] = archived.map((row) => ({
    rosterId: id(row.rosterId),
    name: string(row.teamName) || string(row.franchiseName) || string(row.managerName),
    ownerId: id(row.ownerId ?? row.managerUserId) || null,
    managerName: string(row.managerName) || null,
    wins: number(row.wins), losses: number(row.losses), ties: number(row.ties),
    pointsFor: number(row.pointsFor), pointsAgainst: number(row.pointsAgainst), playoffSeed: null,
  }))
  let championRosterId = id(archived.find((row) => row.isChampion === true)?.rosterId) || null
  let runnerUpRosterId = id(archived.find((row) => row.isRunnerUp === true)?.rosterId) || null
  if (!teams.length && isCurrent && !isNativePlatform(league.platform)) {
    const standings = await db.leagueTeam.findMany({
      where: { leagueId },
      select: { id: true, externalId: true, teamName: true, ownerName: true,
        claimedByUserId: true, wins: true, losses: true, ties: true, pointsFor: true, pointsAgainst: true },
    })
    championRosterId = standings.find((row) => row.id === archive.championTeamId)?.externalId ?? null
    teams.push(...standings.map((row) => ({
      rosterId: row.externalId, name: row.teamName || row.ownerName, ownerId: row.claimedByUserId,
      managerName: row.ownerName || null, wins: row.wins, losses: row.losses, ties: row.ties,
      pointsFor: row.pointsFor, pointsAgainst: row.pointsAgainst, playoffSeed: null,
    })).filter((row) => row.rosterId && row.name))
  }
  if (!teams.length) return null

  const matchingName = (name: string | null) => {
    const matching = name ? teams.filter((team) => team.name === name || team.managerName === name) : []
    return matching.length === 1 ? matching[0].rosterId : null
  }
  championRosterId ??= matchingName(archive.championName)
  runnerUpRosterId ??= matchingName(archive.runnerUpName)
  const clubs = new Set(teams.map((team) => team.rosterId))
  const tradeCount = await archivedTradeCount(db, leagueId, season, league.platform, archive.platformLeagueId, teams, isCurrent).catch(() => 0)
  const finishOrder = archived.filter((row) => number(row.rank) > 0).sort((a, b) => number(a.rank) - number(b.rank)).map((row) => id(row.rosterId))
  const categories = /roto|categor/i.test(archive.scoringFormat ?? '')
  const rankRegularSeasonByPoints = archived.some((row) => row.regularStandingsBasis === 'points')
    || /season[ _-]*(?:total|points)|points[ _-]*only/i.test(archive.scoringFormat ?? '')
  const playoffStartWeek = archived.map((row) => number(row.playoffStartWeek)).find((week) => week > 0) ?? 0

  const facts = categories ? [] : await db.matchupFact.findMany({
    where: { leagueId, season, ...(playoffStartWeek ? { weekOrPeriod: { lt: playoffStartWeek } } : {}) },
    select: { weekOrPeriod: true, teamA: true, teamB: true, scoreA: true, scoreB: true },
  })
  const matchups = facts.filter((row) => row.weekOrPeriod > 0 && clubs.has(row.teamA) && clubs.has(row.teamB)
    && row.teamA !== row.teamB && Number.isFinite(row.scoreA) && Number.isFinite(row.scoreB) && (row.scoreA !== 0 || row.scoreB !== 0))
  const totals = new Map<string, Map<number, number>>()
  let consistent = true
  for (const row of matchups) {
    for (const [roster, score] of [[row.teamA, row.scoreA], [row.teamB, row.scoreB]] as const) {
      const periods = totals.get(roster) ?? new Map<number, number>()
      const previous = periods.get(row.weekOrPeriod)
      if (previous != null && previous !== score) consistent = false
      periods.set(row.weekOrPeriod, score)
      totals.set(roster, periods)
    }
  }
  const completePoints = consistent && totals.size === teams.length && teams.some(({ pointsFor }) => pointsFor > 0)
    && teams.every(({ rosterId, pointsFor }) => {
      const periods = totals.get(rosterId)!
      return Math.abs([...periods.values()].reduce((sum, value) => sum + value, 0) - pointsFor) <= .02 * (periods.size + 1)
    })
  const regularGames = playoffStartWeek > 0 || completePoints ? matchups.map((row) => ({
    week: row.weekOrPeriod, homeRosterId: row.teamA, awayRosterId: row.teamB, homeScore: row.scoreA, awayScore: row.scoreB,
  })) : []
  const measured = completePoints
    ? await importedStarterHonors(db, leagueId, league.platform, archive.platformLeagueId, league.sport, season, totals)
    : null

  const prior = await db.leagueSeason.findUnique({
    where: { leagueId_season: { leagueId, season: season - 1 } }, select: { status: true, teamRecords: true, teamCount: true, scoringFormat: true },
  })
  const previous = seasonIsComplete(prior?.status) ? rowsOf(prior?.teamRecords) : []
  const priorSeasonByOwnerId: NonNullable<SeasonRecapInput['priorSeasonByOwnerId']> = {}
  for (const row of previous) {
    const owner = id(row.ownerId ?? row.managerUserId)
    if (owner) priorSeasonByOwnerId[owner] = { wins: number(row.wins), losses: number(row.losses), ties: number(row.ties) }
  }
  const ranks = new Set(previous.map((row) => row.rank))
  const standingLast = previous.length > 1 && previous.every((_, i) => ranks.has(i + 1))
    ? previous.find((row) => row.rank === previous.length) : undefined
  const lastByRecord = standingLast || previous.length !== prior?.teamCount || /roto|categor/i.test(prior?.scoringFormat ?? '')
    ? null : lastRegularSeasonTeam(previous)
  const last = standingLast ?? lastByRecord

  return {
    leagueId, season, sport: league.sport, teams, playoffStartWeek, regularGames, championRosterId, runnerUpRosterId,
    finishOrder, rankRegularSeasonByPoints, usesCategories: categories, lowerBracketFinal: null,
    trades: tradeCount ? [] : null, unvaluedTradeCount: tradeCount, pickups: measured?.pickups ?? null, playerHonors: measured?.honors ?? null, priorSeasonByOwnerId: previous.length ? priorSeasonByOwnerId : null,
    priorLastPlaceOwnerId: last ? id(last.ownerId ?? last.managerUserId) || null : null,
    priorLastPlaceBasis: standingLast ? 'final' : 'regular', computedAt: now.toISOString(),
  }
}

async function archivedTradeCount(db: PrismaClient, leagueId: string, season: number, platform: string,
  binding: string, teams: readonly Team[], isCurrent: boolean) {
  if (isNativePlatform(platform)) return 0
  if (platform === 'fantrax') {
    const seats = isCurrent
      ? await db.leagueTeam.findMany({ where: { leagueId }, select: { externalId: true, platformUserId: true } })
      : teams.map((team) => ({ externalId: team.rosterId, platformUserId: team.ownerId }))
    const allowed = new Set(teams.map((team) => team.rosterId))
    return (await readVerifiedFantraxTrades(db, binding, season, seats.flatMap(({ externalId, platformUserId }) =>
      allowed.has(externalId) ? [{ id: externalId, platformUserId }] : [])))?.length ?? 0
  }
  const known = new Set(teams.map((team) => team.rosterId))
  const rows = await db.transactionFact.findMany({
    where: { leagueId, season, type: 'trade' }, take: 4001,
    orderBy: { transactionId: 'asc' },
    select: { transactionId: true, type: true, season: true, weekOrPeriod: true,
      playerId: true, rosterId: true, payload: true, createdAt: true },
  })
  return rows.length > 4000 ? 0 : new Set(normalizeStoryTransactions(rows, platform, (_, id) => known.has(id) ? id : null, true)
    .filter((event) => event.kind === 'trade' || event.kind === 'picks').map((event) => event.id)).size
}

function lastRegularSeasonTeam(teams: ReadonlyArray<Record<string, unknown>>) {
  const table = teams.map((row) => {
    const games = number(row.wins) + number(row.losses) + number(row.ties)
    return { row, games, winPct: (number(row.wins) + number(row.ties) / 2) / games, points: number(row.pointsFor) }
  })
  if (table.length < 2 || table.some((team) => team.games <= 0)) return null
  table.sort((a, b) => a.winPct - b.winPct || a.points - b.points)
  const [last, next] = table
  return last.winPct === next.winPct && last.points === next.points ? null : last.row
}

async function importedStarterHonors(
  db: PrismaClient, leagueId: string, platform: string, platformLeagueId: string, sport: string, season: number,
  totals: Map<string, Map<number, number>>,
) {
  const provider = platform.toLowerCase()
  if (!['sleeper', 'espn', 'fantrax'].includes(provider)) return null
  const finals = [...totals].flatMap(([rosterId, periods]) =>
    [...periods].map(([week, points]) => ({ rosterId, week, points })))
  const seats = new Map<number, string>()
  for (const roster of totals.keys()) {
    const seat = Number(roster)
    if (!Number.isSafeInteger(seat) || seat <= 0 || seats.has(seat)) return null
    seats.set(seat, roster)
  }
  const starters = await db.leaguePlayerWeeklyScore.findMany({
    where: { leagueId: provider === 'espn' ? `espn:${platformLeagueId}` : platformLeagueId,
      seasonYear: season, source: provider, isStarter: true, isFinalized: true,
      week: { in: [...new Set(finals.map((row) => row.week))] } },
    select: { rosterId: true, playerId: true, week: true, points: true },
  })
  if (!starters.length) return null
  const playerIds = [...new Set(starters.map((row) => row.playerId))]
  const providerKey = provider === 'fantrax' ? 'fantraxId' : sport === 'NBA' ? 'sleeperNbaId' : 'sleeperId'
  const identities = await db.playerIdentityMap.findMany({
    where: { sport, [providerKey]: { in: playerIds } },
    select: { canonicalName: true, fantraxId: true, sleeperNbaId: true, sleeperId: true },
  })
  const names = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const row of identities) {
    const key = row[providerKey]
    if (!key || !row.canonicalName.trim()) continue
    if (names.has(key) && names.get(key) !== row.canonicalName) ambiguous.add(key)
    names.set(key, row.canonicalName)
  }
  for (const key of ambiguous) names.delete(key)
  const honors = seasonPlayerHonors(finals, starters, names, seats)
  if (!honors) return null
  const pickups = await importedWaiverPickups(db, leagueId, season, provider, starters, seats, names).catch(() => null)
  return { honors, pickups }
}

async function importedWaiverPickups(db: PrismaClient, leagueId: string, season: number, provider: string,
  starters: readonly { rosterId: number | null; playerId: string; week: number; points: number }[],
  seats: ReadonlyMap<number, string>, names: ReadonlyMap<string, string>) {
  const teams = new Set(seats.values())
  const facts = await db.transactionFact.findMany({
    where: { leagueId, season, type: { in: ['trade', 'waiver', 'waiver_add', 'waiver_claim'] } }, take: 5001,
    orderBy: { transactionId: 'asc' },
    select: { transactionId: true, type: true, season: true, weekOrPeriod: true, playerId: true,
      rosterId: true, payload: true, createdAt: true },
  })
  if (facts.length > 5000) return null
  const events = normalizeStoryTransactions(facts, provider, (_, id) => teams.has(id) ? id : null)
  const byPlayer = new Map<string, typeof events>()
  for (const event of events) {
    if (event.kind !== 'waiver' && event.kind !== 'trade') continue
    const moves = byPlayer.get(event.playerId) ?? []
    moves.push(event)
    byPlayer.set(event.playerId, moves)
  }
  const pickups: NonNullable<SeasonRecapInput['pickups']> = []
  for (const [playerId, moves] of byPlayer) {
    const playerName = names.get(playerId)
    if (!playerName || moves.some(({ week }) => week == null || week < 1)) continue
    for (const move of moves) {
      if (move.kind !== 'waiver' || move.week == null || moves.some((other) => other !== move && other.week === move.week)) continue
      const next = Math.min(...moves.flatMap((other) => other.week != null && other.week > move.week! ? [other.week] : []))
      const after = starters.filter((row) => row.rosterId != null && seats.get(row.rosterId) === move.team &&
        row.playerId === playerId && row.week > move.week! && row.week < next)
      const weeks = new Set(after.map(({ week }) => week))
      if (!after.length || weeks.size !== after.length) continue
      pickups.push({ rosterId: move.team, playerId, playerName, position: null,
        pickupWeek: move.week, pointsAfter: after.reduce((sum, row) => sum + row.points, 0), weeksCounted: weeks.size })
    }
  }
  return pickups.length ? pickups : null
}
