/**
 * King of the Hill: what the crown does to a trade the King makes.
 *
 * A King who loses the crown loses his top scorers of that week to waivers, one per position. So a player
 * who usually leads his team in scoring is worth a little less to the King than to anyone else: the King
 * may not have him next week. That is the whole effect, and it is only ever on the KING'S OWN letter. What
 * the player is worth to the other team, and the deal's league value, do not change.
 *
 *   factor = 1 − lose × share × lostShare
 *     lose       the chance the crown is lost the next time it is decided
 *     share      how much of the player the release would really take (below)
 *     lostShare  how much of the season would still be left to miss him for
 *
 * 🛑 IT LOOKS ONE DECISION AHEAD, NOT A WHOLE SEASON. The next decision is the only one the King cannot
 * trade his way out of, so the number stays small and can be explained in a sentence.
 *
 * `share` IS THE DIFFERENCE HE MAKES, the way roster need is read (lib/decision-os/trade/boardTeamNeed.ts).
 * Every finished week is replayed with the King's roster as it would be after the trade, through the same
 * rule that releases players (`selectCrownDrops`), with the player and without him. Without him the next
 * man up would have gone instead, so only the gap between the two counts. A player who never makes the
 * list is worth exactly what he was.
 *
 * Early in a season there is little to go on, so both readings start from "nothing known" and earn their
 * weight a week at a time. A week counts for a player only when he has points on record in it and most of
 * the King's roster does too: a hole in the record is not evidence that he, or anyone, was safe.
 *
 * PURE. The league's results come from `./tradeRiskLoader.ts`.
 */
import { selectCrownDrops, type KothDropCandidate } from './crown'
import type { KothCrownMode } from './rules'

export type KingWeekPoints = ReadonlyMap<string, { points: number; isStarter: boolean }>

export type KingTradeRisk = {
  /** The King's team this season (`RedraftRoster.id`). */
  kingRosterId: string
  /** 0 to 1. */
  lose: number
  /** 0 to 1. */
  lostShare: number
  /** Players a dethroned King loses. */
  dropCount: number
  sport: string | null
  /** Points by player for each finished week, everyone in the league, bench included. */
  weeks: readonly KingWeekPoints[]
  /** Position by player, as the roster stores it. */
  positions: ReadonlyMap<string, string>
  /** The King's players now. */
  held: readonly string[]
}

/** The players in a deal by league player id, from the King's side. Null: a pick, FAAB, or a player we cannot match. */
export type KingDealIds = { give: ReadonlyArray<string | null>; get: ReadonlyArray<string | null> }

export type CrownAdjustment = { factor: number; reason: string }
export type CrownEffect = {
  give: ReadonlyArray<CrownAdjustment | null>
  get: ReadonlyArray<CrownAdjustment | null>
  /** Said whenever a letter moved because of the crown. */
  text: string
}

/** A player is never worth less than half to the King, however certain the release looks. */
export const CROWN_FACTOR_MIN = 0.5
/** Smaller moves than this are noise: no number changes and nothing is said. */
const CROWN_MOVE_MIN = 0.005

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** One finished week: every team's points WITHOUT any crown bonus. */
export type KingScoreWeek = ReadonlyMap<string, number>

/**
 * The chance the King loses the crown the next time it is decided, from what the league has really scored.
 *
 * Each of the King's weeks (plus the bonus he plays with now) is put up against every week the others had:
 * one opponent at a time when the crown is decided head to head, the whole league when the King must
 * outscore everyone. A tie keeps the crown. One week's weight goes to even odds, so a single big or bad
 * week cannot decide it.
 */
export function crownLossChance(args: {
  king: string
  mode: KothCrownMode
  bonus: number
  weeks: readonly KingScoreWeek[]
}): number | null {
  const { king, mode, bonus } = args
  const played = args.weeks.filter((w) => w.size > 1)
  const own = played.flatMap((w) => (w.has(king) ? [w.get(king)! + bonus] : []))
  const fields = played.map((w) => [...w].filter(([id]) => id !== king).map(([, points]) => points)).filter((f) => f.length > 0)
  if (!own.length || !fields.length) return null
  const teams = Math.max(...played.map((w) => w.size))
  const start = mode === 'top_score' ? 1 - 1 / teams : 0.5
  let lost = 0
  let tries = 0
  for (const score of own) {
    for (const field of fields) {
      if (mode === 'top_score') {
        tries += 1
        if (Math.max(...field) > score) lost += 1
      } else {
        tries += field.length
        lost += field.filter((points) => points > score).length
      }
    }
  }
  return ((lost / tries) * own.length + start) / (own.length + 1)
}

/** How much of the season is left after the next decision: 1 early on, 0 in the last week. */
export function seasonLeftAfterNext(lastDecidedWeek: number, totalWeeks: number): number {
  const left = totalWeeks - lastDecidedWeek
  return left > 0 ? (left - 1) / left : 0
}

/** The sentence beside the King's letter, for the King or for everyone else. */
export function crownSentence(risk: Pick<KingTradeRisk, 'lose' | 'dropCount'>, who: 'you' | 'they'): string {
  const [They, their, them] = who === 'you' ? ['You', 'your', 'you'] : ['They', 'their', 'them']
  const chance = Math.min(95, Math.max(5, Math.round(risk.lose * 20) * 5))
  const scorers = risk.dropCount === 1 ? 'top scorer' : `top ${risk.dropCount} scorers`
  return `${They} wear the crown, and the chance of losing it each week is about ${chance}%. Losing it sends ${their} ${scorers} to waivers, so big scorers are worth a little less to ${them}.`
}

/** What the crown does to each player in a deal the King makes, or null when it changes nothing. */
export function crownEffect(risk: KingTradeRisk, deal: KingDealIds, who: 'you' | 'they'): CrownEffect | null {
  const scale = clamp01(risk.lose) * clamp01(risk.lostShare)
  if (!(scale > 0) || !(risk.dropCount > 0) || risk.weeks.length === 0) return null

  /** What a player is good for in an ordinary week: his average over the weeks he has a score. */
  const usual = new Map<string, number>()
  const usualPoints = (id: string): number => {
    const known = usual.get(id)
    if (known != null) return known
    const scores = risk.weeks.flatMap((w) => (w.has(id) ? [w.get(id)!.points] : []))
    const average = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0
    usual.set(id, average)
    return average
  }
  const released = (roster: ReadonlySet<string>, week: KingWeekPoints): string[] => {
    const players: KothDropCandidate[] = []
    for (const id of roster) {
      const line = week.get(id)
      const position = risk.positions.get(id)
      if (line && position) players.push({ playerId: id, playerName: id, position, points: line.points, isStarter: line.isStarter })
    }
    return selectCrownDrops(players, risk.dropCount, risk.sport).map((p) => p.playerId)
  }
  const total = (ids: readonly string[]) => ids.reduce((sum, id) => sum + usualPoints(id), 0)

  const after = new Set(risk.held)
  for (const id of deal.give) if (id) after.delete(id)
  for (const id of deal.get) if (id) after.add(id)

  const reason = `this player could go to waivers if ${who === 'you' ? 'you lose' : 'they lose'} the crown`
  const adjust = (id: string | null): CrownAdjustment | null => {
    if (!id) return null
    const worth = usualPoints(id)
    if (!(worth > 0)) return null
    const withHim = new Set(after).add(id)
    const without = new Set(after)
    without.delete(id)
    let share = 0
    let known = 0
    for (const week of risk.weeks) {
      if (!week.has(id) || [...without].filter((other) => week.has(other)).length < without.size / 2) continue
      known += 1
      const gone = released(withHim, week)
      if (gone.includes(id)) share += clamp01((total(gone) - total(released(without, week))) / worth)
    }
    const factor = Math.max(CROWN_FACTOR_MIN, 1 - scale * (share / (known + 1)))
    return 1 - factor >= CROWN_MOVE_MIN ? { factor, reason } : null
  }
  const give = deal.give.map(adjust)
  const get = deal.get.map(adjust)
  if (![...give, ...get].some(Boolean)) return null
  return { give, get, text: crownSentence(risk, who) }
}
