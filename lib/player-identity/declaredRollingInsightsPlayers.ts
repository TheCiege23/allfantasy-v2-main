import 'server-only'

import { prisma } from '@/lib/prisma'
import { declaredRollingInsightsIds } from './declaredRollingInsightsId'

/** The `PlayerIdentityMap` row a declared roster id (`rolling_insights:<id>`) names. */
export type DeclaredRollingInsightsPlayer = {
  rollingInsightsId: string
  canonicalName: string
  position: string | null
  currentTeam: string | null
  sleeperId: string | null
  cfbdId: string | null
}

/**
 * Declared roster ids → our record of each player, keyed by the ROSTER id.
 *
 * One read, scoped to the league's sport: the same number is a different man in another sport. An id two records
 * share names nobody, as everywhere else. A list with no declared id costs no read, so a caller may ask for any
 * platform. Throws on a failed read; what that means is the caller's to say.
 */
export async function readDeclaredRollingInsightsPlayers(
  sport: string,
  rosterIds: Iterable<unknown>,
): Promise<Map<string, DeclaredRollingInsightsPlayer>> {
  const declared = declaredRollingInsightsIds(rosterIds)
  const out = new Map<string, DeclaredRollingInsightsPlayer>()
  if (declared.size === 0) return out
  const rows = await prisma.playerIdentityMap.findMany({
    where: { sport, rollingInsightsId: { in: [...declared.keys()] } },
    select: { rollingInsightsId: true, canonicalName: true, position: true, currentTeam: true, sleeperId: true, cfbdId: true },
  })
  const shared = new Set<string>()
  for (const row of rows) {
    const rosterId = row.rollingInsightsId ? declared.get(row.rollingInsightsId) : undefined
    if (!rosterId) continue
    if (out.has(rosterId)) shared.add(rosterId)
    out.set(rosterId, { ...row, rollingInsightsId: row.rollingInsightsId! })
  }
  for (const rosterId of shared) out.delete(rosterId)
  return out
}
