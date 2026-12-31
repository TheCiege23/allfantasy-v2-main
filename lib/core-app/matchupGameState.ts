import { normalizeTeamAbbrev } from '@/lib/team-abbrev'

export type StarterGameState = 'upcoming' | 'live' | 'final' | 'unknown'
type Game = { homeTeam: string; awayTeam: string; status: string | null; startTime: Date | null; fetchedAt: Date; seasonType?: string | null }

/**
 * Each club's newest trusted game row, built from the week's games alone.
 *
 * 🛑 CACHED PER GAMES ARRAY, BECAUSE IT DEPENDS ONLY ON THE GAMES. It was rebuilt inside every
 * `starterGameStates` call — and the all-leagues board calls that once per lineup, both sides of
 * every league: 136 calls on one 65-league account, each re-deriving the same index from the same
 * 96 games. Measured 2026-10-03 against production: ~450–570 ms of one board render, more than the
 * win probabilities, the settings read or any single query on the page.
 *
 * The build itself is now one pass — each team normalized once, an untyped row matched through a
 * (home|away) lookup instead of a scan of every fixture. Same rule, same result, pinned against the
 * previous implementation in `__tests__/core-app/matchup-game-state-index.test.ts`. ⚠ The CACHE is
 * the saving: on a 96-game week the one-pass build measured no faster than the old scan, which only
 * normalized a pair once their kickoffs matched (136 calls: 160 ms before, 25 ms cached, 156 ms
 * uncached).
 *
 * ⚠ KEYED ON THE ARRAY, CHECKED ON ITS LENGTH. Every caller builds its games array once and reads
 * it; an array that grows after a first call is rebuilt. One mutated in place at the same length
 * would read a stale index — nothing does that today, and a caller that needs to should pass a new
 * array.
 */
const clubIndexCache = new WeakMap<readonly Game[], { length: number; byClub: Map<string, Game> }>()

function clubIndex(games: readonly Game[]): Map<string, Game> {
  const hit = clubIndexCache.get(games)
  if (hit && hit.length === games.length) return hit.byClub
  const byClub = buildClubIndex(games)
  clubIndexCache.set(games, { length: games.length, byClub })
  return byClub
}

function buildClubIndex(games: readonly Game[]): Map<string, Game> {
  /*
   * String keys keep the original comparison exactly, including its edge: two names that BOTH fail
   * to normalize compared `null === null`, which matched. `String(null)` keeps that; `undefined`
   * stays distinct from `null`, as `===` had it.
   */
  const norm = games.map((g) => ({ home: normalizeTeamAbbrev(g.homeTeam), away: normalizeTeamAbbrev(g.awayTeam) }))
  const fixtureTimes = new Map<string, number[]>()
  games.forEach((g, i) => {
    if (g.seasonType === null || !g.startTime) return
    const key = `${String(norm[i].home)}|${String(norm[i].away)}`
    const list = fixtureTimes.get(key)
    if (list) list.push(g.startTime.getTime())
    else fixtureTimes.set(key, [g.startTime.getTime()])
  })
  // The live-score writer does not persist seasonType. Its updates are safe
  // only when their clubs and kickoff match a known regular-season fixture.
  const candidates: number[] = []
  games.forEach((g, i) => {
    if (g.seasonType !== null) {
      candidates.push(i)
      return
    }
    if (!g.startTime) return
    const at = g.startTime.getTime()
    const times = fixtureTimes.get(`${String(norm[i].home)}|${String(norm[i].away)}`)
    if (times?.some((t) => Math.abs(at - t) < 60_000)) candidates.push(i)
  })
  // Newest provider row first; a stable sort keeps the input order between equal fetches, as before.
  candidates.sort((a, b) => games[b].fetchedAt.getTime() - games[a].fetchedAt.getTime())
  const byClub = new Map<string, Game>()
  for (const i of candidates) {
    for (const club of [norm[i].home, norm[i].away]) {
      if (club && !byClub.has(club)) byClub.set(club, games[i])
    }
  }
  return byClub
}

/**
 * Each club's game this week — the SAME row `starterGameStates` reads its state from — so a caller that
 * also needs that game's other columns (its final score, for the Matchup board's result line) cannot
 * disagree with the state. Shares `clubIndex`'s cache; the rows come back as passed, extra columns intact.
 */
export function clubGameIndex<G extends Game>(games: readonly G[]): Map<string, G> {
  return clubIndex(games) as Map<string, G>
}

/** A kickoff alone never proves that a game has finished. Newest provider row wins. */
export function starterGameStates(
  players: ReadonlyMap<string, { team: string | null }>,
  games: Game[],
  now = new Date(),
): Map<string, StarterGameState> {
  const byClub = clubIndex(games)
  return new Map([...players].map(([id, player]) => {
    const game = byClub.get(normalizeTeamAbbrev(player.team) ?? '')
    const status = String(game?.status ?? '').toLowerCase()
    let state: StarterGameState = 'unknown'
    if (game && /^(final|finished|completed?|status_final|status_final_ot)$/.test(status)) state = 'final'
    else if (game && now.getTime() - game.fetchedAt.getTime() <= 3_600_000) {
      if (/^(live|in_progress|inprogress|status_in_progress|halftime|status_halftime)$/.test(status)) state = 'live'
      else if (game.startTime && game.startTime > now && /^(scheduled|pre|not_started|status_scheduled)$/.test(status)) state = 'upcoming'
    }
    return [id, state]
  }))
}

const FINAL_STATUS = /^(final|finished|completed?|status_final|status_final_ot)$/

/** A slot nobody played in: what a moved game leaves at its OLD kickoff. Never a live status. */
const UNPLAYED_STATUS = /^(scheduled|pre|not_started|status_scheduled|cancell?ed|postponed|status_cancell?ed|status_postponed)$/

/**
 * Where each starter's real-world game stands THIS fantasy week.
 *
 * 🛑 THIS REPLACES A "NEXT KICKOFF PER CLUB" MAP, WHICH COULD NOT ANSWER THE QUESTION. That map held
 * only FUTURE fixtures, so on a Sunday evening a club whose game had finished was looked up, found
 * its NEXT week's game, and counted as "still to play" — every placed starter read as yet to play,
 * whatever had happened. It also never consulted the matchup's own week. And live rows skipped the
 * count altogether, so "0 left to play" could never appear (audit, 2026-10-02).
 *
 * Read per (season, week) from `SportsGame` under `starterGameStates` — the one-league page's rule:
 * a kickoff alone never proves a game finished; only a final status does.
 *
 * ⚠ ONE WIDENING, FOR A BOARD READ DAYS BEFORE KICKOFF. `starterGameStates` only trusts "scheduled"
 * from a row fetched in the last hour, which is right on game day and leaves Sunday's starters
 * `unknown` on a Friday if the schedule writer last ran on Wednesday. A regular-season fixture for
 * his club in this week, kicking off in the FUTURE and not final, is unambiguous: he has not played.
 * Anything else that `starterGameStates` could not place stays `unknown`.
 */
export function weekGameStates(
  players: ReadonlyMap<string, { team: string | null }>,
  games: Game[],
  now: Date,
): Map<string, StarterGameState> {
  const states = starterGameStates(players, games, now)
  const nextKickoff = new Map<string, Date>()
  for (const g of games) {
    if (g.seasonType !== 'regular' || !g.startTime) continue
    if (FINAL_STATUS.test(String(g.status ?? '').toLowerCase())) continue
    for (const team of [g.homeTeam, g.awayTeam]) {
      const club = normalizeTeamAbbrev(team)
      if (!club) continue
      const prior = nextKickoff.get(club)
      if (!prior || g.startTime < prior) nextKickoff.set(club, g.startTime)
    }
  }
  for (const [id, player] of players) {
    if (states.get(id) !== 'unknown') continue
    const at = nextKickoff.get(normalizeTeamAbbrev(player.team) ?? '')
    if (at && at.getTime() > now.getTime()) states.set(id, 'upcoming')
  }
  return states
}

/**
 * Has every REGULAR-SEASON game of one week been played to a final?
 *
 * 🛑 WHY. A fantasy week's scores read "so far" until the platform's league settings move to the
 * next week — and Sleeper does not do that until Wednesday. On Tuesday 2026-09-29, with every
 * week-3 game final, the home still said "Week 3 · scores so far · 0% win" and Your Week said
 * "−40.8 so far". The schedule already knew: all 16 regular-season week-3 fixtures read `final`
 * in every source. This answers from it, under the same rule as `starterGameStates` — a kickoff
 * alone never proves a game finished; only a final status does.
 *
 * ⚠ REGULAR SEASON ONLY, AND NOT MERELY "seasonType IS NOT NULL". Preseason weeks reuse the
 * numbers 1–4 (`seasonType: 'pre'`), and the live-score writer stores rows with NO seasonType,
 * preseason ones included — measured the same day: `espn_live` held week-3 rows from August.
 * A fixture is a `regular` row; an untyped row only counts as a newer reading of one of them
 * (same clubs, kickoff within a minute), exactly as above.
 *
 * Several sources describe each game and can disagree while one lags, so each fixture is read
 * from its NEWEST row. No regular-season fixture at all means "not known to be finished" — false.
 *
 * ⚠ A MOVED GAME LEAVES ITS OLD KICKOFF BEHIND, and a fixture is keyed on its kickoff, so the old slot
 * reads as a second game that never finishes. Measured 2026-12-30: week 16 had all sixteen games final
 * and still read as unfinished, held open by six old rows of four moved games (`scheduled` in one
 * source, `cancelled` in another). Two clubs meet at most once in a week, so an unplayed slot is
 * answered by a final between the SAME two clubs. Anything else still holds the week open: a live row,
 * an unknown status, or a called-off game with no final of its own.
 *
 * Pass ONE week's games, as every caller does: across weeks, a rematch would answer for its first game.
 */
export function weekFinished(games: Game[]): boolean {
  const key = (g: Game) => {
    const teams = [normalizeTeamAbbrev(g.homeTeam), normalizeTeamAbbrev(g.awayTeam)]
    if (!g.startTime || teams.some((t) => !t)) return null
    return { minute: Math.round(g.startTime.getTime() / 60_000), clubs: [...teams].sort().join('|') }
  }
  const newest = new Map<string, Game>()
  const fixtures = games.filter((g) => g.seasonType === 'regular')
  for (const f of fixtures) {
    const k = key(f)
    if (!k) continue
    const id = `${k.minute}|${k.clubs}`
    for (const g of games) {
      if (g.seasonType !== 'regular' && g.seasonType != null) continue
      const gk = key(g)
      if (!gk || gk.clubs !== k.clubs || Math.abs(gk.minute - k.minute) > 1) continue
      const prior = newest.get(id)
      if (!prior || g.fetchedAt > prior.fetchedAt) newest.set(id, g)
    }
  }
  if (newest.size === 0) return false
  const statusOf = (g: Game) => String(g.status ?? '').toLowerCase()
  const clubsWithFinal = new Set<string>()
  for (const g of newest.values()) if (FINAL_STATUS.test(statusOf(g))) clubsWithFinal.add(key(g)!.clubs)
  return [...newest.values()].every(
    (g) => FINAL_STATUS.test(statusOf(g)) || (UNPLAYED_STATUS.test(statusOf(g)) && clubsWithFinal.has(key(g)!.clubs)),
  )
}
