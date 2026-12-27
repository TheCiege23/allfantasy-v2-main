import { storedBracketGames, type SleeperBracketGame } from '@/lib/league-import/sleeper/bracketPlacements'
import { messagesFor } from '@/lib/i18n/messages'
import { dynastyPostseasonMessages } from './messages/dynastyPostseason'
import { opponentIn, type BoardGame, type BoardSlot, type Bracket as BoardBracket, type PlayoffBoard } from './playoffBoardModel'
import { sleeperBracketStatus, type PlayoffBracketStatus } from './playoffBracketStatus'

/** One side of a playoff game. `name` is null while nobody fills it: `source` says which game will. */
export type GameTeam = {
  source?: string
  result?: 'win' | 'loss'
  name: string | null
  seed?: number | null
  record?: string | null
  winner?: boolean
  mine?: boolean
  score?: number | null
}
export type Game = {
  id?: string
  /** The number people see on the card. The words around it are the screen's, in its language. */
  no?: number | null
  complete?: boolean
  bye?: boolean
  live?: boolean
  sources?: string[]
  placement?: number | null
  /** Off the road to the title, for a place the platform did not name. */
  side?: boolean
  round: number
  weeks?: number[]
  teams: GameTeam[]
}
/** Where you stand, as facts; the sentence is the screen's (`standingLine`). */
export type Standing = {
  in: 'championship' | 'consolation' | 'none'
  status: 'playing' | 'waiting' | 'placement' | 'out' | 'won'
  weeks: number[]
  opponent: string | null
  winsToTitle: number | null
  place: number | null
  /** Who you could meet next if you win. */
  next: string[]
  lostTo: string | null
}
export type Projection = {
  championship: Game[]
  consolation: Game[]
  /** Your seed today, and whether it would rest in round one. Null seed: your team is not known here. */
  seed: number | null
  bye: boolean
  spots: number
}
export type Postseason = {
  championship: Game[]
  consolation: Game[]
  status: PlayoffBracketStatus | null
  deadline: number | null
  week: number | null
  spots: number | null
  start: number | null
  seed: number | null
  /** The bracket today's standings would make, before the real one exists. Never read as a result. */
  projected?: Projection | null
  standing?: Standing | null
}

export function importedBrackets(structure: unknown, names: Map<string, string>, mine: string | null) {
  const data = structure as { losersBracket?: unknown } | null
  const upper = storedBracketGames(structure)
  const lower = storedBracketGames({ winnersBracket: data?.losersBracket })
  const games = (rows: SleeperBracketGame[]): Game[] => rows.map(g => {
    const team = (id: number | null | undefined, from: SleeperBracketGame['t1_from']): GameTeam => ({
      name: id != null ? names.get(String(id)) ?? 'Roster ' + id : null,
      ...(id == null && from?.w != null ? { source: String(from.w), result: 'win' as const } :
        id == null && from?.l != null ? { source: String(from.l), result: 'loss' as const } : {}),
      mine: id != null && String(id) === mine,
      winner: id != null && id === g.w,
    })
    const sources = [g.t1_from, g.t2_from].flatMap(from => {
      const source = from?.w ?? from?.l
      return source == null ? [] : [String(source)]
    })
    return { id: g.m == null ? undefined : String(g.m), no: g.m ?? null, sources, placement: g.p, round: g.r ?? 1,
      teams: [team(g.t1, g.t1_from), team(g.t2, g.t2_from)] }
  })
  const consolation = lower.some(g => mine != null && [g.t1, g.t2].some(id => String(id) === mine))
  return {
    championship: games(upper),
    consolation: games(lower),
    status: mine ? sleeperBracketStatus(Number(mine), upper) ?? (consolation ? 'eliminated' as const : null) : null,
  }
}

/* ── The playoff board, as this screen draws it ── */

function gamesFromBracket(bracket: BoardBracket | null): Game[] {
  if (!bracket) return []
  const team = (slot: BoardSlot, g: BoardGame): GameTeam => ({
    name: slot.team?.name ?? null,
    ...(slot.team ? { seed: slot.team.seed, record: slot.team.record, mine: slot.team.isYou, winner: slot.team.id === g.winnerId } : {}),
    ...(slot.from ? { source: slot.from.game, result: slot.from.kind === 'winner' ? 'win' as const : 'loss' as const } : {}),
    score: slot.score,
  })
  const game = (g: BoardGame, side: boolean): Game => ({
    id: g.key, no: Number(g.key.replace(/\D/g, '')) || null,
    complete: g.winnerId != null, live: g.state === 'live', sources: g.sources,
    placement: g.place, ...(side && g.place == null ? { side: true } : {}),
    round: g.round, weeks: g.weeks, teams: [team(g.a, g), team(g.b, g)],
  })
  return [...bracket.rounds.flatMap(r => r.games.map(g => game(g, false))), ...bracket.placements.map(g => game(g, true))]
}

/**
 * A board turned into what this screen reads. A projected board only ever fills `projected`: today's
 * standings are not a result, and nothing downstream may read them as "in" or "out".
 */
export function postseasonFromBoard(board: PlayoffBoard): Pick<Postseason, 'championship' | 'consolation' | 'status' | 'projected' | 'standing'> {
  const championship = gamesFromBracket(board.championship)
  const consolation = gamesFromBracket(board.consolation)
  const you = board.you
  if (board.state === 'projected') {
    const seed = you?.seed ?? null
    return {
      championship: [], consolation: [], status: null, standing: null,
      projected: { championship, consolation, seed, spots: board.teamCount,
        bye: board.championship.rounds[0]?.byes.some(t => t.isYou) ?? false },
    }
  }
  // Not in a bracket we worked out ourselves proves nothing: only a published one says you are out.
  if (!you || (you.in === 'none' && !board.published)) return { championship, consolation, status: null, projected: null, standing: null }
  const title = you.next?.place === 1 && opponentIn(you.next)?.team != null
  const status: PlayoffBracketStatus = you.in !== 'championship' ? 'eliminated'
    : you.status === 'won' ? 'champion'
    : you.status === 'playing' ? (title ? 'contention' : 'competing')
    : you.status === 'waiting' ? 'clinched' : 'eliminated'
  return {
    championship, consolation, status, projected: null,
    standing: {
      in: you.in, status: you.status,
      // Through to a round nobody is paired in yet: that round's weeks, so the line can still say when.
      weeks: you.next?.weeks ?? (you.status === 'waiting' ? board.championship.rounds.at(-(you.winsToTitle ?? 1))?.weeks ?? [] : []),
      opponent: you.next ? opponentIn(you.next)?.team?.name ?? null : null,
      winsToTitle: you.winsToTitle, place: you.next?.place ?? null,
      next: you.afterNext?.opponents.map(t => t.name) ?? [],
      lostTo: you.lostTo?.name ?? null,
    },
  }
}

/* ── Words ── */

type Copy = typeof dynastyPostseasonMessages.en
const copyFor = (language?: string | null): Copy => messagesFor(dynastyPostseasonMessages, language)

/** "Championship final", "3rd-place game", or null for an ordinary round. */
export function gameTitle(game: Game, lower: boolean, m: Copy): string | null {
  if (game.placement === 1) return lower ? m.consolationFinal : m.championshipFinal
  if (game.placement) return m.placeGame(game.placement)
  return game.side ? m.sideGame : null
}

/**
 * Who a side is, or who it is waiting on.
 *
 * ⚠ IN THE LOWER BRACKET IT NEVER SAYS "WINNER OF". In a toilet bowl the LOSER moves on, and the platform's
 * stored bracket does not say which kind it is.
 */
export function teamLabel(team: GameTeam, lower: boolean, m: Copy, bye = false): string {
  if (team.name) return team.name
  if (bye) return m.bye
  if (!team.source) return m.open
  const no = team.source.replace(/\D/g, '') || team.source
  return lower ? m.fromGame(no) : team.result === 'loss' ? m.loserOf(no) : m.winnerOf(no)
}

/** One sentence on where you are in the bracket, from facts the platform published. */
export function standingLine(s: Standing, m: Copy): string {
  const when = m.weeks(s.weeks)
  if (s.status === 'won') return s.in === 'championship' ? m.lineChampion : m.lineLowerDone
  if (s.in === 'none') return m.lineMissed
  if (s.status === 'out') return m.lineOut(s.in === 'championship' ? s.lostTo : null)
  if (s.in === 'consolation') return s.opponent ? m.lineLower(when, s.opponent) : m.lineLowerWaiting(when)
  if (s.status === 'placement') return m.linePlacement(when, s.place)
  const wins = s.winsToTitle ?? 1
  const line = s.opponent ? m.linePlaying(when, s.opponent, wins) : m.lineWaiting(when, wins)
  return s.next.length ? `${line} ${m.lineNext(s.next)}` : line
}

/* ── The plan ── */

// A title elimination can coexist with an active consolation or placement game.
function activeGame(games: Game[]) {
  const latest = games.filter(g => g.teams.some(t => t.mine)).sort((a, b) => b.round - a.round)[0]
  return latest && !latest.complete && !latest.teams.some(t => t.winner) ? latest : null
}

function pathAfter(game: Game, games: Game[], lower: boolean, m: Copy) {
  if (!game.id) return ''
  const steps = (['win', 'loss'] as const).flatMap(result => {
    const next = games.find(g => g.round > game.round && g.teams.some(t => t.source === game.id && t.result === result))
    if (!next) return []
    const other = next.teams.find(t => t.source !== game.id)
    const known = other && (other.name || (other.source && !lower)) ? teamLabel(other, lower, m) : null
    const title = gameTitle(next, lower, m)
    return [{ result, text: m.game(next.no ?? null) + (title ? ' · ' + title : '') + (known ? m.versus(known) : '') }]
  })
  // Which result sends you where is only certain in the title bracket: see `teamLabel`.
  if (lower) return steps.length ? m.pathEither(steps.map(s => s.text)) : ''
  return steps.map(s => (s.result === 'win' ? m.pathWin(s.text) : m.pathLoss(s.text))).join(' ')
}

/** Four lines: the goal, then what to do about your roster, waivers and the bracket. */
export function warPlan(data: Postseason, language?: string | null): string[] {
  const m = copyFor(language)
  const { status, week, start, spots, seed } = data
  if (status === 'champion') return [m.goalWon, m.wonRoster, m.wonWaivers]
  const lower = activeGame(data.consolation)
  const game = lower ?? activeGame(data.championship)
  if (game) {
    const placement = (game.placement != null && game.placement > 1) || game.side === true
    const out = status === 'eliminated'
    const draw = lower ? m.drawConsolation : placement || out ? m.drawPlacement : m.drawChampionship
    const stage = placement ? (game.placement ? m.place(game.placement) : m.sideGame)
      : game.placement === 1 || (!lower && status === 'contention') ? m.stageFinal : m.round(game.round)
    const opponent = game.teams.find(t => !t.mine)?.name
    const path = pathAfter(game, lower ? data.consolation : data.championship, Boolean(lower), m)
    return [
      draw + ' · ' + stage + (game.bye ? ' · ' + m.bye : opponent ? m.versus(opponent) : ' · ' + m.opponentPending),
      game.bye ? m.byeRoster : m.playRoster,
      lower || placement || out ? m.lowerWaivers : m.titleWaivers,
      path || (lower || placement ? m.lowerPath : m.titlePath),
    ]
  }
  if (status === 'eliminated') return [m.goalNextSeason, m.outRoster, m.outWaivers]
  if (status === 'clinched') return [m.goalClinched, m.clinchedRoster, m.clinchedWaivers]
  if (status === 'competing' || status === 'contention') return [status === 'contention' ? m.goalTitle : m.goalAdvance, m.advanceRoster, m.advanceWaivers]
  if (week && start && week >= start) return [m.goalConfirm, m.confirmRoster, m.confirmWaivers]
  return [seed && spots ? m.goalSeed(seed, spots) : m.goalPrepare, m.prepareRoster, m.prepareWaivers]
}
