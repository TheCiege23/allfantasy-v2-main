/**
 * THE grade for a trade between 3, 4 or 5 teams (owner, 2026-12-02: "build the grading system for 3 or more
 * team trades. i would say up to 5 teams").
 *
 * Before this a proposal with more than two teams was withheld ("the evaluator does not yet support 3-team
 * trades") and the composer preview graded two-team deals only.
 *
 * 🛑 NOT A NEW SCALE. Each team is graded by the league's ONE grader (`gradeDeal`), on what it sends against
 * what it gets: the same values, the same gap and the same letter bands as a two-team deal. A team that gets
 * 25% more than it gives reads A here exactly as it would there. What a two-team deal has that this does not
 * is a mirror: with three sides nobody's letter is the opposite of anybody else's, so every team is graded
 * on its own, and one sentence says whether the deal is even across all of them.
 *
 * Refusals, in plain words: more than five teams; a team that only gives or only gets (there is no gap to
 * measure); any asset the league's grader cannot price (that team has no letter, with the grader's reason).
 */
import { projectedLetterFor, signedGapPct, type GradeLetter } from '@/lib/trade-intel/gradeScale'
import type { gradeDeal as GradeDeal, LeagueTradeGrader } from './leagueTradeGrader'
import { marketView, type TradeGradeView } from './tradeGrade'
import type { GradeInputs } from './tradeGradeInputs'

export const MIN_TRADE_TEAMS = 2
export const MAX_TRADE_TEAMS = 5

export const TOO_MANY_TEAMS_REASON = `A trade can include up to ${MAX_TRADE_TEAMS} teams. Remove a team to see the grade.`
/** The same cap, where an offer is SENT (both trade engines refuse a sixth team with this). */
export const TOO_MANY_TEAMS_TO_SEND = `A trade can include up to ${MAX_TRADE_TEAMS} teams. Remove a team to send it.`

/** One team's side of the deal: everything it sends (to anyone) and everything it gets (from anyone). */
export type MultiTeamSide = { rosterId: string; give: GradeInputs; get: GradeInputs }

export type MultiTeamFairness =
  /** Some team has no letter, so nothing is said about the whole deal. */
  | { kind: 'incomplete'; label: null; spreadPct: null; aheadRosterIds: string[]; behindRosterIds: string[] }
  /** Every team is inside the even band. */
  | { kind: 'fair'; label: string; spreadPct: number; aheadRosterIds: string[]; behindRosterIds: string[] }
  /** At least one team comes out ahead or behind. */
  | { kind: 'uneven' | 'lopsided'; label: string; spreadPct: number; aheadRosterIds: string[]; behindRosterIds: string[] }

export type MultiTeamTradeGrade = {
  teams: Array<{ rosterId: string; grade: TradeGradeView }>
  fairness: MultiTeamFairness
}

/** The league-value letter and gap of one team's grade, or null when it has no letter. */
function leagueValueOf(view: TradeGradeView): { letter: GradeLetter; percentDiff: number } | null {
  const market = marketView(view)
  return market.graded ? { letter: market.letter, percentDiff: market.percentDiff } : null
}

/**
 * Whether the deal is even across every team. PURE. Read off the LEAGUE-VALUE letters (a viewer's your-team
 * letter is about their roster, not the deal): all C is fair; an A or an F anywhere is lopsided; anything
 * else is uneven. `spreadPct` is the distance between the team that does best and the one that does worst.
 */
export function multiTeamFairness(teams: ReadonlyArray<{ rosterId: string; grade: TradeGradeView }>): MultiTeamFairness {
  const read = teams.map((t) => ({ rosterId: t.rosterId, value: leagueValueOf(t.grade) }))
  if (read.length < MIN_TRADE_TEAMS || read.some((t) => !t.value)) {
    return { kind: 'incomplete', label: null, spreadPct: null, aheadRosterIds: [], behindRosterIds: [] }
  }
  const graded = read as Array<{ rosterId: string; value: { letter: GradeLetter; percentDiff: number } }>
  const gaps = graded.map((t) => t.value.percentDiff)
  const best = Math.max(...gaps)
  const worst = Math.min(...gaps)
  const spreadPct = Math.round((best - worst) * 10) / 10
  const aheadRosterIds = graded.filter((t) => t.value.letter === 'A' || t.value.letter === 'B').map((t) => t.rosterId)
  const behindRosterIds = graded.filter((t) => t.value.letter === 'D' || t.value.letter === 'F').map((t) => t.rosterId)
  if (graded.every((t) => t.value.letter === 'C')) {
    return { kind: 'fair', label: `Even for all ${graded.length} teams`, spreadPct, aheadRosterIds, behindRosterIds }
  }
  const lopsided = graded.some((t) => t.value.letter === 'A' || t.value.letter === 'F')
  const count = (n: number) => `${n} team${n === 1 ? '' : 's'}`
  const label = aheadRosterIds.length && behindRosterIds.length
    ? `Favors ${count(aheadRosterIds.length)}, costs ${count(behindRosterIds.length)}`
    : aheadRosterIds.length
      ? `Favors ${count(aheadRosterIds.length)}`
      : `Costs ${count(behindRosterIds.length)}`
  return { kind: lopsided ? 'lopsided' : 'uneven', label, spreadPct, aheadRosterIds, behindRosterIds }
}

/**
 * Grade every team in the deal. `grade` is the league's one grader for one side (`gradeDeal`); a side whose
 * grade throws has no letter, and the other teams keep theirs.
 */
export async function gradeMultiTeamDeal(args: {
  sides: ReadonlyArray<MultiTeamSide>
  grade: (side: MultiTeamSide) => Promise<TradeGradeView>
}): Promise<MultiTeamTradeGrade> {
  if (args.sides.length > MAX_TRADE_TEAMS) {
    const refused: TradeGradeView = { graded: false, reason: TOO_MANY_TEAMS_REASON, basis: null }
    const teams = args.sides.map((s) => ({ rosterId: s.rosterId, grade: refused }))
    return { teams, fairness: multiTeamFairness(teams) }
  }
  const count = (g: GradeInputs) => g.assets.length + g.unpriceable.length
  const teams = await Promise.all(
    args.sides.map(async (side) => {
      const lonely: TradeGradeView | null =
        count(side.get) === 0
          ? { graded: false, reason: 'This team gets nothing back in this deal, so there is no gap to grade.', basis: null }
          : count(side.give) === 0
            ? { graded: false, reason: 'This team sends nothing in this deal, so there is no gap to grade.', basis: null }
            : null
      const grade = lonely ?? (await args.grade(side).catch((): TradeGradeView => ({ graded: false, reason: 'This team’s side could not be graded just now.', basis: null })))
      return { rosterId: side.rosterId, grade }
    }),
  )
  return { teams, fairness: multiTeamFairness(teams) }
}

/**
 * How every surface grades one team of an OPEN deal: the viewer's side on the viewer's roster, and each other team on
 * its own (owner, 2026-12-22: every team gets its own letter). `gradeDeal` is passed in, so this module stays pure.
 */
export function gradeTeamWith(gradeDeal: typeof GradeDeal, grader: LeagueTradeGrader | null, viewerRosterId: string | null) {
  return (side: MultiTeamSide): Promise<TradeGradeView> => {
    const mine = viewerRosterId != null && side.rosterId === viewerRosterId
    return gradeDeal(grader, { give: side.give, get: side.get, viewerSide: mine, ...(mine ? {} : { ownTeam: side.rosterId }) })
  }
}

/**
 * A two-number check any caller can run without a grader: the letter for value sent against value received,
 * on the one scale. For surfaces that already hold priced totals.
 */
export function letterForTotals(gives: number, gets: number): GradeLetter | null {
  if (!(gives > 0) || !(gets > 0)) return null
  return projectedLetterFor({ percentDiff: signedGapPct(gives, gets), hasSignal: true })
}

/** Split a deal's moves into one side per team. An asset moving between two teams outside `rosterIds` is ignored. */
export function multiTeamSides<T extends { fromRosterId: string; toRosterId: string }>(
  rosterIds: readonly string[],
  moves: readonly T[],
  toInputs: (assets: T[]) => GradeInputs,
): MultiTeamSide[] {
  const inDeal = new Set(rosterIds)
  const valid = moves.filter((m) => m.fromRosterId !== m.toRosterId && inDeal.has(m.fromRosterId) && inDeal.has(m.toRosterId))
  return rosterIds.map((rosterId) => ({
    rosterId,
    give: toInputs(valid.filter((m) => m.fromRosterId === rosterId)),
    get: toInputs(valid.filter((m) => m.toRosterId === rosterId)),
  }))
}
