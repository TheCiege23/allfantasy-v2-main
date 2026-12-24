import type { MatchupFactRow, WeeklyResultRow } from './weeklyResultRows'

/** Every week a league could be shown on: its synced week, the one after it, and its own calendar's. */
export type WeekMarker = { season: number; weeks: readonly number[] }

/**
 * Drops the history of every team you are not playing this week, before anything is built from it.
 *
 * ⚠ WHY (2026-12-24). The /core home names this week's opponents and sorts the games by how close they look. That
 * needs the scoring history of two teams per league. It was building every game of every team of every season:
 * 122,000 row objects on a 100-league account, on the thread that was also rendering the page.
 *
 * What stays, per league: the weeks it could be shown on, and every season of your team and of whoever it plays in
 * them. A league with no stated week keeps everything, because finding its week is what the rest is read for; so does
 * a league run on AllFantasy.
 *
 * ⚠ `markers` MUST HOLD EVERY WEEK `readWeeklyHistory` CAN CHOOSE. A week it picks that is missing here loses that
 * league's opponent without an error. `home-week-board.test.ts` compares the two over 300 portfolios.
 *
 * The answers for your games are exactly the full read's. Anything about OTHER teams is not: never use this for
 * standings, rivalries or a sample size.
 */
export function rowsForThisWeek(input: {
  results: readonly WeeklyResultRow[]
  facts: readonly MatchupFactRow[]
  /** The league scope a row is filed under, or null when it cannot be placed. */
  scopeOfResult: (platformLeagueId: string) => string | null
  scopeOfFact: (leagueId: string) => string | null
  markers: ReadonlyMap<string, WeekMarker>
  /** "scope:rosterId" for every team you own. */
  mine: { has(key: string): boolean }
}): { results: WeeklyResultRow[]; facts: MatchupFactRow[] } {
  const { markers, mine } = input
  /** null = keep the whole league. */
  const wanted = new Map<string, Set<string> | null>()
  const wantedIn = (scope: string) => {
    let teams = wanted.get(scope)
    if (teams === undefined) {
      teams = markers.has(scope) && !scope.startsWith('native:') ? new Set<string>() : null
      wanted.set(scope, teams)
    }
    return teams
  }
  const near = (scope: string, season: number | null, week: number) => {
    const marker = markers.get(scope)
    return marker != null && season === marker.season && marker.weeks.includes(week)
  }

  const resultScope = new Map<string, string | null>()
  const scopeOfResult = (id: string) => {
    let scope = resultScope.get(id)
    if (scope === undefined) resultScope.set(id, (scope = input.scopeOfResult(id)))
    return scope
  }

  /* Who is in each of this week's games, from either table: an imported history can hold a game the live one lacks. */
  const games = new Map<string, string[]>()
  for (const r of input.results) {
    const scope = scopeOfResult(r.leagueId)
    if (!scope || !wantedIn(scope) || !near(scope, r.seasonYear, r.week)) continue
    if (mine.has(`${scope}:${r.rosterId}`)) wantedIn(scope)!.add(r.rosterId)
    if (r.matchupId == null) continue
    const key = `${scope}|${r.week}|${r.matchupId}`
    const game = games.get(key)
    if (game) game.push(r.rosterId)
    else games.set(key, [r.rosterId])
  }
  const addGame = (scope: string, rosters: readonly string[]) => {
    if (rosters.some((id) => mine.has(`${scope}:${id}`))) for (const id of rosters) wantedIn(scope)!.add(id)
  }
  for (const [key, rosters] of games) addGame(key.slice(0, key.indexOf('|')), rosters)
  for (const f of input.facts) {
    const scope = input.scopeOfFact(f.leagueId)
    if (scope && wantedIn(scope) && near(scope, f.season, f.weekOrPeriod)) addGame(scope, [f.teamA, f.teamB])
  }

  return {
    results: input.results.filter((r) => {
      const scope = scopeOfResult(r.leagueId)
      if (!scope) return false
      const teams = wantedIn(scope)
      return !teams || teams.has(r.rosterId) || near(scope, r.seasonYear, r.week)
    }),
    facts: input.facts.filter((f) => {
      const scope = input.scopeOfFact(f.leagueId)
      if (!scope) return false
      const teams = wantedIn(scope)
      return !teams || teams.has(f.teamA) || teams.has(f.teamB) || near(scope, f.season, f.weekOrPeriod)
    }),
  }
}
