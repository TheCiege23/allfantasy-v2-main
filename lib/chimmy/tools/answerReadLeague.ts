/**
 * Tools that do not read the selected fantasy league: real-world stats, league discovery,
 * and the signed-in user's separate bracket entries. Names match `CHIMMY_TOOL_SPECS`.
 */
export const WORLD_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'find_league_by_name',
  'find_open_leagues',
  'get_my_brackets',
  'get_bracket_entry',
  'get_player_game_log',
  'get_player_season_stats',
  'get_season_stat_leaders',
  'get_stat_leaders',
  'get_upcoming_games',
  'get_real_draft_pick',
  'get_real_game_results',
  'get_real_standings',
])

/**
 * Did this answer actually look inside a league? PURE.
 *
 * 🛑 THE "Read from <league>" LINE WAS SET WHENEVER A LEAGUE WAS SELECTED — including answers where
 * no tool ran at all, or only a stats lookup did. It promised the user their league was read when
 * nothing of it was. The line is now earned by at least one league-reading tool. Unlisted tools count
 * as league-reading, so a tool added later keeps the old behaviour rather than silently losing the line.
 *
 * ⚠ This is "a league lookup RAN", not "it found data": tools answer an absence in prose, not a flag.
 */
export function answerReadLeague(toolsUsed: readonly string[]): boolean {
  return toolsUsed.some((tool) => !WORLD_ONLY_TOOLS.has(tool))
}
