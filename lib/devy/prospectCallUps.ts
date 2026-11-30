import 'server-only'

import type { PrismaClient } from '@prisma/client'
import { bridgeRosterIdsToGameLogIds } from '@/lib/redraft/rosterGameLogIdBridge'
import { isFantraxProspectId, isSoccerYouthDraftId } from '@/lib/redraft/offseason/placeDraftedRookiesOnTaxi'

/**
 * The sports whose drafted prospects can be called up: MLB/NHL Fantrax prospects (minors, juniors, unsigned), and
 * SOCCER Premier League 2 youth (`apifootball:<id>`, owner 2026-11-30), linked by `linkSoccerYouthIdentities.ts`.
 */
export const CALL_UP_SPORTS = ['MLB', 'NHL', 'SOCCER'] as const

function isCallUpProspectId(sport: string, id: string): boolean {
  return sport === 'SOCCER' ? isSoccerYouthDraftId(id) : isFantraxProspectId(id)
}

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
  db: Pick<PrismaClient, 'playerIdentityMap' | 'sportsDataCache'>,
  sport: string,
  rosterPlayerIds: readonly string[],
): Promise<string[]> {
  const s = String(sport ?? '').trim().toUpperCase()
  if (!(CALL_UP_SPORTS as readonly string[]).includes(s)) return []
  const prospects = [...new Set(rosterPlayerIds.filter((id) => isCallUpProspectId(s, id)))]
  if (prospects.length === 0) return []
  const bridge = await bridgeRosterIdsToGameLogIds(db as never, [s], prospects)
  // 🛑 ONLY A TRANSLATED ID COUNTS. The bridge maps every roster id to ITSELF as well (a bare id may already be a
  // game-log id), so `rosterIdFor(prospectId) === prospectId` is true for every prospect, linked or not. Counting that
  // flagged every rostered prospect "Called up!" (shipped in #4428; caught 2026-11-30 against the real bridge).
  const linked = new Set(
    bridge.gameLogIds
      .map((g) => ({ g, rosterId: bridge.rosterIdFor(g) }))
      .filter((e): e is { g: string; rosterId: string } => Boolean(e.rosterId) && e.g !== e.rosterId)
      .map((e) => e.rosterId),
  )
  return prospects.filter((id) => linked.has(id))
}
