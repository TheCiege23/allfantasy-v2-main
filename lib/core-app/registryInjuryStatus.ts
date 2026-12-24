import 'server-only'

import { isDailyFormSport } from '@/lib/projections/dailySportForm'
import { readInjuryStatusById } from './injuryStatusById'

/** Where a lineup files the status of a player with no Sleeper id. The prefix keeps him clear of every Sleeper id. */
export const registryStatusKey = (rosterId: string) => `roster:${rosterId}`

/**
 * Current injury designations for lineup players we know by their registry row instead of a Sleeper id: a Fantrax or a
 * connected Yahoo league of basketball, hockey or baseball. Keyed by the roster's own id.
 *
 * 🛑 THESE PLAYERS HAD NO INJURY READ AT ALL. Every lineup reads injuries through Sleeper ids, and a registry player
 * outside the NFL has none, so a starter who was Out kept his full projection. The feed covers all three sports.
 *
 * ⚠ PASS THE CLUB AS THE REGISTRY WRITES IT ("BOSTON BRUINS"), not a code: outside the NFL and NBA the matcher compares
 * club names as they are, and the feed writes full names too. Other sports have no feed and get an empty map.
 */
export async function readRegistryInjuryStatus(
  sport: string,
  players: Iterable<{ id: string; name: string | null; position: string | null; team: string | null }>,
  onDetail?: (id: string, detail: string) => void,
): Promise<Map<string, string>> {
  const key = String(sport ?? '').trim().toUpperCase()
  if (!isDailyFormSport(key)) return new Map()
  const named = [...players].filter((p): p is typeof p & { name: string } => Boolean(p.name?.trim()))
  if (named.length === 0) return new Map()
  return readInjuryStatusById(
    key,
    new Map(named.map((p) => [p.id, [p.name]])),
    new Map(named.map((p) => [p.id, p.team])),
    new Map(named.map((p) => [p.id, p.position])),
    onDetail,
  )
}
