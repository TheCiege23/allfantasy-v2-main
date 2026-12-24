import { counterCapText, counterDropText, counterSentence } from '@/lib/decision-os/trade/counterPlan'
import { formatCapMoney } from '@/lib/salary-cap/capMoney'
import type { ReadyTradeScenario } from './tradeScenarioTypes'

/** The same reviewed evidence feeds Chimmy’s reply and its explanation context. */
export function sharedTradeReviewLines(scenario: ReadyTradeScenario): string[] {
  const advice = scenario.leagueAdvice
  if (!advice) return []
  const lines = [...advice.reasons]
  if (advice.contracts) {
    lines.push(advice.contracts.legal ? 'The cap check passed for both teams in all checked years.' : 'The cap check failed. The trade cannot settle under the configured cap or floor.')
    for (const year of advice.contracts.years) {
      lines.push(`Salary cap ${year.year}: your team moves from ${formatCapMoney(year.yourBefore)} to ${formatCapMoney(year.yourAfter)} against a ${formatCapMoney(year.yourLimit)} limit (${year.yourLegal ? 'legal' : 'fails cap or floor'}). The other team moves from ${formatCapMoney(year.theirBefore)} to ${formatCapMoney(year.theirAfter)} against a ${formatCapMoney(year.theirLimit)} limit (${year.theirLegal ? 'legal' : 'fails cap or floor'}).`)
    }
  }
  const lineup = advice.you?.lineup
  const scheduled = lineup?.schedule
  if (lineup) {
    lines.push(`Projected starting lineup under your league rules moved from ${lineup.before} to ${lineup.after} ${lineup.unit}. ${lineup.period}`)
    for (const change of lineup.slotChanges?.slice(0, 3) ?? []) {
      const names = (players: string[], vacancies: number) =>
        [...players, ...(vacancies ? [`${vacancies} open`] : [])].join(', ')
      lines.push(`${change.slot} changes from ${names(change.before, change.vacanciesBefore)} to ${names(change.after, change.vacanciesAfter)}.`)
    }
  }
  if (scheduled) lines.push(`Scheduled games from ${scheduled.start} through ${scheduled.end}. ${scheduled.basis}`)
  const season = advice.you?.season
  if (season?.currentPlayoffPct != null) {
    lines.push(season.offerPlayoffPct == null
      ? `Modeled playoff chance before the offer is ${season.currentPlayoffPct}%.`
      : `Modeled playoff chance moves from ${season.currentPlayoffPct}% to ${season.offerPlayoffPct}%.`)
  }
  for (const division of advice.you?.divisionForecasts ?? []) {
    if (division.currentPlayoffPct == null) continue
    lines.push(division.offerPlayoffPct == null
      ? `Modeled ${division.division} playoff chance before the offer is ${division.currentPlayoffPct}%.`
      : `Modeled ${division.division} playoff chance moves from ${division.currentPlayoffPct}% to ${division.offerPlayoffPct}%.`)
  }
  lines.push(...(advice.decisionChanges ?? []), ...(advice.eligibility?.notes ?? []), ...(advice.forecastGaps ?? []))
  if (advice.pickScenarios) lines.push(`${advice.pickScenarios.name} scenarios: ${advice.pickScenarios.scenarios.map((row) =>
    `${row.tier} gives you a ${row.letter} at ${row.leagueValuePct}% league value gap`).join(', ')}.`)
  for (const team of advice.collegeHoldings ?? []) {
    lines.push(`${team.team} moves from ${team.before} to ${team.after} college slots with a limit of ${team.limit}.`)
  }
  if (advice.rotoGap) lines.push(advice.rotoGap)
  for (const counter of advice.counterPlan?.counters ?? []) {
    lines.push(`A counter to the original offer: ${counterSentence(counter, advice.counterPlan!.partner)} You would get a ${counter.letter} and they would get a ${counter.partnerLetter}.${counter.drops ? ` ${counterDropText(counter.drops)}` : ''}`)
  }
  if (advice.counterPlan?.capUnchecked) lines.push(counterCapText())
  if (advice.options?.note) lines.push(advice.options.note)
  const options = advice.options?.alternatives.slice(0, 3) ?? []
  if (options.length) {
    lines.push('Other offers to consider')
    lines.push(...options.map((option) => {
      const label = option.betterThanOffer ? 'Better projected fit than the original offer' : 'Alternative offer'
      return `${label} with ${option.team}. Send ${option.give.name} for ${option.get.name}. League values are ${option.giveValue} sent and ${option.getValue} received. ${option.reasons.join(' ')}`.trim()
    }))
  }
  return [...new Set(lines)]
}

export function tradePickBasis(scenario: ReadyTradeScenario): 'none' | 'round' | 'format' {
  if (!scenario.picks || (!scenario.value.grade && scenario.value.divisionImpacts?.length)) return 'none'
  const format = /\b(?:Campus|Canton|devy|roto|young-player|young player|projected freshmen)\b/i
  return scenario.value.pickEvidence?.length || format.test(scenario.value.basis ?? '') ||
    [...scenario.give, ...scenario.get].some((asset) => asset.playerId.startsWith('pick:') && format.test(asset.name))
    ? 'format' : 'round'
}
