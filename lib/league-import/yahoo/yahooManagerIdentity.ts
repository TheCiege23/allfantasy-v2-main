/**
 * Who a Yahoo manager is, and which team is the signed-in account's.
 *
 * 🛑 YAHOO HIDES EVERY MANAGER'S `guid` BEHIND ONE STRING, AND THAT STRING IS NOT AN IDENTITY.
 * Measured in production 2026-12-23, on the first league imported through Yahoo's API: all ten
 * teams came back with `guid: "--hidden--"`. The importer stored it as each team's manager id, so
 * ten different people became one manager, and everything that reads a manager id went wrong at once:
 *
 *   - the importer's own id was also `--hidden--`, so the bootstrap claimed ALL TEN teams for them;
 *   - "which team is mine" was the first team carrying that guid, not the importer's team, and the
 *     commissioner check read that team's flag;
 *   - one roster (the first-place team's, because standings come first) was keyed by the importer's
 *     account, so every "my roster" read showed another manager's players;
 *   - the activity ingest attributed every team's moves to the one account behind the placeholder;
 *   - a second league-mate importing the same league would have been matched to whichever team came
 *     first.
 *
 * Nothing failed. The import said it worked.
 *
 * TWO RULES, AND EVERY YAHOO READER GOES THROUGH THEM:
 *
 * 1. The placeholder is never an id and never a name (`realYahooValue`). A manager with no real
 *    guid is keyed by their TEAM (`yahooManagerKey`), which is unique across Yahoo and names
 *    exactly one row. The league-local `manager_id` ("1" to "12") is deliberately not used: it
 *    repeats in every league, and a manager id is read across leagues
 *    (`lib/trade-intel/managerPremium.ts`).
 *
 * 2. The signed-in account's team comes from Yahoo's own markers, never from comparing guids that
 *    Yahoo may hide: `is_owned_by_current_login` on the team, `is_current_login` on one of its
 *    managers. A real guid match is the fallback, and the account's own team list
 *    (`users;use_login=1/games.../teams`) is the last one. If none of them names exactly one team,
 *    the answer is "unknown", not a guess.
 *
 * ⚠ NOTHING HERE IS CONFIRMED BY A REAL RESPONSE. `is_owned_by_current_login` and the user's team
 * list come from the source of PyPI `yahoo_fantasy_api`; `is_current_login` comes from memory of
 * Yahoo's guide, and no source read for this change shows it. That is why there are several signals
 * and why "unknown" is refused. contracts/yahoo/GAPS.md, Y-04, says what is still open.
 */

/** What Yahoo writes in place of a nickname or a guid the manager has not shared with this app. */
export const YAHOO_HIDDEN_VALUE = '--hidden--'

export function isYahooHiddenValue(value: unknown): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === YAHOO_HIDDEN_VALUE
}

/** A string Yahoo actually told us: trimmed, non-empty, and not the privacy placeholder. */
export function realYahooValue(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || isYahooHiddenValue(text)) return null
  return text
}

/**
 * The key a Yahoo team's manager is stored under: `LeagueTeam.platformUserId`, a roster's
 * `source_manager_id`, the activity ingest's manager key, and the import gate's answer for the
 * signed-in account. ONE function, because the bootstrap claims a team by comparing the gate's
 * answer with the roster's key, and two spellings of this rule is how a claim misses its team.
 */
export function yahooManagerKey(team: { teamKey: string; managerGuid?: string | null }): string {
  return realYahooValue(team.managerGuid) ?? team.teamKey
}

function isTruthyFlag(value: unknown): boolean {
  if (value === true) return true
  const normalized = String(value ?? '').trim().toLowerCase()
  return normalized === '1' || normalized === 'true' || normalized === 'yes'
}

/**
 * Does Yahoo mark this team as the signed-in account's? `team` is one team entity with its fragments
 * already merged; `managers` are that team's manager entries.
 */
export function isYahooTeamOwnedByCurrentLogin(
  team: Record<string, unknown>,
  managers: ReadonlyArray<Record<string, unknown>>,
): boolean {
  return isTruthyFlag(team.is_owned_by_current_login) || managers.some((manager) => isTruthyFlag(manager.is_current_login))
}

export type YahooViewerSignal = 'yahoo_marker' | 'guid' | 'user_team_list' | 'user_team_list_all_games'

/**
 * Which team is the signed-in account's, from the signals already in hand. Returns `null` when they
 * do not name exactly one team: the caller then asks Yahoo for the account's own team list.
 *
 * A marker on MORE than one team is treated as no answer rather than "the first one". One Yahoo
 * account holds one team in a league, so two marked teams means the response is not what we think
 * it is, and guessing is how the importer came to own a stranger's team.
 */
export function resolveYahooViewerTeam(args: {
  teamKeys: readonly string[]
  /** Team keys Yahoo marked as owned by the signed-in account. */
  markedTeamKeys: ReadonlySet<string>
  /** The signed-in account's guid, already passed through `realYahooValue`. */
  loggedInGuid: string | null
  /** Each team's manager guid, already passed through `realYahooValue`. */
  guidByTeamKey: ReadonlyMap<string, string | null>
}): { teamKey: string; signal: YahooViewerSignal } | null {
  const marked = args.teamKeys.filter((teamKey) => args.markedTeamKeys.has(teamKey))
  if (marked.length === 1) return { teamKey: marked[0]!, signal: 'yahoo_marker' }
  if (marked.length > 1) return null

  const guid = realYahooValue(args.loggedInGuid)
  if (!guid) return null
  const byGuid = args.teamKeys.filter((teamKey) => realYahooValue(args.guidByTeamKey.get(teamKey)) === guid)
  return byGuid.length === 1 ? { teamKey: byGuid[0]!, signal: 'guid' } : null
}

/**
 * How much of a team-list response is walked. The all-games list holds an account's whole Yahoo
 * history, and a team missed here is a real member refused, so the limit sits far above any honest
 * response. It is there only so that an enormous body cannot tie up the server.
 */
export const YAHOO_TEAM_LIST_NODE_LIMIT = 200_000

/**
 * Every team in `leagueKey` among the team keys of a `users;use_login=1/.../teams` response.
 *
 * Yahoo scopes that resource to the signed-in account, so every team key in it is one of theirs.
 * The walk is deliberately shape-blind (any `team_key` string, at any depth): the layout is taken
 * from published clients, not from a capture, and "which keys are in this response" does not depend
 * on how they are nested. Bounded, so a hostile or enormous body cannot run it away.
 */
export function yahooOwnTeamKeysInLeague(body: unknown, leagueKey: string): string[] {
  const prefix = `${leagueKey}.t.`
  const found = new Set<string>()
  const stack: unknown[] = [body]
  let visited = 0
  while (stack.length > 0 && visited < YAHOO_TEAM_LIST_NODE_LIMIT) {
    const node = stack.pop()
    visited++
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item)
      continue
    }
    if (!node || typeof node !== 'object') continue
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === 'team_key' && typeof value === 'string' && value.startsWith(prefix)) found.add(value)
      else if (value && typeof value === 'object') stack.push(value)
    }
  }
  return [...found]
}

/** The ONE team the account holds in `leagueKey`, or null when the list names none, or more than one. */
export function yahooOwnTeamKeyInLeague(body: unknown, leagueKey: string): string | null {
  const found = yahooOwnTeamKeysInLeague(body, leagueKey)
  return found.length === 1 ? found[0]! : null
}
