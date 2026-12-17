import type { OpponentRank } from '@/lib/redraft/nflRosterOutlookModel'

/**
 * What the Matchup tab shows around a starter beyond his number: why he is out, how hard his opponent
 * is, the forecast, who sits on injured reserve, and the whole series against this manager.
 *
 * PURE — shared by the preview (/core/matchup), the league page (/league/<id>) and their tests, so the
 * two screens read one rule. The reads are in `matchupExtras.ts`.
 */

export type CellWeather = {
  indoors: boolean
  symbol: string
  conditionLabel: string | null
  temperatureF: number | null
  windSpeedMph: number | null
  precipChancePct: number | null
}

export type StatusCode = 'IR' | 'OUT' | 'D' | 'Q' | 'GTD' | 'DTD' | 'PUP' | 'NFI' | 'SUS' | 'INJ'

/** Why a player may not play, in a form both languages can spell out. */
export type PlayerStatusTag = {
  code: StatusCode
  /** The feed's own body part or reason ("Knee"), when it gave one. */
  detail: string | null
}

/** A player in a reserve (IR) or taxi slot: on the roster, never in the score. */
export type ReservePlayer = {
  playerId: string
  sleeperId: string | null
  name: string | null
  position: string | null
  team: string | null
  imageUrl: string | null
  status: PlayerStatusTag | null
}

export type ReserveSide = { ir: ReservePlayer[]; taxi: ReservePlayer[] }

export type MatchupReserve = {
  you: ReserveSide
  opponent: ReserveSide
  /** How many IR / taxi slots the league gives a team, when its settings say. */
  irSlots: number | null
  taxiSlots: number | null
}

export type SeriesGame = { season: number; week: number; you: number; them: number; playoff: boolean }

export type SeriesSeason = { season: number; wins: number; losses: number; ties: number; games: SeriesGame[] }

export type MatchupSeries = {
  wins: number
  losses: number
  ties: number
  /** Newest season first; only seasons the two actually met. */
  seasons: SeriesSeason[]
  /** The seasons this league has results on file for — what "all-time" is measured over. */
  firstSeason: number
  lastSeason: number
  /** The season on screen, so "this year" can be said apart from "all-time". */
  currentSeason: number
  avgYou: number | null
  avgThem: number | null
  /** The run you are on against them: `{ result: 'W', count: 2 }`. Null with no meetings. */
  streak: { result: 'W' | 'L' | 'T'; count: number } | null
  /** Your best and worst nights against them. */
  biggestWin: SeriesGame | null
  worstLoss: SeriesGame | null
  /** `managers`: past seasons are matched to the person. `teams`: to the team slot, whoever ran it. */
  matchedBy: 'managers' | 'teams'
}

export type FactRow = {
  season: number | null
  weekOrPeriod: number
  teamA: string
  teamB: string
  scoreA: number
  scoreB: number
}

export type SeriesWeekRow = { season: number; week: number; you: number; them: number }

/**
 * The whole series between two teams: this season's weekly results plus every earlier season's stored
 * games.
 *
 * ⚠ THE WEEKLY ROW WINS A WEEK BOTH SOURCES HOLD. It is the one the live sync rewrites; the history
 * table holds a copy that can be a day behind. The week on screen is left out: it is being played.
 * A 0–0 row is a scheduled game, never a tie.
 */
export function buildMatchupSeries(args: {
  mine: string
  facts: readonly FactRow[]
  weekly: readonly SeriesWeekRow[]
  exclude: { season: number; week: number }
  /** Every season with results on file in this league, met or not. */
  seasonsOnFile: readonly number[]
  /** First playoff week by season, so a playoff meeting can say so. */
  playoffStartBySeason?: ReadonlyMap<number, number>
  matchedBy: 'managers' | 'teams'
}): MatchupSeries {
  const byWeek = new Map<string, SeriesWeekRow>()
  for (const f of args.facts) {
    if (f.season == null) continue
    const mineIsA = f.teamA === args.mine
    byWeek.set(`${f.season}:${f.weekOrPeriod}`, {
      season: f.season,
      week: f.weekOrPeriod,
      you: mineIsA ? f.scoreA : f.scoreB,
      them: mineIsA ? f.scoreB : f.scoreA,
    })
  }
  for (const w of args.weekly) byWeek.set(`${w.season}:${w.week}`, w)

  const games: SeriesGame[] = [...byWeek.values()]
    .filter((g) => !(g.season === args.exclude.season && g.week === args.exclude.week))
    .filter((g) => g.you !== 0 || g.them !== 0)
    .sort((a, b) => b.season - a.season || b.week - a.week)
    .map((g) => {
      const start = args.playoffStartBySeason?.get(g.season)
      return { ...g, playoff: start != null && g.week >= start }
    })

  const tally = (list: readonly SeriesGame[]) => ({
    wins: list.filter((g) => g.you > g.them).length,
    losses: list.filter((g) => g.you < g.them).length,
    ties: list.filter((g) => g.you === g.them).length,
  })

  const seasons: SeriesSeason[] = []
  for (const g of games) {
    const last = seasons[seasons.length - 1]
    if (last?.season === g.season) last.games.push(g)
    else seasons.push({ season: g.season, wins: 0, losses: 0, ties: 0, games: [g] })
  }
  for (const s of seasons) Object.assign(s, tally(s.games))

  let streak: MatchupSeries['streak'] = null
  if (games.length) {
    const result = seriesResult(games[0]!)
    let count = 0
    while (count < games.length && seriesResult(games[count]!) === result) count += 1
    streak = { result, count }
  }
  const margin = (g: SeriesGame) => g.you - g.them
  const best = games.length ? games.reduce((a, b) => (margin(b) > margin(a) ? b : a)) : null
  const worst = games.length ? games.reduce((a, b) => (margin(b) < margin(a) ? b : a)) : null
  const mean = (pick: (g: SeriesGame) => number) =>
    games.length ? Math.round((games.reduce((n, g) => n + pick(g), 0) / games.length) * 10) / 10 : null

  const onFile = [...new Set([...args.seasonsOnFile, ...games.map((g) => g.season), args.exclude.season])]
  return {
    ...tally(games),
    seasons,
    firstSeason: Math.min(...onFile),
    lastSeason: Math.max(...onFile),
    currentSeason: args.exclude.season,
    avgYou: mean((g) => g.you),
    avgThem: mean((g) => g.them),
    streak,
    biggestWin: best && margin(best) > 0 ? best : null,
    worstLoss: worst && margin(worst) < 0 ? worst : null,
    matchedBy: args.matchedBy,
  }
}

export function seriesResult(g: Pick<SeriesGame, 'you' | 'them'>): 'W' | 'L' | 'T' {
  return g.you > g.them ? 'W' : g.you < g.them ? 'L' : 'T'
}

/** A reason short enough to sit beside a name: a body part, not a paragraph or a repeat of the status. */
function shortDetail(type: string | null | undefined, status: string): string | null {
  const t = type?.trim()
  if (!t || t.length > 24 || !/[a-z]/i.test(t) || t.toLowerCase() === status.trim().toLowerCase()) return null
  if (/^(injury|unknown|undisclosed|other|none|n\/a|out|questionable|doubtful|ir|active)$/i.test(t)) return null
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/**
 * A feed's designation, reduced to the code a fantasy manager reads. Null for a healthy word.
 *
 * ⚠ IR AND OUT ARE DIFFERENT ANSWERS. "Out" is this week; injured reserve is weeks. The board printed
 * OUT for both, so a starter on IR looked like one who might be back next Sunday.
 */
export function playerStatusTag(status: string | null | undefined, type?: string | null): PlayerStatusTag | null {
  const raw = status?.trim()
  if (!raw) return null
  const s = raw.toLowerCase().replace(/\./g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  const tag = (code: StatusCode): PlayerStatusTag => ({ code, detail: shortDetail(type, raw) })
  if (['', 'active', 'act', 'healthy', 'na', 'n a', 'none', 'unrevealed', 'unknown'].includes(s)) return null
  if (/\bir\b|\bil\b|injured (reserve|list)/.test(s)) return tag('IR')
  if (/\bpup\b|physically unable/.test(s)) return tag('PUP')
  if (/\bnfi\b|non football/.test(s)) return tag('NFI')
  if (/\bsuspen|\bsusp?\b/.test(s)) return tag('SUS')
  if (/game time|\bgtd\b/.test(s)) return tag('GTD')
  if (/\bout\b|did not play/.test(s)) return tag('OUT')
  if (/\bdoubtful\b/.test(s) || s === 'd') return tag('D')
  if (/\bquestionable\b/.test(s) || s === 'q') return tag('Q')
  if (/day to day/.test(s) || s === 'dtd') return tag('DTD')
  // A bare body part ("Hamstring"): on the report, with no word attached yet.
  return { code: 'INJ', detail: shortDetail(type, raw) ?? shortDetail(raw, '') }
}

/** The codes that mean he will not play. */
export function cannotPlay(tag: PlayerStatusTag | null | undefined): boolean {
  return tag != null && ['IR', 'OUT', 'PUP', 'NFI', 'SUS'].includes(tag.code)
}

/** How a status reads at a glance: red cannot (or very likely will not) play, amber might not. */
export function statusTone(tag: PlayerStatusTag): 'out' | 'risk' {
  return cannotPlay(tag) || tag.code === 'D' ? 'out' : 'risk'
}

/** Sports played outdoors often enough for a forecast to mean something. */
export function weatherMatters(sport: string | null | undefined): boolean {
  return ['NFL', 'NCAAF', 'MLB', 'SOCCER'].includes(String(sport ?? 'NFL').toUpperCase())
}

/** A forecast worth a second look: rain likely, strong wind, snow, or freezing. */
export function weatherIsBad(w: CellWeather | null | undefined): boolean {
  if (!w || w.indoors) return false
  return (w.precipChancePct ?? 0) >= 50 || (w.windSpeedMph ?? 0) >= 15 || (w.temperatureF ?? 60) <= 25 || w.symbol === '❄'
}

export type { OpponentRank }
