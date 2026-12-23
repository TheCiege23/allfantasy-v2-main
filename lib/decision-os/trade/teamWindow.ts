/**
 * Is this team playing for this season or for the next ones, and what that makes this season's points worth to it.
 *
 * Owner's decision, 2026-12-22: contending or rebuilding moves the letter, with the reason shown. Until then the
 * standings were a sentence beside a letter they could not change, so a last-place team that sold a veteran for a
 * 1st and the first-place team that bought him were graded as one winner and one loser.
 *
 * THE RULE. A player's value is split into this season and later seasons (`TradeGradeLine.nowShare`). This season's
 * part is weighted by where the team stands; later seasons are never touched:
 *   contending   ×1.25   clear of the last playoff spot
 *   rebuilding   ×0.75   behind it
 *   out          ×0.5    the regular season is over and they missed: the points cannot be used, but the player can
 *                        still be traded, so his season is not worth nothing
 * A team near the cut, or with fewer than three games played, is not weighted: either direction would be a guess.
 *
 * ⚠ THE SIZES ARE SET, NOT LEARNED, AND THAT IS ON PURPOSE. What contenders and rebuilders actually paid was read on
 * 2026-12-22 (`postureMarketLearner.ts`): contenders paid 16% over middle teams for veterans in 1QB leagues and 20%
 * under in superflex, and rebuilders paid the most for veterans in both. It contradicts itself and the owner's
 * rule (need, not want), so the learned contend/rebuild premium is not applied in a grade that uses this window.
 *
 * PURE.
 */
import { assessContention } from '@/lib/trade-intel/contention'

export type TeamWindowStatus = 'contending' | 'rebuilding' | 'out'

export type TeamWindow = {
  status: TeamWindowStatus
  /** What this season's part of a player's value is multiplied by for this team. */
  nowWeight: number
  /** "3rd of 12, 2 games clear of the last playoff spot". Null when the manager's own goal decided it. */
  standing: string | null
  /** `manager` is the goal a manager saved for themselves: never shown to the other team. */
  source: 'standings' | 'manager'
}

export const NOW_WEIGHT: Record<TeamWindowStatus, number> = { contending: 1.25, rebuilding: 0.75, out: 0.5 }

/** Games played before a record says anything. */
export const WINDOW_MIN_GAMES = 3
/** With no playoff line to measure from, a record this good or bad speaks for itself. */
const CONTEND_WIN_RATE = 0.6
const REBUILD_WIN_RATE = 0.4
/** Category leagues count every category as a win, so records run past 30; they are read on a season of about this many. */
const CATEGORY_RECORD_GAMES = 30
const READ_AS_GAMES = 15

export type WindowTeam = {
  id: string
  wins: number
  losses: number
  ties: number
  pointsFor: number
  rank: number | null
}

export type WindowFormat = 'head-to-head' | 'categories' | 'roto' | 'season-points' | 'elimination'

export function ordinal(n: number): string {
  const rest = n % 100
  if (rest >= 11 && rest <= 13) return `${n}th`
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

const windowOf = (status: TeamWindowStatus, standing: string | null, source: TeamWindow['source'] = 'standings'): TeamWindow =>
  ({ status, nowWeight: NOW_WEIGHT[status], standing, source })

/** Best first: the platform's own ranks when every team has a different one, otherwise record, then points for. */
function rankedTeams(teams: readonly WindowTeam[]): WindowTeam[] {
  const complete = teams.every((t) => t.rank != null) && new Set(teams.map((t) => t.rank)).size === teams.length
  return [...teams].sort(complete
    ? (a, b) => a.rank! - b.rank!
    : (a, b) => b.wins + b.ties / 2 - (a.wins + a.ties / 2) || b.pointsFor - a.pointsFor)
}

export function windowFromStandings(args: {
  teams: readonly WindowTeam[]
  teamId: string
  format: WindowFormat
  /** Teams that make the playoffs, when the league says. */
  playoffSpots: number | null
  /** The regular season has been played out. */
  regularSeasonOver?: boolean
}): TeamWindow | null {
  const { teams, format } = args
  if (format === 'elimination' || teams.length < 2) return null
  const ranked = rankedTeams(teams)
  const at = ranked.findIndex((t) => t.id === args.teamId)
  if (at < 0) return null
  const me = ranked[at]!
  const place = `${ordinal(at + 1)} of ${ranked.length}`

  if (format === 'roto' || format === 'season-points') {
    // No playoff line to be inside or outside: the top and bottom thirds of a table that has started moving.
    if (me.rank == null || !ranked.some((t) => t.pointsFor > 0)) return null
    const third = Math.floor(ranked.length / 3)
    if (third < 1) return null
    return at < third ? windowOf('contending', place) : at >= ranked.length - third ? windowOf('rebuilding', place) : null
  }

  const games = me.wins + me.losses + me.ties
  if (games < WINDOW_MIN_GAMES) return null
  const spots = args.playoffSpots
  if (spots != null && spots >= 1 && spots < ranked.length) {
    const scale = games > CATEGORY_RECORD_GAMES ? READ_AS_GAMES / games : 1
    const state = assessContention({
      standings: ranked.map((t, i) => ({ teamId: t.id, wins: t.wins * scale, losses: t.losses * scale, ties: t.ties * scale, rank: i + 1 })),
      teamId: me.id,
      playoffSpots: spots,
      // One week in the past is how `assessContention` is told the regular season is over.
      seasonWeeks: args.regularSeasonOver ? 1 : null,
      currentWeek: args.regularSeasonOver ? 2 : null,
      calendarElimination: false,
    })
    if (!state) return null
    if (state.eliminated) return windowOf('out', place)
    const line = ranked[spots - 1]!
    const gap = Math.abs(line.wins + line.ties / 2 - (me.wins + me.ties / 2))
    const by = `${gap} game${gap === 1 ? '' : 's'}`
    if (state.posture === 'contending') return windowOf('contending', args.regularSeasonOver ? `${place}, made the playoffs` : `${place}, ${by} clear of the last playoff spot`)
    if (state.posture === 'selling') return windowOf('rebuilding', `${place}, ${by} behind the last playoff spot`)
    return null
  }
  const rate = (me.wins + me.ties / 2) / games
  const record = `${me.wins}–${me.losses}${me.ties ? `–${me.ties}` : ''}`
  if (rate >= CONTEND_WIN_RATE) return windowOf('contending', `${place}, ${record}`)
  if (rate <= REBUILD_WIN_RATE) return windowOf('rebuilding', `${place}, ${record}`)
  return null
}

/**
 * The manager's own saved goal over the standings, except that a team already out cannot use this season's points
 * whatever it is going for. `balanced` means "do not lean either way".
 */
export function windowForManager(standings: TeamWindow | null, goal: 'win-now' | 'balanced' | 'rebuild' | null): TeamWindow | null {
  if (!goal || standings?.status === 'out') return standings
  if (goal === 'balanced') return null
  return windowOf(goal === 'win-now' ? 'contending' : 'rebuilding', null, 'manager')
}

/** The one sentence a manager reads. */
export function windowSentence(window: TeamWindow, who: 'you' | 'they'): string {
  const [They, are, them] = who === 'you' ? ['You', 'You’re', 'you'] : ['They', 'They’re', 'them']
  const why = window.standing ? ` (${window.standing})` : ''
  const effect = window.status === 'contending'
    ? `this season’s points count 25% more for ${them}`
    : window.status === 'rebuilding'
      ? `this season’s points count 25% less for ${them}`
      : `this season’s points count half for ${them}`
  if (window.source === 'manager') {
    return `${They} set this team to ${window.status === 'contending' ? 'win now' : 'rebuild'}, so ${effect}.`
  }
  const state = window.status === 'contending' ? 'contending' : window.status === 'rebuilding' ? 'outside the playoff spots' : 'out of the playoffs'
  return `${are} ${state}${why}, so ${effect}.`
}
