/**
 * C2C taxi-lock mode resolution. Commissioners pick a high-level mode and
 * the resolver computes a concrete lock timestamp from sport schedule data.
 * No new Prisma fields — the mode lives in League.settings.c2cTaxiLockMode.
 */

import { prisma } from '@/lib/prisma'
import { fromZonedTime } from 'date-fns-tz'
import { ensureDailySportSeasonStart } from '@/lib/season-week/deriveDailySportSeasonStart'

export type TaxiLockMode = 'preseason' | 'start_of_season' | 'no_limit'

const TAXI_LOCK_MODES: readonly TaxiLockMode[] = [
  'preseason',
  'start_of_season',
  'no_limit',
] as const

export function isTaxiLockMode(x: unknown): x is TaxiLockMode {
  return typeof x === 'string' && (TAXI_LOCK_MODES as readonly string[]).includes(x)
}

interface ResolvedTaxiLock {
  mode: TaxiLockMode
  /** null when mode === 'no_limit'; otherwise the concrete lock timestamp. */
  lockedAt: Date | null
  /** true when now is past lockedAt (always false for 'no_limit'). */
  isLocked: boolean
}

/**
 * An explicit deadline wins. Otherwise use the recorded season opener, with
 * automatic locking pending until the schedule supplies opening-day evidence.
 */
export async function resolveTaxiLock(leagueId: string, now = new Date()): Promise<ResolvedTaxiLock> {
  const [league, c2c] = await Promise.all([
    prisma.league.findUnique({
      where: { id: leagueId },
      select: { sport: true, settings: true, season: true },
    }),
    prisma.c2CLeague.findUnique({
      where: { leagueId },
      select: { taxiLockDeadline: true },
    }),
  ])

  const modeRaw = (league?.settings as Record<string, unknown> | null)?.c2cTaxiLockMode
  const mode: TaxiLockMode = isTaxiLockMode(modeRaw) ? modeRaw : 'no_limit'

  if (mode === 'no_limit') {
    return { mode, lockedAt: null, isLocked: false }
  }

  // Explicit custom date wins when set.
  if (c2c?.taxiLockDeadline) {
    return {
      mode,
      lockedAt: c2c.taxiLockDeadline,
      isLocked: c2c.taxiLockDeadline.getTime() <= now.getTime(),
    }
  }

  const sport = league?.sport
  const season = league?.season
  if (!sport || season == null) return { mode, lockedAt: null, isLocked: false }

  let start: Date | null = null
  if (sport === 'NBA' || sport === 'NCAAB') {
    // Daily sports use the verified Eastern opening day. Calendar-year labels in
    // game rows can place the prior season's January games in this season.
    const opening = await ensureDailySportSeasonStart(sport, season, { db: prisma, now })
    if (!opening.estimated && opening.opener) start = fromZonedTime(opening.opener + 'T00:00:00', 'America/New_York')
  } else {
    const opener = await prisma.sportsGame.findFirst({
      where: { sport, season, seasonType: 'regular', startTime: { not: null }, ...(sport === 'NFL' ? { week: 1 } : {}) },
      orderBy: { startTime: 'asc' },
      select: { startTime: true },
    })
    start = opener?.startTime ?? null
  }
  if (!start) return { mode, lockedAt: null, isLocked: false }
  const locked = mode === 'preseason' ? new Date(start.getTime() - 7 * 24 * 60 * 60 * 1000) : start
  return { mode, lockedAt: locked, isLocked: locked.getTime() <= now.getTime() }
}
