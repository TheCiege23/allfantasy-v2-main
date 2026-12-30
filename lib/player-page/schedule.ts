import { isPreseason } from '@/lib/core-app/sportsWeek'
import { normalizeGameStatus } from '@/lib/sports/gameStatus'

import { clubKey, clubName } from './teams'

/**
 * Which game the page's question is about. Pure: rows in, one answer out.
 *
 * NFL asks "this week"; NBA, NHL and MLB ask "tonight" or "today". The daily sports store week 0 on every
 * row, so their game is found by date, never by week.
 *
 * ⚠ ONE GAME ARRIVES UP TO FOUR TIMES, one row per provider, and the providers spell clubs differently and
 * refresh at different speeds. Rows of one pairing close in time are folded into one fixture, and the row
 * fetched last speaks for its kickoff and its status.
 */
export type GameRow = {
  homeTeam: string | null
  awayTeam: string | null
  startTime: Date | null
  status: string | null
  week: number | null
  seasonType: string | null
  fetchedAt: Date | null
}

export type PageGame = {
  /** ISO kickoff. */
  at: string
  home: boolean
  /** Full club name. */
  opponent: string
  /** NFL regular season only. */
  week: number | null
  /** False when the league has not set the day and time and the row holds a stand-in. */
  timeSet: boolean
  /** An exhibition: NFL or NBA preseason, or a baseball spring game. */
  exhibition: boolean
}

export type PageSchedule = {
  /**
   * `upcoming` his club still plays in the window the question asks about · `live` it is playing now ·
   * `done` it has already played in that window · `bye` NFL bye · `none` no game in the window ·
   * `unknown` we hold no schedule to answer from, so the page must not say there is no game.
   */
  state: 'upcoming' | 'live' | 'done' | 'bye' | 'none' | 'unknown'
  /** The game the answer is about: the upcoming, live or finished one. */
  game: PageGame | null
  /** The next game after the window, when there is nothing left to wait for in it. */
  next: PageGame | null
  /** NFL week the question is about. */
  week: number | null
}

export const UNKNOWN_SCHEDULE: PageSchedule = { state: 'unknown', game: null, next: null, week: null }

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** How far apart two rows of one pairing may sit and still be one game. Baseball plays doubleheaders. */
const SAME_GAME_MS: Record<string, number> = { NFL: 5 * DAY, NBA: 12 * HOUR, NHL: 12 * HOUR, MLB: 2 * HOUR }
/**
 * This many games at one instant is a stand-in, not a kickoff. Week 18 is published with every game at one
 * time until the league sets the real ones; a real early window has at most ten.
 */
const STAND_IN_GAMES = 12
/** After this long a game with no final score on file is over anyway. */
const LONGEST_GAME_MS: Record<string, number> = { NFL: 5 * HOUR, NBA: 4 * HOUR, NHL: 4 * HOUR, MLB: 5 * HOUR }

type Fixture = PageGame & { time: number; over: boolean; live: boolean }

const eastern = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** The US Eastern day a moment belongs to. A game that ends after midnight still belongs to the night before. */
function sportsDay(ms: number): string {
  return eastern.format(new Date(ms - 5 * HOUR))
}

/** Baseball's regular season opens in the last ten days of March; no feed marks its spring games. */
function isSpring(ms: number): boolean {
  const [, month, day] = eastern.format(new Date(ms)).split('-').map(Number)
  return month! < 3 || (month === 3 && day! < 20)
}

/**
 * NFL rows this page can use.
 *
 * ⚠ A ROW WITH NO WEEK IS EITHER A PLAYOFF GAME OR A LEFTOVER. Measured 2026-12-29: last season's playoff
 * rows all carry no week and no season type, and so do 100 rows written once in August that repeat this
 * season's weeks at out-of-date times. A playoff game comes after every numbered week, so only those count.
 */
function usableRows(rows: readonly GameRow[], sport: string): GameRow[] {
  const dated = rows.filter((r) => r.startTime)
  if (sport !== 'NFL') return dated
  const lastNumbered = Math.max(0, ...dated.filter((r) => r.week != null).map((r) => r.startTime!.getTime()))
  return dated.filter((r) => r.week != null || r.startTime!.getTime() > lastNumbered + 12 * HOUR)
}

/** Instants that hold more games than could really start together. */
function standInTimes(rows: readonly GameRow[]): Set<number> {
  const pairs = new Map<number, Set<string>>()
  for (const r of rows) {
    const at = r.startTime!.getTime()
    pairs.set(at, (pairs.get(at) ?? new Set<string>()).add(`${clubKey('NFL', r.homeTeam)}|${clubKey('NFL', r.awayTeam)}`))
  }
  return new Set([...pairs].filter(([, games]) => games.size >= STAND_IN_GAMES).map(([at]) => at))
}

/** Every game of one club, once each, in time order. Cancelled and postponed games are left out. */
export function clubFixtures(all: readonly GameRow[], sport: string, team: string, now: Date): Fixture[] {
  const rows = usableRows(all, sport)
  const standIns = sport === 'NFL' ? standInTimes(rows) : new Set<number>()
  const own = rows
    .map((r) => ({ r, home: clubKey(sport, r.homeTeam), away: clubKey(sport, r.awayTeam) }))
    .filter((g) => (g.home === team || g.away === team) && g.home && g.away && g.home !== g.away)
    .sort((a, b) => a.r.startTime!.getTime() - b.r.startTime!.getTime())

  const groups: Array<{ opponent: string; first: number; rows: typeof own }> = []
  for (const g of own) {
    const opponent = (g.home === team ? g.away : g.home)!
    const at = g.r.startTime!.getTime()
    const same = groups.find((x) => x.opponent === opponent && at - x.first <= (SAME_GAME_MS[sport] ?? 12 * HOUR))
    if (same) same.rows.push(g)
    else groups.push({ opponent, first: at, rows: [g] })
  }

  const out: Fixture[] = []
  for (const group of groups) {
    const newest = [...group.rows].sort((a, b) => (b.r.fetchedAt?.getTime() ?? 0) - (a.r.fetchedAt?.getTime() ?? 0))
    const lead = newest[0]!
    const statuses = newest.map((g) => normalizeGameStatus(g.r.status))
    const word = statuses.find((s) => s !== 'unknown') ?? 'unknown'
    if (word === 'cancelled' || word === 'postponed') continue
    const opponent = clubName(sport, group.opponent)
    if (!opponent) continue
    const time = lead.r.startTime!.getTime()
    const age = now.getTime() - time
    const exhibition = group.rows.some((g) => isPreseason(g.r.seasonType)) || (sport === 'MLB' && isSpring(time))
    const over = statuses.includes('final') || age > (LONGEST_GAME_MS[sport] ?? 5 * HOUR)
    out.push({
      at: new Date(time).toISOString(),
      home: lead.home === team,
      opponent,
      week: sport === 'NFL' && !exhibition ? lead.r.week : null,
      timeSet: !standIns.has(time),
      exhibition,
      time,
      over,
      live: !over && (word === 'live' || age >= 0),
    })
  }
  return out.sort((a, b) => a.time - b.time)
}

const page = ({ at, home, opponent, week, timeSet, exhibition }: Fixture): PageGame => ({ at, home, opponent, week, timeSet, exhibition })

export function resolvePageSchedule(args: {
  sport: string
  team: string | null
  /** Every club's games around now, not only his: the NFL rules above need the whole slate. */
  rows: readonly GameRow[]
  /** The NFL regular-season week that is on, or starts within days. Null in preseason, playoffs and summer. */
  week: number | null
  /** The club is off this week and the slate has the shape of a real bye week (`byeStatus`). */
  onBye?: boolean
  now: Date
}): PageSchedule {
  const { sport, rows, now } = args
  const key = clubKey(sport, args.team)
  if (!key || rows.length === 0) return UNKNOWN_SCHEDULE

  const fixtures = clubFixtures(rows, sport, key, now)
  const week = sport === 'NFL' ? args.week : null
  const inWindow = fixtures.filter((f) => {
    if (sport !== 'NFL') return sportsDay(f.time) === sportsDay(now.getTime())
    if (week !== null) return f.week === week
    // Preseason and playoffs have no numbered week to match, so "this week" is the days around now.
    return f.time - now.getTime() <= 7 * DAY && now.getTime() - f.time <= 3 * DAY
  })

  const open = inWindow.find((f) => !f.over)
  if (open) return { state: open.live ? 'live' : 'upcoming', game: page(open), next: null, week }

  const last = inWindow[inWindow.length - 1]
  const after = fixtures.find((f) => !f.over && !f.live && (!last || f.time > last.time))
  const next = after ? page(after) : null
  if (last) return { state: 'done', game: page(last), next, week }
  return { state: sport === 'NFL' && args.onBye ? 'bye' : 'none', game: null, next, week }
}
