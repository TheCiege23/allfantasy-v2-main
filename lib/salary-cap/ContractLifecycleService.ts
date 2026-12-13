/**
 * Contract lifecycle: expiration, year decrement, status transitions (PROMPT 339). Deterministic only.
 */

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'

/** Process contract expirations for a cap year: mark expired contracts. */
export async function processExpirations(leagueId: string, capYear: number, db: Prisma.TransactionClient = prisma, knownConfigId?: string): Promise<{ processed: number }> {
  const configId = knownConfigId ?? (await getSalaryCapConfig(leagueId, db))?.configId
  if (!configId) return { processed: 0 }
  const contracts = await db.playerContract.findMany({
    where: {
      leagueId, configId,
      status: { in: ['active', 'tagged', 'option_exercised'] },
      yearSigned: { lte: capYear },
    },
    select: { id: true, yearsTotal: true, contractYear: true, yearSigned: true },
  })
  const ids = contracts.filter(c => capYear >= c.yearSigned + c.yearsTotal).map(c => c.id)
  if (!ids.length) return { processed: 0 }
  const { count } = await db.playerContract.updateMany({
    where: { leagueId, configId, id: { in: ids }, status: { in: ['active', 'tagged', 'option_exercised'] } },
    data: { status: 'expired' },
  })
  return { processed: count }
}

/** Decrement contract years for a new season (advance contractYear where still active). */
export async function decrementContractYears(leagueId: string, newCapYear: number, db: Prisma.TransactionClient = prisma, knownConfigId?: string): Promise<{ updated: number }> {
  const configId = knownConfigId ?? (await getSalaryCapConfig(leagueId, db))?.configId
  if (!configId) return { updated: 0 }
  const contracts = await db.playerContract.findMany({
    where: {
      leagueId, configId,
      status: { in: ['active', 'tagged', 'option_exercised'] },
      yearSigned: { lt: newCapYear },
    },
    select: { id: true, yearSigned: true, yearsTotal: true, contractYear: true },
  })
  let updated = 0
  for (const c of contracts) {
    const contractYear = newCapYear - c.yearSigned + 1
    if (contractYear <= c.yearsTotal && c.contractYear < contractYear) {
      const { count } = await db.playerContract.updateMany({
        where: { id: c.id, leagueId, configId, contractYear: c.contractYear, status: { in: ['active', 'tagged', 'option_exercised'] } },
        data: { contractYear },
      })
      updated += count
    }
  }
  return { updated }
}
