/**
 * Keeper cost rules: what round a keeper costs, and which pick each keeper actually uses.
 *
 * docs/AF_COMMISSIONER_SETTINGS_SPEC.md §1.2. "Up" = an earlier round (more expensive, R5 → R4),
 * "down" = a later round (cheaper, R5 → R6) — owner decision 2026-10-19.
 *
 *   cost rule        `League.keeperCostSystem` + `keeperRoundPenalty` (rounds EARLIER; 0 = same
 *                    round, negative = rounds later). `inflation` moves `keeperInflationRate`
 *                    rounds earlier for every season already kept.
 *   waiver pickups   cost `keeper_waiver_cost_round` (League.settings), else the last round. That
 *                    round IS the cost — no penalty on top. Owner's rule (2026-11-27): a team keeping
 *                    SEVERAL undrafted pickups stacks them — the first costs that round, the second the
 *                    round before, the third two before… (`stackWaiverKeeperCosts`), in the order the
 *                    manager listed them. `keeper_waiver_stack: false` turns stacking off.
 *   round floor      `keeper_min_cost_round`: a keeper whose cost lands earlier than this round
 *                    cannot be kept (2 = "first-rounders can't be kept").
 *   THE THREE OPTIONS (owner, 2026-12-02). A commissioner picks ONE keeper cost, stored on the columns that
 *                    already existed (`keeperCostOption` reads it, `keeperCostOptionPatch` writes it):
 *                      Same round         keeperCostSystem round_based, keeperRoundPenalty  0
 *                      One round earlier  keeperCostSystem round_based, keeperRoundPenalty  1
 *                      One round later    keeperCostSystem round_based, keeperRoundPenalty -1
 *                    Anything else a league already stored (inflation, free, auction_value, a bigger shift)
 *                    keeps working exactly as before; the settings screens just no longer offer it.
 *   same round       two keepers on one team costing one round: one keeps it, the other moves ONE round, and
 *                    the direction follows the option: "earlier" pushes it earlier, "later" pushes it later.
 *                    For "same round" the commissioner chooses, in `League.keeperConflictRule`
 *                    (lose_round_before = earlier, THE DEFAULT; lose_round_after = later). It cascades until
 *                    every keeper has a round of his own, and turns around when a direction runs out of rounds.
 *                      lose_round_before  the second takes the round before (free since 2026-12-02)
 *                      lose_round_after   the second takes the round after
 *                      player_chooses / reject_both  legacy: read as the option's direction (owner, 2026-12-02)
 *                    🛑 WHY THE DEFAULT MOVED (2026-11-30). With the old default (`player_chooses`) and the default cost
 *                    (one round earlier, floored at 1) a team could never keep its 1st- AND 2nd-round picks: both
 *                    cost a 1st, and the save kept NOBODY. Measured on the real engine by
 *                    `__tests__/keeper/keeper-season-rehearsal.integration.test.ts`. A stored rule still wins.
 *                    A pick the team traded away is treated the same way as a taken one.
 *
 * Pure. No prisma.
 */

type KeeperCostSystem = 'round_based' | 'inflation' | 'auction_value' | 'free'
export type KeeperSameRoundRule = 'lose_round_before' | 'lose_round_after' | 'player_chooses' | 'reject_both'

export type KeeperRules = {
  costSystem: KeeperCostSystem
  /** Rounds earlier than last season (negative = later). */
  roundsEarlier: number
  /** Extra rounds earlier per season already kept (inflation only). */
  inflationPerYear: number
  /** Round an undrafted pickup costs; null = the draft's last round. */
  waiverCostRound: number | null
  /** Earliest round a keeper may cost; null = no floor. */
  minCostRound: number | null
  sameRoundRule: KeeperSameRoundRule
}

const SAME_ROUND: readonly KeeperSameRoundRule[] = ['lose_round_before', 'lose_round_after', 'player_chooses', 'reject_both']
const COST: readonly KeeperCostSystem[] = ['round_based', 'inflation', 'auction_value', 'free']

/** Which way a tie moves when the cost option does not say (the "same round" option): earlier, the stricter cost. */
export const DEFAULT_KEEPER_CONFLICT_RULE: KeeperSameRoundRule = 'lose_round_before'

/** The two same-round rules that move a keeper instead of refusing it. Both are free. */
export const SAME_ROUND_RESOLVING_RULES: readonly KeeperSameRoundRule[] = ['lose_round_before', 'lose_round_after']

/** The owner's three keeper cost options (2026-12-02). */
export type KeeperCostOption = 'same' | 'earlier' | 'later'
export type KeeperTieDirection = 'earlier' | 'later'

const OPTION_PENALTY: Record<KeeperCostOption, number> = { same: 0, earlier: 1, later: -1 }

/** The option a league runs on, or null when it stored something that is not one of the three. */
export function keeperCostOption(league: { keeperCostSystem?: string | null; keeperRoundPenalty?: number | null }): KeeperCostOption | null {
  const system = league.keeperCostSystem ?? 'round_based'
  if (system !== 'round_based') return null
  const penalty = league.keeperRoundPenalty ?? 1
  return penalty === 0 ? 'same' : penalty === 1 ? 'earlier' : penalty === -1 ? 'later' : null
}

/** The same-round rule an option runs on. Only "same round" has a choice (`tie`, default earlier). */
export function sameRoundRuleForOption(option: KeeperCostOption, tie?: KeeperTieDirection | null): KeeperSameRoundRule {
  if (option === 'earlier') return 'lose_round_before'
  if (option === 'later') return 'lose_round_after'
  return tie === 'later' ? 'lose_round_after' : 'lose_round_before'
}

/** What a settings save writes for an option: existing columns only. */
export function keeperCostOptionPatch(option: KeeperCostOption, tie?: KeeperTieDirection | null): {
  keeperCostSystem: 'round_based'
  keeperRoundPenalty: number
  keeperConflictRule: KeeperSameRoundRule
} {
  return { keeperCostSystem: 'round_based', keeperRoundPenalty: OPTION_PENALTY[option], keeperConflictRule: sameRoundRuleForOption(option, tie) }
}

function intOrNull(value: unknown): number | null {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isInteger(n) ? n : null
}

export function resolveKeeperRules(league: {
  keeperCostSystem?: string | null
  keeperRoundPenalty?: number | null
  keeperInflationRate?: number | null
  keeperConflictRule?: string | null
  settings?: unknown
}): KeeperRules {
  const settings = league.settings && typeof league.settings === 'object' ? (league.settings as Record<string, unknown>) : {}
  const waiver = intOrNull(settings.keeper_waiver_cost_round)
  const floor = intOrNull(settings.keeper_min_cost_round)
  const costSystem = COST.includes(league.keeperCostSystem as KeeperCostSystem) ? (league.keeperCostSystem as KeeperCostSystem) : 'round_based'
  const roundsEarlier = Number.isInteger(league.keeperRoundPenalty) ? (league.keeperRoundPenalty as number) : 1
  const stored = SAME_ROUND.includes(league.keeperConflictRule as KeeperSameRoundRule) ? (league.keeperConflictRule as KeeperSameRoundRule) : null
  // "One round earlier" / "One round later" decide the direction themselves. Owner's rule (2026-12-02): two
  // keepers in one round never cancel each other; one moves a round earlier or later. So a refusing rule an older
  // league stored (player_chooses / reject_both) now resolves too: by the option's direction, else the default.
  const option = keeperCostOption({ keeperCostSystem: costSystem, keeperRoundPenalty: roundsEarlier })
  const resolvingStored = stored != null && SAME_ROUND_RESOLVING_RULES.includes(stored) ? stored : null
  const sameRoundRule: KeeperSameRoundRule = option === 'earlier' || option === 'later'
    ? sameRoundRuleForOption(option)
    : resolvingStored ?? DEFAULT_KEEPER_CONFLICT_RULE
  return {
    costSystem,
    roundsEarlier,
    inflationPerYear: Number.isInteger(league.keeperInflationRate) ? (league.keeperInflationRate as number) : 1,
    waiverCostRound: waiver != null && waiver >= 1 ? waiver : null,
    minCostRound: floor != null && floor >= 1 ? floor : null,
    sameRoundRule,
  }
}

type KeeperCostInput = {
  /** The round this player last cost: his keeper round if kept, else where he was drafted. Null = never drafted. */
  lastRound: number | null
  /** Seasons this player has already been kept. */
  yearsKept: number
  /** Rounds in the draft. */
  totalRounds: number
}

type KeeperCost =
  | { ok: true; costRound: number; label: string; basis: 'drafted' | 'waiver' }
  | { ok: false; reason: 'above_round_floor'; costRound: number; label: string }

export function roundLabel(round: number): string {
  return `Round ${round}`
}

/** Round-cost keepers only; `auction_value` and `free` are priced elsewhere. */
export function keeperCostRound(rules: KeeperRules, input: KeeperCostInput): KeeperCost {
  const last = Math.max(1, input.totalRounds)
  if (input.lastRound == null) {
    const round = Math.min(last, rules.waiverCostRound ?? last)
    return floorCheck(rules, round, 'waiver')
  }
  const earlier =
    rules.costSystem === 'inflation'
      ? rules.roundsEarlier + rules.inflationPerYear * Math.max(0, input.yearsKept)
      : rules.roundsEarlier
  // A first-rounder kept "one round up" still costs round 1 — there is nothing earlier. Leagues
  // that don't want that set the round floor instead.
  const round = Math.min(last, Math.max(1, input.lastRound - earlier))
  return floorCheck(rules, round, 'drafted')
}

function floorCheck(rules: KeeperRules, round: number, basis: 'drafted' | 'waiver'): KeeperCost {
  if (rules.minCostRound != null && round < rules.minCostRound) {
    return { ok: false, reason: 'above_round_floor', costRound: round, label: roundLabel(round) }
  }
  return { ok: true, costRound: round, label: basis === 'waiver' ? waiverCostLabel(round) : roundLabel(round), basis }
}

const WAIVER_NOTE = ' (not drafted)'

/** "Round 15 (not drafted)" — the eligibility label of an undrafted pickup, which is how a save tells him apart. */
export function waiverCostLabel(round: number): string {
  return `${roundLabel(round)}${WAIVER_NOTE}`
}

export function isWaiverCostLabel(label: string | null | undefined): boolean {
  return typeof label === 'string' && label.endsWith(WAIVER_NOTE)
}

/** `keeper_waiver_stack` (League.settings): stacking of several undrafted keepers; on unless set false. */
export function readWaiverStack(settings: unknown): boolean {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return true
  return (settings as Record<string, unknown>).keeper_waiver_stack !== false
}

/**
 * ONE team's keepers with the undrafted pickups stacked (owner, 2026-11-27): in the order given (the
 * manager's list), the first pickup costs the waiver round (`costRound` as priced — the last round, or
 * the commissioner's fixed round), the second the round before it, and so on. A stacked pickup never
 * lands on a round a drafted keeper (or an earlier pickup) already costs: it walks to the next earlier
 * free round — the board's same-round default — and later only when nothing earlier is free. Drafted
 * keepers are returned unchanged. Never below Round 1.
 */
export function stackWaiverKeeperCosts<T extends { costRound: number; waiver: boolean }>(
  keepers: readonly T[],
  options: { totalRounds: number },
): T[] {
  const total = Math.max(1, options.totalRounds)
  const used = new Set(keepers.filter((k) => !k.waiver).map((k) => Math.min(Math.max(1, k.costRound), total)))
  let next: number | null = null
  return keepers.map((k) => {
    if (!k.waiver) return k
    const base = Math.min(Math.max(1, k.costRound), total)
    const want = next == null ? base : Math.min(base, next)
    let round: number | null = null
    for (let r = want; r >= 1; r--) if (!used.has(r)) { round = r; break }
    for (let r = want + 1; round == null && r <= total; r++) if (!used.has(r)) round = r
    if (round == null) round = want
    used.add(round)
    next = Math.max(1, round - 1)
    return { ...k, costRound: round }
  })
}

type KeeperToPlace = { playerId: string; costRound: number }

type PlacedKeeper = KeeperToPlace & {
  /** The pick this keeper uses. Differs from `costRound` when a same-round rule moved it. */
  round: number
  movedBecause: 'same_round' | 'pick_traded' | null
}

type KeeperPlacement = {
  placed: PlacedKeeper[]
  /** Keepers that could not be given a pick, with why. */
  refused: { playerId: string; costRound: number; reason: 'same_round' | 'no_pick_available' }[]
}

/**
 * Give each of ONE team's keepers a pick. Keepers are taken cheapest-pick-last: for
 * `lose_round_before` the earliest cost is placed first so a clash moves to an earlier open round;
 * for `lose_round_after` the latest cost is placed first so a clash moves later. Ties keep input
 * order (the manager's order of preference). A clash cascades to the next open round in the rule's
 * direction and, when that direction has no round left, continues the other way.
 *
 * `ownedRounds` is the rounds the team still holds a pick in; omitted = every round.
 */
export function placeTeamKeepers(
  rules: KeeperRules,
  keepers: readonly KeeperToPlace[],
  options: { totalRounds: number; ownedRounds?: readonly number[] },
): KeeperPlacement {
  const total = Math.max(1, options.totalRounds)
  const owned = new Set(options.ownedRounds ?? Array.from({ length: total }, (_, i) => i + 1))
  const used = new Set<number>()
  const resolving = SAME_ROUND_RESOLVING_RULES.includes(rules.sameRoundRule)
  const step = rules.sameRoundRule === 'lose_round_after' ? 1 : -1

  const order = keepers
    .map((k, i) => ({ k, i }))
    .sort((a, b) => (step === -1 ? a.k.costRound - b.k.costRound : b.k.costRound - a.k.costRound) || a.i - b.i)

  const placed: PlacedKeeper[] = []
  const refused: KeeperPlacement['refused'] = []
  for (const { k } of order) {
    const want = Math.min(Math.max(1, k.costRound), total)
    if (owned.has(want) && !used.has(want)) {
      used.add(want)
      placed.push({ ...k, round: want, movedBecause: null })
      continue
    }
    const clash = used.has(want)
    if (clash && !resolving) {
      refused.push({ playerId: k.playerId, costRound: k.costRound, reason: 'same_round' })
      continue
    }
    let round: number | null = null
    for (let r = want + step; r >= 1 && r <= total; r += step) {
      if (owned.has(r) && !used.has(r)) { round = r; break }
    }
    // The direction ran out of rounds (two keepers costing Round 1, moving earlier): turn around.
    for (let r = want - step; round == null && r >= 1 && r <= total; r -= step) {
      if (owned.has(r) && !used.has(r)) round = r
    }
    if (round == null) {
      refused.push({ playerId: k.playerId, costRound: k.costRound, reason: 'no_pick_available' })
      continue
    }
    used.add(round)
    placed.push({ ...k, round, movedBecause: clash ? 'same_round' : 'pick_traded' })
  }

  // With a refusing rule, a clash refuses EVERY keeper in that round, not only the second one:
  // which one stays is the manager's call (`player_chooses`) or neither does (`reject_both`).
  if (!resolving) {
    const clashed = new Set(refused.filter((r) => r.reason === 'same_round').map((r) => Math.min(Math.max(1, r.costRound), total)))
    for (let i = placed.length - 1; i >= 0; i--) {
      const p = placed[i]
      if (clashed.has(p.round) && p.movedBecause == null) {
        refused.push({ playerId: p.playerId, costRound: p.costRound, reason: 'same_round' })
        placed.splice(i, 1)
      }
    }
  }
  return { placed: placed.sort((a, b) => a.round - b.round), refused }
}

/** "Round 4 (moved from Round 5: two keepers cost Round 5)". */
export function placedKeeperLabel(p: PlacedKeeper): string {
  if (p.movedBecause == null || p.round === p.costRound) return roundLabel(p.round)
  const why = p.movedBecause === 'same_round' ? `two keepers cost ${roundLabel(p.costRound)}` : `${roundLabel(p.costRound)} pick was traded`
  return `${roundLabel(p.round)} (moved from ${roundLabel(p.costRound)}: ${why})`
}
