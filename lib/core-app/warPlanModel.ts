import { opponentIn, type PlayoffBoard, type RoundName } from './playoffBoardModel'
import type { WarFrontCard, WarHorizon } from './warRoomFront'
import type { NextSeasonView } from './warRoomNextSeason'

/**
 * The War Room's one plan (owner, 2026-12-15: "If the user made the playoffs, what's the plan? If not,
 * what's the plan?"). It names your situation and gives at most three things to do, in order.
 *
 * ── 🛑 IT DECIDES NOTHING NEW ──────────────────────────────────────────────
 *
 * Who you play and whether you are in: the playoff board. Your odds before the playoffs: Season Outlook,
 * through the War Room's own card. Buy, sell or keep: the next-season engines. This picks which of those
 * matter NOW and drops the rest, which is the part that was missing: the page showed all of them at once.
 *
 * Never offers what cannot be done: no trade step once trades are closed, no lineup step with no game left.
 *
 * Pure and client-safe.
 */
export type WarSituation =
  | 'title_run'
  | 'bye'
  | 'placement'
  | 'consolation'
  | 'season_over'
  | 'won'
  | 'bubble'
  | 'contender'
  | 'clinched'
  | 'long_shot'
  | 'eliminated'

export type WarStep =
  | { kind: 'win_game'; week: number | null; opponent: string; next: string[]; forTitle: boolean; odds: { ifWin: number; ifLose: number } | null; href: string }
  | { kind: 'get_healthy'; week: number; href: string }
  | { kind: 'best_lineup'; href: string }
  | { kind: 'play_it_out'; week: number | null; opponent: string; href: string }
  | { kind: 'trade_now'; intent: 'buy' | 'consolidate' | 'sell'; deadlineWeek: number; weeksLeft: number; href: string }
  | { kind: 'roster_direction'; posture: 'buy_win_now' | 'sell_for_youth' | 'balanced'; tradesClosed: boolean; href: string }
  | { kind: 'rookie_pick'; early: number; href: string }
  | { kind: 'keepers'; names: string[]; max: number; href: string }
  | { kind: 'fresh_start'; href: string }

export type WarTrackStop = { weeks: number[]; name: RoundName; state: 'won' | 'lost' | 'now' | 'bye' | 'ahead' | 'closed' }

export type WarPlanView = {
  situation: WarSituation
  horizon: WarHorizon
  steps: WarStep[]
  /** Your weeks in the bracket you are in, first to last. Empty before the playoffs. */
  track: WarTrackStop[]
  odds: { playoff: number; title: number } | null
  /** Still playing: lineup alerts matter. */
  hasGame: boolean
  tradesClosed: boolean
}

export type WarPlanInput = {
  board: PlayoffBoard | null
  card: WarFrontCard | null
  nextSeason: NextSeasonView | null
  horizon: WarHorizon
  week: number | null
  /** This week's opponent outside the bracket read. */
  opponent: string | null
  tradeDeadlineWeek: number | null
  /** The lineup sets itself (best ball): never ask them to set it. */
  bestBall?: boolean
  hrefs: { matchup: string; myTeam: string; trades: string; standings: string }
}

const MAX_STEPS = 3

function trackOf(board: PlayoffBoard): WarTrackStop[] {
  const you = board.you
  if (!you || board.state === 'projected' || you.in === 'none') return []
  const bracket = you.in === 'championship' ? board.championship : board.consolation
  let alive = true
  return (bracket?.rounds ?? []).map((r) => {
    const g = r.games.find((x) => x.isYours)
    const stop = (state: WarTrackStop['state']): WarTrackStop => ({ weeks: r.weeks, name: r.name, state })
    if (g?.winnerId) {
      const mine = g.a.team?.isYou ? g.a.team.id : g.b.team?.id
      const won = g.winnerId === mine
      // In the championship bracket a loss ends the run; a toilet bowl can send the loser on.
      if (!won && you.in === 'championship') alive = false
      return stop(won ? 'won' : 'lost')
    }
    // On a bye, your next game is already in the bracket but a week away.
    if (g) return stop(board.currentWeek != null && r.weeks[0]! > board.currentWeek ? 'ahead' : 'now')
    if (r.byes.some((t) => t.isYou)) return stop('bye')
    return stop(alive ? 'ahead' : 'closed')
  })
}

/** What to do with the roster for next season: the engines' own answer, or nothing when they have none. */
function nextSeasonSteps(i: WarPlanInput, tradesClosed: boolean): WarStep[] {
  const p = i.nextSeason
  if (i.horizon === 'this_season') return [{ kind: 'fresh_start', href: i.hrefs.standings }]
  if (p?.kind === 'dynasty') {
    return [
      ...(p.posture !== 'unknown' ? [{ kind: 'roster_direction', posture: p.posture, tradesClosed, href: i.hrefs.trades } as const] : []),
      { kind: 'rookie_pick', early: p.earlyPickCount, href: i.hrefs.standings },
    ]
  }
  if (p?.kind === 'keeper' && p.recommended.length) {
    return [{ kind: 'keepers', names: p.recommended.map((k) => k.name), max: p.maxKeepers, href: i.hrefs.myTeam }]
  }
  return []
}

export function buildWarPlan(i: WarPlanInput): WarPlanView | null {
  const { board, card, hrefs } = i
  const tradesClosed = i.tradeDeadlineWeek != null && i.week != null && i.week > i.tradeDeadlineWeek
  const done = (situation: WarSituation, steps: WarStep[], rest: Partial<WarPlanView> = {}): WarPlanView => ({
    situation,
    horizon: i.horizon,
    steps: steps.slice(0, MAX_STEPS),
    track: board ? trackOf(board) : [],
    odds: null,
    hasGame: true,
    tradesClosed,
    ...rest,
  })

  const you = board && board.state !== 'projected' ? board.you : null
  if (you) {
    const week = you.next?.weeks[0] ?? null
    const opponent = you.next ? (opponentIn(you.next)?.team?.name ?? null) : null
    const game: WarStep[] = opponent ? [{ kind: 'play_it_out', week, opponent, href: hrefs.matchup }] : []
    if (you.status === 'won') return done('won', nextSeasonSteps(i, tradesClosed), { hasGame: false })
    if (you.status === 'out') return done('season_over', nextSeasonSteps(i, tradesClosed), { hasGame: false })
    if (you.in === 'consolation') return done('consolation', [...game, ...nextSeasonSteps(i, tradesClosed)])
    if (you.status === 'placement') return done('placement', [...game, ...nextSeasonSteps(i, tradesClosed)])
    if (opponent) {
      return done('title_run', [
        { kind: 'win_game', week, opponent, next: (you.afterNext?.opponents ?? []).map((t) => t.name), forTitle: you.winsToTitle === 1, odds: null, href: hrefs.matchup },
        ...(i.bestBall ? [] : [{ kind: 'best_lineup', href: hrefs.myTeam } as const]),
      ])
    }
    return done('bye', week != null ? [{ kind: 'get_healthy', week, href: hrefs.myTeam }] : [], { hasGame: false })
  }

  if (!card || card.posture === 'unplaced') return null
  const swing = card.orders.find((o) => o.kind === 'swing_game')
  const swingNow = swing?.kind === 'swing_game' && swing.week === i.week ? { ifWin: swing.ifWin, ifLose: swing.ifLose } : null
  const win: WarStep[] = i.opponent ? [{ kind: 'win_game', week: i.week, opponent: i.opponent, next: [], forTitle: false, odds: swingNow, href: hrefs.matchup }] : []
  const deal = card.orders.find((o) => o.kind === 'trade_deadline')
  const trade: WarStep[] =
    deal?.kind === 'trade_deadline' ? [{ kind: 'trade_now', intent: deal.intent, deadlineWeek: deal.week, weeksLeft: deal.weeksLeft, href: hrefs.trades }] : []
  const odds = card.odds ? { playoff: card.odds.playoff, title: card.odds.title } : null
  const building = card.posture === 'long_shot' || card.posture === 'eliminated'
  const steps = building && i.horizon === 'carries_over' ? [...trade, ...nextSeasonSteps(i, tradesClosed).filter((s) => !(trade.length && s.kind === 'roster_direction')), ...win] : [...win, ...trade]
  return done(card.posture, steps, { odds })
}
