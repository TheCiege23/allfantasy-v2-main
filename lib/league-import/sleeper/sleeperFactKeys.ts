import { prisma } from '@/lib/prisma'

/**
 * A Sleeper transaction can belong to several AllFantasy imports of the same
 * dynasty. Keep an old unscoped key only on its original league. New keys
 * include the internal league ID even if two imports start simultaneously.
 */
export async function sleeperFactKeys(leagueId: string, legacyKeys: string[]) {
  const owned = new Set<string>()
  const unique = [...new Set(legacyKeys)]
  for (let offset = 0; offset < unique.length; offset += 1000) {
    const existing = await prisma.transactionFact.findMany({
      where: { leagueId, transactionId: { in: unique.slice(offset, offset + 1000) } },
      select: { transactionId: true },
    })
    for (const row of existing) owned.add(row.transactionId)
  }
  return (key: string) => owned.has(key) ? key : key + ':' + leagueId
}
