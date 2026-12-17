/**
 * The resolved board is authoritative for rookie eligibility. A newly opened draft may not have
 * a warm board yet, so check stored experience for the exact player ID in the league sport.
 * Automated candidates and manual picks share this lookup. Unknown players cannot enter a
 * rookies-only draft without an explicit commissioner override.
 */
import { availableNflRookies } from '@/lib/draft-room/availableNflRookies'
import { isClassMember } from '@/lib/draft-room/nflDraftClass'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { getWarmDraftPoolSnapshotFast } from '@/lib/draft-room/ensureDraftPoolReady'
import { prisma } from '@/lib/prisma'
import { loadKnownYearsExp } from '@/lib/roster-lineup-engine/playerYearsExp'
import { canonicalName as normalizeDraftPoolNameForDedupe } from '@/lib/draft-room/player-canonical-identity'
import { entryRookieVerdict, hasRookieVerdicts, type EntryRookieVerdict } from '@/lib/draft-room/rookieFilterState'

type PoolEntryLike = { playerId?: unknown; name?: unknown; isRookie?: unknown; rookieVerdict?: unknown }
type PlayerRef = { playerId?: string | null; playerName?: string | null }

export type ServerRookieStatusResolver = (player: PlayerRef) => boolean | null

function indexByIdAndName<T extends { playerId?: unknown; name?: unknown }>(rows: readonly T[]) {
  const byId = new Map<string, T>()
  const byName = new Map<string, T[]>()
  for (const row of rows) {
    const id = String(row.playerId ?? '').trim()
    if (id && !byId.has(id)) byId.set(id, row)
    const name = normalizeDraftPoolNameForDedupe(String(row.name ?? ''))
    if (name) byName.set(name, [...(byName.get(name) ?? []), row])
  }
  /** The row for this player, `null` when two rows share his name, `undefined` when absent. */
  return (player: PlayerRef): T | null | undefined => {
    const id = String(player.playerId ?? '').trim()
    const byIdMatch = id ? byId.get(id) : undefined
    if (byIdMatch) return byIdMatch
    const name = normalizeDraftPoolNameForDedupe(String(player.playerName ?? ''))
    const named = name ? byName.get(name) ?? [] : []
    // Two pool players with one name cannot be told apart by name: unknown, not a guess.
    if (named.length > 1) return null
    return named[0]
  }
}

/**
 * Indexes the board once, so autopick can judge hundreds of candidates against it.
 *
 * `provenNonRookies` (MLB/NBA/NHL) are the players a rookies-only VERDICT pool took off the board
 * because stored season stats prove they are not rookies. In such a pool
 * (`rookieFilterState.ts` `hasRookieVerdicts`) a row without a rookie flag is `unknown` — null here,
 * so it is never refused — and only a `not_rookie` verdict, on the board or in that list, is `false`.
 */
export function buildRookieStatusResolver(
  entries: ReadonlyArray<unknown>,
  provenNonRookies: ReadonlyArray<unknown> = [],
  options: { strictRookieBoard?: boolean } = {},
): ServerRookieStatusResolver {
  const rows = entries.filter((e): e is PoolEntryLike => Boolean(e) && typeof e === 'object')
  const removed = provenNonRookies.filter((e): e is PoolEntryLike => Boolean(e) && typeof e === 'object')
  const find = indexByIdAndName(rows)

  /*
   * A strict rookies-only board (owner 2026-11-30, `lib/draft-room/dynastyRookieRule.ts`) holds every
   * eligible rookie and nobody else, so it answers for everyone: on the board is a rookie, absent is
   * not, even when the board is empty. Two board players sharing a name are both eligible rookies.
   */
  if (options.strictRookieBoard) {
    return (player) => find(player) !== undefined
  }

  if (removed.length > 0 || hasRookieVerdicts(rows as Array<{ rookieVerdict?: EntryRookieVerdict | null }>)) {
    const verdictOf = (row: PoolEntryLike) =>
      entryRookieVerdict({ isRookie: row.isRookie === true, rookieVerdict: row.rookieVerdict as EntryRookieVerdict | undefined })
    const verdicts = rows.map(verdictOf)
    if (removed.length === 0 && !verdicts.some((v) => v !== 'unknown')) return () => null
    const allRookies = rows.length > 0 && verdicts.every((v) => v === 'rookie')
    const findRemoved = indexByIdAndName(removed)
    return (player) => {
      const match = find(player)
      if (match === null) return null
      if (match) {
        const verdict = verdictOf(match)
        return verdict === 'rookie' ? true : verdict === 'not_rookie' ? false : null
      }
      if (findRemoved(player)) return false
      return allRookies ? false : null
    }
  }

  if (!rows.some((e) => e.isRookie === true)) return () => null
  const allRookies = rows.every((e) => e.isRookie === true)

  return (player) => {
    const match = find(player)
    if (match) return match.isRookie === true
    if (match === null) return null
    // Absent from a board of nothing but rookies: the rookies-only filter removed them.
    return allRookies ? false : null
  }
}

export function rookieStatusFromPoolEntries(
  entries: ReadonlyArray<unknown>,
  player: PlayerRef,
  provenNonRookies?: ReadonlyArray<unknown>,
): boolean | null {
  return buildRookieStatusResolver(entries, provenNonRookies)(player)
}

export function isRookieRestrictedPlayerPool(playerPool: unknown): boolean {
  const mode = String(playerPool ?? '').toLowerCase()
  return mode === 'rookies_only' || mode === 'veterans_only'
}

/** A rookies-only pool requires a confirmed rookie; a veterans-only pool excludes confirmed rookies. */
export function isEligibleForPlayerPool(playerPool: unknown, rookie: boolean | null): boolean {
  const mode = String(playerPool ?? '').toLowerCase()
  if (mode === 'rookies_only') return rookie === true
  if (mode === 'veterans_only') return rookie !== true
  return true
}

export async function loadServerRookieStatusResolver(leagueId: string): Promise<ServerRookieStatusResolver | null> {
  try {
    const snapshot = await getWarmDraftPoolSnapshotFast(leagueId, { allowStale: true })
    if (!snapshot.warm || !snapshot.payload) return null
    const { entries, provenNonRookies, strictRookieBoard } = snapshot.payload as {
      entries?: unknown
      provenNonRookies?: unknown
      strictRookieBoard?: unknown
    }
    if (!Array.isArray(entries)) return null
    return buildRookieStatusResolver(entries, Array.isArray(provenNonRookies) ? provenNonRookies : [], {
      strictRookieBoard: strictRookieBoard === true,
    })
  } catch (err) {
    console.warn('[draft] server rookie status unavailable:', err instanceof Error ? err.message : String(err))
    return null
  }
}

async function resolveWithStoredExperience(
  leagueId: string,
  players: readonly PlayerRef[],
  sport?: string | null,
): Promise<ServerRookieStatusResolver> {
  // A stale board or an experience-only lookup must never authorize a rookie pick.
  if (!sport || sport === 'NFL') {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, season: true, settings: true } })
    if (league?.sport === 'NFL') {
      const draft = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER,
        select: { playerPool: true, draftModeLabel: true } })
      if (draft?.playerPool === 'rookies_only' || draft?.draftModeLabel === 'rookie') {
        const available = await availableNflRookies(leagueId, league.season, league.settings)
        return player => isClassMember(available, player.playerId, player.playerName)
      }
    }
  }
  const board = await loadServerRookieStatusResolver(leagueId)
  const unresolvedIds = [...new Set(players.flatMap((player) => {
    const id = player.playerId?.trim()
    return id && board?.(player) == null ? [id] : []
  }))]
  if (unresolvedIds.length === 0) return board ?? (() => null)
  const leagueSport = sport ?? (await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true } }).catch(() => null))?.sport
  if (!leagueSport) return board ?? (() => null)
  const experience = await loadKnownYearsExp([leagueSport.toUpperCase()], unresolvedIds)
  return (player) => {
    const years = experience.get(player.playerId?.trim() ?? '')
    return board?.(player) ?? (years == null ? null : years === 0)
  }
}

export async function resolveServerRookieStatus(args: {
  leagueId: string
  playerId?: string | null
  playerName: string
  sport?: string | null
}): Promise<boolean | null> {
  const resolve = await resolveWithStoredExperience(args.leagueId, [args], args.sport)
  return resolve(args)
}

/**
 * Drops autopick candidates that pick validation would refuse in a rookies-only / veterans-only
 * draft. A no-op for unrestricted pools.
 */
export async function filterCandidatesForPlayerPool<T>(
  leagueId: string,
  playerPool: unknown,
  candidates: T[],
  toPlayer: (candidate: T) => PlayerRef,
): Promise<T[]> {
  if (!isRookieRestrictedPlayerPool(playerPool) || candidates.length === 0) return candidates
  const resolver = await resolveWithStoredExperience(leagueId, candidates.map(toPlayer))
  return candidates.filter((c) => isEligibleForPlayerPool(playerPool, resolver(toPlayer(c))))
}
