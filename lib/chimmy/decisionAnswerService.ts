import 'server-only'
import { FOREIGN_IDS_UNREADABLE } from '@/lib/core-app/foreignIdSpaceCopy'
import { screenshotTradeQuestion } from './tradeOfferEvidence'
import { tradeSeasonOutlook } from './tradeSeasonOutlook'
import { sharedTradeReviewLines, tradePickBasis } from './sharedTradeReviewText'
import { tradeDecisionRecommendation, tradeFutureStructure } from './tradeDecisionRecommendation'
import { loadLeagueGroundingForUser } from './chimmy-league-snapshot'
import { chimmyDecisionKind, decisionAnswer, type ChimmyDecisionAnswer } from './decisionAnswerContract'
import { decisionFormatBlock } from './decisionFormatGate'
import { compoundDecision, unansweredClausesNote } from './decisionClauses'
import { buildStartSitScenario, buildWaiverScenario } from './lineupScenarioGrounding'
import { buildTradeScenario } from './tradeScenarioGrounding'
import { singleSwapCall } from './lineupOptimizerGrounding'
import { myTeamLineupOptimization } from '@/lib/chimmy-alerts/myTeamLineupOptimization'
import { parseTradeTargetQuestion } from './tradeTargetQuestion'
import { buildTradeTargetVerdict } from './tradeTargetVerdict'
import { renderTradeTargetVerdict } from './tradeTargetDecision'
import { buildTradeFinder, readTradeFinderPosition } from './tradeFinderGrounding'
import { mentionsDraftPicks, readTradeFinderGoal } from './tradeFinderAsk'
import { requestsPickTradePackage } from './tradeFinderIntent'
import type { ReadyChimmyScenario } from './tradeScenarioTypes'
import type { ChatStartCall } from './tools/chimmyTools'
import { scenarioVerdict, startSitCall, tradeTargetVerdict } from './answerPolishBuild'
import { answerKey } from './answerPolish'
import { extractPlayerNameCandidates } from '@/lib/chimmy-trade/describedTradeEvaluator'
import { tradeDeadlineAdviceLine } from '@/lib/trade-deadline/tradeDeadlineAdviceLine'

const points = (n: number | null) => n == null ? 'not computed' : n.toFixed(1)
const names = (ps: Array<{ name: string }>) => ps.map(p => p.name).join(', ')

/** User-facing evidence, rendered from engine fields. No model may add a verdict or confidence. */
export function renderDecisionScenario(s: ReadyChimmyScenario): string {
  if (s.kind === 'start_sit') {
    // The same call the verdict chip shows (`startSitCall`), so the two cannot disagree.
    const call = startSitCall(s)
    const header = call.call === 'start' ? `Start ${call.name}.` : call.call === 'start_both' ? 'Both fit in your best lineup; start both.' : 'Neither fits in your best projected lineup.'
    return [header, `Week ${s.week.week}, ${s.week.season}, under your league's scoring:`,
      ...s.options.map(p => `${p.name}: ${points(p.points)} projected points; lineup total if started: ${points(p.lineupIfStarted)}.`),
      ...(s.unfilledSlots.length ? [`Unfilled slots: ${s.unfilledSlots.join(', ')}. These totals exclude those slots.`] : []),
      ...(s.unpricedExcluded ? [`${s.unpricedExcluded} active players lack projections and were excluded.`] : []),
      'Check game locks and current injury news before making a change. Projections are estimates; weather and news after the last sync are not included.'].join('\n')
  }
  if (s.kind === 'waiver') {
    return [`Add/drop comparison: ${s.add.name}${s.drop ? ` for ${s.drop.name}` : ' (no drop named)'}.`,
      `Week ${s.week.week}, ${s.week.season}, under your league's scoring: ${s.add.name} ${points(s.add.points)} projected points${s.drop ? `; ${s.drop.name} ${points(s.drop.points)}` : ''}.`,
      s.lineup ? `Starting lineup: ${points(s.lineup.before)} before, ${points(s.lineup.after)} after (${points(s.lineup.delta)} point change).` : `Lineup impact unavailable: ${s.lineupUnavailable ?? 'missing projections'}.`,
      ...(s.rosterRoomUnchecked ? ['Roster room has not been checked; name the player you would drop.'] : []),
      ...(s.unfilledSlots.length ? [`Totals exclude unfilled slots: ${s.unfilledSlots.join(', ')}.`] : []),
      'This compares one week; it does not authorize a claim or determine whether it will succeed. FAAB competition, future weeks and playoff odds are not computed.'].join('\n')
  }
  return [tradeDecisionRecommendation(s),
    `You give ${names(s.give)}; you receive ${names(s.get)} from ${s.partnerTeamName}.`,
    s.value.divisionImpacts && !s.value.grade ? s.value.withheld ?? '' : s.value.grade ? `Trade Center grade: ${s.value.grade}${s.value.label ? ` — ${s.value.label}` : ''}.` : `No trade grade: ${s.value.withheld ?? 'league values are incomplete'}.`,
    ...(s.value.grade ? (s.value.divisionImpacts ?? []).map((d) => `${d.division} division on its own scale: ${points(d.giveValue)} given, ${points(d.getValue)} received.`) : []),
    ...(s.value.divisionImpacts && !s.value.grade ? [] : [`League value (${s.value.basis ?? 'league chart'}): ${points(s.value.given)} given, ${points(s.value.received)} received. Coverage: ${s.value.coveragePct}%.`]),
    // The measured evidence behind the values, verbatim from the grade (`marketEvidenceOf`).
    ...(s.value.marketEvidence ?? []).map((e) => `Measured from completed trades — ${e}.`),
    ...(s.value.adjustmentReasons ?? []).map((e) => `League or roster adjustment · ${e}`),
    ...sharedTradeReviewLines(s),
    s.leagueAdvice?.you?.lineup ? '' : s.lineup ? `Week ${s.lineupWeek ?? 'unknown'} projected lineup: ${points(s.lineup.before)} before, ${points(s.lineup.after)} after (${points(s.lineup.delta)} point change).` : `Lineup impact unavailable: ${s.lineupUnavailable ?? 'missing projections'}.`,
    ...(s.unpricedExcluded ? [`${s.unpricedExcluded} rostered players have no projection and were excluded from lineup totals.`] : []),
    ...(s.depthChanges ?? []).map(d => `${d.position} roster depth: ${d.before} before, ${d.after} after.`),
    ...(s.value.pickEvidence ?? []),
    ...(tradePickBasis(s) === 'round' ? ['Pick values use round averages when a more specific draft slot is unavailable.'] : []),
    ...(tradePickBasis(s) === 'format' ? ['Draft and prospect values use the stated league format and available draft evidence.'] : []),
    ...(s.tradeDeadline ? [s.tradeDeadline] : []),
    ...(s.competitiveContext ? [`Current competitive position: ${s.competitiveContext.wins}-${s.competitiveContext.losses}-${s.competitiveContext.ties}${s.competitiveContext.rank != null ? `, rank ${s.competitiveContext.rank}` : ''} in the synced standings. This is current standing, not a post-trade playoff probability.`] : []),
    ...tradeFutureStructure(s),
    s.leagueAdvice ? '' : s.playoffOdds.available ? `Playoff scenario estimate: ${s.playoffOdds.before.toFixed(1)}% before, ${s.playoffOdds.after.toFixed(1)}% after (${s.playoffOdds.delta.toFixed(1)} percentage-point change; ${s.playoffOdds.iterations} paired simulations). ${s.playoffOdds.reason}` : `Playoff effect unavailable: ${s.playoffOdds.reason}`,
    'Future-season results are not computed; player development, future injuries and future draft selections are unknown.'].filter(Boolean).join('\n')
}

type DecisionArgs = { question: string; leagueId?: string | null; userId?: string | null; screenshotEvidence?: string | null }

/**
 * Shared by full chat, bubble/public advice and private mentions. Membership is checked here too.
 *
 * A message holding two decisions is answered for the FIRST one, from that clause's text alone,
 * and the answer names the rest as unanswered (`decisionClauses.ts` says why the whole message
 * must never reach an engine). A screenshot is one offer, so a message with an attachment is not
 * split.
 */
export async function prepareChimmyDecisionAnswer(args: DecisionArgs): Promise<ChimmyDecisionAnswer | null> {
  const compound = args.screenshotEvidence ? null : compoundDecision(args.question)
  if (!compound) return prepareSingleDecisionAnswer(args)
  const answer = await prepareSingleDecisionAnswer({ ...args, question: compound.primary })
  return answer && { ...answer, answer: answer.answer + '\n\n' + unansweredClausesNote(compound.others) }
}

async function prepareSingleDecisionAnswer(args: DecisionArgs): Promise<ChimmyDecisionAnswer | null> {
  const imageTrade = screenshotTradeQuestion(args.screenshotEvidence)
  const kind = imageTrade.question || imageTrade.clarification ? 'trade' : chimmyDecisionKind(args.question)
  if (!kind) return null
  let provenLeagueId: string | null = null
  /*
   * ⚠ EVERY `needs_data` ANSWER IS FREE, AND NOW EVERY ONE SAYS SO. The chat route returns them
   * before any spend, and a private mention never charges. Only four of ~19 remedies said it, so
   * the owner's own KBFL trade came back as a HOLD with a grade, values and depth, and no word that
   * nothing was charged: from the outside, a paid answer that declined to answer. Added here once,
   * so a new gap code cannot forget it. It goes in the text, not the remedy, which stays "what to
   * do next".
   */
  const gap = (code: string, detail: string, remedy: string, scenario?: ReadyChimmyScenario) => {
    const partial = scenario && 'value' in scenario ? { ...scenario, recommendation: { action: 'hold', explanation: remedy } } : scenario
    const text = (partial ? renderDecisionScenario(partial) : detail) + '\n' + remedy
    return decisionAnswer({ kind, status: 'needs_data', leagueId: provenLeagueId,
      answer: /\bno charge\b|\bnot charged\b/i.test(text) ? text : text + '\nThis answer is not charged.',
      sources: [], gap: { code, remedy }, ...(partial ? { scenario: partial } : {}) })
  }
  if (!args.leagueId || !args.userId) return gap('league_required', 'I need your league and roster before computing this decision.', 'Select a league in Chimmy and ask again.')
  try {
    const access = await loadLeagueGroundingForUser(args.userId, args.leagueId)
    if (!access.ok) return gap('league_unavailable', 'I could not read an authorized league for this decision.', 'Open a league you belong to, sync it, and ask again.')
    provenLeagueId = access.snapshot.id
    // A move the league's format does not have is refused before any engine prices it.
    const formatBlock = decisionFormatBlock(access.snapshot, kind)
    if (formatBlock) return gap(formatBlock.code, formatBlock.detail, formatBlock.remedy)
    const outlookOf = tradeSeasonOutlook(access.snapshot, args.userId)
    // Every trade verdict states the league's deadline (read once per question).
    const deadline = kind === 'trade' ? tradeDeadlineAdviceLine(provenLeagueId) : Promise.resolve(null)
    const withDeadline = async <T extends object>(s: T): Promise<T> => ({ ...s, tradeDeadline: await deadline })
    const enrichTrade = async (s: Parameters<typeof outlookOf>[0]) => withDeadline(s.leagueAdvice ? s : await outlookOf(s))
    const needsSeason = /\bplayoff|\bcompete|\bfuture|\bnext\s+(?:few\s+)?years/i.test(args.question)
    if (imageTrade.clarification) return gap('screenshot_trade_unclear', imageTrade.clarification, 'Confirm the assets on each side; no trade verdict was computed.')
    const asksForOptions = /\b(?:counteroffers?|alternatives?|trade partners?|other teams?|better offers?)\b/i.test(args.question)
    const goal = /\brebuild(?:ing)?\b/i.test(args.question) ? 'rebuild' as const
      : readTradeFinderGoal(args.question) ? 'win-now' as const : undefined
    const input = { message: imageTrade.question ?? args.question, leagueId: provenLeagueId, userId: args.userId,
      ...(kind === 'trade' ? { review: {
        ...(imageTrade.assetCount == null ? {} : { expectedAssetCount: imageTrade.assetCount }),
        ...(imageTrade.question || asksForOptions ? { alternatives: { goal } } : {}),
      } } : {}),
    }
    const namedTrade = kind === 'trade' && /\bpending\b|\b(?:this|that|the)\s+(?:trade|offer)\b/i.test(args.question) ? await buildTradeScenario(input) : null
    if (kind === 'trade' && !imageTrade.question && !namedTrade && /\bpending\b|\b(?:this|that|the)\s+(?:trade|offer)\b/i.test(args.question)) {
      const { pendingTradeQuestions } = await import('./pendingTradeQuestions')
      const pending = await pendingTradeQuestions(access.snapshot, args.userId)
      if (!pending.offers.length) return gap('pending_offer_unavailable', pending.gap ?? 'The pending offer could not be read.', 'Attach the trade screenshot or identify the offer.')
      const results = await Promise.all(pending.offers.map(async offer => {
        const scenario = await buildTradeScenario({ ...input, message: offer.question })
        return { offer, scenario: scenario?.status === 'ready' ? await enrichTrade(scenario) : scenario }
      }))
      const ready = results.filter(r => r.scenario?.status === 'ready' && (r.offer.assetCount == null || r.offer.assetCount === r.scenario.give.length + r.scenario.get.length) && r.scenario.value.grade && r.scenario.lineup && !r.scenario.unpricedExcluded)
      /*
       * ⚠ A PARTIAL ANSWER HOLDS EVERY OFFER. `gap()` forces HOLD on the one scenario it is given,
       * but these partials carry several scenarios in their text, and they used to be rendered with
       * each offer's own engine verdict. So a free "partial analysis" of a playoff question opened
       * with "YES," (measured by `__tests__/chimmy-eval/decision.test.ts`). `holdReason` gives every
       * offer the same HOLD `gap()` would.
       */
      const renderOffers = (holdReason?: string) => results.map(r => `Offer ${r.offer.id}:\n${r.scenario?.status === 'ready'
        ? (r.offer.assetCount != null && r.offer.assetCount !== r.scenario.give.length + r.scenario.get.length
          ? 'Not every offer asset resolved; no verdict was computed for this package.'
          : renderDecisionScenario(holdReason ? { ...r.scenario, recommendation: { action: 'hold', explanation: holdReason } } : r.scenario))
        : r.scenario?.status === 'unresolved' ? r.scenario.detail : 'The assets could not be resolved against your league roster.'}`).join('\n\n')
      const evaluationRemedy = 'Sync league rosters, scoring and values before deciding.'
      if (!ready.length) return gap('pending_offer_evaluation_missing', renderOffers(evaluationRemedy), evaluationRemedy)
      const seasonRemedy = 'This is a partial analysis, with no charge. Sync the league and complete schedule/projection coverage before relying on a playoff-impact decision.'
      if (needsSeason && results.some(r => r.scenario?.status !== 'ready' || !r.scenario.playoffOdds.available)) return gap('season_impact_missing', renderOffers(seasonRemedy), seasonRemedy)
      return decisionAnswer({ kind, status: 'ready', leagueId: provenLeagueId, answer: renderOffers(),
        sources: ['provider_pending_offers', 'league_rosters', 'league_scoring', 'trade_engine'] })
    }
    if (kind === 'trade') {
      if (!imageTrade.question && !namedTrade && /\b(?:find|suggest|recommend|propose)\b.*\btrades?\b|\btrade\s+ideas?\b/i.test(args.question)) {
        const positionWord = args.question.match(/\b(?:QB|RB|WR|TE|quarterback|running back|wide receiver|tight end)\b/i)?.[0]
        /*
         * 🛑 THE ASK'S OWN TERMS GO TO THE ENGINE. "3 win now trades using my draft picks" reached it as
         * "find trades" and came back as dynasty-value player swaps with no pick, each a downgrade this
         * season (2026-10-31). A goal and an offered pick are inputs, not tone.
         */
        const goal = readTradeFinderGoal(args.question)
        const result = await buildTradeFinder({ leagueId: provenLeagueId, userId: args.userId, position: readTradeFinderPosition(positionWord),
          goal, includePicks: mentionsDraftPicks(args.question), requiresPicks: requestsPickTradePackage(args.question) })
        if (result.status === 'unavailable') return gap('trade_discovery_unavailable', result.reason, 'Sync league settings, rosters and values, then retry.')
        if (result.ideas.length === 0) return gap('no_trade_ideas', result.noIdeasReason ?? 'No supported offers were found.', 'Try a different position or name a specific trade to evaluate.')
        return decisionAnswer({ kind, status: 'ready', leagueId: provenLeagueId, sources: ['league_rosters', 'trade_discovery', 'market_values'],
          answer: [`${goal === 'win_now' ? 'Win-now trade ideas' : 'Trade ideas'} for ${result.you.teamName}:`, ...result.ideas.map(idea =>
            `${idea.partnerTeam}: give ${names(idea.give)}, receive ${names(idea.get)}. Market values ${points(idea.giveTotal)} vs ${points(idea.getTotal)}; fairness band: ${idea.fairness}.` +
            `${idea.nowGive !== undefined ? ` This season: ${points(idea.nowGive ?? null)} given vs ${points(idea.nowGet ?? null)} received.` : ''}` +
            `${idea.projectedLineupDelta != null ? ` Week ${result.projectionWeek?.week} projected starters ${points(idea.projectedLineupBefore ?? null)} before, ${points(idea.projectedLineupAfter ?? null)} after (+${points(idea.projectedLineupDelta)}).` : ''}` +
            `${idea.why.length ? ` ${idea.why.join(' ')}` : ''}${!idea.sendable ? ' This package needs review before proposing.' : ''}`),
            ...(result.pickNote ? [`Draft picks: ${result.pickNote}.`] : []),
            ...(result.ideas.length < 3 && result.projectionWeek ? [`Only ${result.ideas.length} supported pick offer(s) passed the ownership, market-value and lineup checks.`] : []),
            result.projectionWeek
              ? 'These are opening offers using owned picks valued by round average. The lineup gain is for one projected week; acceptance and season outcomes are unknown.'
              : 'These are engine-generated starting offers from market value and roster fit, not completed trade verdicts. Ask to grade a specific offer for lineup impact; acceptance and playoff effects are unknown.'].join('\n') })
      }
      const target = imageTrade.question ? null : parseTradeTargetQuestion(args.question)
      if (target) {
        const result = await buildTradeTargetVerdict({ playerName: target.playerName, leagueId: provenLeagueId, userId: args.userId })
        return result.status === 'decided'
          ? decisionAnswer({ kind, status: 'ready', leagueId: provenLeagueId, answer: renderTradeTargetVerdict(result.verdict), sources: ['trade_engine', 'league_rosters', 'league_scoring'],
            verdict: tradeTargetVerdict(result.verdict.verdict, result.targetName) })
          : gap(result.reason, result.detail, 'Confirm the full player name and sync your league roster before retrying.')
      }
    }
    let scenario = kind === 'trade' ? namedTrade ?? await buildTradeScenario(input)
      : kind === 'waiver' ? await buildWaiverScenario({ ...input, engineClaims: null })
      : await buildStartSitScenario(input)
    if (kind === 'lineup' && scenario?.status === 'unresolved' &&
      (scenario.reason === 'sport_not_supported' || scenario.reason === 'roster_ids_unreadable')) {
      const { buildOtherSportStartSit } = await import('./otherSportStartSit')
      const comparison = await buildOtherSportStartSit({
        leagueId: provenLeagueId, userId: args.userId,
        players: extractPlayerNameCandidates(input.message).slice(0, 2),
      })
      return comparison.ready
        ? decisionAnswer({ kind, status: 'ready', leagueId: provenLeagueId, answer: comparison.text,
          sources: ['league_rosters', 'league_scoring', 'current_season_game_logs', 'game_schedule'] })
        : gap('other_sport_start_sit_unavailable', comparison.text, 'Check the player names, game schedule and scoring data before making a lineup change.')
    }
    if (scenario?.status === 'unresolved') {
      const remedy = scenario.reason === 'unavailable_player'
        ? 'Choose an available player whose game has not started. Ask for a full lineup check to compare eligible replacements, then confirm the slot and AutoSubs on your platform.'
        : scenario.reason === 'add_unavailable'
          ? 'Name another player to add, or ask what this one is worth to hold for later weeks.'
        : scenario.reason === 'players_locked'
          ? 'Keep already-started players in place. Compare players with future kickoffs and confirm individual locks and AutoSubs on your platform.'
          // A re-sync cannot make a foreign league's player ids matchable, so it is not offered as the fix.
          : scenario.reason === 'roster_ids_unreadable'
            ? `${FOREIGN_IDS_UNREADABLE}, and a re-sync will not change that — make this call on your league platform for now.`
            : 'Sync league settings and rosters, then confirm the player names and ask again.'
      return gap(scenario.reason, scenario.detail, remedy)
    }
    if (scenario?.status === 'ready' && 'value' in scenario) scenario = await withDeadline(scenario)
    if (scenario?.status === 'ready') {
      if ('value' in scenario && imageTrade.assetCount != null && imageTrade.assetCount !== scenario.give.length + scenario.get.length) return gap('screenshot_assets_unresolved', 'I received the screenshot, but not every asset resolved against the league roster. No complete-package verdict was computed.', 'Confirm every player and pick on both sides before deciding.')
      if ('value' in scenario && !scenario.value.grade && scenario.value.divisionImpacts?.length) return gap('separate_standings', scenario.value.withheld ?? 'Campus and Canton standings are measured separately.', 'Review the impact on each division separately.', scenario)
      // A resolved trade with no grade and no impact is still a missing answer, never a paid verdict.
      if ('value' in scenario && !scenario.value.grade && !scenario.lineup) return gap('valuation_missing', scenario.value.withheld ?? 'This trade could not be priced.', 'Sync league values and projections, then retry.')
      if ('value' in scenario && (!scenario.value.grade || !scenario.lineup || scenario.unpricedExcluded)) return gap('trade_impact_incomplete', renderDecisionScenario(scenario), 'This is a partial analysis. Sync league values and complete weekly projections before treating it as an acceptance decision.', scenario)
      if ('value' in scenario) {
        scenario = await enrichTrade(scenario)
        const reviewedSeason = scenario.leagueAdvice?.you?.season
        const sharedOdds = reviewedSeason?.currentPlayoffPct != null && reviewedSeason.offerPlayoffPct != null
        const asksForCampus = /\b(?:campus|college)(?:\s+side)?\s+(?:playoffs?|postseason|qualification)\b|\b(?:playoffs?|postseason)\b.{0,30}\b(?:campus|college side)\b/i.test(args.question) &&
          !/\b(?:canton|overall|both)\b/.test(args.question.toLowerCase())
        const campusOdds = scenario.leagueAdvice?.you?.divisionForecasts?.some((row) =>
          row.division === 'Campus' && row.currentPlayoffPct != null && row.offerPlayoffPct != null)
        if (needsSeason && (asksForCampus ? !campusOdds : !scenario.playoffOdds.available && !sharedOdds)) return gap('season_impact_missing', renderDecisionScenario(scenario), 'This is a partial analysis, with no charge. Sync the league and complete season-model coverage before relying on a playoff-impact decision.', scenario)
      }
      if (scenario.kind === 'waiver' && !scenario.lineup && scenario.add.points == null && scenario.drop?.points == null) return gap('projections_missing', 'The move was identified, but its players and lineup impact could not be projected.', 'Sync your league and retry when weekly projections are available.')
      const startCalls: ChatStartCall[] = []
      if (scenario.kind === 'start_sit' && scenario.contested) {
        const startScenario = scenario
        const pick = startScenario.options.find(p => p.playerId === startScenario.startPlayerId)
        const other = startScenario.options.find(p => p.playerId !== startScenario.startPlayerId)
        const season = Number(scenario.week.season)
        if (pick && other && Number.isInteger(season)) startCalls.push({
          leagueId: provenLeagueId, season, week: scenario.week.week,
          rec: { key: pick.playerId, name: pick.name }, alt: { key: other.playerId, name: other.name }, slot: null,
        })
      }
      return decisionAnswer({ kind, status: 'ready', leagueId: provenLeagueId, answer: (imageTrade.question ? 'I read the attached offer and resolved its assets against your league roster.\n' : '') + renderDecisionScenario(scenario),
        ...(startCalls.length ? { startCalls } : {}),
        verdict: scenarioVerdict(scenario),
        scenario, sources: [...(imageTrade.question ? ['screenshot_vision'] : []), 'league_rosters', 'league_scoring',
          kind === 'trade' ? 'trade_engine' : 'weekly_projections',
          ...('leagueAdvice' in scenario && scenario.leagueAdvice?.options?.alternatives.length ? ['trade_discovery'] : [])] })
    }
    if (kind === 'lineup') {
      /*
       * 🛑 MY TEAM'S BEST LINEUP, NOT A SECOND OPTIMIZER (2026-11-23). This lane priced the roster with the weekly-feed
       * optimizer (`buildLineupOptimization`) and, outside the NFL, a per-game baseline — while My Team, the lineup
       * tool, the packet slice and the lineup alerts all answer from `optimizeLineup`. The same roster could get one
       * lineup here and another on the screen. It now reads My Team's own load, for every sport, through the module
       * the alerts use. Where My Team has no honest best lineup (best ball, an unidentified starter, no projections,
       * an unpriced starter, nothing left to change), this says so; it never substitutes another engine's numbers.
       */
      const result = await myTeamLineupOptimization(provenLeagueId, args.userId)
      if (result.status === 'unresolved') return gap(result.reason, result.detail, result.reason === 'no_league_projections'
        ? 'My Team has no projections for this scoring period yet. Sync your league and retry when they are available.'
        : 'Open My Team to check this lineup; no best lineup was computed.')
      // `gain` is null exactly when My Team computed no best lineup, so there is no total to show.
      if (result.gain == null) return gap('my_team_no_best_lineup', result.unpricedStarters.length
        ? `My Team has no best lineup this week: ${result.unpricedStarters.map(p => p.name).join(', ')} ${result.unpricedStarters.length === 1 ? 'starts but has' : 'start but have'} no projection, so no honest total exists.`
        : 'My Team has no best lineup this week: no starting seat can still change, or the lineup has no seats.',
        result.unpricedStarters.length ? 'Check bye weeks, injuries and availability for those starters, then open My Team to set the lineup.' : 'Open My Team to review the lineup.')
      const unpriced = result.best.slots.flatMap(s => s.player.points == null ? [s.player] : [])
      const call = singleSwapCall(result, provenLeagueId)
      return decisionAnswer({ kind, status: 'ready', leagueId: provenLeagueId, sources: ['league_rosters', 'league_scoring', 'weekly_projections'],
        ...(call ? { startCalls: [call] } : {}),
        // The same engine as the `optimize_my_lineup` tool, so a later lineup answer supersedes this one.
        answerKeys: [answerKey('optimize_my_lineup', provenLeagueId)],
        answer: [`Best projected lineup for week ${result.week.week}, ${result.week.season}:`,
          ...result.best.slots.map(s => `${s.slot}: ${s.player.name} (${s.player.points == null ? 'no projection' : `${points(s.player.points)} projected points`}).`),
          `Projected total: ${points(result.best.points)} under your league's scoring.`,
          ...(result.gain != null ? [`Change from current lineup: ${points(result.gain)} projected points.`] : ['The current lineup could not be fully priced for comparison.']),
          ...(result.current.emptySlots ? [`Your current lineup has ${result.current.emptySlots} empty slots.`] : []),
          ...result.unpricedStarters.map(p => `${p.name} starts currently but has no projection; check bye, injury and availability.`),
          ...(unpriced.length ? [`No projection for ${names(unpriced)}, so the totals don't include them.`] : []),
          ...result.injuredStarters.map(p => `${p.name}: ${p.injury}. Check current availability.`),
          ...(result.unfilledSlots.length ? [`Unfilled slots: ${result.unfilledSlots.join(', ')}. No eligible player has a projection.`] : []),
          ...(result.unpricedActive ? [`${result.unpricedActive} active players lack projections and were excluded.`] : []),
          ...(result.lockedPlayers?.length ? [`Games already started: ${result.lockedPlayers.map(p => p.name).join(', ')}. Current starters were kept in place; started bench players were excluded.`] : []),
          ...(result.unverifiedLocks?.length ? [`Kickoff locks unverified: ${result.unverifiedLocks.map(p => p.name).join(', ')}.`] : []),
          'Confirm individual locks, AutoSubs and current injury news on your platform. This is a one-week projection, not a guarantee.'].join('\n') })
    }
    /*
     * ⚠ A WAIVER QUESTION THAT NAMES NO MOVE IS A STRATEGY QUESTION, NOT A MISSING INPUT. "Looking at
     * my roster, should I spend FAAB on a player this week?" (asked live in a guillotine league,
     * 2026-09-28) got "Name the player to add and the player to drop": a free dead end, for a
     * question the full answer path can take up with the roster, waiver-pool and FAAB tools. The
     * engine lane exists to give an EXACT answer to a named move. When the waiver engine resolved
     * none, it steps aside (null) and the question is answered like any other. A named move the
     * engine could not resolve still gets its precise refusal above ("not found", "already
     * rostered"), because that one is a real answer.
     */
    /*
     * ⚠ THE SAME NOW HOLDS FOR A TRADE MESSAGE THAT NAMES NO MOVE. "in these trade I am giving up
     * scoring players for potential players… u didnt consider a 2 or 3 for my 1st round pick"
     * (2026-10-31) was a critique of the ideas Chimmy had just given. "trade" plus "for" made it a
     * trade decision, and it got "I could not resolve a specific move to evaluate." This lane reads
     * the one message and no conversation; the full answer path reads the last turns and has
     * `find_trade_ideas` and `evaluate_trade`, whose letters `enforceTradeLetters` still holds to the
     * engine's. Lineup always returned above, so nothing reaches here with a move to refuse.
     */
    return null
  } catch {
    return gap('engine_unavailable', 'The decision engine could not complete this comparison.', 'Try again after syncing your league. No recommendation was computed.')
  }
}
