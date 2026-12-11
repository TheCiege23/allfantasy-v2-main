import { prisma } from '@/lib/prisma'
import { getSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { getEffectiveCap } from '@/lib/salary-cap/CapCalculationService'
import type { ChecklistItem } from './weeklyChecklist'

export async function salaryChecklist(leagueId: string, now: Date): Promise<ChecklistItem[]> {
  const config = await getSalaryCapConfig(leagueId)
  if (!config?.configId) return []
  const capYear = config.season ?? now.getUTCFullYear()
  const configId = config.configId
  const [contracts, ledgers] = await Promise.all([
    prisma.playerContract.findMany({ where: { leagueId, configId, yearSigned: { lte: capYear },
      status: { in: ['active', 'tagged', 'option_exercised', 'cut'] } },
      select: { rosterId: true, yearSigned: true, yearsTotal: true, salary: true, status: true, deadMoneyRemaining: true } }),
    prisma.salaryCapTeamLedger.findMany({ where: { leagueId, configId, capYear }, select: { rosterId: true, rolloverUsed: true } }),
  ])
  const used = new Map<string, number>()
  let expiring = 0
  for (const row of contracts) {
    const end = row.yearSigned + row.yearsTotal
    const dead = row.deadMoneyRemaining as Record<string, number> | null
    const hit = row.status === 'cut' ? dead?.[capYear] ?? 0 : end > capYear ? row.salary : 0
    if (row.status !== 'cut' && end === capYear + 1) expiring++
    used.set(row.rosterId, (used.get(row.rosterId) ?? 0) + hit)
  }
  const over = [...used].filter(([id, hit]) => hit > getEffectiveCap(config, capYear, ledgers.find(l => l.rosterId === id)?.rolloverUsed ?? 0)).length
  const href = '/league/' + encodeURIComponent(leagueId) + '?tab=salary_cap'
  const items: ChecklistItem[] = [
    { id: 'cap_space', href, status: over ? 'todo' : 'done', title: { en: 'Salary cap', es: 'Tope salarial' },
      detail: { en: over + ' teams over the cap.', es: over + ' equipos por encima del tope.' } },
    { id: 'cap_contracts', href, status: expiring ? 'heads_up' : 'done', title: { en: 'Expiring contracts', es: 'Contratos por vencer' },
      detail: { en: expiring + ' expire in ' + capYear + '. Phase: ' + (config.offseasonPhase ?? 'regular season') + '.',
        es: expiring + ' vencen en ' + capYear + '.' } },
  ]
  if (config.rolloverEnabled) items.push({
    id: 'cap_rollover', href, status: config.offseasonPhase === 'rollover' ? 'done' : 'heads_up',
    title: { en: 'Rollover reminder', es: 'Recordatorio de traspaso' },
    detail: { en: 'Review unused cap room on April 1. Commissioner approval is required. Limit $' + config.rolloverMax + '.',
      es: 'Revisa el saldo el 1 de abril. Límite $' + config.rolloverMax + '.' },
  })
  return items
}
