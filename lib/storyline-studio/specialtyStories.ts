import type { PrismaClient } from '@prisma/client'
import { safePublisherUrl } from './sourceLinks'
import type { StoryPlayerIdentity } from './storyPlayerIdentity'
import type { StoryData, StoryEvent, TeamKey } from './types'

const DAY = 86_400_000
const STATUS = ['starter', 'starting', 'benched', 'bench', 'backup', 'out', 'inactive', 'active', 'traded', 'transferred', 'signed', 'released']
const NORMALIZE: Record<string, string> = { starting: 'starter', bench: 'benched', backup: 'benched', inactive: 'out' }

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

export function changedPlayerRole(previous: string | null, current: string) {
  const prev = previous?.trim().toLowerCase()
  const next = current.trim().toLowerCase()
  const normalized = NORMALIZE[next] ?? next
  if (!prev || !STATUS.includes(next) || (NORMALIZE[prev] ?? prev) === normalized) return null
  return normalized
}

async function quiet<T>(read: () => Promise<T[]>) {
  try { return await read() } catch { return [] as T[] }
}

/** Verified sports-feed changes and completed league-format events. No private votes or draft strategy. */
export async function readFormatStories(
  db: PrismaClient, data: StoryData, owners: ReadonlyMap<string, ReadonlySet<TeamKey>>, names: Map<string, string>, identity?: StoryPlayerIdentity,
): Promise<StoryEvent[]> {
  const window = data.window
  if (!window) return []
  const leagueId = data.leagueId
  const range = { gte: new Date(window.since), lte: new Date(window.now) }
  const newsWindow = { gte: new Date(window.now - (window.phase === 'weekly' ? 7 : 30) * DAY), lte: range.lte }
  const sourceIds = identity?.ids ?? [...owners.keys()]
  const [statusRows, link, zombie, devy, c2c] = await Promise.all([
    sourceIds.length ? quiet(() => db.playerStatusEvent.findMany({
      where: { externalId: { in: sourceIds }, sport: { equals: data.sport, mode: 'insensitive' }, confidence: { gte: .9 },
        newStatus: { in: STATUS, mode: 'insensitive' }, detectedAt: newsWindow },
      select: { id: true, externalId: true, playerName: true, previousStatus: true, newStatus: true, source: true, sourceUrl: true, detectedAt: true },
      orderBy: [{ detectedAt: 'desc' }, { id: 'asc' }], take: 40,
    })) : [],
    window.format === 'elimination' ? Promise.resolve().then(() => db.survivorExileLeague.findFirst({
      where: { OR: [{ mainLeagueId: leagueId }, { exileLeagueId: leagueId }] }, select: { mainLeagueId: true },
    })).catch(() => null) : null,
    Promise.resolve().then(() => db.zombieLeague.findUnique({ where: { leagueId }, select: { id: true, universeId: true } })).catch(() => null),
    quiet(() => db.devyRookieTransition.findMany({ where: { leagueId, transitionedAt: range, destinationState: { notIn: ['devy', 'commissioner_review'] } }, select: {
      id: true, rosterId: true, playerId: true, playerName: true, destinationState: true, transitionedAt: true,
    }, orderBy: { transitionedAt: 'desc' }, take: 20 })),
    quiet(() => db.c2CTransitionRecord.findMany({ where: { leagueId, transitionedAt: range, destinationBucket: { notIn: ['rejected', 'commissioner_review'] } }, select: {
      id: true, rosterId: true, playerId: true, playerName: true, destinationBucket: true, transitionedAt: true,
    }, orderBy: { transitionedAt: 'desc' }, take: 20 })),
  ])
  const events: StoryEvent[] = []
  const seenPlayers = new Set<string>()
  const ownerTeam = (id: string) => {
    const key = 'owner:' + id
    return data.teams.has(key) ? key : null
  }
  for (const row of statusRows) {
    const role = changedPlayerRole(row.previousStatus, row.newStatus)
    const playerId = identity ? identity.match(row.externalId, row.playerName) : row.externalId
    const teams = playerId ? owners.get(playerId) : null
    if (!playerId || !role || teams?.size !== 1 || !row.source.trim() || seenPlayers.has(playerId)) continue
    seenPlayers.add(playerId)
    if (row.playerName.trim()) names.set(playerId, row.playerName.trim())
    const sourceUrl = safePublisherUrl(row.sourceUrl)
    events.push({ ...(sourceUrl ? { sourceUrl } : {}), kind: 'world_role', team: [...teams][0], playerId, role, publisher: row.source,
      season: data.season, id: row.id, at: row.detectedAt.getTime(), source: 'player_status_events' })
  }
  const transitionIds = [...devy, ...c2c].flatMap((row) => row.rosterId ? [row.rosterId] : [])
  const universeId = zombie?.universeId
  const [survivor, infections, movement, rosters, advances] = await Promise.all([
    link ? quiet(() => db.survivorAuditEntry.findMany({ where: {
      leagueId: link.mainLeagueId, isVisibleToPublic: true, createdAt: range, action: { in: ['player_eliminated', 'return_to_island'] },
      targetUserId: { not: null },
    }, select: { id: true, action: true, targetUserId: true, createdAt: true, week: true, data: true }, take: 30, orderBy: { createdAt: 'desc' } })) : [],
    zombie ? quiet(() => db.zombieInfectionEvent.findMany({ where: { zombieLeagueId: zombie.id, createdAt: range },
      select: { id: true, infectorUserId: true, victimUserId: true, createdAt: true, week: true, victimNewStatus: true },
      orderBy: { createdAt: 'desc' }, take: 25 })) : [],
    universeId ? quiet(() => db.zombieMovementRecord.findMany({ where: {
      universeId, executedAt: range, approvedBy: { not: null },
      userId: { in: [...data.teams.keys()].filter((id) => id.startsWith('owner:')).map((id) => id.slice(6)) },
    }, select: { id: true, userId: true, fromTierLabel: true, toTierLabel: true, executedAt: true },
    orderBy: { executedAt: 'desc' }, take: 25 })) : [],
    transitionIds.length ? quiet(() => db.redraftRoster.findMany({ where: { leagueId, id: { in: transitionIds } }, select: { id: true, ownerId: true } })) : [],
    quiet(() => db.tournamentLeagueParticipant.findMany({ where: {
      league: { leagueId }, advancementStatus: 'advanced', completedAt: range,
    }, select: { id: true, userId: true, completedAt: true, leagueRank: true }, take: 20, orderBy: { completedAt: 'desc' } })),
  ])
  for (const row of survivor) {
    const team = row.targetUserId && ownerTeam(row.targetUserId)
    if (!team || (row.action !== 'return_to_island' && object(row.data).outcome !== 'exile_island')) continue
    events.push({ kind: 'exile_move', returning: row.action === 'return_to_island', team, id: row.id,
      season: data.season, week: row.week, at: row.createdAt.getTime(), source: 'public Survivor results' })
  }
  for (const row of infections) {
    const team = ownerTeam(row.victimUserId)
    const infector = ownerTeam(row.infectorUserId)
    if (!team || !infector || row.victimNewStatus.trim().toLowerCase() !== 'zombie') continue
    events.push({ kind: 'zombie_infection', team, infector, id: row.id, season: data.season,
      week: row.week, at: row.createdAt.getTime(), source: 'zombie_infection_events' })
  }
  for (const row of movement) {
    const team = ownerTeam(row.userId)
    if (team && row.fromTierLabel !== row.toTierLabel) events.push({
      kind: 'zombie_tier', team, fromTier: row.fromTierLabel, toTier: row.toTierLabel,
      id: row.id, season: data.season, at: row.executedAt.getTime(), source: 'zombie_movement_records',
    })
  }
  for (const row of advances) {
    const team = ownerTeam(row.userId)
    if (team && row.completedAt) events.push({ kind: 'tournament_advance', team, id: row.id, place: row.leagueRank,
      season: data.season, at: row.completedAt.getTime(), source: 'tournament_shell_league_participants' })
  }
  const ownerByRoster = new Map(rosters.map((row) => [row.id, row.ownerId]))
  for (const row of [...devy, ...c2c]) {
    const team = row.rosterId && ownerTeam(ownerByRoster.get(row.rosterId) ?? '')
    const bucket = 'destinationState' in row ? row.destinationState : row.destinationBucket
    if (!team || !row.transitionedAt || !bucket.trim() || !row.playerName.trim()) continue
    names.set(row.playerId, row.playerName.trim())
    events.push({ kind: 'prospect_move', team, playerId: row.playerId, bucket, id: row.id, season: data.season,
      at: row.transitionedAt.getTime(), source: 'destinationState' in row ? 'devy_rookie_transitions' : 'c2c_transition_records' })
  }
  return events
}
