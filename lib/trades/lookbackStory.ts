/**
 * The look-back story for one manager's side of a finished trade: what each team's players and picks have scored
 * since, said in plain sentences. PURE: no database, no clock, no provider, so the words can be tested on their own.
 *
 * FACTS ONLY (owner, 2026-12-21: "based on fact, not speculation"). Every number is league-scored points the
 * results ledger credited while a player stayed on the roster that traded for him
 * (`lib/trade-intel/sleeperTradeGradeService.ts`). A later cut or re-trade stops his count that week.
 *
 * NO LETTER IS PRINTED. The ledger's own letters put C across -40 to +40 points a season, so a trade that has
 * produced nothing reads as a C, and the letter given on trade day stays what it was (owner, 2026-11-20: results
 * never move a letter). The story says who is ahead and by how many points, which is the fact under any letter.
 *
 * NOTHING IS SAID WHEN NOTHING HAS HAPPENED. A trade where neither team's side has scored and no pick has been
 * used has no story yet, and `lookbackFacts` returns null for it.
 */

import { TIE_BAND } from '@/lib/trade-intel/gradeScale'
import type { GradedTrade, TradeAsset, TradePickAsset, TradeSideGrade } from '@/lib/trade-intel/sleeperTradeGradeService'

export type LookbackYears = 1 | 2 | 3
export type LookbackLanguage = 'en' | 'es'

/** One player in the story. `fromPick` is the pick he was drafted with, when he arrived that way. */
export type LookbackLine = { name: string; points: number; fromPick?: string }

export type LookbackFacts = {
  years: LookbackYears
  tradeId: string
  madeIso: string
  partner: string
  /** What the reader's team received, and what it has scored for the reader. Highest first. */
  got: LookbackLine[]
  /** What the reader's team sent, and what it has scored for the other team. Highest first. */
  gave: LookbackLine[]
  gotPoints: number
  gavePoints: number
  /** `gotPoints - gavePoints`, to one decimal. */
  net: number
  /** Within `TIE_BAND` points either way is even: the band the ledger itself calls a tie. */
  standing: 'ahead' | 'behind' | 'even'
  /** Picks for a draft that has not happened yet. While any remain the trade is not settled. */
  unusedPicks: { got: string[]; gave: string[] }
  /**
   * Picks with no player on file although their draft year has come. Either the draft is later this year or the
   * ledger could not match the pick: both are "not in the count", and the story never says "not used yet" for one.
   */
  uncountedPicks: string[]
  /** Picks traded again before their draft. What they became belongs to that later trade. */
  picksTradedAgain: number
  faabGot: number
  faabGave: number
  /** The newest season in the count is still being played AND someone in the trade is still on the roster he went to. */
  seasonInProgress: boolean
}

const round1 = (n: number) => Math.round(n * 10) / 10
const total = (bySeason: Record<string, number> | undefined) =>
  Object.values(bySeason ?? {}).reduce((sum, points) => sum + (Number.isFinite(points) ? points : 0), 0)

function playerLines(players: TradeAsset[], picks: TradePickAsset[]): LookbackLine[] {
  const lines: LookbackLine[] = players.map((p) => ({ name: p.name, points: round1(total(p.creditedBySeason)) }))
  for (const pick of picks) {
    // A pick traded again was never drafted with by this team: its player is another trade's story.
    if (pick.pending || pick.rerouted || !pick.resolved) continue
    lines.push({ name: pick.resolved.name, points: round1(total(pick.resolved.creditedBySeason)), fromPick: pick.label })
  }
  return lines.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
}

const waiting = (picks: TradePickAsset[]) => picks.filter((p) => p.pending && !p.rerouted)
/** A pick's draft is still ahead only when its season is after the year the story is told in. */
const ahead = (pick: TradePickAsset, storyYear: number) => Number(pick.season) > storyYear
const nameOf = (side: TradeSideGrade) => side.teamName?.trim() || side.managerName?.trim() || 'the other team'

/**
 * The facts of one two-team trade, read from the reader's side. Null when the trade has more than two teams, the
 * reader is not in it, or there is nothing to say yet.
 */
export function lookbackFacts(trade: GradedTrade, ownerId: string, years: LookbackYears): LookbackFacts | null {
  if (trade.multiTeam || trade.sides.length !== 2 || !ownerId) return null
  const mine = trade.sides.find((side) => side.ownerId === ownerId)
  const theirs = trade.sides.find((side) => side !== mine)
  if (!mine || !theirs) return null

  const got = playerLines(mine.playersIn, mine.picksIn)
  const gave = playerLines(mine.playersOut, mine.picksOut)
  const gotPoints = round1(got.reduce((sum, line) => sum + line.points, 0))
  const gavePoints = round1(gave.reduce((sum, line) => sum + line.points, 0))
  const usedPick = [...got, ...gave].some((line) => line.fromPick)
  if (gotPoints === 0 && gavePoints === 0 && !usedPick) return null

  const net = round1(gotPoints - gavePoints)
  const allPicks = [...mine.picksIn, ...mine.picksOut]
  const storyYear = new Date(trade.createdIso).getUTCFullYear() + years
  const stillHeld =
    [...mine.playersIn, ...mine.playersOut].some((p) => !p.departed) ||
    allPicks.some((p) => !p.pending && !p.rerouted && p.resolved != null && !p.resolved.departed)
  return {
    years,
    tradeId: trade.id,
    madeIso: trade.createdIso,
    partner: nameOf(theirs),
    got,
    gave,
    gotPoints,
    gavePoints,
    net,
    standing: net > TIE_BAND ? 'ahead' : net < -TIE_BAND ? 'behind' : 'even',
    unusedPicks: {
      got: waiting(mine.picksIn).filter((p) => ahead(p, storyYear)).map((p) => p.label),
      gave: waiting(mine.picksOut).filter((p) => ahead(p, storyYear)).map((p) => p.label),
    },
    uncountedPicks: waiting(allPicks).filter((p) => !ahead(p, storyYear)).map((p) => p.label),
    picksTradedAgain: allPicks.filter((p) => p.rerouted).length,
    faabGot: Math.max(0, Math.round(mine.faabIn ?? 0)),
    faabGave: Math.max(0, Math.round(mine.faabOut ?? 0)),
    seasonInProgress: stillHeld && mine.seasonNets.some((season) => season.partial),
  }
}

/* ── Words ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** `es-US`: the Spanish number format the rest of the app uses (a period for decimals, as in Mexico). */
const points = (n: number, lang: LookbackLanguage) =>
  n.toLocaleString(lang === 'es' ? 'es-US' : 'en-US', { maximumFractionDigits: 1 })

const AGO: Record<LookbackLanguage, Record<LookbackYears, string>> = {
  en: { 1: 'One year later', 2: 'Two years later', 3: 'Three years later' },
  es: { 1: 'Un año después', 2: 'Dos años después', 3: 'Tres años después' },
}

function listOf(names: string[], lang: LookbackLanguage): string {
  if (names.length <= 1) return names[0] ?? ''
  const and = lang === 'es' ? ' y ' : ' and '
  return `${names.slice(0, -1).join(', ')}${and}${names[names.length - 1]}`
}

/** The ledger labels a pick "2025 round 1". */
const pickName = (label: string, lang: LookbackLanguage) => (lang === 'es' ? label.replace(' round ', ' ronda ') : label)

/** "Rome Odunze (the 2025 round 1 pick)" for a drafted player, the plain name otherwise. */
function named(line: LookbackLine, lang: LookbackLanguage): string {
  if (!line.fromPick) return line.name
  return lang === 'es' ? `${line.name} (la selección ${pickName(line.fromPick, lang)})` : `${line.name} (the ${line.fromPick} pick)`
}

/** At most this many players are named on a side; the rest are counted. */
const NAMED_PER_SIDE = 2

function sideNames(lines: LookbackLine[], lang: LookbackLanguage): string {
  const shown = lines.slice(0, NAMED_PER_SIDE).map((line) => named(line, lang))
  const more = lines.length - shown.length
  if (more > 0) shown.push(lang === 'es' ? `${more} más` : `${more} more`)
  return listOf(shown, lang)
}

export type LookbackStory = {
  title: string
  /** The opening sentences (who is ahead, then what each side has scored): what fits a phone notification. */
  body: string
  /** Every sentence, in order, for a screen with room. */
  lines: string[]
}

/** The story in the reader's language. Team and player names are never translated. */
export function lookbackStory(facts: LookbackFacts, lang: LookbackLanguage = 'en'): LookbackStory {
  const es = lang === 'es'
  const title = es
    ? `${AGO.es[facts.years]}: tu intercambio con ${facts.partner}`
    : `${AGO.en[facts.years]}: your trade with ${facts.partner}`
  const lines: string[] = []

  const gotText = facts.got.length
    ? es
      ? `Recibiste a ${sideNames(facts.got, lang)}: ${points(facts.gotPoints, lang)} puntos para ti desde entonces.`
      : `You got ${sideNames(facts.got, lang)}: ${points(facts.gotPoints, lang)} points for you since.`
    : null
  const gaveText = facts.gave.length
    ? es
      ? `Enviaste a ${sideNames(facts.gave, lang)}: ${points(facts.gavePoints, lang)} puntos para ${facts.partner}.`
      : `You sent ${sideNames(facts.gave, lang)}: ${points(facts.gavePoints, lang)} points for ${facts.partner}.`
    : null
  // Who is ahead comes first: it is the line a phone notification has room for.
  const gap = points(Math.abs(facts.net), lang)
  lines.push(
    facts.standing === 'ahead'
      ? es ? `Vas ${gap} puntos arriba.` : `You are ${gap} points ahead.`
      : facts.standing === 'behind'
        ? es ? `Vas ${gap} puntos abajo.` : `You are ${gap} points behind.`
        : es ? `Va parejo: ${gap} puntos de diferencia.` : `It is about even: ${gap} points apart.`,
  )
  if (gotText) lines.push(gotText)
  if (gaveText) lines.push(gaveText)

  if (facts.faabGot > 0) lines.push(es ? `También recibiste $${facts.faabGot} de FAAB.` : `You also got $${facts.faabGot} of FAAB.`)
  if (facts.faabGave > 0) lines.push(es ? `También enviaste $${facts.faabGave} de FAAB.` : `You also sent $${facts.faabGave} of FAAB.`)

  const notUsed = [...facts.unusedPicks.got, ...facts.unusedPicks.gave]
  if (notUsed.length === 1) {
    lines.push(es
      ? `La selección ${pickName(notUsed[0], lang)} aún no se ha usado, así que esto no está decidido.`
      : `The ${notUsed[0]} pick has not been used yet, so this one is not settled.`)
  } else if (notUsed.length > 1) {
    lines.push(es
      ? `${notUsed.length} selecciones aún no se han usado, así que esto no está decidido.`
      : `${notUsed.length} picks have not been used yet, so this one is not settled.`)
  }
  // Said as what is known: no player is on file for the pick. Not "unused": its draft may be long past.
  if (facts.uncountedPicks.length === 1) {
    lines.push(es
      ? `La selección ${pickName(facts.uncountedPicks[0], lang)} no entra en la cuenta: no tiene jugador asignado.`
      : `The ${facts.uncountedPicks[0]} pick is not in the count: no player is matched to it.`)
  } else if (facts.uncountedPicks.length > 1) {
    lines.push(es
      ? `${facts.uncountedPicks.length} selecciones no entran en la cuenta: no tienen jugador asignado.`
      : `${facts.uncountedPicks.length} picks are not in the count: no player is matched to them.`)
  }
  if (facts.picksTradedAgain > 0) {
    lines.push(es
      ? facts.picksTradedAgain === 1
        ? 'Una selección se volvió a intercambiar antes de su draft; lo que rindió pertenece a ese otro intercambio.'
        : `${facts.picksTradedAgain} selecciones se volvieron a intercambiar antes de su draft; lo que rindieron pertenece a esos otros intercambios.`
      : facts.picksTradedAgain === 1
        ? 'One pick was traded again before its draft; what it became belongs to that later trade.'
        : `${facts.picksTradedAgain} picks were traded again before their draft; what they became belongs to those later trades.`)
  }
  if (facts.seasonInProgress) {
    lines.push(es ? 'Esta temporada sigue en juego, así que los puntos seguirán cambiando.' : 'This season is still being played, so the points will keep moving.')
  }

  return { title, body: lines.slice(0, 3).join(' '), lines }
}

/* ── Which trades are due a story ─────────────────────────────────────────────────────────────────────────────── */

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * 1, 2 or 3 when that anniversary of the trade fell inside the last `windowDays`; null otherwise. A trade is due
 * for a week after each anniversary, so a job that runs late still finds it, and never before the day itself.
 */
export function anniversaryYears(madeIso: string, now: Date, windowDays = 7): LookbackYears | null {
  const made = new Date(madeIso)
  if (Number.isNaN(made.getTime())) return null
  for (const years of [1, 2, 3] as const) {
    const anniversary = new Date(made)
    anniversary.setUTCFullYear(made.getUTCFullYear() + years)
    const since = now.getTime() - anniversary.getTime()
    if (since >= 0 && since < windowDays * DAY_MS) return years
  }
  return null
}

export type DueLookback = { userId: string; ownerId: string; facts: LookbackFacts }

/**
 * At most ONE story for each manager: of their trades that are due, the one with the biggest gap in points, which
 * is the one with the most to say. A manager with three anniversaries in a week hears about one.
 */
export function pickLookbacks(
  trades: GradedTrade[],
  managers: Array<{ userId: string; ownerId: string }>,
  now: Date,
): DueLookback[] {
  const picked: DueLookback[] = []
  for (const manager of managers) {
    let best: LookbackFacts | null = null
    for (const trade of trades) {
      const years = anniversaryYears(trade.createdIso, now)
      if (!years) continue
      const facts = lookbackFacts(trade, manager.ownerId, years)
      if (!facts) continue
      const gap = Math.abs(facts.net)
      const bestGap = best ? Math.abs(best.net) : -1
      if (gap > bestGap || (gap === bestGap && best != null && facts.tradeId < best.tradeId)) best = facts
    }
    if (best) picked.push({ userId: manager.userId, ownerId: manager.ownerId, facts: best })
  }
  return picked
}

/* ── Trading better or worse ──────────────────────────────────────────────────────────────────────────────────── */

/** A season needs this many of the reader's trades before it is compared with another. */
export const TREND_MIN_TRADES = 3
/** A first-season result inside this many points either way counts as even, the ledger's own C band. */
const FIRST_SEASON_BAND = 40

export type TradingSeason = { season: string; trades: number; ahead: number; behind: number }
export type TradingTrend = {
  /** The newest two seasons with enough trades, older first. */
  earlier: TradingSeason
  later: TradingSeason
  direction: 'better' | 'worse' | 'same'
}

/**
 * Is this manager trading better or worse? Compared AT EQUAL AGE: each trade is judged on the points of the season
 * it was made in, never on its running total, because an older trade has had more seasons to add up points and
 * would win every comparison by age alone. A trade whose first season is still being played is left out.
 *
 * Null without two seasons of at least `TREND_MIN_TRADES` trades: three trades is the least that can show a lean.
 */
export function tradingTrend(trades: GradedTrade[], ownerId: string): TradingTrend | null {
  const bySeason = new Map<string, TradingSeason>()
  for (const trade of trades) {
    if (trade.multiTeam || trade.sides.length !== 2) continue
    const mine = trade.sides.find((side) => side.ownerId === ownerId)
    const first = mine?.seasonNets[0]
    if (!mine || !first || first.partial) continue
    const season = bySeason.get(trade.season) ?? { season: trade.season, trades: 0, ahead: 0, behind: 0 }
    season.trades += 1
    if (first.net >= FIRST_SEASON_BAND) season.ahead += 1
    else if (first.net <= -FIRST_SEASON_BAND) season.behind += 1
    bySeason.set(trade.season, season)
  }
  const enough = [...bySeason.values()].filter((s) => s.trades >= TREND_MIN_TRADES).sort((a, b) => a.season.localeCompare(b.season))
  if (enough.length < 2) return null
  const [earlier, later] = enough.slice(-2)
  // Compare shares without dividing: a/b against c/d is a*d against c*b.
  const lean = later.ahead * earlier.trades - earlier.ahead * later.trades
  return { earlier, later, direction: lean > 0 ? 'better' : lean < 0 ? 'worse' : 'same' }
}

/** One sentence for the trend, counts first, so the reader can check the word against the numbers. */
export function tradingTrendLine(trend: TradingTrend, lang: LookbackLanguage = 'en'): string {
  const { earlier, later, direction } = trend
  if (lang === 'es') {
    const word = direction === 'better' ? 'Vas mejorando.' : direction === 'worse' ? 'Vas a la baja.' : 'Vas igual.'
    return `En su primera temporada, ${later.ahead} de tus ${later.trades} intercambios de ${later.season} salieron arriba, frente a ${earlier.ahead} de ${earlier.trades} en ${earlier.season}. ${word}`
  }
  const word = direction === 'better' ? 'You are trading better.' : direction === 'worse' ? 'You are trading worse.' : 'About the same.'
  return `In their first season, ${later.ahead} of your ${later.trades} trades from ${later.season} came out ahead, against ${earlier.ahead} of ${earlier.trades} from ${earlier.season}. ${word}`
}
