/**
 * Deterministic weighted draft lottery engine.
 * Draw without replacement; auditable via seed.
 */

import { prisma } from '@/lib/prisma'
import type { TierOdds } from '@/lib/trade-value/pickSlotProjection'
import type {
  WeightedLotteryConfig,
  WeightedLotteryResult,
  LotteryDrawResult,
  LotteryEligibleTeam,
  LotteryFallbackOrder,
} from './types'
import {
  getStandingsForLottery,
  applyTiebreak,
  bestFirst,
  selectEligibleTeams,
  buildEligibleTeamsWithOdds,
} from './standingsForLottery'
import { activeLotteryOddsPenalties, applyLotteryOddsPenalties, readLotteryOddsPenalties } from '@/lib/integrity/tankingPenalties'

const DEFAULT_PLAYOFF_TEAM_COUNT = 6

/**
 * Seeded, uniform, reproducible.
 *
 * ⚠ THE PREVIOUS GENERATOR PUBLISHED ODDS IT DID NOT DELIVER. It was
 * `Math.sin(seedScalar * 997 + n * 9999) * 10000`, fractional part. Measured over 40,000
 * independent seeds against the design's 6/5/4/3/2/1 ball ladder:
 *
 *     Sack Exchange   6 balls   published 28.6%   actual 26.1%   -2.45
 *     Chain Movers    5 balls   published 23.8%   actual 25.1%   +1.29
 *     @dre            4 balls   published 19.0%   actual 20.6%   +1.51
 *
 * The stream was uniform (mean 0.4984) but the FIRST call after seeding was not
 * (mean 0.5072) — with n=1 the constant 9999 dominates the sine's argument and the seed
 * only perturbs it, so first draws clustered high. Pick 1 uses exactly that first call. A
 * high draw walks further down the weight list, and the list is ordered worst-record
 * first, so the bias landed precisely on the team the lottery exists to protect. At
 * n=40,000 the standard error on that bucket is ~0.23 points; a 2.45-point drift is over
 * ten of them, not noise.
 *
 * xmur3 (string -> 32-bit state) feeding mulberry32. Both are standard, both are pure, and
 * the seed still reproduces a result exactly — the audit claim is unchanged. Safe to swap:
 * no lottery result had ever been persisted, so no recorded seed loses its meaning.
 */
function xmur3(str: string): () => number {
  let h = 1779033703 ^ str.length
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    h ^= h >>> 16
    return h >>> 0
  }
}

/** Exported for the fairness test — measuring a copy would prove nothing. */
export function seededRandom(seed: string): () => number {
  // Two rounds of the hash before use: the first output of a string hash is the value most
  // correlated with the input, and it is the one pick 1 consumes.
  const next = xmur3(seed)
  next()
  let a = next()
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}


/**
 * Run weighted random draw without replacement.
 * Each draw: probability proportional to current weight; then remove winner from pool.
 */
export function runWeightedDraw(
  eligible: LotteryEligibleTeam[],
  pickCount: number,
  seed: string
): LotteryDrawResult[] {
  const rng = seededRandom(seed)
  const draws: LotteryDrawResult[] = []
  let pool = eligible.map((e, idx) => ({ ...e, originalOrder: idx + 1 }))

  for (let pick = 1; pick <= pickCount && pool.length > 0; pick++) {
    const totalWeight = pool.reduce((s, t) => s + t.weight, 0)
    if (totalWeight <= 0) break
    let r = rng() * totalWeight
    let chosen = pool[0]
    for (const t of pool) {
      r -= t.weight
      if (r <= 0) {
        chosen = t
        break
      }
      chosen = t
    }
    draws.push({
      pickSlot: pick,
      rosterId: chosen.rosterId,
      displayName: chosen.displayName,
      originalOrder: chosen.originalOrder,
    })
    pool = pool.filter((t) => t.rosterId !== chosen.rosterId)
  }

  return draws
}

/**
 * Get playoff team count from league settings.
 */
async function getPlayoffTeamCount(leagueId: string): Promise<number> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { settings: true, playoffTeams: true },
  })
  const settings = (league?.settings as Record<string, unknown>) ?? {}
  // Native league creation can persist the cutoff only on League.playoffTeams.
  // Keep an explicit zero and the legacy setting when present.
  const nested = settings.playoffSettings as Record<string, unknown> | undefined
  for (const count of [settings.playoff_team_count, league?.playoffTeams, nested?.playoff_team_count, nested?.playoffTeams]) {
    if (typeof count === 'number' && Number.isInteger(count) && count >= 0) return count
  }
  return DEFAULT_PLAYOFF_TEAM_COUNT
}

/**
 * Anti-tanking lottery penalties (lib/integrity/tankingPenalties.ts) not yet spent: each cuts a team's
 * weight, and the odds are re-shared over what is left. Both the preview and the draw go through
 * this, so the odds a manager is shown are the odds the draw uses.
 */
async function withTankingPenalties(leagueId: string, eligible: LotteryEligibleTeam[]): Promise<LotteryEligibleTeam[]> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const penalties = readLotteryOddsPenalties(league?.settings)
  if (penalties.length === 0) return eligible
  const completed = await prisma.draftSession.findMany({ where: { leagueId, status: 'completed' }, select: { createdAt: true } })
  const active = activeLotteryOddsPenalties(penalties, completed)
  if (active.length === 0) return eligible
  const cut = applyLotteryOddsPenalties(eligible, active)
  const total = cut.reduce((s, t) => s + t.weight, 0)
  return cut.map((t) => ({ ...t, oddsPercent: total > 0 ? (t.weight / total) * 100 : 0 }))
}

/**
 * Build full slot order: lottery picks first, then remaining teams in fallback order.
 *
 *   reverse_standings  every team the draw did not place, worst finish first
 *   reverse_max_pf     the non-playoff teams first, lowest Max PF first (a tie goes to the worse
 *                      finish), then the playoff teams, worst finish first — the live rookie order's
 *                      default reading (lib/rookie-order/: non-playoff by reverse Max PF, playoff
 *                      teams by finish). Max PF is true Max PF when the league has it for every team,
 *                      else points for (`applyTrueMaxPf`), the same value the weighting reads.
 *   manual             reverse standings: the engine has no commissioner order to read
 *
 * 🛑 `reverse_max_pf` WAS COERCED TO `reverse_standings` UNTIL 2026-10-27, AND IT IS THE DEFAULT.
 * Every lottery that ran with the default config and the settings screen's own save
 * (`fallbackOrder: 'reverse_max_pf'`) seated its remaining picks by record while the config, the
 * stored result's snapshot and Draft HQ's odds note all said Max PF.
 *
 * `allStandings` arrives best-first (`applyTiebreak`), so its first `playoffTeamCount` rows are the
 * playoff teams — the same line `selectEligibleTeams` draws for the pool, and on a tied rank the same
 * team: the worse of the tie, which also picks first here.
 */
export function buildFullSlotOrder(
  lotteryDraws: LotteryDrawResult[],
  allStandings: { rosterId: string; displayName: string; rank: number; maxPf: number }[],
  drawnRosterIds: Set<string>,
  fallbackOrder: LotteryFallbackOrder,
  playoffTeamCount: number
): { slot: number; rosterId: string; displayName: string }[] {
  const ordered = bestFirst(allStandings)
  const playoff = new Set(ordered.slice(0, Math.max(0, playoffTeamCount)).map((r) => r.rosterId))
  // Worst finish first: the best-first order reversed, so on a tied rank the worse team of the tie
  // (the one `applyTiebreak` placed later) picks first. The sort below is stable, so a Max PF tie
  // keeps this order too.
  const remaining = ordered.reverse().filter((r) => !drawnRosterIds.has(r.rosterId))
  if (fallbackOrder === 'reverse_max_pf') {
    remaining.sort((a, b) => {
      const pa = playoff.has(a.rosterId) ? 1 : 0
      const pb = playoff.has(b.rosterId) ? 1 : 0
      if (pa !== pb) return pa - pb
      return pa === 1 ? 0 : a.maxPf - b.maxPf
    })
  }
  const k = lotteryDraws.length
  const lotterySlots = lotteryDraws.map((d) => ({
    slot: d.pickSlot,
    rosterId: d.rosterId,
    displayName: d.displayName,
  }))
  const fallbackSlots = remaining.map((r, i) => ({
    slot: k + i + 1,
    rosterId: r.rosterId,
    displayName: r.displayName,
  }))
  return [...lotterySlots, ...fallbackSlots].sort((a, b) => a.slot - b.slot)
}

/**
 * Preview: return eligible teams with weights and odds (no draw).
 */
export async function previewLotteryOdds(
  leagueId: string,
  config: WeightedLotteryConfig
): Promise<{
  eligible: LotteryEligibleTeam[]
  playoffTeamCount: number
  message?: string
} | null> {
  const standings = await getStandingsForLottery(leagueId)
  if (standings.length === 0) return null

  const seed = config.randomSeed ?? config.auditSeed ?? `preview-${Date.now()}`
  applyTiebreak(standings, config.tiebreakMode, seed)

  const playoffTeamCount = await getPlayoffTeamCount(leagueId)
  const eligibleRows = selectEligibleTeams(
    standings,
    config.eligibilityMode,
    config.lotteryTeamCount,
    playoffTeamCount
  )
  const eligible = await withTankingPenalties(leagueId, buildEligibleTeamsWithOdds(eligibleRows, config.weightingMode))

  return {
    eligible,
    playoffTeamCount,
    message:
      eligible.length === 0
        ? 'No eligible teams for lottery. Check eligibility mode and lottery team count.'
        : undefined,
  }
}

/** Project tier odds with the same draw, eligibility weights and fallback used by the actual lottery. */
export async function projectLotteryTiers(leagueId: string, season: number, config: WeightedLotteryConfig): Promise<Map<string, TierOdds> | null> {
  if (config.eligibilityMode === 'custom' || config.weightingMode === 'custom_weights' || config.fallbackOrder === 'manual') return null
  const standings = await getStandingsForLottery(leagueId)
  if (standings.length < 3 || standings.some(({ wins, losses, ties, rosterId }) => !wins && !losses && !ties || rosterId.startsWith('placeholder-'))) return null
  const playoffTeams = await getPlayoffTeamCount(leagueId)
  const seed = `${leagueId}:trade-pick-preview:${season}`
  const trials = 512
  const odds = new Map<string, TierOdds>(standings.map(({ rosterId }) => [rosterId, { early: 0, mid: 0, late: 0 }]))
  const eligibleFor = async (rows: typeof standings) => withTankingPenalties(leagueId, buildEligibleTeamsWithOdds(
    selectEligibleTeams(rows, config.eligibilityMode, config.lotteryTeamCount, playoffTeams), config.weightingMode))
  // In the seeded-random tiebreak case the eligible field can change with the draw's seed.
  // Cache repeated fields so weighting and commissioner penalties remain aligned.
  const eligibility = new Map<string, Awaited<ReturnType<typeof eligibleFor>>>()
  for (let index = 0; index < trials; index++) {
    const trialSeed = `${seed}:${index}`
    const ranked = standings.map((row) => ({ ...row }))
    applyTiebreak(ranked, config.tiebreakMode, trialSeed)
    const key = ranked.map(({ rosterId }) => rosterId).join(',')
    let eligible = eligibility.get(key)
    if (!eligible) {
      eligible = await eligibleFor(ranked)
      eligibility.set(key, eligible)
      if (eligibility.size > 32) return null
    }
    if (!eligible.length || !eligible.some(({ weight }) => weight > 0)) return null
    const draws = runWeightedDraw(eligible, Math.min(config.lotteryPickCount, eligible.length), trialSeed)
    const order = buildFullSlotOrder(draws, ranked, new Set(draws.map(({ rosterId }) => rosterId)), config.fallbackOrder, playoffTeams)
    for (const { rosterId, slot } of order) {
      const row = odds.get(rosterId)!
      const rank = slot - 1
      row[rank < order.length / 3 ? 'early' : rank < order.length * 2 / 3 ? 'mid' : 'late'] += 1 / trials
    }
  }
  return odds
}

/**
 * Run the weighted lottery and return result (and optionally full slot order).
 */
export async function runWeightedLottery(
  leagueId: string,
  config: WeightedLotteryConfig,
  seed: string
): Promise<WeightedLotteryResult | null> {
  const standings = await getStandingsForLottery(leagueId)
  if (standings.length === 0) return null

  applyTiebreak(standings, config.tiebreakMode, seed)

  const playoffTeamCount = await getPlayoffTeamCount(leagueId)
  const eligibleRows = selectEligibleTeams(
    standings,
    config.eligibilityMode,
    config.lotteryTeamCount,
    playoffTeamCount
  )
  const eligible = await withTankingPenalties(leagueId, buildEligibleTeamsWithOdds(eligibleRows, config.weightingMode))
  if (eligible.length === 0) return null

  const lotteryPickCount = Math.min(config.lotteryPickCount, eligible.length)
  const lotteryDraws = runWeightedDraw(eligible, lotteryPickCount, seed)
  const drawnRosterIds = new Set(lotteryDraws.map((d) => d.rosterId))

  const allStandingsForFallback = standings.map((r) => ({
    rosterId: r.rosterId,
    displayName: r.displayName,
    rank: r.rank,
    maxPf: r.maxPf,
  }))
  const fullOrder = buildFullSlotOrder(lotteryDraws, allStandingsForFallback, drawnRosterIds, config.fallbackOrder, playoffTeamCount)

  const fallbackOrder = fullOrder.filter((e) => e.slot > lotteryPickCount)

  return {
    lotteryDraws,
    fallbackOrder,
    slotOrder: fullOrder,
    seed,
    runAt: new Date().toISOString(),
    configSnapshot: {
      lotteryTeamCount: config.lotteryTeamCount,
      lotteryPickCount: config.lotteryPickCount,
      eligibilityMode: config.eligibilityMode,
      weightingMode: config.weightingMode,
      fallbackOrder: config.fallbackOrder,
      tiebreakMode: config.tiebreakMode,
    },
    oddsSnapshot: eligible.map((e) => ({
      rosterId: e.rosterId,
      weight: e.weight,
      oddsPercent: e.oddsPercent,
    })),
  }
}
