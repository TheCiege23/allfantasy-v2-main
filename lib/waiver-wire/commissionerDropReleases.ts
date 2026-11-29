/**
 * Players a COMMISSIONER dropped from a team (Commissioner Tools › Drop Player(s), owner 2026-11-29: "waivers like
 * Sleeper"). They go on waivers exactly as a manager's drop does.
 *
 * Why not a `WaiverTransaction`: that table requires an added player, and its readers (activity, transaction logs,
 * weekly drop limits) would count a commissioner action as the manager's own move. Guillotine chop releases have the
 * same problem and solved it with their own release rows (dropped-player-waivers.ts header); this does the same
 * without a migration, in `League.settings[COMMISSIONER_DROP_RELEASES_KEY]`, kept to the last 14 days on each write
 * (longer than any waiver period a league can set, so a hold is never cut short by the trim).
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

export const COMMISSIONER_DROP_RELEASES_KEY = 'commissioner_drop_releases'
const KEEP_MS = 14 * 24 * 3_600_000

export type CommissionerDropRelease = { playerId: string; rosterId: string; at: string }

export function readCommissionerDropReleases(settings: unknown): CommissionerDropRelease[] {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return []
  const raw = (settings as Record<string, unknown>)[COMMISSIONER_DROP_RELEASES_KEY]
  if (!Array.isArray(raw)) return []
  return raw.flatMap((r) => {
    if (!r || typeof r !== 'object') return []
    const o = r as Record<string, unknown>
    return typeof o.playerId === 'string' && typeof o.rosterId === 'string' && typeof o.at === 'string' && !Number.isNaN(Date.parse(o.at))
      ? [{ playerId: o.playerId, rosterId: o.rosterId, at: o.at }]
      : []
  })
}

/** `settings` with this release added and anything older than the keep window trimmed. */
export function withCommissionerDropRelease(settings: unknown, release: CommissionerDropRelease, now: Date = new Date()): Record<string, unknown> {
  const base = settings && typeof settings === 'object' && !Array.isArray(settings) ? { ...(settings as Record<string, unknown>) } : {}
  const keep = readCommissionerDropReleases(base).filter((r) => now.getTime() - Date.parse(r.at) < KEEP_MS)
  base[COMMISSIONER_DROP_RELEASES_KEY] = [...keep, release]
  return base
}

/** Record one release inside the caller's transaction (the drop's), on the league's latest settings. */
export async function recordCommissionerDropRelease(tx: Prisma.TransactionClient, leagueId: string, release: CommissionerDropRelease): Promise<void> {
  const league = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  await tx.league.update({ where: { id: leagueId }, data: { settings: withCommissionerDropRelease(league?.settings ?? null, release) as Prisma.InputJsonValue } })
}

/** The releases as drop rows (the shape the hold maths reads), since `since`, optionally only for `playerIds`. */
export async function loadCommissionerDropRows(
  leagueId: string,
  since: Date,
  playerIds?: readonly string[],
): Promise<Array<{ dropPlayerId: string; processedAt: Date; rosterId: string }>> {
  try {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    const wanted = playerIds ? new Set(playerIds) : null
    return readCommissionerDropReleases(league?.settings ?? null)
      .filter((r) => Date.parse(r.at) >= since.getTime() && (!wanted || wanted.has(r.playerId)))
      .map((r) => ({ dropPlayerId: r.playerId, processedAt: new Date(r.at), rosterId: r.rosterId }))
  } catch {
    // Unreadable: no commissioner hold this read, as for chop releases — never refuse every add in the league.
    return []
  }
}
