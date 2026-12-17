/**
 * WHICH SEASON a Guilly league's chop state belongs to (2026-12-15).
 *
 * Three pieces of chop state were kept per LEAGUE, so a league's second season inherited its first: "has the first
 * chop happened" (./guillotineFirstChopWeek.ts) counted every chop the league ever had, the re-entry draft's run
 * record (./reentryDraft.ts) was keyed by week alone, and the "week already chopped" check read whichever Guilly
 * season was newest. Each of them now asks this for the league's CURRENT season:
 *
 *   - The newest `GuillotineSeason` is the current one...
 *   - ...unless the league has a newer `RedraftSeason` (a later year) that has no Guilly season yet. That is a league
 *     that has been renewed and has not drafted: `ensureGuillotineSeason` only creates the Guilly season after the
 *     draft. Nothing has been chopped in that season, whatever last season's rows say.
 *
 * ⚠ `since` IS NULL FOR A LEAGUE'S FIRST SEASON, ON PURPOSE. Leagues that were chopped before `GuillotineSeason`
 * rows existed have chop records older than their only season row, so bounding by that row's creation time would
 * report "no chop yet" in the middle of a season. A league with one season counts every record, exactly as before;
 * only a league with an earlier season is bounded, by the same instant `ensureGuillotineSeason` clears last
 * season's chops at.
 *
 * Reads only. Never throws: null means "could not tell", and every caller then keeps its old per-league meaning.
 */
import { prisma } from '@/lib/prisma'

export type GuillySeasonScope = {
  /** The current season's `GuillotineSeason.id`; null when that season has no Guilly season yet. */
  seasonId: string | null
  /** When that Guilly season row was created; null without one. */
  seasonStartedAt: Date | null
  /** The last period the chop engine recorded this season (0 before the first). */
  currentScoringPeriod: number
  /** Chop records dated before this belong to an earlier season. Null: nothing to exclude, every record counts. */
  since: Date | null
  /** The league has moved on to a newer season that has no Guilly season yet (renewed, not drafted). */
  notStarted: boolean
}

type FindFirst = (args: Record<string, unknown>) => Promise<Record<string, unknown> | null>

/** The two reads this needs. Both optional, so a caller's narrow test double simply reads as "could not tell". */
export type GuillySeasonScopeDb = {
  guillotineSeason?: { findFirst: FindFirst }
  redraftSeason?: { findFirst: FindFirst }
}

const asDate = (v: unknown): Date | null => (v instanceof Date && Number.isFinite(v.getTime()) ? v : null)
const asInt = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null)
const asId = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

export async function resolveGuillySeasonScope(
  leagueId: string,
  db: GuillySeasonScopeDb = prisma as unknown as GuillySeasonScopeDb,
): Promise<GuillySeasonScope | null> {
  try {
    if (!db.guillotineSeason) return null
    const latest = await db.guillotineSeason.findFirst({
      where: { leagueId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, season: true, redraftSeasonId: true, createdAt: true, currentScoringPeriod: true },
    })
    if (!latest) return null

    // Renewed and not drafted: a later-year season exists and the newest Guilly season is not its own.
    const newest = db.redraftSeason
      ? await db.redraftSeason
          .findFirst({ where: { leagueId }, orderBy: [{ season: 'desc' }, { createdAt: 'desc' }], select: { id: true, season: true, createdAt: true } })
          .catch(() => null)
      : null
    const latestYear = asInt(latest.season)
    const newestYear = asInt(newest?.season)
    if (newest && latestYear != null && newestYear != null && newestYear > latestYear && asId(newest.id) !== asId(latest.redraftSeasonId)) {
      return { seasonId: null, seasonStartedAt: null, currentScoringPeriod: 0, since: asDate(newest.createdAt), notStarted: true }
    }

    const id = asId(latest.id)
    const startedAt = asDate(latest.createdAt)
    const earlier = id && startedAt
      ? await db.guillotineSeason.findFirst({ where: { leagueId, id: { not: id }, createdAt: { lt: startedAt } }, select: { id: true } }).catch(() => null)
      : null
    return {
      seasonId: id,
      seasonStartedAt: startedAt,
      currentScoringPeriod: asInt(latest.currentScoringPeriod) ?? 0,
      since: earlier ? startedAt : null,
      notStarted: false,
    }
  } catch {
    return null
  }
}

/**
 * The season a re-entry run record is checked against (./reentryDraft.ts `reentryRunForSeason`). Null when the
 * season could not be told, so the record keeps its old meaning (it counts as stored).
 */
export function reentrySeasonRef(scope: GuillySeasonScope | null): { seasonId: string | null; startedAt: Date | null } | null {
  if (!scope) return null
  if (scope.notStarted) return { seasonId: null, startedAt: null }
  return scope.seasonId ? { seasonId: scope.seasonId, startedAt: scope.seasonStartedAt } : null
}
