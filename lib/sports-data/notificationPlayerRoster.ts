import 'server-only'

import { getAllPlayers } from '@/lib/api-cache/SleeperCacheLayer'
import { withTimeout } from '@/lib/async-utils'
import { isRuledOut } from '@/lib/core-app/injuryStatus'
import { prisma } from '@/lib/prisma'
import { getTeamInfo } from '@/lib/team-abbrev'

type CatalogPlayer = { team: unknown; active?: unknown; status?: unknown }
export type NflRosterDirectory = Readonly<Record<string, unknown>>

const ONE_HOUR_MS = 60 * 60 * 1000
// The player-info sync runs daily. A missed sync gets a short grace period.
const CLUB_ROSTER_MAX_AGE_MS = 36 * ONE_HOUR_MS

export async function loadNflNotificationRoster(): Promise<NflRosterDirectory> {
  const players = await getAllPlayers({ maxAgeMs: ONE_HOUR_MS, allowStale: false })
  // Team defenses are included in the same directory.
  if (!players?.BUF || !players?.SF || !players?.MIA) throw new Error('NFL roster directory is unavailable')
  return players
}

/** How long an answer waits for the older list once the fresh one has failed. */
const OLDER_ROSTER_WAIT_MS = 3_000

/**
 * The same directory, for an answer somebody asked for.
 *
 * A notification nobody asked for is dropped when the list cannot be refreshed inside the hour. An answer
 * is not: the last good copy still knows who has been off every roster for weeks, which is the mistake this
 * guards. Null only when there is no copy at all.
 */
export async function loadNflRosterForAnswer(): Promise<NflRosterDirectory | null> {
  const fresh = await loadNflNotificationRoster().catch(() => null)
  if (fresh) return fresh
  const older = await withTimeout(getAllPlayers(), OLDER_ROSTER_WAIT_MS).catch(() => null)
  return older?.ok && older.value?.BUF && older.value?.SF ? older.value : null
}

export function currentNflRosterTeam(directory: NflRosterDirectory, playerId: string): string | null {
  const row = directory[playerId.replace(/^sleeper:/, '')] as CatalogPlayer | undefined
  if (typeof row?.team !== 'string') return null
  return getTeamInfo(row.team)?.canonical ?? null
}

export function confirmedNflTeamless(directory: NflRosterDirectory, playerId: string): boolean {
  const row = directory[playerId.replace(/^sleeper:/, '')] as CatalogPlayer | undefined
  return row?.team === null || (typeof row?.team === 'string' && /^(?:FA|UFA|RFA|FREE AGENT|UNSIGNED)$/i.test(row.team.trim()))
}

function unavailableStatus(status: unknown): boolean {
  if (typeof status !== 'string') return false
  return isRuledOut(status) || /^(o|inact|inactive|sus|retired|released|waived|free[ _-]?agent|practice squad|suspended)$/i.test(status.trim())
}

export function eligibleNflRosterPlayer(directory: NflRosterDirectory, playerId: string): boolean {
  const row = directory[playerId.replace(/^sleeper:/, '')] as CatalogPlayer | undefined
  return currentNflRosterTeam(directory, playerId) != null && row?.active !== false && !unavailableStatus(row?.status)
}

/**
 * Why the directory says a player cannot play for anyone this week: on no club, or on one but not active.
 *
 * ⚠ NULL FOR A PLAYER THE DIRECTORY DOES NOT LIST. That is a gap in our data, not a finding about him, and
 * benching a real starter over it is the opposite mistake (see `lib/core-app/teamlessPlayer.ts`).
 */
export function nflRosterGap(directory: NflRosterDirectory, playerId: string): 'no_team' | 'inactive' | null {
  const row = directory[playerId.replace(/^sleeper:/, '')] as CatalogPlayer | undefined
  if (!row) return null
  if (confirmedNflTeamless(directory, playerId)) return 'no_team'
  return row.active === false || unavailableStatus(row.status) ? 'inactive' : null
}

type RecommendationPlayer = { playerId: string; team: string | null }

function teamKey(team: string | null): string | null {
  const key = team?.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
  return key && !/^(fa|ufa|rfa|freeagent|unattached|unsigned|none|null|unknown|na|0)$/.test(key) ? key : null
}

/**
 * Non-NFL waiver rows use the canonical identity ID, except NCAAF, which uses CFBD's athlete ID.
 * Join exact IDs to the current provider catalog. Filter recommendations if the catalog has no
 * current club or the club disagrees with the recommendation.
 */
export async function currentSportRecommendationIds(
  sport: string,
  players: readonly RecommendationPlayer[],
  now: Date,
): Promise<Set<string>> {
  if (players.length === 0) return new Set()
  const ids = [...new Set(players.map((p) => p.playerId))]
  const collegeFootball = sport === 'NCAAF'
  const identities = await prisma.playerIdentityMap.findMany({
    where: { sport, ...(collegeFootball ? { cfbdId: { in: ids } } : { id: { in: ids } }) },
    select: { id: true, cfbdId: true, rollingInsightsId: true },
  })
  const claims = new Map<string, Set<string>>()
  for (const identity of identities) {
    const id = collegeFootball ? identity.cfbdId : identity.id
    if (!id || !identity.rollingInsightsId) continue
    const providerIds = claims.get(id) ?? new Set<string>()
    providerIds.add(identity.rollingInsightsId)
    claims.set(id, providerIds)
  }
  const unambiguous = new Map([...claims].flatMap(([id, providerIds]) =>
    providerIds.size === 1 ? [[id, [...providerIds][0]!] as const] : [],
  ))
  const providerIds = [...new Set(unambiguous.values())]
  if (providerIds.length === 0) return new Set()
  const current = await prisma.sportsPlayer.findMany({
    where: {
      sport,
      source: 'rolling_insights',
      fetchedAt: { gte: new Date(now.getTime() - CLUB_ROSTER_MAX_AGE_MS) },
      expiresAt: { gt: now },
      externalId: { in: providerIds },
    },
    select: { externalId: true, team: true, teamId: true, status: true },
  })
  const byProviderId = new Map(current.map((row) => [row.externalId, row]))
  const approved = new Set<string>()
  for (const [id, providerId] of unambiguous) {
    const row = byProviderId.get(providerId)
    if (!row || unavailableStatus(row.status)) continue
    const billedTeams = players.filter((player) => player.playerId === id).map((player) => teamKey(player.team))
    if (billedTeams.every((team) => team && (team === teamKey(row.team) || team === teamKey(row.teamId)))) approved.add(id)
  }
  return approved
}

export function hasUpcomingNflGame(
  directory: NflRosterDirectory,
  playerId: string,
  kickoffs: Readonly<Record<string, string>>,
  now: Date,
): boolean {
  const team = currentNflRosterTeam(directory, playerId)
  return team != null && eligibleNflRosterPlayer(directory, playerId) &&
    Date.parse(kickoffs[team] ?? '') > now.getTime()
}
