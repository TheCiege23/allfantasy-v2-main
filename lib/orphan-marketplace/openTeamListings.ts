import 'server-only'
import type { LeagueSport, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isSupportedSport } from '@/lib/sport-scope'
import { managedRosterWhere } from '@/lib/league/rosterManager'
import { commissionerAccess } from '@/lib/league/commissionerAccess'
import { isFantasyLeagueDiscoverable } from '@/lib/public-discovery/DiscoveryQueryLayer'
import { matchTeamIdForRoster } from '@/lib/leagues/rosterTeamIdentity'
import { buildAssetPoolFromRosters } from '@/lib/dispersal-draft/assetPoolBuilder'
import { hasSyncedProviderPicks, loadTeamFuturePicks } from '@/lib/league-trade-engine/importedFuturePicks'
import { isNativeFuturePickLeague, loadNativeFuturePicks } from '@/lib/league-trade-engine/nativeFuturePicks'
import { loadCareerXpLevels } from '@/lib/league-join/careerJoinGate'
import { publicReputationForLeagues } from '@/lib/commish-reputation/reputationService'
import { getEffectiveLeagueRosterTemplate } from '@/lib/league/getEffectiveLeagueRosterTemplate'
import { resolveScoringRulesForLeague } from '@/lib/multi-sport/MultiSportScoringResolver'
import { resolveScoringStatDisplay } from '@/lib/league/scoring-stat-metadata'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { findSportsPlayersForLeague } from '@/lib/player-identity/findSportsPlayerByLeagueId'
import {
  isOpenTeamListingId, isOpenTeamPlaceholder, NON_TEAM_LISTING_ROSTER_IDS, OPEN_TEAM_FORMATS, OPEN_TEAM_PAGE_SIZE,
  type OpenTeamSummary, type PublicOpenTeam,
} from './publicOpenTeam'

const teamSelection = {
  id: true, leagueId: true, externalId: true, legacyRosterId: true, platformUserId: true,
  claimedByUserId: true, lifecycleState: true, managerKind: true, archivedAt: true, eliminatedAt: true,
  role: true, teamName: true, wins: true, losses: true, ties: true,
} satisfies Prisma.LeagueTeamSelect

const listingSelection = {
  id: true, rosterId: true, leagueId: true,
  league: { select: {
    id: true, name: true, sport: true, leagueType: true, platform: true,
    season: true, leagueSize: true, isDynasty: true, leagueVariant: true, userId: true,
    scoring: true, settings: true, lifecycleState: true,
  } },
} satisfies Prisma.FindLeagueListingSelect

const rosterSelection = {
  id: true, leagueId: true, platformUserId: true, managerUserId: true, playerData: true, settings: true,
} satisfies Prisma.RosterSelect

type Team = Prisma.LeagueTeamGetPayload<{ select: typeof teamSelection }>
type Roster = Prisma.RosterGetPayload<{ select: typeof rosterSelection }>
type Listing = Prisma.FindLeagueListingGetPayload<{ select: typeof listingSelection }>
type OpenRow = { listing: Listing; roster: Roster; team: Team | undefined; leagueTeams: Team[] }
type Db = Pick<typeof prisma, 'roster' | 'leagueTeam' | 'dispersalDraft'>

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function teamForRoster(roster: Roster, teams: Team[]) {
  const teamId = matchTeamIdForRoster(roster, teams)
  return teams.find(team => team.id === teamId)
    ?? teams.find(team => team.externalId === roster.id || team.legacyRosterId === roster.id)
}

function isVacant(roster: Roster, team: Team | undefined) {
  if (roster.managerUserId || !isOpenTeamPlaceholder(roster.platformUserId)) return false
  const settings = record(roster.settings)
  if (settings.aiManaged === true && settings.aiManagerType !== 'until_claimed') return false
  // Ownership is stored on the roster and claim. Older seat releases may leave managerKind as HUMAN.
  return !team || (!team.claimedByUserId && !team.archivedAt && !team.eliminatedAt
    && team.lifecycleState !== 'ARCHIVED' && (team.managerKind !== 'AI' || settings.aiManagerType === 'until_claimed'))
}

async function vacancyRows(leagueIds: string[], ids: string[], db: Db = prisma) {
  const [rosters, teams, drafts] = await Promise.all([
    db.roster.findMany({ where: { id: { in: ids }, leagueId: { in: leagueIds } }, select: rosterSelection }),
    db.leagueTeam.findMany({ where: { leagueId: { in: leagueIds } }, select: teamSelection }),
    db.dispersalDraft.findMany({
      where: { leagueId: { in: leagueIds }, status: { in: ['pending', 'configuring', 'in_progress'] }, sourceRosterIds: { hasSome: ids } },
      select: { sourceRosterIds: true },
    }),
  ])
  const teamsByLeague = new Map<string, Team[]>()
  for (const team of teams) {
    const group = teamsByLeague.get(team.leagueId)
    if (group) group.push(team)
    else teamsByLeague.set(team.leagueId, [team])
  }
  const locked = new Set(drafts.flatMap(draft => draft.sourceRosterIds))
  return {
    vacancies: new Map(rosters.filter(roster => !locked.has(roster.id) && isVacant(roster, teamForRoster(roster, teamsByLeague.get(roster.leagueId) ?? []))).map(roster => [roster.id, roster])),
    teamsByLeague,
  }
}

export async function openTeamRosterIds(leagueId: string, ids: string[], db: Db = prisma) {
  return (await vacancyRows([leagueId], ids, db)).vacancies
}

export async function openTeamPostingAccess(leagueId: string, userId: string) {
  const [commissioner, league, roster, team] = await Promise.all([
    commissionerAccess(leagueId, userId, 'league'),
    prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, lifecycleState: true } }),
    prisma.roster.findFirst({ where: managedRosterWhere(leagueId, userId), select: { id: true } }),
    prisma.leagueTeam.findFirst({
      where: { leagueId, claimedByUserId: userId, role: { not: 'viewer' }, lifecycleState: { not: 'ARCHIVED' }, archivedAt: null },
      select: { id: true },
    }),
  ])
  if (!league || league.lifecycleState === 'archived') return { canPost: false, isCommissioner: false }
  if (commissioner.ok) return { canPost: true, isCommissioner: true }
  const settings = record(league.settings)
  const optedIn = settings.orphanSeeking === true || isFantasyLeagueDiscoverable(settings)
  return { canPost: Boolean(optedIn && (roster || team)), isCommissioner: false }
}

async function openRows(listings: Listing[]): Promise<OpenRow[]> {
  if (!listings.length) return []
  const { vacancies, teamsByLeague } = await vacancyRows(
    [...new Set(listings.map(item => item.leagueId))], listings.map(item => item.rosterId),
  )
  return listings.flatMap(listing => {
    const roster = vacancies.get(listing.rosterId)
    if (!roster || roster.leagueId !== listing.leagueId || listing.league.lifecycleState === 'archived') return []
    const leagueTeams = teamsByLeague.get(listing.leagueId) ?? []
    return [{ listing, roster, leagueTeams, team: teamForRoster(roster, leagueTeams) }]
  })
}

function summarizeOpenTeam({ listing, team }: OpenRow): OpenTeamSummary {
  const league = listing.league
  return {
    id: listing.id,
    teamName: team?.teamName?.trim() || 'Open team',
    leagueName: league.name?.trim() || 'Fantasy league',
    sport: league.sport,
    format: league.leagueType || (league.isDynasty ? 'dynasty' : 'redraft'),
    platform: league.platform,
    record: team ? { wins: team.wins, losses: team.losses, ties: team.ties } : null,
  }
}

export async function findOpenTeams(input: { sport?: string; format?: string; q?: string; page?: string }) {
  const sport = input.sport?.trim().toUpperCase()
  const format = OPEN_TEAM_FORMATS.find(option => option === input.format)
  const q = input.q?.trim().slice(0, 100)
  const page = Math.max(1, Math.min(100, Number.parseInt(input.page ?? '', 10) || 1))
  const listings = await prisma.findLeagueListing.findMany({
    where: {
      isActive: true,
      rosterId: { notIn: [...NON_TEAM_LISTING_ROSTER_IDS] },
      league: {
        lifecycleState: { not: 'archived' },
        ...(sport && isSupportedSport(sport) ? { sport: sport as LeagueSport } : {}),
        ...(format === 'dynasty' || format === 'redraft' ? {
          OR: [{ leagueType: { equals: format, mode: 'insensitive' } }, { leagueType: null, isDynasty: format === 'dynasty' }],
        } : format ? { leagueType: { equals: format, mode: 'insensitive' } } : {}),
      },
      ...(q ? { OR: [
        { headline: { contains: q, mode: 'insensitive' } },
        { league: { name: { contains: q, mode: 'insensitive' } } },
      ] } : {}),
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    skip: (page - 1) * OPEN_TEAM_PAGE_SIZE,
    take: OPEN_TEAM_PAGE_SIZE + 1,
    select: listingSelection,
  })
  return {
    teams: (await openRows(listings.slice(0, OPEN_TEAM_PAGE_SIZE))).map(summarizeOpenTeam),
    hasMore: page < 100 && listings.length > OPEN_TEAM_PAGE_SIZE,
    page,
  }
}

function publicRoster(assets: Awaited<ReturnType<typeof buildAssetPoolFromRosters>>['assets']) {
  const players = new Map<string, PublicOpenTeam['players'][number]>()
  for (const asset of assets) {
    if (asset.assetType !== 'player' || !asset.playerName || asset.playerName === asset.playerId || asset.playerName === 'Player') continue
    players.set(asset.playerId ?? asset.playerName, { name: asset.playerName, position: asset.playerPosition ?? null, team: asset.playerTeam ?? null })
  }
  return players
}

export async function getPublicOpenTeam(id: string): Promise<PublicOpenTeam | null> {
  if (!isOpenTeamListingId(id)) return null
  const listing = await prisma.findLeagueListing.findFirst({
    where: { id, isActive: true, rosterId: { notIn: [...NON_TEAM_LISTING_ROSTER_IDS] } },
    select: listingSelection,
  })
  if (!listing) return null
  const [row] = await openRows([listing])
  if (!row) return null
  const { league } = listing
  const managers = [...new Set(row.leagueTeams.flatMap(team =>
    team.claimedByUserId && team.lifecycleState !== 'ARCHIVED' && !team.archivedAt && team.role !== 'viewer' ? [team.claimedByUserId] : [],
  ))]
  const [pool, rosterTemplate, scoring, history, nativeHistory, levels, reputation] = await Promise.all([
    buildAssetPoolFromRosters(league.id, [row.roster.id]).catch(() => null),
    getEffectiveLeagueRosterTemplate(league.id).catch(() => null),
    resolveScoringRulesForLeague(league.id, league.sport).catch(() => []),
    prisma.leagueSeason.findMany({ where: { leagueId: league.id }, select: { season: true } }),
    prisma.redraftSeason.findMany({ where: { leagueId: league.id }, select: { season: true } }),
    loadCareerXpLevels([league.userId, ...managers]),
    publicReputationForLeagues([league.id]).catch(() => new Map()),
  ])

  const players = publicRoster(pool?.assets ?? [])
  const rosterIds = [...new Set(getRosterPlayerIds(row.roster.playerData).filter(id => typeof id === 'string' && id !== '[object Object]'))]
  const missingIds = rosterIds.filter(playerId => !players.has(playerId))
  if (missingIds.length) {
    const storedPlayers = await prisma.sportsPlayer.findMany({
      where: { sport: { equals: league.sport, mode: 'insensitive' }, id: { in: missingIds } },
      select: { id: true, name: true, position: true, team: true },
    })
    for (const player of storedPlayers) {
      players.set(player.id, { name: player.name, position: player.position, team: player.team })
    }
    const leaguePlayers = await findSportsPlayersForLeague(
      league.sport, league.platform, missingIds.filter(id => !players.has(id)),
    )
    for (const [playerId, player] of leaguePlayers) {
      players.set(playerId, { name: player.name, position: player.position, team: player.team })
    }
  }

  let picks: PublicOpenTeam['picks'] = (pool?.assets ?? []).flatMap(asset => (
    asset.assetType === 'draft_pick' && asset.pickRound && asset.pickYear
      ? [{ season: asset.pickYear, round: asset.pickRound, acquired: Boolean(asset.isTradedPick) }]
      : []
  ))
  let pickCoverage: PublicOpenTeam['pickCoverage'] = picks.length ? 'recorded' : 'unavailable'
  if (row.team?.externalId && hasSyncedProviderPicks(league.platform)) {
    const imported = await loadTeamFuturePicks({
      leagueId: league.id, platform: league.platform, isDynasty: league.isDynasty,
      leagueSeason: league.season, status: typeof record(league.settings).status === 'string' ? String(record(league.settings).status) : null,
      teams: row.leagueTeams.filter(team => team.lifecycleState !== 'ARCHIVED'), teamExternalId: row.team.externalId,
    }).catch(() => null)
    if (imported && !imported.readFailed && imported.coverage !== 'none') {
      picks = imported.picks.map(p => ({ season: p.season, round: p.round, acquired: p.ownerTeamId !== p.originalTeamId }))
      pickCoverage = imported.coverage === 'complete' ? 'complete' : 'recorded'
    }
  } else if (isNativeFuturePickLeague(league)) {
    const inventory = await loadNativeFuturePicks(league.id).catch(() => null)
    if (inventory) {
      picks = inventory.picks.filter(p => p.ownerTeamId === row.roster.id).map(p => ({ season: p.season, round: p.round, acquired: p.ownerTeamId !== p.originalTeamId }))
      pickCoverage = 'complete'
    }
  }
  const rated = managers.flatMap(manager => {
    const level = levels.get(manager)
    return level == null ? [] : [level]
  })

  const seasons = new Set([league.season, ...history.map(season => season.season), ...nativeHistory.map(season => season.season)])
  const legacyScoring = Object.entries(record(record(league.settings).scoring_settings))
    .flatMap(([key, value]) => typeof value === 'number' && Number.isFinite(value)
      ? [{ label: resolveScoringStatDisplay(key, league.sport).label, points: value }]
      : [])
  const scoringRules = legacyScoring.length ? legacyScoring
    : scoring.filter(rule => rule.enabled && Number.isFinite(rule.pointsValue * rule.multiplier)).map(rule => ({
      label: resolveScoringStatDisplay(rule.statKey, league.sport).label,
      points: rule.pointsValue * rule.multiplier,
    }))

  return {
    ...summarizeOpenTeam(row), leagueId: league.id, rosterId: row.roster.id, season: league.season,
    seasonsOnFile: seasons.size, leagueSize: league.leagueSize, scoringFormat: league.scoring, scoringRules,
    rosterSlots: (rosterTemplate?.template.slots ?? []).flatMap(slot => {
      const count = slot.starterCount + slot.benchCount + slot.reserveCount + slot.taxiCount + slot.devyCount
      return count > 0 ? [{ label: slot.slotName, count }] : []
    }),
    players: [...players.values()], playerCount: Math.max(rosterIds.length, pool?.playerCount ?? 0, players.size),
    picks: picks.sort((a, b) => a.season - b.season || a.round - b.round),
    pickCoverage, commissionerLevel: levels.get(league.userId) ?? null,
    commissionerReputation: reputation.get(league.id) ?? null,
    averageManagerLevel: rated.length ? rated.reduce((sum, level) => sum + level, 0) / rated.length : null,
    ratedManagers: rated.length,
  }
}
