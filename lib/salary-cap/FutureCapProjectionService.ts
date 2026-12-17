/**
 * Future cap projection: multi-year cap hit and space (PROMPT 339). Deterministic only.
 */

import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import {
  contractCharges,
  getEffectiveCap,
  getTotalCapHitForRoster,
  type PracticeSquad,
} from './CapCalculationService'
import { prisma } from '@/lib/prisma'
import type { FutureCapYear, SalaryCapConfig } from './types'

/** Project from a single read of the league book. No speculative carry and no ledger writes. */
export function projectSalaryBook(
  config: SalaryCapConfig,
  firstYear: number,
  contracts: Array<{ playerId?: string; status: string; salary: number; yearSigned: number; yearsTotal: number; deadMoneyRemaining: unknown }>,
  credits: Array<{ capYear: number; rolloverUsed: number }>,
  squad?: PracticeSquad,
): FutureCapYear[] {
  const live = contracts.filter(c => ['active', 'tagged', 'option_exercised'].includes(c.status))
  const cuts = contracts.filter(c => c.status === 'cut')
  return Array.from({ length: Math.max(5, config.contractMaxYears) }, (_, offset) => {
    const capYear = firstYear + offset
    const { totalCapHit, deadMoneyHit, contractCount } = contractCharges(live, cuts, capYear, squad)
    const capCeiling = getEffectiveCap(config, capYear, credits.find(c => c.capYear === capYear)?.rolloverUsed ?? 0)
    return { capYear, capCeiling, totalCapHit, deadMoney: deadMoneyHit, contractCount,
      projectedSpace: capCeiling - totalCapHit - deadMoneyHit }
  })
}

export async function getFutureCapProjection(
  leagueId: string,
  rosterId: string,
  capYears: number[]
): Promise<FutureCapYear[]> {
  const config = await getSalaryCapConfig(leagueId)
  if (!config?.configId) return []
  const currentYear = config.season ?? new Date().getFullYear()
  const years = capYears.length ? capYears : [currentYear, currentYear + 1, currentYear + 2]
  const out: FutureCapYear[] = []
  const contracts = await prisma.playerContract.findMany({
    where: { leagueId, configId: config.configId, rosterId,
      status: { in: ['active', 'tagged', 'option_exercised'] } },
    select: { yearSigned: true, yearsTotal: true },
  })
  for (const capYear of years) {
    const { totalCapHit, deadMoneyHit } = await getTotalCapHitForRoster(
      config,
      rosterId,
      capYear
    )
    const ledger = await prisma.salaryCapTeamLedger.findUnique({
      where: { configId_rosterId_capYear: { configId: config.configId, rosterId, capYear } },
      select: { rolloverUsed: true },
    })
    const effectiveCap = getEffectiveCap(config, capYear, ledger?.rolloverUsed ?? 0)
    const projectedSpace = effectiveCap - totalCapHit - deadMoneyHit
    const contractCount = contracts.filter((contract) => contract.yearSigned <= capYear
      && contract.yearSigned + contract.yearsTotal > capYear).length
    out.push({
      capYear,
      capCeiling: effectiveCap,
      totalCapHit,
      deadMoney: deadMoneyHit,
      projectedSpace,
      contractCount,
    })
  }
  return out
}
