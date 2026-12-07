import 'server-only'

import { prisma } from '@/lib/prisma'
import { normalizePlayerName, normalizeTeamAbbr } from '@/lib/player-identity/playerIdentityResolution'

type PlayerReference = {
  player_id: string
  full_name: string
  team?: string | null
  team_abbreviation: string | null
  projectionKey?: string | null
  external_source_id?: string | null
  metadata?: Record<string, unknown>
  rollingInsightsId?: string | null
  cfbdId?: string | null
  soccerIdentityId?: string | null
}

type SeasonStats = Record<string, unknown>
type RecordedIdentity = {
  id: string
  normalizedName: string
  currentTeam: string | null
  rollingInsightsId: string | null
  cfbdId: string | null
}

function knownId(explicit: string | null | undefined, row: PlayerReference, source: string): string | null {
  const raw = explicit ?? (row.metadata?.source === source ? row.external_source_id : null)
  const id = raw?.trim().replace(/^(?:cfbd|rolling_insights):/i, '')
  return id && /^\d+$/.test(id) ? id : null
}

function unique(ids: Array<string | null | undefined>): string[] {
  return [...new Set(ids.filter((id): id is string => Boolean(id)))]
}

/** Connect the same stored athlete to a recorded stat namespace. A name can only bridge when
 * a single identity in this sport has that exact club, so unattached players and namesakes stay blank.
 */
async function linkRecordedIdentities(sport: string, players: PlayerReference[]): Promise<PlayerReference[]> {
  const missing = players.filter((row) =>
    sport === 'NCAAF' ? !knownId(row.cfbdId, row, 'cfbd')
      : sport === 'SOCCER' ? !row.soccerIdentityId && !knownId(row.rollingInsightsId, row, 'rolling_insights')
        : !knownId(row.rollingInsightsId, row, 'rolling_insights'))
  if (!missing.length) return players
  const names = unique(missing.map((row) => normalizePlayerName(row.full_name)))
  const keys = unique(missing.map((row) => row.projectionKey)).filter((key) => /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(key))
  const riIds = sport === 'NCAAF' ? unique(missing.map((row) => knownId(row.rollingInsightsId, row, 'rolling_insights'))) : []
  if (!names.length && !keys.length && !riIds.length) return players
  const identities: RecordedIdentity[] = await prisma.playerIdentityMap?.findMany({
    where: {
      sport,
      OR: [
        ...(names.length ? [{ normalizedName: { in: names } }] : []),
        ...(keys.length ? [{ id: { in: keys } }] : []),
        ...(riIds.length ? [{ rollingInsightsId: { in: riIds } }] : []),
      ],
    },
    select: { id: true, normalizedName: true, currentTeam: true, rollingInsightsId: true, cfbdId: true },
  }).catch(() => []) ?? []
  const byId = new Map(identities.map((identity) => [identity.id, identity]))
  const byRiId = new Map(identities.flatMap((identity) => identity.rollingInsightsId ? [[identity.rollingInsightsId, identity] as const] : []))
  const byNameClub = new Map<string, RecordedIdentity[]>()
  for (const identity of identities) {
    const club = normalizeTeamAbbr(identity.currentTeam, sport)
    if (!club) continue
    const key = identity.normalizedName + '|' + club
    const matches = byNameClub.get(key) ?? []
    matches.push(identity)
    byNameClub.set(key, matches)
  }
  return players.map((row) => {
    const club = normalizeTeamAbbr(row.team_abbreviation ?? row.team, sport)
    const matches = club ? byNameClub.get(normalizePlayerName(row.full_name) + '|' + club) : null
    const riId = knownId(row.rollingInsightsId, row, 'rolling_insights')
    const direct = row.projectionKey ? byId.get(row.projectionKey) : null
    // A provided vendor ID is authoritative even when there is no matching bridge row.
    const verified = direct ?? (riId ? byRiId.get(riId) : matches?.length === 1 ? matches[0] : null)
    return {
      ...row,
      rollingInsightsId: riId ?? verified?.rollingInsightsId,
      cfbdId: knownId(row.cfbdId, row, 'cfbd') ?? verified?.cfbdId,
      soccerIdentityId: row.soccerIdentityId ?? (sport === 'SOCCER' ? verified?.id : null),
    }
  })
}

function withSeason(stats: unknown, season: number | string): SeasonStats {
  return stats && typeof stats === 'object' && !Array.isArray(stats)
    ? { ...stats, recordedSeason: String(season) }
    : {}
}

async function collegeFootball(players: PlayerReference[]): Promise<Map<string, SeasonStats>> {
  const ids = unique(players.map((player) => knownId(player.cfbdId, player, 'cfbd')))
  if (!ids.length) return new Map()
  const { COLLEGE_FINAL_BOX_SOURCE, pickCollegeFootballSeasonLines } = await import('@/lib/af-projections/collegeBoxSeasonLines')
  const where = { sport: 'NCAAF', week: 0, source: { in: ['cfbd', COLLEGE_FINAL_BOX_SOURCE] } }
  const newest = await prisma.fantasyStatLine.findFirst({ where, orderBy: { season: 'desc' }, select: { season: true } })
  if (!newest || !/^\d{4}$/.test(newest.season)) return new Map()
  const seasons = [newest.season, String(Number(newest.season) - 1)]
  const lines = await prisma.fantasyStatLine.findMany({
    where: { ...where, season: { in: seasons }, playerId: { in: ids } },
    select: { playerId: true, season: true, stats: true, source: true, fetchedAt: true },
  })
  const byId = new Map<string, SeasonStats>()
  for (const season of seasons) {
    for (const line of pickCollegeFootballSeasonLines(lines.filter((row) => row.season === season))) {
      if (!byId.has(line.playerId)) byId.set(line.playerId, withSeason(line.stats, season))
    }
  }
  return new Map(players.flatMap((player) => {
    const id = knownId(player.cfbdId, player, 'cfbd')
    const stats = id ? byId.get(id) : null
    return stats ? [[player.player_id, stats] as const] : []
  }))
}

async function collegeBasketball(players: PlayerReference[]): Promise<Map<string, SeasonStats>> {
  if (!players.some((player) => knownId(player.rollingInsightsId, player, 'rolling_insights'))) return new Map()
  const { loadNcaabSeasonBoxes } = await import('@/lib/sport-teams/ncaabSeasonBoxes')
  const boxes = await loadNcaabSeasonBoxes()
  return new Map(players.flatMap((player) => {
    const id = knownId(player.rollingInsightsId, player, 'rolling_insights')
    const lines = id ? boxes.byRiId.get(id) : null
    const box = lines?.current ?? lines?.previous
    if (!box) return []
    // This cache contains per-game averages. The common formatter consumes totals plus games played.
    const totals = Object.fromEntries(Object.entries(box.rates).map(([stat, rate]) => [stat, rate * box.games]))
    const season = String(box.season) + '–' + String((box.season + 1) % 100).padStart(2, '0')
    return [[player.player_id, { ...totals, games_played: box.games, recordedSeason: season }] as const]
  }))
}

async function soccer(players: PlayerReference[]): Promise<Map<string, SeasonStats>> {
  const ids = unique(players.map((player) => player.soccerIdentityId))
  const riIds = unique(players.map((player) => knownId(player.rollingInsightsId, player, 'rolling_insights')))
  if (!ids.length && !riIds.length) return new Map()
  const { soccerSeasonLines } = await import('@/lib/af-projections/soccerSeasonLines')
  const newest = await prisma.playerGameStat.findFirst({
    where: { sportType: 'SOCCER' }, orderBy: { season: 'desc' }, select: { season: true },
  })
  if (!newest) return new Map()
  const seasons = [newest.season, newest.season - 1]
  const rows = await prisma.playerGameStat.findMany({
    where: {
      sportType: 'SOCCER',
      season: { in: seasons },
      OR: [
        ...(ids.length ? [{ playerId: { in: ids } }] : []),
        ...(riIds.length ? [{ providerPlayerId: { in: riIds } }] : []),
      ],
    },
    select: { playerId: true, providerPlayerId: true, season: true, team: true, gameDate: true, normalizedStatMap: true },
  })
  const links = new Map<string, Set<string>>()
  for (const row of rows) {
    if (!row.providerPlayerId) continue
    const matches = links.get(row.providerPlayerId) ?? new Set<string>()
    matches.add(row.playerId)
    links.set(row.providerPlayerId, matches)
  }
  const byId = new Map<string, SeasonStats>()
  for (const season of seasons) {
    const lines = soccerSeasonLines(rows.filter((row) => row.season === season), new Map(), season)
    for (const line of lines) if (!byId.has(line.playerId)) byId.set(line.playerId, withSeason(line.stats, season))
  }
  return new Map(players.flatMap((player) => {
    const riId = knownId(player.rollingInsightsId, player, 'rolling_insights')
    const matches = riId ? links.get(riId) : null
    const linkedId = matches?.size === 1 ? [...matches][0] : null
    const id = player.soccerIdentityId ?? linkedId
    const stats = id ? byId.get(id) : null
    return stats ? [[player.player_id, stats] as const] : []
  }))
}

/** Use recorded matches or the verified season import. Unlinked players have no fabricated line. */
export async function loadRecordedPlayerSeasonStats(sport: string, players: PlayerReference[]): Promise<Map<string, SeasonStats>> {
  if (sport !== 'NCAAF' && sport !== 'NCAAB' && sport !== 'SOCCER') return new Map()
  const linked = await linkRecordedIdentities(sport, players)
  if (sport === 'NCAAF') return collegeFootball(linked)
  if (sport === 'NCAAB') return collegeBasketball(linked)
  return soccer(linked)
}
