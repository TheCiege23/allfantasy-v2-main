/**
 * What a deal is worth to ONE of the teams in it: league value, moved by that team's need, by whether it is
 * playing for this season (`./teamWindow.ts`) and, for a King of the Hill, by the players the crown could cost
 * (`lib/king-of-the-hill/tradeRisk.ts`). Owner's decision, 2026-12-22: each team is graded on its own team, so
 * both can win a trade.
 *
 * League value stays whole beside it (`TradeGradeView.market`): it is what trade history, fairness and veto checks read.
 *
 * PURE. The rosters and standings come from `./loadDealTeams.ts`.
 */
import { crownSentence, type CrownEffect, type KingTradeRisk } from '@/lib/king-of-the-hill/tradeRisk'
import type { LeagueValueAdjustment } from '@/lib/trade-value/leagueTradeValue'
import { signedGapPct, withYourTeamLetter, type TradeGradeLine, type TradeGradeMove, type TradeGradeView, type TradeRosterFit } from './tradeGrade'
import { windowSentence, type TeamWindow } from './teamWindow'

export type DealTeam = {
  rosterId: string
  playerData: unknown
  /** Every player on the roster, in the league's own ids. */
  ids: readonly string[]
  /** The ones who can start: not on injured reserve or a taxi squad. */
  activeIds: readonly string[]
  /** Null: the standings and the manager say nothing either way. */
  window: TeamWindow | null
  /** King of the Hill: this team is the King and has players to lose. Absent for every other team. */
  crown?: KingTradeRisk | null
}

export type DealTeams = {
  /** The `give` side. Null when the viewer's roster could not be told. */
  you: DealTeam | null
  others: readonly DealTeam[]
  /** The other side, when the caller named it. Otherwise it is read off who holds the players (`partnerHolding`). */
  partner: DealTeam | null
}

/**
 * The other team in a deal: the one roster holding the players being received. Two rosters holding some of them is
 * not a two-team deal we can read, and nobody holding any (picks only, a free agent) names no team, so both are null.
 */
export function partnerHolding(teams: DealTeams, held: (team: DealTeam) => number): DealTeam | null {
  const holders = teams.others.filter((team) => held(team) > 0)
  return holders.length === 1 ? holders[0]! : null
}

/** One adjustment per asset, in the deal's own order. `give` is what this team sends. */
export type TeamNeed = {
  give: ReadonlyArray<LeagueValueAdjustment | null>
  get: ReadonlyArray<LeagueValueAdjustment | null>
}

type Graded = Extract<TradeGradeView, { graded: true }>

/** What this season's weight does to one asset. */
export function windowFactor(nowShare: number | null | undefined, window: Pick<TeamWindow, 'nowWeight'> | null | undefined): number {
  if (!window || nowShare == null || !Number.isFinite(nowShare)) return 1
  return 1 + Math.min(1, Math.max(0, nowShare)) * (window.nowWeight - 1)
}

const round1 = (n: number) => Math.round(n * 10) / 10

/**
 * The deal for the team that sends the `side` lines, or null when nothing about this team moves it.
 *
 * `fitted` carries values that already include need, and the moves that explain them (the NFL chart prices need inside
 * its own clamp); otherwise `need` is applied to each line's league value here.
 */
export function teamFit(args: {
  view: Graded
  side: 'give' | 'get'
  need: TeamNeed | null
  fitted?: { give: readonly number[]; get: readonly number[]; moves: TradeGradeMove[] } | null
  window: TeamWindow | null
  /** What the crown does to each asset, when this team is the King (`crownEffect`). `give` is what this team sends. */
  crown?: CrownEffect | null
  who: 'you' | 'they'
}): TradeRosterFit | null {
  const { view, side, window, who, fitted } = args
  const crown = args.crown ?? null
  const sends = view.lines.filter((l) => l.side === side)
  const receives = view.lines.filter((l) => l.side !== side)
  if (!sends.length || !receives.length || view.lines.some((l) => l.leagueValue == null)) return null
  const need = args.need && [...args.need.give, ...args.need.get].some(Boolean) ? args.need : null
  // The window needs every asset's split: weighting one side's and not the other's would tilt the deal on a gap in our
  // data. A deal where every asset splits the same way moves both sides alike, so there is nothing to say.
  const shares = view.lines.map((l) => l.nowShare)
  const lean = window && shares.every((s) => s != null) && new Set(shares).size > 1 ? window : null
  if (!need && !fitted && !lean && !crown) return null

  const moves: TradeGradeMove[] = fitted ? [...fitted.moves] : []
  const total = (lines: readonly TradeGradeLine[], to: 'give' | 'get') => lines.reduce((sum, l, i) => {
    const adjustment = fitted ? null : need?.[to][i] ?? null
    const factor = adjustment && Number.isFinite(adjustment.factor) && adjustment.factor > 0 ? adjustment.factor : 1
    const risk = crown?.[to][i] ?? null
    const value = (fitted?.[to][i] ?? l.leagueValue! * factor) * windowFactor(l.nowShare, lean) * (risk?.factor ?? 1)
    if (adjustment && factor !== 1) {
      moves.push({ side: to, name: l.name, base: l.leagueValue!, leagueValue: round1(value), reasons: [adjustment.reason] })
    }
    if (risk) {
      // One entry per asset: a player his need already moved gets the crown as a second reason.
      const at = moves.findIndex((m) => m.side === to && m.name === l.name)
      const move = at < 0 ? { side: to, name: l.name, base: l.leagueValue!, reasons: [] as string[] } : moves[at]!
      const moved = { ...move, leagueValue: round1(value), reasons: [...move.reasons, risk.reason] }
      if (at < 0) moves.push(moved)
      else moves[at] = moved
    }
    return sum + value
  }, view.rosterSpot && (view.rosterSpot.side === side) === (to === 'give') ? view.rosterSpot.value : 0)

  const giveValue = total(sends, 'give')
  const getValue = total(receives, 'get')
  return {
    giveValue: round1(giveValue),
    getValue: round1(getValue),
    percentDiff: signedGapPct(giveValue, getValue, view.gapScale ?? 0),
    moves,
    ...(lean ? { window: { status: lean.status, text: windowSentence(lean, who) } } : {}),
    ...(crown ? { crown: { text: crown.text } } : {}),
  }
}

/**
 * A team's own grade as the REST OF THE LEAGUE reads it: the letter stays, its standing is said in the third person,
 * and what each asset does for its roster stays with it.
 */
export function asOtherTeam(view: TradeGradeView, team: Pick<DealTeam, 'window' | 'crown'>): TradeGradeView {
  if (!view.graded) return view
  const { standingNotes: _yours, rosterFit, ...rest } = view
  const note = [
    rosterFit?.window && team.window ? windowSentence(team.window, 'they') : null,
    rosterFit?.crown && team.crown ? crownSentence(team.crown, 'they') : null,
  ].filter(Boolean).join(' ')
  return { ...rest, rosterFit: null, ...(note ? { standingNotes: { you: note } } : {}) }
}

/** The letters for both teams. A team nothing is known about keeps the league-value letter. */
export function withTeamLetters(view: TradeGradeView, you: TradeRosterFit | null, them: TradeRosterFit | null): TradeGradeView {
  if (!view.graded || (!you && !them)) return view
  return withYourTeamLetter({
    ...view,
    rosterFit: you ?? { giveValue: view.giveValue, getValue: view.getValue, percentDiff: view.percentDiff, moves: [] },
    ...(them ? { partnerFit: them } : {}),
  })
}
