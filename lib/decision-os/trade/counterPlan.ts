/**
 * THE COUNTER PLAN: what a manager could send back instead of the offer in front of them. PURE: no database, no
 * clock, so every rule here can be tested on its own. `loadCounterPlan.ts` supplies the assets and the grader.
 *
 * WHAT THE OWNER ASKED FOR (2026-12-21): "make 3 suggestions for the counter proposal or 1 suggestion for the counter
 * and 2 other teams the manager receiving the proposal can trade with and what assets to offer." `threeIdeas` below is
 * that sentence.
 *
 * 🛑 A SHORTLIST IS NEVER A VERDICT. Each asset's own league value only decides which deals are worth trying. Every
 * deal shown has been graded WHOLE by the one league grader, for both teams, and both must come out at C or better:
 * a counter the other manager would be wrong to accept is not a suggestion.
 *
 * 🛑 PLAYERS, PICKS AND FAAB ONLY. A Survivor idol, a Big Brother power or any other specialty item is never proposed
 * (idols move only with their player, HOH and Veto never move), and there is no asset kind here to propose one with.
 */
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import type { TradeGradeView } from './tradeGrade'

type Letter = Extract<TradeGradeView, { graded: true }>['letter']

export type CounterAsset = {
  /** Unique within the deal, in the league's own ids: `player:<roster id>`, `pick:<pick id>` or `faab`. */
  key: string
  kind: 'player' | 'pick' | 'faab'
  name: string
  position: string | null
  input: TradeAssetInput
  /** League value from the one grader. Chooses what to try; the finished deal is always regraded. */
  value: number
  /** Projected points in this league's scoring. Orders equal-value swaps; absent, they go by value. */
  projectedPoints?: number | null
}

/**
 * - `ask_player`, `ask_pick`, `ask_faab`: they add something.
 * - `keep`: you hold back one of the things you were asked for.
 * - `send_instead`: a different player of yours goes.
 * - `ask_instead`: a different player of theirs comes.
 */
export type CounterMove = 'ask_player' | 'ask_pick' | 'ask_faab' | 'keep' | 'send_instead' | 'ask_instead'

export type CounterDraft = {
  move: CounterMove
  give: CounterAsset[]
  get: CounterAsset[]
  added: CounterAsset | null
  removed: CounterAsset | null
  /** Change in league value, in your favour. */
  delta: number
}

export type PlannedCounter = CounterDraft & {
  letter: Letter
  partnerLetter: Letter
  /** League-value gap from your side, in percent. */
  leagueValuePct: number
  giveValue: number
  getValue: number
  /** Players you would have to drop to fit this counter on a full roster. The letters already count the lost spots. */
  drops: number
}

/** Tried for each kind of change, nearest first. Together they bound the grading work for one offer. */
const TRIES: Record<CounterMove, number> = { ask_player: 3, ask_pick: 2, ask_faab: 1, keep: 2, send_instead: 3, ask_instead: 3 }
/** An added or swapped value this far from what the offer is short by is worth grading. */
const NEAR = { low: 0.5, high: 1.6 }
/** An offer this close to level (share of the larger side) is improved by a like-for-like swap, never by asking for more. */
const LEVEL = 0.08

const RANK: Record<string, number> = { A: 4, B: 3, C: 2, D: 1, F: 0 }
const rank = (letter: string) => RANK[letter.charAt(0)] ?? -1
const total = (assets: readonly CounterAsset[]) => assets.reduce((sum, asset) => sum + asset.value, 0)

/** One FAAB line per side: a counter that adds dollars to an offer already carrying some raises that amount. */
function addFaab(side: CounterAsset[], faab: CounterAsset): CounterAsset[] {
  const held = side.find((asset) => asset.kind === 'faab')
  if (!held || held.input.kind !== 'faab' || faab.input.kind !== 'faab') return [...side, faab]
  const amount = held.input.amount + faab.input.amount
  return side.map((asset) => asset === held
    ? { ...held, name: `$${amount} FAAB`, input: { kind: 'faab', amount }, value: held.value + faab.value } : asset)
}

/** Past even, and in your favour: a counter would only take from the other team. */
export function alreadyAhead(give: readonly CounterAsset[], get: readonly CounterAsset[]): boolean {
  return total(get) - total(give) > LEVEL * Math.max(total(give), total(get))
}

/**
 * Deals worth grading, nearest to closing the gap first within each kind of change.
 *
 * `mine` and `theirs` are the players each team could still move; a player already in the offer is ignored.
 */
export function draftCounters(args: {
  give: CounterAsset[]
  get: CounterAsset[]
  mine: CounterAsset[]
  theirs: CounterAsset[]
  /** Picks the other team owns, from the league's saved draft inventory. */
  theirPicks?: CounterAsset[]
  /** What one dollar of the other team's FAAB is worth here, and how many they have left to send. */
  theirFaab?: { valuePerDollar: number; available: number } | null
}): CounterDraft[] {
  const { give, get } = args
  if (!give.length || !get.length) return []
  const used = new Set([...give, ...get].map((asset) => asset.key))
  const free = (assets: CounterAsset[] | undefined) => (assets ?? []).filter((asset) => !used.has(asset.key) && asset.value > 0)
  const mine = free(args.mine)
  const theirs = free(args.theirs)
  const picks = free(args.theirPicks)

  const short = total(give) - total(get)
  const level = Math.abs(short) <= LEVEL * Math.max(total(give), total(get))
  if (alreadyAhead(give, get)) return []

  const fits = (delta: number) => level
    ? Math.abs(delta) <= LEVEL * Math.max(total(give), total(get))
    : delta >= NEAR.low * short && delta <= NEAR.high * short
  const near = (a: CounterDraft, b: CounterDraft) => Math.abs(a.delta - short) - Math.abs(b.delta - short)
  // Between equal values the better projection is the one that can help a lineup. Sending one of yours instead of
  // another GIVES UP the added player, so its gain runs the other way.
  const pointsGain = (draft: CounterDraft) =>
    (draft.move === 'send_instead' ? -1 : 1) * ((draft.added?.projectedPoints ?? 0) - (draft.removed?.projectedPoints ?? 0))
  const byPoints = (a: CounterDraft, b: CounterDraft) => pointsGain(b) - pointsGain(a)
  const take = (move: CounterMove, drafts: CounterDraft[]) =>
    drafts.filter((draft) => fits(draft.delta)).sort((a, b) => (level ? byPoints(a, b) : near(a, b)) ||
      (a.added?.name ?? a.removed?.name ?? '').localeCompare(b.added?.name ?? b.removed?.name ?? '')).slice(0, TRIES[move])

  const asks: CounterDraft[] = []
  if (!level) {
    const ask = (move: CounterMove, assets: CounterAsset[]) => take(move, assets.map((asset) =>
      ({ move, give, get: [...get, asset], added: asset, removed: null, delta: asset.value })))
    asks.push(...ask('ask_player', theirs), ...ask('ask_pick', picks))
    const faab = args.theirFaab
    if (faab && faab.valuePerDollar > 0) {
      const already = get.reduce((sum, asset) => sum + (asset.input.kind === 'faab' ? asset.input.amount : 0), 0)
      const amount = Math.min(Math.ceil(short / faab.valuePerDollar), Math.floor(faab.available) - already)
      if (amount >= 1) {
        const asset: CounterAsset = { key: 'faab', kind: 'faab', name: `$${amount} FAAB`, position: null,
          input: { kind: 'faab', amount }, value: amount * faab.valuePerDollar }
        asks.push(...take('ask_faab', [{ move: 'ask_faab', give, get: addFaab(get, asset), added: asset, removed: null, delta: asset.value }]))
      }
    }
    if (give.length > 1) asks.push(...take('keep', give.map((asset) =>
      ({ move: 'keep', give: give.filter((other) => other !== asset), get, added: null, removed: asset, delta: asset.value }))))
  }

  const players = (side: CounterAsset[]) => side.filter((asset) => asset.kind === 'player')
  const sendInstead = players(give).flatMap((out) => players(mine).map((instead): CounterDraft => ({
    move: 'send_instead', give: give.map((asset) => asset === out ? instead : asset), get, added: instead, removed: out, delta: out.value - instead.value })))
  const askInstead = players(get).flatMap((out) => players(theirs).map((instead): CounterDraft => ({
    move: 'ask_instead', give, get: get.map((asset) => asset === out ? instead : asset), added: instead, removed: out, delta: instead.value - out.value })))
  return [...asks, ...take('send_instead', sendInstead), ...take('ask_instead', askInstead)]
}

/** Whether the offer as it stands leaves you anything to ask for. At B or better for you, it does not. */
export function offerNeedsCounter(offer: TradeGradeView): boolean {
  return offer.graded && rank(offer.letter) <= RANK.C
}

/**
 * A graded draft becomes a suggestion only when BOTH teams come out at C or better and you come out ahead of the
 * offer: a better letter, or the same letter with at least five more points of value in your favour.
 */
export function acceptableCounter(offer: TradeGradeView, counter: TradeGradeView): counter is Extract<TradeGradeView, { graded: true }> {
  if (!offer.graded || !counter.graded) return false
  if (rank(counter.letter) < RANK.C || rank(counter.partnerLetter) < RANK.C) return false
  if (rank(counter.letter) > rank(offer.letter)) return true
  return rank(counter.letter) === rank(offer.letter) && counter.letterBasis === offer.letterBasis &&
    counter.percentDiff >= offer.percentDiff + 5
}

export function plannedCounter(draft: CounterDraft, grade: Extract<TradeGradeView, { graded: true }>): PlannedCounter {
  return { ...draft, letter: grade.letter, partnerLetter: grade.partnerLetter,
    leagueValuePct: (grade.market ?? grade).percentDiff, giveValue: grade.giveValue, getValue: grade.getValue, drops: 0 }
}

/**
 * Up to three, different from each other: the best of each kind of change first, then the next best. "Best" is the
 * deal that treats the worse-off team best, then your own letter, then the smaller league-value gap.
 */
export function pickCounters(counters: PlannedCounter[], limit = 3): PlannedCounter[] {
  const ordered = [...counters].sort((a, b) =>
    Math.min(rank(b.letter), rank(b.partnerLetter)) - Math.min(rank(a.letter), rank(a.partnerLetter)) ||
    rank(b.letter) - rank(a.letter) || Math.abs(a.leagueValuePct) - Math.abs(b.leagueValuePct) ||
    (a.added?.name ?? a.removed?.name ?? '').localeCompare(b.added?.name ?? b.removed?.name ?? ''))
  const kinds = new Set<CounterMove>()
  const firsts = ordered.filter((counter) => !kinds.has(counter.move) && kinds.add(counter.move))
  return [...firsts, ...ordered.filter((counter) => !firsts.includes(counter))].slice(0, limit)
}

/**
 * Three ideas in all: three counters when there are three, otherwise the counters there are plus the best trades
 * with OTHER teams, at most two of those.
 */
export function threeIdeas<Counter, Other>(counters: readonly Counter[], others: readonly Other[]): { counters: Counter[]; others: Other[] } {
  const kept = counters.slice(0, 3)
  return { counters: kept, others: others.slice(0, Math.min(2, 3 - kept.length)) }
}

export type CounterLanguage = 'en' | 'es'

/** Why there are fewer than three counters. `reason` is the grader's own sentence for an offer with no grade. */
export type CounterNote = { kind: 'works' | 'ahead' | 'nothing' | 'none' | 'rules' | 'fewer' } | { kind: 'ungraded'; reason: string }

export function counterNoteText(note: CounterNote, lang: CounterLanguage = 'en'): string {
  const es = lang === 'es'
  switch (note.kind) {
    case 'works':
      return es ? 'Esta oferta ya te conviene, así que no hay nada que pedir.' : 'This offer already works for you, so there is nothing to ask for.'
    case 'ahead':
      return es ? 'Ya recibes más de lo que das en precio de liga, así que pedir más solo perjudicaría al otro equipo.' : 'You already get more than you give on league price, so asking for more would only cost the other team.'
    case 'nothing':
      return es ? 'No encontramos nada que los equipos puedan agregar o cambiar para mejorar este intercambio.' : 'We found nothing either team could add or swap to improve this deal.'
    case 'none':
      return es ? 'Ninguna contraoferta que revisamos deja a los dos equipos en C o mejor.' : 'No counter we checked leaves both teams at a C or better.'
    case 'rules':
      return es ? 'Encontramos contraofertas que dejan a los dos equipos en C o mejor, pero ninguna pasó la revisión de reglas, plantilla y tope salarial de esta liga.' : 'We found counters that leave both teams at a C or better, but none passed this league’s rule, roster and salary cap checks.'
    case 'fewer':
      return es ? 'Son las únicas contraofertas que revisamos que dejan a los dos equipos en C o mejor y pasan las reglas que podemos revisar.' : 'These are the only counters we checked that leave both teams at a C or better and pass the rule checks we can run.'
    case 'ungraded':
      return `${es ? 'Las contraofertas necesitan una oferta con calificación.' : 'Counters need a graded offer.'} ${note.reason}`
  }
}

/** Said above the ideas in a cap league whose contracts are not saved here. */
export function counterCapText(lang: CounterLanguage = 'en'): string {
  return lang === 'es'
    ? 'Los contratos de esta liga no están guardados aquí, así que no revisamos el tope salarial. Revísalo antes de enviar.'
    : 'This league’s player contracts are not saved here, so the salary cap was not checked. Check it before you send.'
}

/** Said beside a counter that needs roster room. Null when it fits as it is. */
export function counterDropText(drops: number | undefined, lang: CounterLanguage = 'en'): string | null {
  if (!drops) return null
  return lang === 'es'
    ? `Tu plantilla está llena, así que tendrías que soltar a ${drops} jugador${drops === 1 ? '' : 'es'}.`
    : `Your roster is full, so you would drop ${drops} player${drops === 1 ? '' : 's'}.`
}

/** The part of a counter its sentence is made from: the saved advice carries names, never the priced assets. */
export type CounterWords = { move: CounterMove; added: string | null; removed: string | null }

/** What to say to the other manager, in one sentence. Player and team names are never translated. */
export function counterSentence(counter: CounterWords, partner: string, lang: CounterLanguage = 'en'): string {
  // "…instead of Omar Cooper Jr." already ends with its full stop.
  return counterWords(counter, partner, lang).replace(/\.\.$/, '.')
}

function counterWords({ move, added, removed }: CounterWords, partner: string, lang: CounterLanguage): string {
  const es = lang === 'es'
  switch (move) {
    case 'ask_pick':
      // Stored as "2027 round 2 pick", with "(from Team)" when the pick started with somebody else.
      return es
        ? `Pide a ${partner} que agregue su ${String(added).replace(/^(\d{4}) round (\d+) pick/, 'selección de ronda $2 de $1').replace('(from ', '(de ')}.`
        : `Ask ${partner} to add their ${added}.`
    case 'ask_player':
    case 'ask_faab':
      return es ? `Pide a ${partner} que agregue ${added}.` : `Ask ${partner} to add ${added}.`
    case 'keep':
      return es ? `Quédate con ${removed} y deja lo demás igual.` : `Keep ${removed} and leave the rest as it is.`
    case 'send_instead':
      return es ? `Envía a ${added} en lugar de ${removed}.` : `Send ${added} instead of ${removed}.`
    case 'ask_instead':
      return es ? `Pide a ${added} en lugar de ${removed}.` : `Ask for ${added} instead of ${removed}.`
  }
}
