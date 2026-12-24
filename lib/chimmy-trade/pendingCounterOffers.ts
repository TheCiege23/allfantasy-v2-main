import 'server-only'

import { evaluateStoredTrade } from '@/lib/decision-os/trade/evaluateStoredTrade'
import type { TradeRef } from '@/lib/decision-os/trade/tradeRecord'
import { counterCapText, counterDropText, counterNoteText, counterSentence, threeIdeas } from '@/lib/decision-os/trade/counterPlan'
import { providerTradeNames } from '@/lib/decision-os/trade/importedPlayoffRules'
import { resolveCoreDepth } from '@/lib/core-app/corePaywall'
import type { CoreDepthAccess } from '@/lib/core-app/coreDepthAccess'
import { listPendingOfferRefs } from '@/lib/chimmy-trade/pendingTradeDecisionGrounding'

/**
 * COUNTER-OFFERS FOR AN OFFER WAITING ON THE USER (Trade OS, owner's decision 2026-11-16: "grade + suggest
 * counters").
 *
 * 🛑 ONE COUNTER ENGINE. The offer popup ("Should I accept?") already plans counters (`counterPlan.ts`): up to three
 * deals of different kinds, each graded whole by the league's own grader and left in only when BOTH teams come out at
 * C or better, plus trades with other teams. This module reads that same plan off the same evaluation of the same
 * offer, so what Chimmy names is what the popup shows.
 *
 * ⚠ AF PRO DEPTH. Counters are on the trade-depth list (`lib/trade-value-console/tradeAnalysisDepth.ts`), locked
 * in the Trade Center for a free user after the paywall starts. Chimmy holds the same line: it names the plan,
 * never a link (no web offers in the iOS app), and is told not to invent a counter of its own.
 *
 * ⚠ AllFantasy NEVER SENDS ONE. A suggestion is text; the user sends a counter themselves — in AllFantasy's Trade
 * Center for a native offer, on their own platform for an imported one.
 */

export type PendingCounterDeps = {
  depth: (userId: string) => Promise<CoreDepthAccess>
  evaluate: typeof evaluateStoredTrade
  pendingRefs: (leagueId: string, userId: string) => Promise<TradeRef[]>
}

const refId = (ref: TradeRef) => (ref.kind === 'af' ? ref.tradeId : ref.kind === 'redraft' ? ref.proposalId : ref.providerTradeId)

const defaultDeps: PendingCounterDeps = {
  depth: (userId) => resolveCoreDepth(userId, 'trade_depth'),
  evaluate: evaluateStoredTrade,
  pendingRefs: listPendingOfferRefs,
}

const names = (assets: ReadonlyArray<{ name: string }>) => assets.map((asset) => asset.name).join(', ') || 'nothing'

/**
 * Counter-offers for one offer awaiting this user, as a block for Chimmy. `offerId` is the id printed beside the
 * offer in the pending-trades block; only an offer actually waiting on this user is accepted.
 */
export async function buildPendingCounterOffers(
  args: { leagueId: string; userId: string; offerId: string },
  deps: Partial<PendingCounterDeps> = {},
): Promise<string> {
  const d: PendingCounterDeps = { ...defaultDeps, ...deps }
  const offerId = args.offerId.trim()
  if (!offerId) return 'COUNTER-OFFERS: name the offer — use the id shown beside it in the pending trades.'

  const access = await d.depth(args.userId).catch(() => null)
  if (!access?.unlocked) {
    return (
      `COUNTER-OFFERS: part of ${access?.planName ?? 'AF Pro'} (${access?.label ?? 'trade depth'}). This user does not have it. ` +
      'Say so plainly and that the grade above is free. Do NOT suggest a counter of your own, and do not include a link.'
    )
  }

  const refs = await d.pendingRefs(args.leagueId, args.userId).catch(() => null)
  if (refs === null) return 'COUNTER-OFFERS: the trade inbox could not be read just now. Do not suggest a counter of your own.'
  const ref = refs.find((r) => refId(r) === offerId)
  if (!ref) return `COUNTER-OFFERS: ${offerId} is not an offer waiting on this user's answer. Do not suggest a counter of your own.`

  const r = await d.evaluate({ leagueId: args.leagueId, ref, userId: args.userId, surface: 'chimmy-counter', includeAdvice: true }).catch(() => null)
  if (!r) return 'COUNTER-OFFERS: the offer could not be evaluated just now. Do not suggest a counter of your own.'
  if (!r.ok) return `COUNTER-OFFERS: not available — ${r.refusal.reason} Do not suggest a counter of your own.`

  const grade = r.receipt.grade
  if (!grade.graded) return `COUNTER-OFFERS: not available — the offer is not graded (${grade.reason}). Do not suggest a counter of your own.`
  const advice = r.receipt.tradeAdvice
  const plan = advice?.counterPlan
  const closed = advice?.eligibility?.status === 'blocked' ? advice.eligibility.notes[0] : null
  if (!plan && closed) return `COUNTER-OFFERS: none. ${closed} Do not suggest a counter of your own.`
  if (!plan) return 'COUNTER-OFFERS: the counter search could not run just now. Do not suggest a counter of your own.'

  const { counters, others } = threeIdeas(plan.counters, advice?.options?.alternatives ?? [])
  const platform = r.trade.origin.source === 'provider' ? providerTradeNames[r.trade.origin.platform] ?? 'their league platform' : null
  const answerWhere = platform
    ? `The user sends it on ${platform} themselves; AllFantasy cannot send it.`
    : "The user sends it from AllFantasy's Trade Center (Counter on the offer); AllFantasy never sends one for them."

  if (counters.length === 0 && others.length === 0) {
    return `COUNTER-OFFERS for ${offerId}: none. ${plan.note ? counterNoteText(plan.note) : ''} It grades ${grade.letter} for the user as it stands. Do not invent a counter.`
  }
  return [
    `COUNTER-OFFERS for ${offerId} (the same ideas the offer popup shows; each graded as a whole trade by the league's own grader, for both teams). ` +
      `As offered: you ${grade.letter}, them ${grade.partnerLetter}.${counters.length < 3 && plan.note ? ` ${counterNoteText(plan.note)}` : ''}${plan.capUnchecked ? ` ${counterCapText()}` : ''}`,
    ...counters.map((c) =>
      `- Counter: ${counterSentence(c, plan.partner)} You send [${names(c.give)}], you receive [${names(c.get)}]. Grades: you ${c.letter}, them ${c.partnerLetter}.${c.drops ? ` ${counterDropText(c.drops)}` : ''}`),
    ...others.map((o) =>
      `- Another team: offer ${o.team} ${o.give.name} for ${o.get.name}.${o.letter && o.partnerLetter ? ` Grades: you ${o.letter}, them ${o.partnerLetter}.` : ''}`),
    `RULES: name only these ideas and their grades; never a player, a team or a letter that is not listed here. ${answerWhere}`,
  ].join('\n')
}
