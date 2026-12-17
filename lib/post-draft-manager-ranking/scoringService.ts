/**
 * Deterministic post-draft scoring: value vs ADP, roster balance, positional depth,
 * upside profile, reach penalties, bye week overlap, bench value.
 * value_score = actual_pick - ADP: a player the market takes 30th who is still there at 50 is +20, a steal.
 * Taken 30 spots before his ADP he is -30, a reach. Same sign as `lib/draft-room/draftPulse.ts`.
 *
 * A grade says how a team drafted AGAINST ITS OWN LEAGUE. Two things make that true:
 *  - a pick's value is compared with the picks made in the same round (`leagueRelativePicks`), because
 *    an ADP list that runs deeper than the draft makes every pick in the room look like a reach;
 *  - the letter comes from where the team stands in its league (`gradesAgainstLeague`), not from a fixed
 *    cut-off. Measured in production 2026-12-17: 36 of 44 NBA teams held an A or A+, 49 of 54 NCAAB
 *    teams a D, and whole leagues shared one letter.
 */

import type { SlotOrderEntry, DraftPickSnapshot } from '@/lib/live-draft-engine/types'
import { getAdpMapForLeague, getAdpForPick } from './adpResolver'
import { median } from '@/lib/draft-intel/gradeDraftPicks'
import { draftTitleOutlook, type TitleRules } from './draftTitleOutlook'
import { scoreToLetterGrade } from './gradeMapper'
import { ON_ADP_BAND } from './reportCard'
import type { PickScoreEntry, ManagerRankingEntry, DraftResultsPayload } from './types'
import { normalizeToSupportedSport, type SupportedSport } from '@/lib/sport-scope'

interface ScoringInput {
  leagueId: string
  leagueName: string | null
  sport: string
  draftType: string
  season: string
  status: string
  rounds: number
  teamCount: number
  slotOrder: SlotOrderEntry[]
  picks: DraftPickSnapshot[]
  isDynasty: boolean
  titleRules?: TitleRules
  formatKey?: string
  /** Historical audit must not use today's market to fill missing draft-day data. */
  recordedOnly?: boolean
}

type TeamMetricBreakdown = {
  totalValueScore: number
  positionalScore: number
  positionalDepthScore: number
  benchScore: number
  balanceScore: number
  upsideScore: number
  reachPenaltyScore: number
  byeWeekScore: number
  score: number
}

const CORE_POSITIONS: Record<SupportedSport, string[]> = {
  NFL: ['QB', 'RB', 'WR', 'TE'],
  NCAAF: ['QB', 'RB', 'WR', 'TE'],
  NBA: ['PG', 'SG', 'SF', 'PF', 'C'],
  NCAAB: ['G', 'F', 'C'],
  MLB: ['P', 'C', '1B', '2B', '3B', 'SS', 'OF'],
  NHL: ['C', 'LW', 'RW', 'D', 'G'],
  SOCCER: ['F', 'M', 'D', 'GK'],
}

const DEPTH_TARGETS: Record<SupportedSport, Record<string, number>> = {
  NFL: { QB: 1, RB: 2, WR: 2, TE: 1 },
  NCAAF: { QB: 1, RB: 2, WR: 2, TE: 1 },
  NBA: { PG: 1, SG: 1, SF: 1, PF: 1, C: 1 },
  NCAAB: { G: 2, F: 2, C: 1 },
  MLB: { P: 3, C: 1, '1B': 1, '2B': 1, '3B': 1, SS: 1, OF: 3 },
  NHL: { C: 1, LW: 1, RW: 1, D: 2, G: 1 },
  SOCCER: { F: 1, M: 2, D: 2, GK: 1 },
}

const UPSIDE_POSITIONS: Record<SupportedSport, Set<string>> = {
  NFL: new Set(['RB', 'WR', 'TE']),
  NCAAF: new Set(['RB', 'WR', 'TE']),
  NBA: new Set(['SG', 'SF', 'PF']),
  NCAAB: new Set(['G', 'F']),
  MLB: new Set(['OF', 'P', 'SS', '3B']),
  NHL: new Set(['C', 'LW', 'RW']),
  SOCCER: new Set(['F', 'M']),
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function normalizePositionForSport(sport: SupportedSport, rawPosition: string): string {
  const upper = String(rawPosition ?? '').trim().toUpperCase()
  if (!upper) return 'OTHER'
  if (sport === 'SOCCER') {
    if (['F', 'FW', 'FWD', 'ST', 'CF'].includes(upper)) return 'F'
    if (['M', 'MID', 'MF', 'CM', 'AM', 'DM'].includes(upper)) return 'M'
    if (['D', 'DEF', 'CB', 'LB', 'RB', 'WB'].includes(upper)) return 'D'
    if (['GK', 'GKP', 'GOALIE', 'GOALKEEPER'].includes(upper)) return 'GK'
  }
  if (sport === 'NHL' && upper === 'W') return 'LW'
  // College rosters list guards and forwards, not the five pro spots.
  if (sport === 'NCAAB') {
    if (['G', 'PG', 'SG'].includes(upper)) return 'G'
    if (['F', 'SF', 'PF'].includes(upper)) return 'F'
  }
  // The MLB pool names the field spot and, for most pitchers, plain "P".
  if (sport === 'MLB') {
    if (['P', 'SP', 'RP', 'TWP'].includes(upper)) return 'P'
    if (['OF', 'LF', 'CF', 'RF'].includes(upper)) return 'OF'
  }
  if ((sport === 'MLB' || sport === 'NCAAF' || sport === 'NFL') && upper === 'DEF') return 'DST'
  return upper
}

/**
 * Score each pick: valueScore = actual_pick - adp.
 * ADP is the market ADP recorded when the pick was made (`adpAtPick`) when present —
 * what the manager actually faced — else today's AI ADP for the format. When neither
 * matches, actual_pick is used as neutral (valueScore = 0).
 */
function scorePicks(
  picks: DraftPickSnapshot[],
  adpMap: Map<string, number>,
  auction: boolean
): PickScoreEntry[] {
  return picks.map((p) => {
    const recorded = p.adpAtPick
    const current = getAdpForPick(adpMap, p.playerName, p.position, p.team ?? null, Number.NaN)
    // Nomination order has no market value. Invalid ranks cannot be steals.
    const adpSource = auction ? 'none'
      : recorded != null && Number.isFinite(recorded) && recorded > 0 ? 'at_pick'
      : Number.isFinite(current) && current > 0 ? 'current' : 'none'
    const adp = adpSource === 'at_pick' ? recorded! : adpSource === 'current' ? current : p.overall
    const valueScore = round1(p.overall - adp)
    return {
      id: p.id,
      overall: p.overall,
      round: p.round,
      slot: p.slot,
      rosterId: p.rosterId,
      displayName: p.displayName ?? null,
      playerName: p.playerName,
      position: p.position,
      team: p.team ?? null,
      byeWeek: p.byeWeek ?? null,
      adp,
      adpSource,
      valueScore,
    }
  })
}

/**
 * The same picks with each one's value measured against its own round: value minus the round's median,
 * over the picks an ADP matched. A pick with no ADP stays at 0: it is missing data, not a reach.
 */
export function leagueRelativePicks(picks: PickScoreEntry[]): PickScoreEntry[] {
  const byRound = new Map<number, number[]>()
  for (const pick of picks) {
    if (pick.adpSource === 'none') continue
    byRound.set(pick.round, [...(byRound.get(pick.round) ?? []), pick.valueScore])
  }
  return picks.map((pick) => ({
    ...pick,
    valueScore: pick.adpSource === 'none' ? 0 : pick.valueScore - (median(byRound.get(pick.round) ?? []) ?? 0),
  }))
}

/** A league whose teams all drafted alike spreads no wider than this many raw points. */
const MIN_SPREAD = 4
const LEAGUE_AVERAGE = 66
const POINTS_PER_SPREAD = 12

/**
 * Raw team scores on the 0-100 letter scale, centred on the league: an average draft is a B, one
 * standard deviation better an A-, one worse a C. `MIN_SPREAD` stops a league of near-identical drafts
 * from being stretched into A's and D's.
 */
export function gradesAgainstLeague(rawScores: readonly number[]): number[] {
  if (rawScores.length === 0) return []
  const mean = rawScores.reduce((sum, value) => sum + value, 0) / rawScores.length
  const spread = Math.sqrt(rawScores.reduce((sum, value) => sum + (value - mean) ** 2, 0) / rawScores.length)
  return rawScores.map((value) =>
    round1(clamp(LEAGUE_AVERAGE + (POINTS_PER_SPREAD * (value - mean)) / Math.max(MIN_SPREAD, spread), 0, 100)),
  )
}

/** The pick that went furthest past its ADP, or null when every pick was on ADP or early. */
function bestValue(picks: PickScoreEntry[]): PickScoreEntry | null {
  const value = picks.filter((pick) => pick.valueScore >= ON_ADP_BAND)
  return value.length ? value.reduce((left, right) => (left.valueScore >= right.valueScore ? left : right)) : null
}

/** The pick taken furthest ahead of its ADP, or null when none was: a good-value pick is never a reach. */
function worstReachOf(picks: PickScoreEntry[]): PickScoreEntry | null {
  const reaches = picks.filter((pick) => pick.valueScore <= -ON_ADP_BAND)
  return reaches.length ? reaches.reduce((left, right) => (left.valueScore <= right.valueScore ? left : right)) : null
}

function countByCorePosition(teamPicks: PickScoreEntry[], sport: SupportedSport): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const pick of teamPicks) {
    const normalized = normalizePositionForSport(sport, pick.position)
    counts[normalized] = (counts[normalized] ?? 0) + 1
  }
  return counts
}

function computeValueComponent(teamPicks: PickScoreEntry[]): { totalValueScore: number; valuePoints: number } {
  const totalValueScore = teamPicks.reduce((sum, pick) => sum + pick.valueScore, 0)
  const avgValue = teamPicks.length > 0 ? totalValueScore / teamPicks.length : 0
  const normalized = (clamp(avgValue, -20, 20) + 20) / 40
  return { totalValueScore, valuePoints: round1(normalized * 30) }
}

function computePositionalCoverageScore(teamPicks: PickScoreEntry[], sport: SupportedSport): number {
  const corePositions = CORE_POSITIONS[sport]
  if (!corePositions.length) return 7
  const counts = countByCorePosition(teamPicks, sport)
  const represented = corePositions.filter((pos) => (counts[pos] ?? 0) > 0).length
  return round1((represented / corePositions.length) * 14)
}

function computePositionalDepthScore(teamPicks: PickScoreEntry[], sport: SupportedSport): number {
  const targets = DEPTH_TARGETS[sport]
  const corePositions = CORE_POSITIONS[sport]
  const counts = countByCorePosition(teamPicks, sport)
  if (!corePositions.length) return 6
  const ratio =
    corePositions.reduce((sum, position) => {
      const target = Math.max(1, targets[position] ?? 1)
      const count = counts[position] ?? 0
      return sum + clamp(count / target, 0, 1)
    }, 0) / corePositions.length
  return round1(ratio * 12)
}

function computeBenchValueScore(teamPicks: PickScoreEntry[], rounds: number): number {
  const benchStart = Math.max(2, Math.ceil(rounds * 0.6))
  const benchPicks = teamPicks.filter((pick) => pick.round >= benchStart)
  if (benchPicks.length === 0) return 5
  const avgBenchValue = benchPicks.reduce((sum, pick) => sum + pick.valueScore, 0) / benchPicks.length
  const normalizedAvg = (clamp(avgBenchValue, -12, 18) + 12) / 30
  const depthFactor = clamp(benchPicks.length / Math.max(1, Math.floor(teamPicks.length * 0.4)), 0, 1)
  return round1((normalizedAvg * 0.75 + depthFactor * 0.25) * 10)
}

function computeRosterBalanceScore(teamPicks: PickScoreEntry[], sport: SupportedSport): number {
  if (teamPicks.length < 2) return 5
  const counts = countByCorePosition(teamPicks, sport)
  const core = CORE_POSITIONS[sport]
  const values = core.map((position) => counts[position] ?? 0).filter((value) => value > 0)
  const total = values.reduce((sum, value) => sum + value, 0)
  const entropy =
    values.length > 0
      ? values.reduce((sum, value) => {
          const ratio = value / total
          return sum - ratio * Math.log2(ratio)
        }, 0)
      : 0
  const maxEntropy = values.length > 1 ? Math.log2(values.length) : 1
  const entropyRatio = clamp(entropy / Math.max(1e-6, maxEntropy), 0, 1)
  const meanValue = teamPicks.reduce((sum, pick) => sum + pick.valueScore, 0) / teamPicks.length
  const variance =
    teamPicks.reduce((sum, pick) => sum + (pick.valueScore - meanValue) ** 2, 0) /
    teamPicks.length
  const consistency = clamp(1 - Math.sqrt(variance) / 25, 0, 1)
  return round1((entropyRatio * 0.6 + consistency * 0.4) * 10)
}

function computeUpsideScore(teamPicks: PickScoreEntry[], rounds: number, sport: SupportedSport): number {
  const laterRoundCutoff = Math.max(2, Math.ceil(rounds * 0.5))
  const laterPicks = teamPicks.filter((pick) => pick.round >= laterRoundCutoff)
  if (laterPicks.length === 0) return 4
  const positiveValueRatio =
    laterPicks.filter((pick) => pick.valueScore > 0).length / laterPicks.length
  const upsideSet = UPSIDE_POSITIONS[sport]
  const upsidePositionRatio =
    laterPicks.filter((pick) => upsideSet.has(normalizePositionForSport(sport, pick.position))).length /
    laterPicks.length
  return round1((positiveValueRatio * 0.65 + upsidePositionRatio * 0.35) * 8)
}

function computeReachPenaltyScore(teamPicks: PickScoreEntry[]): number {
  if (teamPicks.length === 0) return 4
  const reachPenalty = Math.abs(
    teamPicks.reduce((sum, pick) => sum + (pick.valueScore < 0 ? pick.valueScore : 0), 0)
  )
  const penaltyPerPick = reachPenalty / teamPicks.length
  return round1((1 - clamp(penaltyPerPick / 10, 0, 1)) * 8)
}

function computeByeWeekScore(teamPicks: PickScoreEntry[], sport: SupportedSport): number {
  if (sport !== 'NFL' && sport !== 'NCAAF') return 4
  const earlyPicks = teamPicks
    .slice()
    .sort((a, b) => a.overall - b.overall)
    .slice(0, Math.min(10, teamPicks.length))
  const byeCounts = new Map<number, number>()
  for (const pick of earlyPicks) {
    const bye = Number(pick.byeWeek ?? 0)
    if (!Number.isFinite(bye) || bye <= 0) continue
    byeCounts.set(bye, (byeCounts.get(bye) ?? 0) + 1)
  }
  if (byeCounts.size === 0) return 3
  let overlapPenalty = 0
  for (const count of byeCounts.values()) {
    if (count > 1) overlapPenalty += count - 1
  }
  const normalizedPenalty = clamp(overlapPenalty / Math.max(1, earlyPicks.length * 0.5), 0, 1)
  return round1((1 - normalizedPenalty) * 4)
}

function computeTeamMetrics(
  allPicks: PickScoreEntry[],
  rosterId: string,
  rounds: number,
  sport: SupportedSport
): TeamMetricBreakdown {
  const teamPicks = allPicks.filter((pick) => pick.rosterId === rosterId)
  const { totalValueScore, valuePoints } = computeValueComponent(teamPicks)
  const positionalScore = computePositionalCoverageScore(teamPicks, sport)
  const positionalDepthScore = computePositionalDepthScore(teamPicks, sport)
  const benchScore = computeBenchValueScore(teamPicks, rounds)
  const balanceScore = computeRosterBalanceScore(teamPicks, sport)
  const upsideScore = computeUpsideScore(teamPicks, rounds, sport)
  const reachPenaltyScore = computeReachPenaltyScore(teamPicks)
  const byeWeekScore = computeByeWeekScore(teamPicks, sport)
  const score = round1(
    valuePoints +
      positionalScore +
      positionalDepthScore +
      benchScore +
      balanceScore +
      upsideScore +
      reachPenaltyScore +
      byeWeekScore
  )
  return {
    totalValueScore: round1(totalValueScore),
    positionalScore,
    positionalDepthScore,
    benchScore,
    balanceScore,
    upsideScore,
    reachPenaltyScore,
    byeWeekScore,
    score,
  }
}

function buildDeterministicExplanation(entry: ManagerRankingEntry, auction: boolean): string {
  if (auction) return `Ranked #${entry.rank} with grade ${entry.grade}. The grade reflects roster build only. Nomination order does not measure auction value.`
  if (!entry.picks.some((pick) => pick.adpSource !== 'none')) {
    return `Ranked #${entry.rank} with grade ${entry.grade}. No ADP matched these picks, so the grade reflects roster build only.`
  }
  const valueTone =
    entry.totalValueScore >= 10
      ? 'got more value against ADP than the league did'
      : entry.totalValueScore <= -10
        ? 'picked earlier than the league did relative to ADP'
        : 'matched the league for value against ADP'
  const depthTone =
    entry.positionalDepthScore >= 8
      ? 'strong positional depth'
      : 'moderate positional depth with room to improve'
  // The reach line names the pick, so it can never contradict the value line before it.
  const reach = entry.worstReach
  const reachLine = reach
    ? `Its biggest reach was ${reach.playerName}, ${Math.abs(reach.valueScore)} spots before ADP.`
    : 'It made no big reaches.'
  return `Ranked #${entry.rank} with grade ${entry.grade}. This roster ${valueTone} and has ${depthTone}. ${reachLine}`
}

export async function computeDraftResults(input: ScoringInput): Promise<DraftResultsPayload> {
  const {
    leagueId,
    leagueName,
    sport,
    draftType,
    season,
    status,
    rounds,
    teamCount,
    slotOrder,
    picks,
    isDynasty,
    formatKey,
  } = input
  const supportedSport = normalizeToSupportedSport(sport)
  const auction = draftType === 'auction'
  const adpMap = auction || input.recordedOnly ? new Map<string, number>() : await getAdpMapForLeague(supportedSport, isDynasty, formatKey)
  const scoredPicks = scorePicks(picks, adpMap, auction)
  const totalPicks = rounds * teamCount
  const titleOutlook = draftTitleOutlook(input)

  const pickLog = scoredPicks.map((p, i) => ({
    autoPickReason: picks[i]?.autoPickReason,
    id: p.id,
    overall: p.overall,
    round: p.round,
    slot: p.slot,
    rosterId: p.rosterId,
    displayName: p.displayName,
    playerName: p.playerName,
    position: p.position,
    team: p.team,
    valueScore: p.valueScore,
    adp: p.adp,
    adpSource: p.adpSource,
  }))

  const bestPickOfDraft = bestValue(scoredPicks)
  const worstReachOfDraft = worstReachOf(scoredPicks)
  const stealOfDraft = bestPickOfDraft

  const relativePicks = leagueRelativePicks(scoredPicks)
  const teamMetrics = slotOrder.map((slot) => computeTeamMetrics(relativePicks, slot.rosterId, rounds, supportedSport))
  const scores = gradesAgainstLeague(teamMetrics.map((metrics) => metrics.score))

  const managerRankings: ManagerRankingEntry[] = slotOrder.map((slot, index) => {
    const rosterId = slot.rosterId
    const teamPicks = scoredPicks.filter((p) => p.rosterId === rosterId)
    const metrics = teamMetrics[index]!
    const score = scores[index]!
    const grade = scoreToLetterGrade(score)
    const bestPick = bestValue(teamPicks)
    const worstReach = worstReachOf(teamPicks)
    return {
      titleEstimate: titleOutlook.available ? titleOutlook.estimates.find(t => t.rosterId === rosterId) : undefined,
      rank: 0,
      rosterId,
      displayName: slot.displayName ?? `Team ${slot.slot}`,
      slot: slot.slot,
      grade,
      score,
      totalValueScore: metrics.totalValueScore,
      positionalScore: metrics.positionalScore,
      positionalDepthScore: metrics.positionalDepthScore,
      benchScore: metrics.benchScore,
      balanceScore: metrics.balanceScore,
      upsideScore: metrics.upsideScore,
      reachPenaltyScore: metrics.reachPenaltyScore,
      byeWeekScore: metrics.byeWeekScore,
      pickCount: teamPicks.length,
      picks: teamPicks,
      bestPick,
      worstReach,
      explanation: null,
      explanationSource: 'deterministic',
    }
  })

  managerRankings.sort((left, right) => right.score - left.score)
  managerRankings.forEach((m, i) => {
    m.rank = i + 1
    m.explanation = buildDeterministicExplanation(m, auction)
  })

  return {
    leagueId,
    leagueName,
    sport: supportedSport,
    draftType,
    season,
    status,
    rounds,
    teamCount,
    totalPicks,
    titleOutlook,
    pickLog,
    managerRankings,
    bestPickOfDraft,
    worstReachOfDraft,
    stealOfDraft,
  }
}
