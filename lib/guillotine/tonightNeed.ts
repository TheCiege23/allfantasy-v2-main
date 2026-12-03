/**
 * "What you need tonight" (2026-12-03): the game-night version of the Chop page's weekly "what I need", for a Guilly
 * league with daily lineups (NBA, NHL, MLB). On a day with games it says, for the viewer's team, how many more
 * points it needs to finish the week above the chop line, how many of its starters still play tonight, and what
 * they are projected to add — "You need 18.5 more — 2 players left tonight (proj 21.0)".
 *
 * Pure and client-safe. It adds NO new arithmetic about the chop line: the line, the score so far and the
 * projection all come from the survival board (./survivalBoardModel.ts `need`), so this card and the board cannot
 * disagree. What it adds is tonight's slice of the viewer's outlook (./survivalOutlook.ts `playersTonight`,
 * `tonightProjection`), counted by the loader only for a daily-lineup league (./survivalOutlookLoad.ts `tonight`),
 * and the rival that sets the projected line.
 *
 * It says nothing (null) when it cannot be said honestly: not a daily-lineup league, no games tonight for anyone,
 * no projection for every team, a roto chop, a no-chop or not-counting week, a week already chopped, or a viewer
 * who is chopped, immune or not in the league — every case in which the board's `need` is null.
 */
import { boardFromNativeSummary, type NativeBoardSummary, type SurvivalBoard } from './survivalBoardModel'
import type { TeamOutlook } from './survivalOutlook'

export type TonightNeed = {
  week: number | null
  /**
   * 'safe': the points already scored beat every projected finish the chop can take;
   * 'on_pace': points still needed, and the players left are projected to get them;
   * 'behind': the players left are projected to fall short.
   */
  state: 'safe' | 'on_pace' | 'behind'
  /** The projected chop line: the finish the viewer must beat. */
  cutLine: number
  current: number
  /** Points still needed to pass the line; 0 or less = already past it. */
  required: number
  /** What all the viewer's players left this week are projected to add. */
  projectedAdd: number
  /** projectedAdd − required: positive = projected to clear by this much. */
  margin: number
  playersTonight: number
  gamesTonight: number
  /** Tonight's games' projection; null when no starter playing tonight has one. */
  tonightProjection: number | null
  /** Starters with any game left this week (tonight included). */
  playersLeftWeek: number | null
  /** Points below the live chop line right now (scores so far); null when the viewer is above it. */
  belowNow: number | null
  /** The rival whose projected finish IS the line: who the viewer is chasing, or who could still pass them. */
  chasing: { rosterId: string; name: string; projectedFinish: number } | null
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** The board's `need`, plus tonight. Null whenever the board's need is null or the outlook carries no tonight. */
export function buildTonightNeed(
  board: SurvivalBoard | null,
  mine: TeamOutlook | null | undefined,
  opts: { gameDay: boolean },
): TonightNeed | null {
  if (!board?.need || !board.me || !opts.gameDay) return null
  if (!mine || mine.playersTonight == null) return null
  const need = board.need
  const rivals = board.rows
    .filter((r) => !r.isMe && !r.immune && r.projectedFinish != null)
    .sort((a, b) => (a.projectedFinish as number) - (b.projectedFinish as number) || a.name.localeCompare(b.name))
  const line = rivals[board.chopCount - 1] ?? null
  const state: TonightNeed['state'] = need.required <= 0 ? 'safe' : need.margin >= 0 ? 'on_pace' : 'behind'
  return {
    week: board.week,
    state,
    cutLine: round1(need.cutLine),
    current: round1(need.current),
    required: round1(need.required),
    projectedAdd: round1(need.projected),
    margin: round1(need.margin),
    playersTonight: mine.playersTonight,
    gamesTonight: mine.gamesTonight ?? mine.playersTonight,
    tonightProjection: mine.tonightProjection ?? null,
    playersLeftWeek: need.playersLeft,
    belowNow: board.status === 'chop_zone' && board.gap != null && board.gap < 0 ? round1(-board.gap) : null,
    chasing: line ? { rosterId: line.rosterId, name: line.name, projectedFinish: round1(line.projectedFinish as number) } : null,
  }
}

/** The summary the Chop page and `?view=tonight` hold, plus whether the league scores daily lineups. */
export type TonightSummary = NativeBoardSummary & {
  config?: (NonNullable<NativeBoardSummary['config']> & { dailyLineups?: boolean | null }) | null
}

/** Whether any team alive has a starter with a game left tonight: the card is for game days only. */
export function isGameNight(outlook: Record<string, TeamOutlook> | null | undefined): boolean {
  return Object.values(outlook ?? {}).some((o) => (o.gamesTonight ?? 0) > 0)
}

/** The card from a Guilly summary (`?outlook=1`, or the server's `?view=tonight`). Null outside a daily-lineup league. */
export function tonightNeedFromSummary(summary: TonightSummary | null | undefined): TonightNeed | null {
  if (!summary || summary.config?.dailyLineups !== true || !summary.myRosterId) return null
  if (!isGameNight(summary.outlook)) return null
  return buildTonightNeed(boardFromNativeSummary(summary), summary.outlook?.[summary.myRosterId], { gameDay: true })
}

export type TonightLang = 'en' | 'es'

const fmt = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? n.toFixed(1) : '—')

const COPY = {
  en: {
    title: 'What you need tonight',
    players: (n: number) => (n === 1 ? '1 player' : `${n} players`),
    proj: (p: number | null) => (p == null ? 'no projection' : `proj ${fmt(p)}`),
    need: (req: number) => `You need ${fmt(req)} more`,
    tonight: (players: string, proj: string) => `${players} left tonight (${proj})`,
    laterOnly: (players: string, proj: string) => `nobody plays tonight; ${players} left this week (${proj})`,
    noneLeft: 'no games left for your starters',
    safe: (margin: number, who: string | null) => (who ? `Safe by ${fmt(margin)} unless ${who} beats their projection by that much` : `Safe by ${fmt(margin)}`),
    safeDetail: (line: number, current: number, tonight: string | null) =>
      `The chop line projects to ${fmt(line)}; you have ${fmt(current)}.${tonight ? ` ${tonight}.` : ''}`,
    onPace: (margin: number, who: string | null, line: number) =>
      `Projected to clear the line by ${fmt(margin)}.${who ? ` ${who} sets it at ${fmt(line)} projected.` : ''}`,
    behind: (short: number, who: string | null, line: number) =>
      `Projected ${fmt(short)} below the line${who ? ` — chasing ${who} (proj ${fmt(line)})` : ''}.`,
    belowNow: (n: number) => `${fmt(n)} below the chop line right now.`,
  },
  es: {
    title: 'Lo que necesitas esta noche',
    players: (n: number) => (n === 1 ? '1 jugador' : `${n} jugadores`),
    proj: (p: number | null) => (p == null ? 'sin proyección' : `proy. ${fmt(p)}`),
    need: (req: number) => `Necesitas ${fmt(req)} más`,
    tonight: (players: string, proj: string) => `${players} por jugar esta noche (${proj})`,
    laterOnly: (players: string, proj: string) => `nadie juega esta noche; ${players} por jugar esta semana (${proj})`,
    noneLeft: 'a tus titulares no les quedan partidos',
    safe: (margin: number, who: string | null) =>
      who ? `A salvo por ${fmt(margin)} salvo que ${who} supere su proyección por esa cantidad` : `A salvo por ${fmt(margin)}`,
    safeDetail: (line: number, current: number, tonight: string | null) =>
      `La línea de eliminación se proyecta en ${fmt(line)}; llevas ${fmt(current)}.${tonight ? ` ${tonight[0]!.toUpperCase()}${tonight.slice(1)}.` : ''}`,
    onPace: (margin: number, who: string | null, line: number) =>
      `Proyectado para superar la línea por ${fmt(margin)}.${who ? ` ${who} la marca en ${fmt(line)} proyectados.` : ''}`,
    behind: (short: number, who: string | null, line: number) =>
      `Proyectado ${fmt(short)} por debajo de la línea${who ? `; persigues a ${who} (proy. ${fmt(line)})` : ''}.`,
    belowNow: (n: number) => `${fmt(n)} por debajo de la línea de eliminación ahora mismo.`,
  },
} as const

/** The card's title, headline and detail, in the viewer's language. */
export function tonightNeedText(n: TonightNeed, lang: TonightLang = 'en'): { title: string; headline: string; detail: string } {
  const c = lang === 'es' ? COPY.es : COPY.en
  const who = n.chasing?.name ?? null
  const tonightPart =
    n.playersTonight > 0
      ? c.tonight(c.players(n.playersTonight), c.proj(n.tonightProjection))
      : (n.playersLeftWeek ?? 0) > 0
        ? c.laterOnly(c.players(n.playersLeftWeek ?? 0), c.proj(n.projectedAdd))
        : c.noneLeft
  if (n.state === 'safe') {
    return {
      title: c.title,
      headline: c.safe(n.margin, who),
      detail: c.safeDetail(n.cutLine, n.current, n.playersTonight > 0 ? tonightPart : null),
    }
  }
  const detail =
    n.state === 'on_pace'
      ? c.onPace(n.margin, who, n.cutLine)
      : `${n.belowNow != null ? `${c.belowNow(n.belowNow)} ` : ''}${c.behind(-n.margin, who, n.cutLine)}`
  return { title: c.title, headline: `${c.need(n.required)} — ${tonightPart}`, detail }
}
