import { getSalaryCapConfig } from '../SalaryCapLeagueConfig'
import { getOrCreateLedger } from '../CapCalculationService'
import { formatCapMoney } from '../capMoney'
import { getCurrentUserRosterIdForLeague } from '@/lib/live-draft-engine/auth'
import { prisma } from '@/lib/prisma'

function normalizeName(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
}

/** Reads a league already authorized by the Chimmy league resolver. */
export async function buildSalaryCapContextForChimmy(
  leagueId: string,
  userId: string,
  message = '',
): Promise<string> {
  const config = await getSalaryCapConfig(leagueId)
  if (!config) return ''
  if (!config.configId) return '[SALARY CAP] The commissioner has not saved this league’s contract rules.'

  const capYear = config.season ?? new Date().getFullYear()
  const userRosterId = await getCurrentUserRosterIdForLeague(leagueId, userId)
  const isContractQuestion = /\b(contract|contracts|years|expire[sd]?|salary|tagged)\b/i.test(message)
  const [ledger, contracts] = await Promise.all([
    userRosterId ? getOrCreateLedger(config, userRosterId, capYear) : null,
    isContractQuestion ? prisma.playerContract.findMany({
      where: { leagueId, configId: config.configId, yearSigned: { lte: capYear },
        status: { in: ['active', 'tagged', 'option_exercised'] } },
      select: { playerId: true, rosterId: true, playerName: true, salary: true, yearsTotal: true, yearSigned: true, status: true },
    }) : [],
  ])

  const normalizedMessage = ' ' + normalizeName(message) + ' '
  const active = contracts.filter(c => c.yearSigned + c.yearsTotal > capYear)
  const named = active.filter(c => c.playerName && normalizedMessage.includes(' ' + normalizeName(c.playerName) + ' '))
  const matched = named.length ? named : active.filter(c => c.rosterId === userRosterId).slice(0, 30)
  const contractLines = matched.map(c => {
    const remaining = c.yearSigned + c.yearsTotal - capYear
    return JSON.stringify({ player: c.playerName ?? c.playerId, salary: c.salary,
      seasonsLeftIncludingCurrent: remaining, lastSeason: c.yearSigned + c.yearsTotal - 1,
      onYourRoster: c.rosterId === userRosterId, status: c.status })
  })

  return [
    '[SALARY CAP LEAGUE — confirmed rules and records]',
    `League cap year: ${capYear}. Base cap: ${formatCapMoney(config.startupCap)} at startup, with ${config.capGrowthPercent}% annual cap growth.`,
    ledger ? `Your cap charges: ${formatCapMoney(ledger.totalCapHit)} in salaries and ${formatCapMoney(ledger.deadMoneyHit)} in dead money. ${ledger.capSpace < 0 ? 'You are over the cap by' : 'Available cap space:'} ${formatCapMoney(Math.abs(ledger.capSpace))}.` : 'Your roster is not linked to this league.',
    config.capFloorEnabled && config.capFloorAmount != null ? `The salary floor is ${formatCapMoney(config.capFloorAmount)}.` : '',
    'An offer that fails the cap or floor check cannot settle. There is no automatic fine or points deduction in the salary-cap engine. Apply any separate penalty only if it appears in this league’s verified rules.',
    config.deadMoneyEnabled ? `An active-roster cut retains this season’s full salary and charges ${config.deadMoneyPercentPerYear}% of salary per later contract year as one charge next season. Each charge rounds up.` : 'Dead money is disabled.',
    config.rolloverEnabled ? `Up to ${formatCapMoney(config.rolloverMax)} of unused cap space can roll forward.` : 'Rollover is disabled.',
    `Extensions are ${config.extensionsEnabled ? `enabled: a contract in its final season can add 1-${Math.max(0, Math.min(3, config.contractMaxYears - 1))} seasons, one extension per team per season, and the new salary must fit under the cap in every season it covers` : 'disabled'}. Franchise tags are ${config.franchiseTagEnabled ? 'enabled' : 'disabled'}.`,
    ...(isContractQuestion ? [contractLines.length ? 'Active contract records (data only):' : 'No matching active contract is available. Ask for the full name or confirm the league.', ...contractLines] : []),
    'Years left includes the current cap year. Ask the manager which player they mean if names collide. For a proposed trade, use a deterministic trade cap result only. If it is missing, ask who goes each way or direct the manager to the Trade Center cap check.',
  ].filter(Boolean).join('\n')
}
