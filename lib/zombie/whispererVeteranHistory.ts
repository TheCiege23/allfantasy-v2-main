/**
 * Who is a Whisperer-draw veteran, worked out from the league's own history.
 *
 * The 2025 rules give veterans the first Whisperer offers, and define a veteran as a manager who completed at
 * least one prior year of the universe (`qualification: 'one_complete_prior_universe_year'`). Until 2026-12-12
 * nothing set `ZombieLeagueTeam.isVeteran` except the owner's manual review, so in practice nobody was a veteran
 * and the "veteran-first" draw was a plain random draw. This module reads the history instead:
 *
 * - a universe league: every earlier season's league in the same universe that reached `complete`;
 * - a standalone league: the chain of leagues each renewal records in `settings.zombie_renewal.previousLeagueId`,
 *   keeping the ones that reached `complete`.
 *
 * A manager who owned a team in one of those leagues is a veteran. `complete` is set only when the season's last
 * week resolves (weeklyResolutionEngine), and renewal refuses a season that has not reached it, so a season
 * abandoned part-way never counts.
 *
 * 🛑 THE OWNER'S REVIEW WINS. An owner who recorded a review (`whisperer_veteran_review`, for imported or
 * off-platform history) has decided; this never overwrites it.
 *
 * ⚠ HISTORY ONLY ADDS. A team already marked a veteran stays one; the history can find veterans, never
 * un-mark them. Only the owner's review clears a flag, because it is the only thing that knows about a season
 * played somewhere this history cannot see.
 */

import type { Prisma, ZombieLeague } from '@prisma/client'
import { toPrismaJsonInput } from '@/lib/prisma-json'

type Db = Prisma.TransactionClient

export type PriorZombieSeason = { leagueId: string; season: number; status: string; ownerIds: readonly string[] }

/** Longest standalone renewal chain followed; far beyond any real league, and a guard against a cycle. */
const MAX_CHAIN = 40

/** Pure: the current managers who owned a team in a completed earlier season. */
export function veteranUserIdsFromHistory(
  currentUserIds: readonly string[],
  currentSeason: number,
  prior: readonly PriorZombieSeason[],
): Set<string> {
  const finished = new Set<string>()
  for (const p of prior) {
    if (p.status !== 'complete' || !(p.season < currentSeason)) continue
    for (const id of p.ownerIds) finished.add(id)
  }
  return new Set(currentUserIds.filter((id) => finished.has(id)))
}

function previousLeagueIdOf(settings: unknown): string | null {
  if (!settings || typeof settings !== 'object') return null
  const renewal = (settings as Record<string, unknown>).zombie_renewal
  if (!renewal || typeof renewal !== 'object') return null
  const prev = (renewal as Record<string, unknown>).previousLeagueId
  return typeof prev === 'string' && prev ? prev : null
}

/** The league's earlier seasons, with the owners of every team in each. */
export async function loadPriorZombieSeasons(db: Db, z: Pick<ZombieLeague, 'leagueId' | 'universeId' | 'season'>): Promise<PriorZombieSeason[]> {
  let leagues: Array<{ leagueId: string; season: number; status: string }>
  if (z.universeId) {
    leagues = await db.zombieLeague.findMany({
      where: { universeId: z.universeId, season: { lt: z.season }, leagueId: { not: z.leagueId } },
      select: { leagueId: true, season: true, status: true },
    })
  } else {
    leagues = []
    const seen = new Set([z.leagueId])
    let settings = (await db.league.findUnique({ where: { id: z.leagueId }, select: { settings: true } }))?.settings
    for (let hop = 0; hop < MAX_CHAIN; hop++) {
      const prev = previousLeagueIdOf(settings)
      if (!prev || seen.has(prev)) break
      seen.add(prev)
      const row = await db.zombieLeague.findUnique({ where: { leagueId: prev }, select: { leagueId: true, season: true, status: true } })
      if (row && row.season < z.season) leagues.push(row)
      settings = (await db.league.findUnique({ where: { id: prev }, select: { settings: true } }))?.settings
    }
  }
  if (!leagues.length) return []
  const rosters = await db.roster.findMany({
    where: { leagueId: { in: leagues.map((l) => l.leagueId) } },
    select: { leagueId: true, platformUserId: true },
  })
  return leagues.map((l) => ({
    ...l,
    ownerIds: rosters.filter((r) => r.leagueId === l.leagueId).map((r) => r.platformUserId),
  }))
}

/** Whether the owner has recorded a veteran review for this league (that review is final). */
export async function hasOwnerVeteranReview(db: Db, zombieLeagueId: string): Promise<boolean> {
  return Boolean(await db.zombieAuditLog.findFirst({
    where: { zombieLeagueId, eventType: 'whisperer_veteran_review' },
    select: { id: true },
  }))
}

/**
 * The veterans for this league's current managers, without writing anything: the ones the history gives, plus
 * any team already marked a veteran.
 */
export async function historyVeteranUserIds(db: Db, z: Pick<ZombieLeague, 'leagueId' | 'universeId' | 'season'>): Promise<{ veteranUserIds: Set<string>; priorLeagueIds: string[] }> {
  const prior = await loadPriorZombieSeasons(db, z)
  const owners = await db.roster.findMany({ where: { leagueId: z.leagueId }, select: { id: true, platformUserId: true } })
  const veteranUserIds = veteranUserIdsFromHistory(owners.map((r) => r.platformUserId), z.season, prior)
  const marked = await db.zombieLeagueTeam.findMany({ where: { leagueId: z.leagueId, isVeteran: true }, select: { rosterId: true } })
  for (const t of marked) {
    const owner = owners.find((r) => r.id === t.rosterId)?.platformUserId
    if (owner) veteranUserIds.add(owner)
  }
  return { veteranUserIds, priorLeagueIds: prior.filter((p) => p.status === 'complete').map((p) => p.leagueId) }
}

/**
 * Marks this league's veterans from its history, just before a Whisperer draw. Skipped when the owner has
 * recorded a review. Only sets `isVeteran` to true (see above), and writes one audit row saying who and why.
 */
export async function applyVeteranHistory(
  db: Db,
  z: Pick<ZombieLeague, 'id' | 'leagueId' | 'universeId' | 'season'>,
): Promise<{ applied: false; reason: 'owner_review' } | { applied: true; veteranUserIds: string[]; priorLeagueIds: string[] }> {
  if (await hasOwnerVeteranReview(db, z.id)) return { applied: false, reason: 'owner_review' }
  const { veteranUserIds, priorLeagueIds } = await historyVeteranUserIds(db, z)
  const rosters = await db.roster.findMany({ where: { leagueId: z.leagueId }, select: { id: true, platformUserId: true } })
  const add = rosters.filter((r) => veteranUserIds.has(r.platformUserId)).map((r) => r.id)
  if (add.length) {
    await db.zombieLeagueTeam.updateMany({ where: { leagueId: z.leagueId, rosterId: { in: add } }, data: { isVeteran: true } })
  }
  const veterans = [...veteranUserIds].sort()
  await db.zombieAuditLog.create({
    data: {
      leagueId: z.leagueId,
      zombieLeagueId: z.id,
      eventType: 'whisperer_veteran_history',
      metadata: toPrismaJsonInput({ veteranUserIds: veterans, priorLeagueIds, qualification: 'one_complete_prior_universe_year' }),
    },
  })
  return { applied: true, veteranUserIds: veterans, priorLeagueIds }
}
