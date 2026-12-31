/**
 * Which season's stored projections are the current ones: the season calculated LAST, never the highest number.
 *
 * 🛑 THE HIGHEST SEASON ON FILE CAN BE A LEFTOVER. A run that names the season a year ahead writes new rows
 * beside the good ones, and when the next run goes back nothing refreshes or removes them. On 2026-12-30 that
 * was 7,983 college basketball rows from three days before and 1,050 hockey rows from October, and every
 * reader that took the highest season showed those instead of the morning's.
 *
 * A run writes one season for a whole sport, so its newest row names it. The trade board and the player
 * screen already read it this way (`sportPointsContext.ts`, `playerFinder.ts`); this is the same rule, in one
 * place, for everyone else.
 */

import type { PrismaClient } from '@prisma/client'

import { sharedRead } from './sharedReadCache'

type Db = Pick<PrismaClient, 'aFProjectionSnapshot'>

/** Newest first, for a reader that wants one player's current row out of several seasons'. */
export const CURRENT_PROJECTION_FIRST = [{ computedAt: 'desc' as const }, { season: 'desc' as const }]

/** Runs are daily, so a few minutes' reuse costs nothing and spares a read of every row the sport has. */
const SEASON_TTL_MS = 5 * 60 * 1000

/**
 * The season of the sport's newest season-long projection, or null when it has none. `sports` takes every name
 * a sport is filed under (`NCAAB`, `NCAABB`). Throws when the read fails, so each caller keeps its own answer.
 */
export function currentProjectionSeason(db: Db, sports: string | readonly string[]): Promise<number | null> {
  const names = typeof sports === 'string' ? [sports] : [...sports]
  return sharedRead('current-projection-season', names.join(','), SEASON_TTL_MS, async () => {
    const newest = await db.aFProjectionSnapshot.findFirst({
      where: { sport: names.length === 1 ? names[0] : { in: names }, week: null },
      orderBy: CURRENT_PROJECTION_FIRST,
      select: { season: true },
    })
    return newest?.season ?? null
  })
}

/** The same choice from rows grouped by sport and season, for a caller that wants every sport in one read. */
export function currentSeasonBySport(
  groups: ReadonlyArray<{ sport: string; season: number; _max: { computedAt: Date | null } }>,
): Map<string, number> {
  const newest = new Map<string, { season: number; at: number }>()
  for (const group of groups) {
    const sport = String(group.sport ?? '').trim().toUpperCase()
    const at = group._max.computedAt?.getTime()
    if (!sport || at == null || !Number.isFinite(group.season)) continue
    const held = newest.get(sport)
    if (!held || at > held.at || (at === held.at && group.season > held.season)) newest.set(sport, { season: group.season, at })
  }
  return new Map([...newest].map(([sport, { season }]) => [sport, season]))
}
