import 'server-only'

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

/** Latest manager-authored actions for native rosters. Automated writes are excluded. */
export type OwnerActionRoster = {
  id: string
  leagueId: string
  platformUserId: string | null
  managerUserId?: string | null
  redraftRosterId?: string | null
}

/** One grouped read: the latest time `actorUserId` did this on `rosterId` (actor null = not recorded). */
export type ActionMax = { rosterId: string; actorUserId: string | null; at: Date | null }

/**
 * PURE. Fold the action reads into one latest time per roster. A row whose actor is recorded counts only
 * when it is the team's own manager; a row with no actor column (redraft claims, trade proposals — both
 * owner-gated where they are made) counts as the team's.
 */
export function foldOwnerLastActions(
  rosters: readonly OwnerActionRoster[],
  reads: { byActor: readonly ActionMax[]; byRedraftActor: readonly ActionMax[]; owned?: readonly ActionMax[]; ownedRedraft: readonly ActionMax[] },
): Map<string, Date | null> {
  const out = new Map<string, Date | null>(rosters.map((r) => [r.id, null]))
  const owners = new Map(rosters.map((r) => [r.id, new Set([r.platformUserId, r.managerUserId].filter((x): x is string => Boolean(x && x.trim())))]))
  const byRedraft = new Map(rosters.filter((r) => r.redraftRosterId).map((r) => [r.redraftRosterId!, r.id]))
  const bump = (rosterId: string | undefined, at: Date | null) => {
    if (!rosterId || !at || !out.has(rosterId)) return
    const prev = out.get(rosterId)
    if (!prev || at.getTime() > prev.getTime()) out.set(rosterId, at)
  }
  for (const r of reads.byActor) if (r.actorUserId && owners.get(r.rosterId)?.has(r.actorUserId)) bump(r.rosterId, r.at)
  for (const r of reads.byRedraftActor) {
    const id = byRedraft.get(r.rosterId)
    if (id && r.actorUserId && owners.get(id)?.has(r.actorUserId)) bump(id, r.at)
  }
  for (const r of reads.owned ?? []) bump(r.rosterId, r.at)
  for (const r of reads.ownedRedraft) bump(byRedraft.get(r.rosterId), r.at)
  return out
}

const at = (v: unknown): Date | null => (v instanceof Date && Number.isFinite(v.getTime()) ? v : null)

/** A failed source leaves activity unmeasured so partial data cannot flag a manager as inactive. */
export async function loadOwnerLastActions(rosters: readonly OwnerActionRoster[]): Promise<Map<string, Date | null>> {
  if (rosters.length === 0) return new Map()
  const ids = rosters.map((r) => r.id)
  const leagueIds = [...new Set(rosters.map((r) => r.leagueId))]
  const redraftIds = rosters.map((r) => r.redraftRosterId).filter((x): x is string => Boolean(x))
  const none: ActionMax[] = []

  let incomplete = false
  const safe = async (fn: () => Promise<ActionMax[]>): Promise<ActionMax[]> => {
    try {
      return await fn()
    } catch {
      incomplete = true
      return none
    }
  }
  const [saves, redraftSaves, claims, redraftClaims, trades, redraftTrades] = await Promise.all([
    safe(async () =>
      (
        await prisma.afRosterMoveHistory.groupBy({
          by: ['rosterId', 'actorUserId'],
          where: { leagueId: { in: leagueIds }, rosterId: { in: ids }, source: 'user_save' },
          _max: { createdAt: true },
        })
      ).map((r) => ({ rosterId: r.rosterId, actorUserId: r.actorUserId, at: at(r._max.createdAt) })),
    ),
    redraftIds.length
      ? safe(async () =>
          (
            await prisma.redraftRosterMoveHistory.groupBy({
              by: ['rosterId', 'actorUserId'],
              where: { leagueId: { in: leagueIds }, rosterId: { in: redraftIds }, source: 'user' },
              _max: { createdAt: true },
            })
          ).map((r) => ({ rosterId: r.rosterId, actorUserId: r.actorUserId, at: at(r._max.createdAt) })),
        )
      : none,
    // Raw for the JSON test: autopilot's claims carry the owner's id and are told apart only by their metadata.
    safe(async () =>
      (
        await prisma.$queryRaw<Array<{ rosterId: string; actorUserId: string | null; at: Date | null }>>(Prisma.sql`
          SELECT "rosterId", "userId" AS "actorUserId", MAX("createdAt") AS "at"
          FROM waiver_claims
          WHERE "rosterId" = ANY(${ids}::text[])
            AND COALESCE(metadata->>'source', '') <> 'chimmy_autopilot'
          GROUP BY "rosterId", "userId"`)
      ).map((c) => ({ rosterId: c.rosterId, actorUserId: c.actorUserId, at: at(c.at) })),
    ),
    redraftIds.length
      ? safe(async () =>
          (await prisma.redraftWaiverClaim.groupBy({ by: ['rosterId'], where: { rosterId: { in: redraftIds } }, _max: { submittedAt: true } })).map((r) => ({
            rosterId: r.rosterId,
            actorUserId: null,
            at: at(r._max.submittedAt),
          })),
        )
      : none,
    safe(async () =>
      (await prisma.afLeagueTrade.groupBy({ by: ['proposerRosterId', 'proposedByUserId'], where: { proposerRosterId: { in: ids } }, _max: { createdAt: true } })).map((r) => ({
        rosterId: r.proposerRosterId,
        actorUserId: r.proposedByUserId,
        at: at(r._max.createdAt),
      })),
    ),
    redraftIds.length
      ? safe(async () =>
          (await prisma.redraftTradeProposal.groupBy({ by: ['proposerRosterId'], where: { proposerRosterId: { in: redraftIds } }, _max: { createdAt: true } })).map(
            (r) => ({ rosterId: r.proposerRosterId, actorUserId: null, at: at(r._max.createdAt) }),
          ),
        )
      : none,
  ])

  if (incomplete) return new Map()
  return foldOwnerLastActions(rosters, {
    byActor: [...saves, ...claims, ...trades],
    byRedraftActor: redraftSaves,
    ownedRedraft: [...redraftClaims, ...redraftTrades],
  })
}
