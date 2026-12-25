/**
 * A college football prospect's NFL player, by id.
 *
 * The daily classification (`resolveSleeperGraduation` in lib/devy-classification.ts) matches a prospect to one NFL
 * player by name, position AND college, and stores his Sleeper id on `DevyPlayer.sleeperId`. That is the id a native NFL
 * league's rosters, pool and scoring use, so there is nothing left to look up, only to check: the id must belong to an
 * NFL player we know, under the same name, and no two prospects may claim him. The name only ever refuses.
 */
import type { PrismaClient } from '@prisma/client'
import { playerNamesAgree } from '@/lib/player-identity/externalIdNamespace'

export type NflLinkRefusal =
  /** No NFL player is matched to him yet. Asked again next time. */
  | 'no_nfl_player'
  | 'more_than_one'
  | 'name_differs'

export type NflProLinks = { proIdByProspect: Map<string, string>; refused: Map<string, NflLinkRefusal> }

export async function resolveNflProLinks(
  db: Pick<PrismaClient, 'playerIdentityMap'>,
  prospects: ReadonlyArray<{ id: string; name: string | null; sleeperId: string | null }>,
): Promise<NflProLinks> {
  const out: NflProLinks = { proIdByProspect: new Map(), refused: new Map() }
  const claims = new Map<string, number>()
  for (const { sleeperId } of prospects) if (sleeperId) claims.set(sleeperId, (claims.get(sleeperId) ?? 0) + 1)
  const known = claims.size
    ? await db.playerIdentityMap.findMany({
        where: { sport: 'NFL', sleeperId: { in: [...claims.keys()] } },
        select: { sleeperId: true, canonicalName: true },
      })
    : []
  const nameOf = new Map(known.map((r) => [r.sleeperId, r.canonicalName]))
  for (const p of prospects) {
    const name = p.sleeperId ? nameOf.get(p.sleeperId) : undefined
    if (!p.sleeperId || name === undefined) out.refused.set(p.id, 'no_nfl_player')
    else if (claims.get(p.sleeperId)! > 1) out.refused.set(p.id, 'more_than_one')
    else if (!playerNamesAgree(p.name, name)) out.refused.set(p.id, 'name_differs')
    else out.proIdByProspect.set(p.id, p.sleeperId)
  }
  return out
}
