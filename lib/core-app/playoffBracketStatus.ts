import { rosterIdOf, type SleeperBracketGame } from '@/lib/league-import/sleeper/bracketPlacements'

export type PlayoffBracketStatus = 'clinched' | 'competing' | 'contention' | 'eliminated' | 'champion'

type TitleGame = {
  teams: ReadonlyArray<string | null>
  winner: string | null
  title: boolean
}

export function bracketTeamStatus(team: string, qualified: boolean, games: readonly TitleGame[]): PlayoffBracketStatus | null {
  const mine = games.filter(game => game.teams.includes(team))
  const final = mine.find(game => game.title)
  if (final?.winner === team) return 'champion'
  if (mine.some(game => game.winner && game.winner !== team)) return 'eliminated'
  if (final?.teams.every(Boolean)) return 'contention'
  if (mine.some(game => game.teams.every(Boolean))) return 'competing'
  return qualified || mine.length > 0 ? 'clinched' : null
}

/**
 * The games on the road to the title: the explicit first-place game and every game whose WINNER feeds it.
 * Placement paths (3rd, 5th…) and the losers bracket are not on it. Null without exactly one `p: 1` game.
 */
export function sleeperTitlePath(games: readonly SleeperBracketGame[]): { final: SleeperBracketGame; path: SleeperBracketGame[] } | null {
  const finals = games.filter(game => game.p === 1)
  if (finals.length !== 1) return null
  const final = finals[0]
  const byId = new Map(games.flatMap(game => game.m == null ? [] : [[game.m, game] as const]))
  const path = new Set<SleeperBracketGame>()
  function visit(game: SleeperBracketGame) {
    if (path.has(game) || (game !== final && game.p != null)) return
    path.add(game)
    for (const source of [game.t1_from, game.t2_from]) {
      const feeder = source?.w == null ? undefined : byId.get(source.w)
      if (feeder) visit(feeder)
    }
  }
  visit(final)
  return { final, path: [...path] }
}

/** Your place on the road to the title, with the links Sleeper left out filled in. Placement paths may include their own semifinals. */
export function sleeperBracketStatus(team: number, games: readonly SleeperBracketGame[]): PlayoffBracketStatus | null {
  const title = sleeperTitlePath(games)
  if (!title) return null
  const { final } = title
  const path = [...title.path, ...inferredFeeders(games, title.path).games]
  const titleGames = path.map(game => {
    const teams = [rosterIdOf(game.t1), rosterIdOf(game.t2)]
    const winner = rosterIdOf(game.w)
    return {
      teams: teams.map(id => id == null ? null : String(id)),
      winner: winner != null && teams.every(id => id != null) && teams.includes(winner) ? String(winner) : null,
      title: game === final,
    }
  })
  return bracketTeamStatus(String(team), false, titleGames)
}

/**
 * 🛑 SLEEPER LEAVES SOME FEEDER LINKS OUT, AND THEN THE TITLE PATH STOPS SHORT. Measured on production
 * 2026-12-19, a 6-team `playoff_start_week: 15` league (8ae91ca1) stored round 2 as `{team1: 7, team2: null,
 * team2From: null}` — the bye team seated, the other seat empty, nothing saying which round-1 game fills it —
 * while its final and 3rd-place game DID carry `{w: 3}` / `{l: 3}`. Our importer keeps every link Sleeper
 * sends (`toPlainBracket`); these were never sent. `sleeperTitlePath` follows links, so round 1 never joined
 * the path, and both round-1 teams — PLAYING that week — read as "never on the title path → out".
 *
 * The gap is closed by COUNTING, and only when the count is unambiguous: if round R of the path has N empty
 * seats with no link, and round R − 1 holds exactly N games whose winner is not seated yet, not on the path, not a
 * placement game and not fed by a loser, those N games fill those N seats — in Sleeper's winners bracket
 * nothing else can. A round-(R − 1) game whose winner already sits in a round-R path game is on the path too.
 * Any other count is left alone and reported as `unfilled`, which the alert gate turns into `unknown` — the alert
 * still goes, because silencing a team that is playing is the one failure that gate must never have.
 *
 * ⚠ EVERY READER OF "WHO IS STILL IN IT" NEEDS THIS, NOT ONLY THE ALERTS. It lived in `playoffStake.ts` until
 * 2026-12-27, and the league list, the bracket and the "still in play" count read the short path: a 12-2 team
 * that had won its first playoff game read as eliminated in the middle of its semifinal (production, a9829c4a).
 */
export function inferredFeeders(all: readonly SleeperBracketGame[], titlePath: readonly SleeperBracketGame[]): { games: SleeperBracketGame[]; unfilled: number } {
  const path = new Set(titlePath)
  const added: SleeperBracketGame[] = []
  const emptySeats = (g: SleeperBracketGame) =>
    (rosterIdOf(g.t1) == null && g.t1_from?.w == null ? 1 : 0) + (rosterIdOf(g.t2) == null && g.t2_from?.w == null ? 1 : 0)
  const fromLoser = (g: SleeperBracketGame) => g.t1_from?.l != null || g.t2_from?.l != null
  let unfilled = 0
  const rounds = [...new Set(titlePath.map((g) => g.r).filter((r): r is number => r != null && r > 0))].sort((a, b) => b - a)
  for (let i = 0; i < rounds.length; i++) {
    const round = rounds[i]!
    const here = [...path].filter((g) => g.r === round)
    const seats = here.reduce((n, g) => n + emptySeats(g), 0)
    const seated = new Set(here.flatMap((g) => [rosterIdOf(g.t1), rosterIdOf(g.t2)]).filter((id): id is number => id != null))
    const candidates = all.filter((g) => g.r === round - 1 && !path.has(g) && g.p == null && !fromLoser(g))
    const decidedIn = candidates.filter((g) => rosterIdOf(g.w) != null && seated.has(rosterIdOf(g.w)!))
    // Not played yet, or played with its winner not seated in storage yet: either way it fills an empty seat.
    const waiting = candidates.filter((g) => !decidedIn.includes(g))
    const fills = seats > 0 && seats === waiting.length
    if (!fills) unfilled += seats
    const found = fills ? candidates : decidedIn
    for (const g of found) { path.add(g); added.push(g) }
    // A newly added round may itself have unlinked seats: look at it next.
    if (found.length > 0 && !rounds.includes(round - 1)) rounds.splice(i + 1, 0, round - 1)
  }
  return { games: added, unfilled }
}

