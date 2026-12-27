/** Scoring capabilities, never inferred from missing opponents or a league name. */
export type WeeklyFormat = 'head-to-head' | 'elimination' | 'categories' | 'roto' | 'season-points'
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
/**
 * Every settings key `weeklyFormat` reads, at the top level and inside each nested block, plus Fantrax's
 * `fantrax_settings.scoringSystem.type` and ESPN’s `espn_settings.scoringSettings.scoringType`. Exported so a reader that selects settings as SQL subpaths
 * (the rail, `railMatchups.ts`) asks for exactly these and cannot drift from the rule.
 */
export const WEEKLY_FORMAT_SETTINGS_BLOCKS = ['league', 'sleeper', 'sleeperLeague', 'sportConfig'] as const
export const WEEKLY_FORMAT_SETTINGS_KEYS = ['scoring_mode', 'scoringMode', 'scoring_type', 'scoringType', 'format', 'leagueType'] as const
/**
 * Yahoo's own `scoring_type`, from the raw settings a Yahoo import keeps at `settings.yahoo_settings`
 * (YahooAdapter) — an object, or Yahoo's array of fragments. Without it every Yahoo category or roto
 * league read as head-to-head points and was given win odds. Values the repo evidences: 'head'
 * and 'headone' (head-to-head categories), 'headpoint' (head-to-head points), 'roto'. Any other value is not mapped.
 *
 * 🛑 IN FOOTBALL 'head' MEANS POINTS. Yahoo football has no category leagues: it stores 'head' beside points per yard
 * (`__tests__/league-import/yahoo-published-shapes.test.ts`). Read as categories, a Yahoo football league showed no
 * projected points and no win chance (production, 2026-12-26). So a caller that knows the sport must pass it.
 */
function yahooScoringType(yahooSettings: unknown): string | null {
  const fragments = Array.isArray(yahooSettings) ? yahooSettings : [yahooSettings]
  for (const f of fragments) {
    const v = object(f).scoring_type
    if (typeof v === 'string' && v.trim()) return v
  }
  return null
}

export function weeklyFormat(league: { leagueType?: string | null; leagueVariant?: string | null; settings?: unknown; sport?: string | null }): WeeklyFormat {
  const s = object(league.settings)
  const blocks = [s, ...WEEKLY_FORMAT_SETTINGS_BLOCKS.map(b => object(s[b]))]
  // A Fantrax import states its scoring only as `fantrax_settings.scoringSystem.type`; without it every
  // Fantrax category/roto league read as head-to-head points and was given win odds.
  const fantraxType = object(object(s.fantrax_settings).scoringSystem).type
  const yahooType = yahooScoringType(s.yahoo_settings)
  const espnType = object(object(s.espn_settings).scoringSettings).scoringType
  const values = [league.leagueType, fantraxType, yahooType, espnType, ...blocks.flatMap(b => WEEKLY_FORMAT_SETTINGS_KEYS.map(k => b[k]))]
    .filter(v => typeof v === 'string').map(v => String(v).toLowerCase().replace(/[ -]/g, '_'))
  if ([...values, league.leagueVariant?.toLowerCase() ?? ''].some(v => /guillotine|survivor|elimination/.test(v))) return 'elimination'
  if (values.some(v => /roto|rotisserie/.test(v))) return 'roto'
  if (values.some(v => /categor|h2h_each|h2h_most|head_to_head_roti/.test(v))) return 'categories'
  // Yahoo's 'head' is head-to-head CATEGORIES ('headpoint' is head-to-head points), except in football. Exact, and Yahoo's only.
  const football = String(league.sport ?? '').trim().toUpperCase() === 'NFL'
  if (!football && ['head', 'headone'].includes(String(yahooType ?? '').trim().toLowerCase())) return 'categories'
  if (values.some(v => /season_points|total_points|points_table/.test(v)) || fantraxType === 'POINTS_BASED') return 'season-points'
  return 'head-to-head'
}
/**
 * Is this league's schedule in AllFantasy's own tables (`redraft_*`) rather than a provider's?
 *
 * ⚠ A NATIVE LEAGUE CAN CARRY A `manual-<uuid>` PLATFORM ID. League creation stamps one, so the
 * old "manual AND no platform id" test sent every such league to `WeeklyMatchup` — which never holds
 * a native game — and Season Outlook reported a league five weeks into its season as "No matchups
 * have been synced" (production, 2026-11-11). Measured the same day: of 35 `platform = 'manual'`
 * leagues, none has a `WeeklyMatchup` row, and the only ones with native games carry `manual-`.
 */
export function nativeWeeklyLeague(league: { platform?: string | null; platformLeagueId?: string | null }): boolean {
  const platform = String(league.platform ?? '').toLowerCase()
  if (['allfantasy', 'af', 'native'].includes(platform)) return true
  if (!['manual', ''].includes(platform)) return false
  return !league.platformLeagueId || league.platformLeagueId.startsWith('manual-')
}
export function weeklyScopeKey(league: { id: string; platform?: string | null; platformLeagueId?: string | null }): string {
  return nativeWeeklyLeague(league) || !league.platformLeagueId ? `native:${league.id}`
    : `${String(league.platform ?? 'manual').toLowerCase()}:${league.platformLeagueId}`
}

/** Conservative arithmetic is a league status only when qualification rules are supported. */
export function canCertifyWeeklyPlayoffStatus(settings: unknown, fieldSource: string): boolean {
  if (fieldSource !== 'league') return false
  const s = object(settings)
  const blocks = [s, object(s.playoffSettings), object(s.playoff_settings), object(s.sleeper), object(s.league)]
  const enabled = (v: unknown) => v === true || v === 1 || v === '1' || v === 'true'
  return !blocks.some(b => Number(b.division_count ?? b.numDivisions ?? 0) > 1
    || Array.isArray(b.divisions) && b.divisions.length > 1
    || Object.keys(object(b.divisions)).length > 1
    || enabled(b.divisionWinnersAdvance) || enabled(b.league_average_match) || enabled(b.medianGame) || enabled(b.median_game))
}
