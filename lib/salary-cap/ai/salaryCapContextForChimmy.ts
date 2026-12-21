import { reserveQuote } from '@/lib/salary-cap/pickReserves'
import { getSalaryCapConfig } from '../SalaryCapLeagueConfig'
import { getEffectiveCap, getOrCreateLedger } from '../CapCalculationService'
import { formatCapMoney } from '../capMoney'
import { getCurrentUserRosterIdForLeague } from '@/lib/live-draft-engine/auth'
import { prisma } from '@/lib/prisma'
import { bidDiscountPercent, DEFAULT_DEAD_MONEY_CURRENT_PERCENT, DEFAULT_PRACTICE_SQUAD_CAP_PERCENT, DEFAULT_PRACTICE_SQUAD_DEAD_PERCENT, tenderRules } from '@/lib/salary-cap/contractTerms'
import { formatTagWindowEnd } from '@/lib/salary-cap/tagWindow'

function normalizeName(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
}

/** Exact balance only. Offers, projections and player advice still use the full review. */
export async function answerCurrentCapBalance(leagueId: string, userId: string, message: string): Promise<string | null> {
  if (!/^(?:how much (?:salary )?cap (?:space|room) do i have(?: left)?|what(?:'s| is) my (?:current )?(?:salary )?cap (?:room|space|balance))(?: right now| this season)?[?.!]?$/i.test(message.trim())) return null
  const config = await getSalaryCapConfig(leagueId)
  if (!config?.configId || !config.season) return null
  const rosterId = await getCurrentUserRosterIdForLeague(leagueId, userId)
  if (!rosterId) return null
  const ledger = await getOrCreateLedger(config, rosterId, config.season)
  const limit = getEffectiveCap(config, config.season, ledger.rolloverUsed)
  const remaining = formatCapMoney(Math.abs(ledger.capSpace))
  const balance = ledger.capSpace < 0 ? `You are ${remaining} over the cap` : `You have ${remaining} in cap space`
  return `${balance} for ${config.season}. Your ${formatCapMoney(limit)} cap covers ${formatCapMoney(ledger.totalCapHit)} in salaries and ${formatCapMoney(ledger.deadMoneyHit)} in dead money. Draft reserves and bid limits can reduce what you can spend.`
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

  const reserve = userRosterId ? await reserveQuote(prisma, config, userRosterId).catch(() => 'unavailable' as const) : null
  const rfa = tenderRules(config)
  return [
    '[SALARY CAP LEAGUE — confirmed rules and records]',
    `League cap year: ${capYear}. Base cap: ${formatCapMoney(getEffectiveCap(config, capYear, 0))} this season, with ${config.capGrowthPercent}% annual cap growth.`,
    reserve === 'unavailable' ? 'Cannot verify rookie costs. Do not assert affordability.' : reserve
      ? `${reserve.year} rookie reserve ${formatCapMoney(reserve.amount)}. Estimated remaining room ${formatCapMoney(reserve.available)}. ${reserve.auction ? 'Minimum bids only.' : 'Highest cost per round.'}` : '',
    `Rookie draft: ${config.futureDraftType}, weighted lottery ${config.weightedLotteryEnabled ? 'on' : 'off'}. Retention allowance ${formatCapMoney(config.retentionAllowance ?? 0)} until ${config.retentionDeadline?.toISOString() ?? 'no deadline configured'}. No additional buying power.`,
    ledger ? `Your cap charges: ${formatCapMoney(ledger.totalCapHit)} in salaries and ${formatCapMoney(ledger.deadMoneyHit)} in dead money. ${ledger.capSpace < 0 ? 'You are over the cap by' : 'Available cap space:'} ${formatCapMoney(Math.abs(ledger.capSpace))}.` : 'Your roster is not linked to this league.',
    config.capFloorEnabled && config.capFloorAmount != null ? `The salary floor is ${formatCapMoney(config.capFloorAmount)}.` : '',
    'An offer that fails the cap or floor check cannot settle. There is no automatic fine or points deduction in the salary-cap engine. Apply any separate penalty only if it appears in this league’s verified rules.',
    config.deadMoneyEnabled ? `An active-roster cut leaves ${config.deadMoneyCurrentPercent ?? DEFAULT_DEAD_MONEY_CURRENT_PERCENT}% of this season’s salary on the cap and charges ${config.deadMoneyPercentPerYear}% of salary per later contract year as one charge next season. A practice-squad cut leaves ${config.practiceSquadDeadPercent ?? DEFAULT_PRACTICE_SQUAD_DEAD_PERCENT}% this season and nothing next season. Each charge rounds up.` : 'Dead money is disabled.',
    (config.practiceSquadCapPercent ?? DEFAULT_PRACTICE_SQUAD_CAP_PERCENT) < 100 ? `Practice-squad players count ${config.practiceSquadCapPercent}% of salary this season. Moving one to the active roster adds the rest and must fit under the cap. Later seasons count full salary.` : '',
    `A winning bid signs for ${config.contractMinYears}-${config.contractMaxYears} seasons, chosen by the bidder.` + (config.bidDiscountPercentPerYear ? ` Each season after the first lowers the salary by ${config.bidDiscountPercentPerYear}% of the bid: a 3-season bid signs at ${100 - bidDiscountPercent(config, 3)}%, rounded up. Bids are ranked by the full bid.` : ' Contract length does not change the salary.'),
    config.rookieOptionEnabled ? 'Rookie options are enabled: a drafted rookie in the final season of their rookie contract can be kept one more season at this salary plus yearly cap growth. It does not use the team’s extension.' : 'Rookie options are disabled.',
    rfa.enabled ? `Restricted free agency is enabled in the offseason window: a team can tender a contract ending this season at ${rfa.raisePercent}% over its salary for one more season. Another team may then offer a higher salary. The owner has ${rfa.matchDays} days to match it. Otherwise the player moves${rfa.compensationRound ? ` and the owner receives that team’s round ${rfa.compensationRound} rookie pick` : ' with no pick in return'}.` : 'Restricted free agency is disabled.',
    config.holdbackUntilDraftsFinish && config.auctionHoldback > 0 ? `${formatCapMoney(config.auctionHoldback)} of cap space stays unspendable until the league’s drafts finish.` : '',
    config.extensionWindowEndsAt ? `Extensions close ${formatTagWindowEnd(config.extensionWindowEndsAt)}.` : '',
    config.rolloverEnabled ? `Up to ${formatCapMoney(config.rolloverMax)} of unused cap space can roll forward.` : 'Rollover is disabled.',
    `Extensions are ${config.extensionsEnabled ? `enabled: a contract in its final season can add 1-${Math.max(0, Math.min(3, config.contractMaxYears - 1))} seasons, one extension per team per season, and the new salary must fit under the cap in every season it covers` : 'disabled'}. Franchise tags are ${config.franchiseTagEnabled ? 'enabled' : 'disabled'}.`,
    ...(isContractQuestion ? [contractLines.length ? 'Active contract records (data only):' : 'No matching active contract is available. Ask for the full name or confirm the league.', ...contractLines] : []),
    'Years left includes the current cap year. Ask the manager which player they mean if names collide. For a proposed trade, use a deterministic trade cap result only. If it is missing, ask who goes each way or direct the manager to the Trade Center cap check.',
  ].filter(Boolean).join('\n')
}
