/**
 * ESPN's NBA, NHL and MLB team rosters as we last read them: one stored row per team, written by
 * `lib/espn/proEspnHeadshotIngest.ts` as it rotates through each league. Stored rows only, no provider call.
 */
import type { PrismaClient } from '@prisma/client'
import type { EspnProSport } from './espnProHeadshots'

export const espnProRosterKey = (sport: EspnProSport, teamId: string) => `espn:pro:roster:${sport}:${teamId}`

export type ProRosterAthlete = { name: string; team: string | null; observedAt: string }

/** Everyone on a stored, unexpired team roster, by ESPN athlete id. A traded player keeps the later sighting. */
export async function proRosterAthletes(
  db: Pick<PrismaClient, 'sportsDataCache'>,
  sport: EspnProSport,
  now: Date,
): Promise<Map<string, ProRosterAthlete>> {
  const rows = await db.sportsDataCache.findMany({
    where: { cacheKey: { startsWith: espnProRosterKey(sport, '') }, expiresAt: { gt: now } },
    select: { data: true },
  })
  const out = new Map<string, ProRosterAthlete>()
  for (const { data } of rows) {
    const d = data as { team?: unknown; observedAt?: unknown; athletes?: unknown } | null
    if (!d || typeof d.observedAt !== 'string' || !Array.isArray(d.athletes)) continue
    for (const a of d.athletes as Array<{ id?: unknown; fullName?: unknown } | null>) {
      if (typeof a?.id !== 'string' || !/^\d+$/.test(a.id) || typeof a.fullName !== 'string') continue
      const seen = out.get(a.id)
      if (seen && seen.observedAt >= d.observedAt) continue
      out.set(a.id, { name: a.fullName, team: typeof d.team === 'string' ? d.team : null, observedAt: d.observedAt })
    }
  }
  return out
}
