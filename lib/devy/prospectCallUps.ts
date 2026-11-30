import 'server-only'

import type { PrismaClient } from '@prisma/client'
import { bridgeRosterIdsToGameLogIds } from '@/lib/redraft/rosterGameLogIdBridge'
import { isFantraxProspectId } from '@/lib/redraft/offseason/placeDraftedRookiesOnTaxi'

/** The sports whose prospects come from Fantrax (minors, juniors, unsigned) and can be called up. */
export const CALL_UP_SPORTS = ['MLB', 'NHL'] as const

/**
 * Which of these rostered Fantrax prospects have been CALLED UP (owner, 2026-11-30: MLB/NHL devy phase 1, "a 'Called
 * up!' flag when a taxi/bench prospect reaches the majors/NHL, with a one-tap promote").
 *
 * A prospect is drafted as `fantrax:<id>`. Once he reaches a major-league/NHL roster, the weekly Fantrax identity job
 * writes that id onto his registry identity, and the scoring bridge starts scoring him. "Called up" is exactly that
 * link, read through the SAME bridge (`bridgeRosterIdsToGameLogIds`) — so the flag and his first points arrive
 * together, and a link the bridge refuses (two identities carrying one Fantrax id) does not flag him either.
 * Read-time only; nothing is stored or renamed.
 */
export async function loadCalledUpProspectIds(
  db: Pick<PrismaClient, 'playerIdentityMap'>,
  sport: string,
  rosterPlayerIds: readonly string[],
): Promise<string[]> {
  const s = String(sport ?? '').trim().toUpperCase()
  if (!(CALL_UP_SPORTS as readonly string[]).includes(s)) return []
  const prospects = [...new Set(rosterPlayerIds.filter(isFantraxProspectId))]
  if (prospects.length === 0) return []
  const bridge = await bridgeRosterIdsToGameLogIds(db as never, [s], prospects)
  const linked = new Set(bridge.gameLogIds.map((g) => bridge.rosterIdFor(g)).filter((id): id is string => Boolean(id)))
  return prospects.filter((id) => linked.has(id))
}
