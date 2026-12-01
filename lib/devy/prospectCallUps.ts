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

/**
 * The pro ids of every rostered prospect the bridge has linked: the identity id plus its Rolling Insights and Sleeper ids,
 * the ids a draft board or waiver pool hands that man out under. Same translation as `loadCalledUpProspectIds` above (only
 * a TRANSLATED id counts), for every call-up sport. Used by a follow-up draft so the pro self of a prospect already on a
 * roster is not offered again (owner, 2026-11-30, dynasty list: "the same player on two teams, through a draft").
 */
export async function linkedProIdsForRosteredProspects(
  db: Pick<PrismaClient, 'playerIdentityMap' | 'sportsDataCache'>,
  sport: string,
  rosterPlayerIds: readonly string[],
): Promise<Set<string>> {
  const s = String(sport ?? '').trim().toUpperCase()
  const out = new Set<string>()
  if (!(CALL_UP_SPORTS as readonly string[]).includes(s)) return out
  const prospects = [...new Set(rosterPlayerIds.filter((id) => isCallUpProspectId(s, id)))]
  if (prospects.length === 0) return out
  const bridge = await bridgeRosterIdsToGameLogIds(db as never, [s], prospects)
  const identityIds = bridge.gameLogIds.filter((g) => {
    const rosterId = bridge.rosterIdFor(g)
    return Boolean(rosterId) && rosterId !== g
  })
  if (identityIds.length === 0) return out
  const rows = await (db.playerIdentityMap as unknown as {
    findMany(args: { where: { sport: string; id: { in: string[] } }; select: { id: true; rollingInsightsId: true; sleeperId: true } }): Promise<Array<{ id: string; rollingInsightsId: string | null; sleeperId: string | null }>>
  }).findMany({ where: { sport: s, id: { in: identityIds } }, select: { id: true, rollingInsightsId: true, sleeperId: true } })
  for (const r of rows) for (const id of [r.id, r.rollingInsightsId, r.sleeperId]) if (id) out.add(String(id))
  return out
}
