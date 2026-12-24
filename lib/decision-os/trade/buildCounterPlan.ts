/**
 * Runs the counter plan (`counterPlan.ts`) for one received offer: prices what could move, grades every deal worth
 * trying for BOTH teams with the one league grader, and asks the caller whether the league's rules allow it.
 *
 * The caller owns the league facts (who is on each roster, the rule and cap checks) because `loadTradeAdvice` has
 * already read them for the same request. Everything else is here, so any screen that hands over the same offer gets
 * the same counters. Never throws: a counter that cannot be graded or checked is dropped, never guessed.
 */
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import {
  acceptableCounter, alreadyAhead, draftCounters, offerNeedsCounter, pickCounters, plannedCounter,
  type CounterAsset, type CounterNote, type PlannedCounter,
} from './counterPlan'
import type { TradeGradeView } from './tradeGrade'

export type UnpricedCounterAsset = Omit<CounterAsset, 'value'>
/** `forBoth`: each team's own letter, on its own roster and standing. Without it, league value only (cheaper). */
export type CounterGrade = (give: TradeAssetInput[], get: TradeAssetInput[], forBoth: boolean) => Promise<TradeGradeView>

export type CounterPlanResult = {
  counters: PlannedCounter[]
  /** Why there are fewer than three (`counterNoteText` words it). Null when there are three. */
  note: CounterNote | null
}

/** Assets priced in one grading call. A call is withheld whole when one asset has no price, so it stays small. */
const PRICE_BATCH = 6
/** Players looked at on each roster, best projection first; the rest are priced below anything worth moving. */
const MAX_PLAYERS = 24
/** Three drafts of up to six rounds. */
const MAX_PICKS = 18

async function priced(grade: CounterGrade, give: TradeAssetInput[], assets: UnpricedCounterAsset[]): Promise<CounterAsset[]> {
  const read = async (batch: UnpricedCounterAsset[]): Promise<CounterAsset[]> => {
    const view = await grade(give, batch.map((asset) => asset.input), false).catch(() => null)
    const lines = view?.graded ? view.lines.filter((line) => line.side === 'get') : []
    if (lines.length !== batch.length) {
      // One asset without a price withholds the whole batch: read them one at a time rather than lose the rest.
      return batch.length > 1 ? (await Promise.all(batch.map((asset) => read([asset])))).flat() : []
    }
    return batch.flatMap((asset, index) => {
      const value = lines[index]!.leagueValue
      return value != null && Number.isFinite(value) && value > 0 ? [{ ...asset, value }] : []
    })
  }
  const batches: UnpricedCounterAsset[][] = []
  for (let i = 0; i < assets.length; i += PRICE_BATCH) batches.push(assets.slice(i, i + PRICE_BATCH))
  return (await Promise.all(batches.map(read))).flat()
}

const byProjection = (a: UnpricedCounterAsset, b: UnpricedCounterAsset) =>
  (b.projectedPoints ?? -1) - (a.projectedPoints ?? -1) || a.name.localeCompare(b.name)

export async function buildCounterPlan(input: {
  /** The offer as received, from the reader's side. Order is kept: the grader prices line by line. */
  give: UnpricedCounterAsset[]
  get: UnpricedCounterAsset[]
  /** Players each team could still move. Leave out anyone injured, untradable or already in the offer. */
  mine: UnpricedCounterAsset[]
  theirs: UnpricedCounterAsset[]
  theirPicks: UnpricedCounterAsset[]
  /** Dollars the other team can still send, or null when this league has no FAAB to trade. */
  theirFaab: number | null
  grade: CounterGrade
  /** The offer's own grade for both teams, when the caller already has it. */
  offer?: TradeGradeView | null
  /** Extra value wanted (`draftCounters`). */
  margin?: number
  /** League rules, roster room and the salary cap for the whole changed deal: false, or the players you would drop. */
  allowed: (give: CounterAsset[], get: CounterAsset[]) => Promise<{ drops: number } | false>
}): Promise<CounterPlanResult> {
  const inputs = (assets: UnpricedCounterAsset[]) => assets.map((asset) => asset.input)
  const giveInputs = inputs(input.give)
  const offer = input.offer ?? await input.grade(giveInputs, inputs(input.get), true).catch(() => null)
  if (!offer?.graded) return { counters: [], note: { kind: 'ungraded', reason: offer?.reason ?? 'This offer could not be priced just now.' } }
  if (!offerNeedsCounter(offer)) return { counters: [], note: { kind: 'works' } }

  const side = (which: 'give' | 'get', assets: UnpricedCounterAsset[]): CounterAsset[] | null => {
    const lines = offer.lines.filter((line) => line.side === which)
    return lines.length === assets.length ? assets.map((asset, index) => ({ ...asset, value: lines[index]!.leagueValue ?? 0 })) : null
  }
  const give = side('give', input.give)
  const get = side('get', input.get)
  if (!give || !get) return { counters: [], note: { kind: 'nothing' } }
  if (alreadyAhead(give, get, input.margin)) return { counters: [], note: { kind: 'ahead' } }

  const faabAvailable = input.theirFaab != null ? Math.floor(input.theirFaab) : 0
  const faabInput: UnpricedCounterAsset = { key: 'faab', kind: 'faab', name: 'FAAB', position: null, input: { kind: 'faab', amount: faabAvailable } }
  const [mine, theirs, theirPicks, faab] = await Promise.all([
    priced(input.grade, giveInputs, [...input.mine].sort(byProjection).slice(0, MAX_PLAYERS)),
    priced(input.grade, giveInputs, [...input.theirs].sort(byProjection).slice(0, MAX_PLAYERS)),
    priced(input.grade, giveInputs, input.theirPicks.slice(0, MAX_PICKS)),
    faabAvailable >= 1 ? priced(input.grade, giveInputs, [faabInput]) : [],
  ])

  const drafts = draftCounters({ give, get, mine, theirs, theirPicks, margin: input.margin,
    theirFaab: faab[0] ? { valuePerDollar: faab[0].value / faabAvailable, available: faabAvailable } : null })
  if (!drafts.length) return { counters: [], note: { kind: 'nothing' } }
  const graded = await Promise.all(drafts.map(async (draft) => {
    const view = await input.grade(inputs(draft.give), inputs(draft.get), true).catch(() => null)
    if (!view || !acceptableCounter(offer, view)) return null
    // The whole deal can grade below the sum of its parts, so a wanted margin is checked on the deal too.
    return input.margin && view.getValue < view.giveValue * (1 + input.margin) ? null : plannedCounter(draft, view)
  }))
  // The rule checks read the database, so they run on the ones that already grade, best first.
  const ranked = pickCounters(graded.filter((counter): counter is PlannedCounter => counter != null), graded.length)
  const legal = await Promise.all(ranked.map((counter) => input.allowed(counter.give, counter.get).catch(() => false as const)))
  const counters = pickCounters(ranked.flatMap((counter, index) => {
    const fit = legal[index]
    return fit ? [{ ...counter, drops: fit.drops }] : []
  }))
  if (!counters.length) return { counters, note: { kind: ranked.length ? 'rules' : 'none' } }
  return { counters, note: counters.length < 3 ? { kind: 'fewer' } : null }
}
