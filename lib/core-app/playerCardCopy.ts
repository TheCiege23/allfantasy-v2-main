import { infoReasonText } from './finderPlayerInfoCopy'
import { designationText } from './playerFinderCopy'
import { ageText } from './shellCopy'
import { tradeVisualCopy } from './tradeVisualCopy'
import type { PlayerCardInsight } from './playerCard'
import type { WaiverEdgeFact } from '@/lib/competitive-edge/waiverEdge'
import { messagesFor } from '@/lib/i18n/messages'
import { modeEs, playerCardMessages } from './messages/playerCard'
import { spanishFlag } from './messages/coreLocale'

/**
 * The player card pop-up (components/core-app/player-card/PlayerCardSheet.tsx) and the Waivers
 * screens' Competitive Edge card (components/core-app/screens/WaiverCompetitiveEdge.tsx) in the
 * reader's language (2026-10-06).
 *
 * One EN and one ES table behind the same type, in lib/core-app/messages/playerCard.ts. The EN is each
 * component's English BYTE FOR BYTE — the player-card-* and competitive-edge-waiver-* suites pin it —
 * so English mode is unchanged.
 *
 * Shared translators are reused, never copied: the card shows much of what Player Finder shows, so
 * "Free agent" is finderSearchCopy's, designations go through playerFinderCopy's `designationText`,
 * the dynasty/redraft word as Player Finder's value basis prints it (`dinastía`, `redraft`), relative ages through
 * shellCopy's `ageText`, an unknown loader reason through finderPlayerInfoCopy's `infoReasonText`
 * (which already holds "No recent item mentions this player."), and a withheld trade grade's reason
 * through `tradeVisualCopy`, which holds tradeGrade.ts's reasons. The "when was it graded" phrase is
 * `gradeMoment`'s, in the caller — never "values today" on its own.
 *
 * ⚠ WHAT STAYS AS THE FEED WROTE IT: player, team, league and manager names, news headlines and
 * sources, the injury feed's note and body part, NFL club codes, platform names and the price source.
 *
 * ⚠ LOADER SENTENCES. playerCard.ts's fixed reasons are translated whole, keyed verbatim
 * (`playerCardReasonText`, every key held to its source by __tests__/player-card-spanish.test.tsx);
 * its templated insight and waiverEdge.ts's facts carry structured `parts` beside their English, and
 * the Spanish is built from those at render. Anything unknown stays whole English, never half.
 *
 * PURE, client-safe (the two `import type`s are erased).
 */

/** Spanish is the one language these rebuild into; every other language keeps the English. */
const es = spanishFlag

/* ── the player card ────────────────────────────────────────────────────────────────────────────── */

export type PlayerCardCopy = {
  // header
  back: string
  dialogLabel: (name: string) => string
  follow: (name: string) => string
  unfollow: (name: string) => string
  followTitle: string
  followingTitle: string
  watch: (name: string) => string
  stopWatching: (name: string) => string
  watchTitle: string
  watchingTitle: string
  close: string
  // identity
  unreadable: string
  freeAgent: string
  onYourRoster: string
  ownedBy: (owner: string | null) => string
  proposeTrade: string
  blockOn: string
  blockPut: string
  blockTag: string
  blockListed: (ago: string) => string
  blockSaveFailed: string
  age: string
  height: string
  weight: string
  experience: string
  college: string
  rookie: string
  contractTitle: string
  contractRookie: string
  contractFranchiseTag: string
  contractFinalYear: string
  contractSalary: (season: number) => string
  contractYearsRemaining: string
  contractFinalSeason: string
  contractScheduledTag: (season: number, salary: string) => string
  contractScheduledOption: (season: number, salary: string) => string
  contractIncludesCurrentSeason: string
  loading: string
  loadError: string
  // availability
  feedChecked: (ago: string | null) => string
  feedNeverRan: string
  feedLastError: (ago: string | null) => string
  feedSkipped: (n: number) => string
  // insight
  basedOn: (basis: string) => string
  // tiles
  afRank: string
  afTrade: string
  afWeek: (week: number | null) => string
  afFullSeason: string
  afRemaining: string
  afPerGame: string
  afStandardSeason: string
  afPoints: string
  afCategory: string
  leaguePrice: string
  leaguePriceSub: (mode: string, numQbs: number, teams: number) => string
  /** A league-value-board sport (NBA first): his value on the league's own board. */
  leagueValue: string
  /** `scheduleKnown` false: `gamesLeft` is the sport's full season, its schedule not posted yet (MLB's offseason). */
  leagueValueSub: (perGame: string, unit: 'fantasy points' | 'category score', gamesLeft: number, scheduleKnown: boolean) => string
  dynastyValue: string
  dynastyValueSub: (age: number | null) => string
  boardBasis: (b: {
    sport: string
    perGame: string
    unit: 'fantasy points' | 'category score'
    replacement: string
    replacementName: string
    gamesLeft: number
    scheduleKnown: boolean
    /** What the value rests on: games, or in baseball at-bats or innings. */
    sample: { kind: 'games' | 'at_bats' | 'innings'; count: number } | null
    baseline: string | null
  }) => string
  notPriced: string
  slot: string
  tradePrice: string
  deltaDays: (days: number) => string
  priceMoveLocked: (planName: string) => string
  noMove: string
  overallRank: string
  posRank: (position: string | null) => string
  rostered: string
  ofLeagues: (n: number) => string
  startPct: (pct: number) => string
  marketBasis: (format: string, qbFormat: string, source: string) => string
  noMarketPrice: string
  // schedule
  weekRow: (week: number, bye: boolean, home: boolean, opponent: string | null) => string
  /** A daily-sport game: "Thu 11/12 · vs BOS" — `day` arrives already in the reader's language. */
  gameRow: (day: string, home: boolean, opponent: string) => string
  /** His club's games in the current fantasy week (NBA / NHL). */
  gamesThisWeek: (n: number) => string
  projTitle: (provider: string) => string
  projNote: (provider: string) => string
  schedule: string
  nextUp: string
  playoffSchedule: (startWeek: number | null, endWeek: number | null) => string
  yourRosterAt: (position: string | null) => string
  nobodyElse: string
  unreadableSentence: string
  // trades, comps, news
  tradesInLeague: string
  recentTrades: string
  noLeagueTrade: string
  importedScope: string
  similarPrice: string
  latest: string
  cost: (list: string) => string
  packageNotRecorded: string
  movedWith: (list: string) => string
  gradeAria: string
  gotHim: string
  paid: string
  gradeLine: (got: string, gave: string, moment: string) => string
  notGraded: (reason: string) => string
}

export function playerCardCopy(language: string): PlayerCardCopy {
  return messagesFor(playerCardMessages, language)
}

/**
 * How long ago, the card's compact way: "5m", "3h", "2d", "1w" in English (the card's own rounding,
 * unchanged), "hace 5 min" … in Spanish through shellCopy's `ageText`. Null for no or a bad date.
 */
export function cardAgo(iso: string | null, language: string): string | null {
  if (!iso) return null
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return null
  const mins = Math.max(0, Math.round((Date.now() - then) / 60_000))
  let short: string
  if (mins < 60) short = `${mins}m`
  else {
    const hrs = Math.round(mins / 60)
    if (hrs < 48) short = `${hrs}h`
    else {
      const days = Math.round(hrs / 24)
      short = days < 14 ? `${days}d` : `${Math.round(days / 7)}w`
    }
  }
  return es(language) ? ageText(`${short} ago`, 'es') : short
}

/** The roster slot playerCard.ts writes (`slotOf`, plus its two "not found" states). */
const SLOT_ES: Record<string, string> = {
  STARTER: 'TITULAR',
  'IR SLOT': 'PUESTO IR',
  TAXI: 'TAXI',
  BENCH: 'BANCA',
  'NOT ROSTERED': 'SIN EQUIPO',
  UNREADABLE: 'NO LEGIBLE',
}

export function slotText(slot: string, language: string): string {
  return es(language) ? (SLOT_ES[slot] ?? slot) : slot
}

/** "2026 1st" (playerCard.ts `pickLabels`) → "2026 · ronda 1". Anything else passes through. */
export function pickLabelText(label: string, language: string): string {
  if (!es(language)) return label
  const m = /^(\d{4}) (\d+)(?:st|nd|rd|th)$/.exec(label)
  return m ? `${m[1]} · ronda ${m[2]}` : label
}

/**
 * The injury feed's status, as the card prints it — upper case ("QUESTIONABLE", "OUT", "IR"). The
 * Spanish is Player Finder's designation word, upper-cased; an abbreviation (IR, PUP) stays.
 */
export function injuryStatusText(status: string, language: string): string {
  if (!es(language)) return status
  const title = status
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
  const translated = designationText(title, 'es')
  return translated === title ? status : translated.toUpperCase()
}

/**
 * playerCard.ts's fixed reasons and the trade-block messages (lib/trade-block/importedTradeBlock.ts),
 * verbatim. Every key is a sentence a loader writes today; the test holds each one to its source.
 */
const REASON_ES: Record<string, string> = {
  // loadMarket / loadComps
  'No Sleeper id on file for this player, so no market row can be matched.':
    'No tenemos el id de Sleeper de este jugador, así que no se puede emparejar ningún registro de mercado.',
  'FantasyCalc publishes no value for kickers or defenders, so this player has no market price.':
    'FantasyCalc no publica valores para pateadores ni defensas, así que este jugador no tiene precio de mercado.',
  'No market snapshot on file for this player.': 'No hay ningún registro de mercado de este jugador.',
  // NFL-only reads (2026-11-16): another sport's card never reads the NFL chart or ownership board.
  'Market prices are published for NFL players only.': 'Los precios de mercado solo se publican para jugadores de la NFL.',
  'Ownership rates are counted across NFL leagues only.': 'Los porcentajes en plantilla solo se cuentan en ligas de la NFL.',
  'This league values its players on its own value board, not on the NFL market chart.':
    'Esta liga valora a sus jugadores en su propia tabla de valor, no en la tabla de mercado de la NFL.',
  'This league’s value board could not be read just now.': 'No se pudo leer ahora la tabla de valor de esta liga.',
  'No other players priced in this capture.': 'No hay otros jugadores valorados en este registro.',
  'No comparable prices found.': 'No se encontraron precios comparables.',
  'No price for this player, so there is nothing to compare against.': 'Este jugador no tiene precio, así que no hay con qué compararlo.',
  // loadSchedule
  'No club on file for this player, so his fixtures cannot be looked up.':
    'No tenemos el equipo de este jugador, así que no se pueden buscar sus partidos.',
  'No fixtures on file for these weeks.': 'No hay partidos registrados para estas semanas.',
  "Weekly schedules and byes are football's. This card does not list his games yet.":
    'El calendario semanal y las semanas libres son del fútbol americano. Esta ficha todavía no muestra sus partidos.',
  // loadTrades
  'No Sleeper id on file, so trades cannot be matched to this player.':
    'No tenemos el id de Sleeper, así que no se pueden emparejar intercambios con este jugador.',
  'Sign in to see trades involving this player from your own leagues.':
    'Inicia sesión para ver los intercambios de tus ligas en los que participó este jugador.',
  'No trade involving this player in your leagues.': 'Ningún intercambio de tus ligas incluye a este jugador.',
  'No trade involving this player in the leagues we hold.': 'Ningún intercambio de las ligas que tenemos incluye a este jugador.',
  // ownership, the injury feed's stamp
  'Ownership could not be read.': 'No se pudieron leer los datos de plantillas.',
  'No record of when this sport was last checked.': 'No hay registro de cuándo se revisó este deporte por última vez.',
  // the league flavour
  'No market values for this league configuration.': 'No hay valores de mercado para la configuración de esta liga.',
  'No published value for kickers or defenders in this format.': 'No hay valores publicados para pateadores ni defensas en este formato.',
  'This player is not in the value set for this league format.': 'Este jugador no está en la tabla de valores del formato de esta liga.',
  'League values could not be read.': 'No se pudieron leer los valores de la liga.',
  'This league has not published a playoff start week, so its playoff schedule cannot be named.':
    'Esta liga no publicó la semana de inicio de los playoffs, así que no se puede indicar su calendario de playoffs.',
  // lib/trade-block/importedTradeBlock.ts — the block's note, and why a mark did not save
  "Sleeper doesn't share its trade block with outside apps, so this only includes players managers put on the block in AllFantasy.":
    'Sleeper no comparte sus jugadores en venta con apps externas, así que aquí solo aparecen los que los mánagers pusieron en venta en AllFantasy.',
  'League not found.': 'No se encontró la liga.',
  // loadInjury (NO_CURRENT_DESIGNATION)
  'No current injury designation on any injury report.': 'Ningún reporte de lesiones le asigna una designación ahora mismo.',
  'Claim your team in this league to use its trade block.': 'Reclama tu equipo en esta liga para poner jugadores en venta.',
  'Only players on your own roster can go on your trade block.': 'Solo puedes poner en venta a jugadores de tu propia plantilla.',
  "This league's roster ids are not on file yet; try again after the next sync.":
    'Los ids de plantilla de esta liga todavía no están registrados; inténtalo de nuevo después de la próxima sincronización.',
}

const REASON_PATTERNS_ES: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  // ownership — too few leagues
  [
    /^Only (\d+) leagues imported — too few for an ownership rate to mean anything yet\.$/,
    (m) => `Solo hay ${m[1]} ligas importadas: muy pocas para que un porcentaje en plantillas signifique algo todavía.`,
  ],
  // importedTradeBlock.ts `tradeBlockSupport` — a platform other than Sleeper
  [
    /^(.+) doesn't share its trade block with AllFantasy, and marking players here is only available for Sleeper leagues so far\.$/,
    (m) =>
      `${m[1] === 'This platform' ? 'Esta plataforma' : m[1]} no comparte sus jugadores en venta con AllFantasy, y por ahora solo se pueden poner en venta jugadores en ligas de Sleeper.`,
  ],
]

/** Every loader sentence `playerCardReasonText` translates whole — exported so a test can hold each to its source. */
export const PLAYER_CARD_REASON_KEYS: readonly string[] = Object.keys(REASON_ES)

/** A loader's reason or note in the reader's language; an unknown one goes to Player Finder's, then stays English. */
export function playerCardReasonText(reason: string, language: string): string {
  if (!es(language)) return reason
  const exact = REASON_ES[reason]
  if (exact != null) return exact
  for (const [pattern, build] of REASON_PATTERNS_ES) {
    const m = reason.match(pattern)
    if (m) return build(m)
  }
  return infoReasonText(reason, language)
}

/** Why a trade's grade was withheld (tradeGrade.ts and the pick/asset readers) — tradeVisualCopy holds them. */
export function withheldGradeText(reason: string, language: string): string {
  return es(language) ? tradeVisualCopy(reason, 'es') : reason
}

const n0 = (n: number) => Math.round(n).toLocaleString('en-US')
const nRaw = (n: number) => n.toLocaleString('en-US')

/**
 * The card's one derived sentence (playerCard.ts `deriveInsight`), from its `parts`. An insight with no
 * parts (an older payload) stays whole English.
 */
export function insightText(insight: PlayerCardInsight, language: string): { headline: string; detail: string; basis: string } {
  const p = insight.parts
  if (!es(language) || !p) return { headline: insight.headline, detail: insight.detail, basis: insight.basis }
  switch (p.kind) {
    case 'price': {
      const fmt = modeEs(p.format)
      return {
        headline: `El precio de ${p.last} ${p.up ? 'subió' : 'bajó'} ${nRaw(p.change)} en ${p.days} días.`,
        detail: p.up
          ? `Ahora vale ${nRaw(p.value)}, un ${p.pct.toFixed(1)}% más. Si quieres comprarlo, la ventana que existía hace ${p.days} días ya se cerró.`
          : `Ahora vale ${nRaw(p.value)}, un ${p.pct.toFixed(1)}% menos. Una caída de este tamaño es una ventana de compra si crees que su rol sigue intacto.`,
        basis: `${fmt} · ${p.qbFormat === 'SUPERFLEX' ? 'superflex' : '1QB'} · registros de ${p.source.toLowerCase()} con ${p.days} días de diferencia`,
      }
    }
    case 'hedge':
      return {
        headline: `Está en plantillas del ${p.own}% de nuestras ligas, pero solo es titular en el ${p.start}% de ellas.`,
        detail: `${p.rosteredIn} de ${p.leaguesCounted} ligas lo tienen y ${p.startedIn} lo alinean de titular. Los mánagers se están cubriendo, que es como se ve una compra barata antes de que se mueva el precio.`,
        basis: `% en plantillas y % de titular en ${p.leaguesCounted} ligas de AllFantasy`,
      }
    case 'bye':
      return {
        headline: `Descansa en la semana ${p.week}: compáralo con tus titulares antes de intercambiar por él.`,
        detail: `No juega en la semana ${p.week}. Un descanso que coincide con el del resto de tus titulares en esta posición es un costo que nunca aparece en la nota de un intercambio.`,
        basis: `calendario ${p.season}, su equipo no figura en los partidos de la semana ${p.week}`,
      }
    case 'comps':
      return {
        headline: `Con un precio similar al de ${p.names.join(', ')}.`,
        detail:
          'Son los precios más cercanos en el mismo registro. Si no harías el cambio directo, el mercado no está de acuerdo contigo sobre alguno de ellos.',
        basis: 'valores más cercanos en el mismo registro del mercado',
      }
  }
}

/* ── the Waivers screens' Competitive Edge card ─────────────────────────────────────────────────── */

type WaiverEdgeCopy = {
  heading: string
  aria: string
  basis: (season: number, asOf: string, stale: boolean) => string
}

/**
 * Spanish only — the English lives in lib/core-app/messages/waiverEdge.ts, whose `es` block reads these. "Ventaja competitiva" in the
 * heading, as Draft HQ's (`coreUiCopy('Competitive Edge · how the others draft')`); the lock keeps the
 * product name, as coreDepthLockCopy says. Claims are "reclamos" and bids "ofertas", the Waivers
 * screens' words (coreUiCopy, help-topics/waivers.ts).
 */
export const WAIVER_EDGE_ES: WaiverEdgeCopy = {
  heading: 'Ventaja competitiva · los reclamos de los demás mánagers',
  aria: 'Ventaja competitiva · reclamos',
  basis: (season, asOf, stale) =>
    `Datos de los reclamos ganados en el historial de Sleeper de esta liga en la temporada ${season}${asOf ? `, a ${asOf} ET` : ''}${stale ? ' (puede estar desactualizado)' : ''}. Sleeper no publica las ofertas perdidas, así que solo cuenta las ganadas. Muestra lo que hicieron, no lo que ofertarán.`,
}

const money = (n: number) => `$${n0(n)}`
const reclamos = (n: number) => `${n} ${n === 1 ? 'reclamo' : 'reclamos'}`

/** One waiver-edge fact (waiverEdge.ts) in the reader's language — built from its `parts`, or its English whole. */
export function waiverFactText(fact: WaiverEdgeFact, language: string): string {
  const p = fact.parts
  if (!es(language) || !p) return fact.text
  switch (p.kind) {
    case 'faab_left': {
      const vs =
        p.viewer == null
          ? ''
          : p.left > p.viewer
            ? `, más que tus ${money(p.viewer)}`
            : p.left < p.viewer
              ? `, menos que tus ${money(p.viewer)}`
              : ', lo mismo que a ti'
      return `A ${p.name} le quedan ${money(p.left)} de FAAB${vs}.`
    }
    case 'no_claims':
      return `${p.name} no ganó ningún reclamo esta temporada.`
    case 'claims':
      return p.spent == null
        ? `${p.name} ganó ${reclamos(p.claims)} esta temporada.`
        : `${p.name} ganó ${reclamos(p.claims)} esta temporada y gastó ${money(p.spent)} en total.`
    case 'biggest_bid':
      return `Su oferta ganadora más alta fue de ${money(p.bid)}${p.position ? ` (${p.position})` : ''}.`
    case 'zero_bids':
      return `${p.zero} de sus ${reclamos(p.claims)} ${p.zero === 1 ? 'fue una oferta de $0' : 'fueron ofertas de $0'}.`
    case 'position':
      return `${p.count} de sus ${reclamos(p.claims)} fueron de ${p.position}.`
    case 'outbid_by':
      return p.more === 0
        ? `Ningún otro mánager tiene más FAAB que tus ${money(p.viewer)}.`
        : `${p.more} de los ${p.withBudget} otros mánagers ${p.more === 1 ? 'tiene' : 'tienen'} más FAAB que tus ${money(p.viewer)}.`
    case 'league_claims':
      return p.claims === 0
        ? 'Todavía no hay reclamos ganados registrados en esta liga esta temporada.'
        : `Esta liga lleva ${p.claims} ${p.claims === 1 ? 'reclamo ganado' : 'reclamos ganados'} esta temporada.`
  }
}
