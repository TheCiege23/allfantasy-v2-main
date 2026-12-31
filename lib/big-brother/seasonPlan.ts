/**
 * Which fantasy week decides each Big Brother eviction round, and when the game ends.
 *
 * 🛑 THE GAME'S OWN WEEK NUMBER WAS USED AS THE FANTASY WEEK. A round is numbered 1, 2, 3…, and the engine read that
 * number as "fantasy week 1, 2, 3…". A league that drafted in week 6 had its first Head of Household decided on week
 * 1, which nobody in it had played; a paused week or a second eviction in one week moved every later round off its
 * scores for good. The plan is the missing link: `rounds[i]` is the fantasy week that decides round i + 1.
 *
 * The owner's rules it follows (docs/PRD_BIG_BROTHER_LEAGUE.md §5.7, §5.10):
 *   - the final vote happens ONE WEEK BEFORE the season ends, so the last round is decided two weeks before the end:
 *     its nominations, Veto and eviction are played during the next week, and the jury votes right after;
 *   - two evictions in one week only when there are more evictions left than weeks to hold them;
 *   - with weeks to spare, the rounds are spread out rather than bunched, so the season never ends early.
 *
 * Saved in `League.settings` when the game starts. Pure (no I/O).
 */

export const BIG_BROTHER_SEASON_PLAN_KEY = 'big_brother_season_plan'

/** Two rounds can share a fantasy week (a double eviction); never more. */
export const MAX_ROUNDS_PER_WEEK = 2

export interface BigBrotherSeasonPlan {
  version: 1
  /** The league season this plan belongs to; a renewed league builds a new one. */
  season: number
  teams: number
  finalists: number
  /** The first fantasy week the league plays. */
  startWeek: number
  /** The last fantasy week that can decide a Head of Household. */
  lastHohWeek: number
  /** The fantasy week in which the jury votes. */
  finaleWeek: number
  totalWeeks: number
  /** `rounds[i]` is the fantasy week whose scores decide round i + 1. */
  rounds: number[]
  startedAt: string
}

const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0

export function finalistsFor(finaleFormat: string | null | undefined): number {
  return finaleFormat === 'final_3' ? 3 : 2
}

/** The jury votes one week before the season ends. */
export function finaleWeekFor(totalWeeks: number): number {
  return Math.max(1, Math.floor(totalWeeks) - 1)
}

/** The last week that can decide a Head of Household: its eviction is finished before the final vote. */
export function lastHohWeekFor(totalWeeks: number): number {
  return Math.max(1, Math.floor(totalWeeks) - 2)
}

/** How many evictions the weeks `from`..`to` can hold. */
export function roundCapacity(from: number, to: number): number {
  return Math.max(0, to - from + 1) * MAX_ROUNDS_PER_WEEK
}

/**
 * Place `evictions` rounds on the weeks `from`..`to`, in order. Weeks to spare are left between rounds; when there
 * are not enough weeks, the weeks that hold two rounds sit in the middle of the season. Never more than the weeks can
 * hold: the caller handles what is left over.
 */
export function layOutRounds(input: { evictions: number; from: number; to: number; startNow: boolean }): number[] {
  const { from, to } = input
  const weeks = to - from + 1
  const count = Math.min(Math.max(0, input.evictions), roundCapacity(from, to))
  if (count === 0) return []
  const at = (i: number): number => {
    if (count > weeks) return from + Math.floor(((i + 0.5) * weeks) / count)
    // The season opens with a round in its first week, and always closes on the last one.
    if (input.startNow && count > 1) return from + Math.floor((i * (weeks - 1)) / (count - 1))
    return from + Math.ceil(((i + 1) * weeks) / count) - 1
  }
  return Array.from({ length: count }, (_, i) => at(i))
}

export function buildBigBrotherSeasonPlan(input: {
  season: number
  teams: number
  finaleFormat: string | null | undefined
  startWeek: number
  totalWeeks: number
  startedAt: Date
}): BigBrotherSeasonPlan {
  const finalists = finalistsFor(input.finaleFormat)
  const lastHohWeek = lastHohWeekFor(input.totalWeeks)
  // A league drafted after the last possible round still plays one, on the last week there is.
  const startWeek = Math.min(Math.max(1, Math.floor(input.startWeek)), lastHohWeek)
  return {
    version: 1,
    season: input.season,
    teams: input.teams,
    finalists,
    startWeek,
    lastHohWeek,
    finaleWeek: finaleWeekFor(input.totalWeeks),
    totalWeeks: Math.floor(input.totalWeeks),
    rounds: layOutRounds({ evictions: input.teams - finalists, from: startWeek, to: lastHohWeek, startNow: true }),
    startedAt: input.startedAt.toISOString(),
  }
}

/** The saved plan, or null when the game has not started (or the stored value is not a plan). */
export function readBigBrotherSeasonPlan(settings: unknown): BigBrotherSeasonPlan | null {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null
  const raw = (settings as Record<string, unknown>)[BIG_BROTHER_SEASON_PLAN_KEY]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const p = raw as Record<string, unknown>
  if (p.version !== 1 || !whole(p.season) || !whole(p.teams) || !whole(p.finalists)) return null
  if (!whole(p.startWeek) || !whole(p.lastHohWeek) || !whole(p.finaleWeek) || !whole(p.totalWeeks)) return null
  if (!Array.isArray(p.rounds) || !p.rounds.every(whole)) return null
  if (typeof p.startedAt !== 'string' || !Number.isFinite(Date.parse(p.startedAt))) return null
  return {
    version: 1,
    season: p.season,
    teams: p.teams,
    finalists: p.finalists,
    startWeek: p.startWeek,
    lastHohWeek: p.lastHohWeek,
    finaleWeek: p.finaleWeek,
    totalWeeks: p.totalWeeks,
    rounds: [...(p.rounds as number[])],
    startedAt: p.startedAt,
  }
}

/** The fantasy week that decides a round. Without a plan the round's own number is all there is. */
export function fantasyWeekForRound(plan: BigBrotherSeasonPlan | null, round: number): number {
  return plan?.rounds[round - 1] ?? round
}

/** One of two rounds decided by the same week: its steps run on shorter deadlines so both finish before the next. */
export function isDoubleEvictionRound(plan: BigBrotherSeasonPlan | null, round: number): boolean {
  if (!plan) return false
  const week = plan.rounds[round - 1]
  return week != null && (plan.rounds[round - 2] === week || plan.rounds[round] === week)
}

export interface NextRoundPlan {
  rounds: number[]
  /** Evictions no remaining week can hold: the lowest season totals leave before the round starts. */
  cut: number
}

/**
 * The plan for the round about to open, given how the season actually went.
 *
 * The saved rounds stand while they still work. They stop working when the house has a different number of evictions
 * left than rounds (an eviction undone, a team removed by the commissioner), or when the next round's week is long
 * over because the game was paused: a competition is never decided on scores everyone has known for a week. Then the
 * rest of the season is laid out again from the week being played.
 */
export function planNextRound(input: {
  plan: BigBrotherSeasonPlan
  /** The round about to open (1-based). */
  round: number
  /** Teams still in the house. */
  remaining: number
  /** The fantasy week being played. */
  currentWeek: number
}): NextRoundPlan {
  const { plan, round } = input
  const played = plan.rounds.slice(0, round - 1)
  const tail = plan.rounds.slice(round - 1)
  const evictions = Math.max(0, input.remaining - plan.finalists)
  if (evictions === 0) return { rounds: played, cut: 0 }
  const next = tail[0]
  if (tail.length === evictions && next != null && next >= input.currentWeek - 1) return { rounds: plan.rounds, cut: 0 }

  const last = played.at(-1)
  const from = Math.max(input.currentWeek, plan.startWeek, (last ?? 0) + 1)
  const capacity = roundCapacity(from, plan.lastHohWeek)
  // Out of weeks: one last round is always played, so the finalists are never decided by a cut alone.
  if (capacity === 0) return { rounds: [...played, Math.max(plan.lastHohWeek, last ?? 1)], cut: evictions - 1 }
  const held = Math.min(evictions, capacity)
  return {
    rounds: [...played, ...layOutRounds({ evictions: held, from, to: plan.lastHohWeek, startNow: false })],
    cut: evictions - held,
  }
}
