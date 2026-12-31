export interface YahooImportLeague {
  leagueKey: string
  leagueId: string
  name: string
  sport: string
  season: number | null
  numTeams: number
  draftStatus: string | null
  currentWeek: number | null
  startWeek: number | null
  endWeek: number | null
  weeklyDeadline?: string | null
  isFinished: boolean
  url?: string | null
}

export interface YahooImportSettings {
  draftType: string | null
  scoringType: string | null
  usesPlayoff: boolean | null
  playoffStartWeek: number | null
  playoffTeamCount?: number | null
  usesPlayoffReseeding: boolean | null
  usesLockEliminatedTeams: boolean | null
  usesFaab: boolean | null
  tradeEndDate: string | null
  tradeRatifyType: string | null
  rosterPositions: Array<{ position: string; count: number }>
  statCategories: Array<{
    statId: string
    name: string | null
    displayName: string | null
    enabled: boolean | null
    positionType: string | null
  }>
  statModifiers: Array<{ statId: string; value: number; bonuses?: Array<{ target: number; points: number }> }>
  raw: Record<string, unknown>
}

export interface YahooImportTeam {
  teamKey: string
  teamId: string
  managerId: string
  managerGuid?: string | null
  managerName: string
  managerAvatarUrl?: string | null
  teamName: string
  logoUrl: string | null
  wins: number
  losses: number
  ties: number
  rank: number | null
  pointsFor: number
  pointsAgainst: number | null
  faabBalance: number | null
  waiverPriority: number | null
  clinchedPlayoffs: boolean
  seasonCategoryTotals?: Record<string, number>
  seasonCategoryUsage?: Record<string, { played: number; max: number }>
  playoffSeed?: number | null
  rosterPlayerIds: string[]
  starterPlayerIds: string[]
  reservePlayerIds: string[]
  /** Players in the `NA` (not active / minors) slot — a subset of `reservePlayerIds`. Absent on older payloads. */
  minorsPlayerIds?: string[]
  /** The slot each starter is in (`PG`, `Util`, `SP`). Basketball, baseball and hockey only. */
  starterSlotById?: Record<string, string>
  playerMap: Record<string, { name: string; position: string; team: string; eligiblePositions?: string[] }>
  /*
   * 🛑 IMP-04 — WHY THIS TEAM'S ROSTER ARRAYS LOOK THE WAY THEY DO.
   *
   * Yahoo fetches every team's roster with `Promise.allSettled`, and a REJECTED fetch
   * used to be substituted with empty player/starter/reserve arrays. Downstream that is
   * indistinguishable from a genuinely empty roster, so the shared bootstrap wrote the
   * empty arrays to `Roster` and a transient timeout on one of twelve teams silently
   * cleared a good roster.
   *
   * `fetched` means the arrays are authoritative and may replace stored data.
   * `failed` means they are a PLACEHOLDER — the team's last-good roster must be kept.
   */
  rosterFetchStatus: 'fetched' | 'failed'
}

export interface YahooImportScheduleWeek {
  week: number
  season: number
  startDay?: string
  endDay?: string
  matchups: Array<{
    teamKey1: string
    teamKey2: string
    points1?: number
    points2?: number
    categories1?: Record<string, number>
    categories2?: Record<string, number>
    championship?: boolean
    winnerTeamKey?: string
    final?: boolean
  }>
}

export interface YahooImportTransaction {
  transactionId: string
  type: string
  status: string
  createdAt: string | null
  teamKeys: string[]
  adds: Record<string, string>
  drops: Record<string, string>
  /**
   * Who each moved player IS, keyed like `adds`/`drops`, as Yahoo names them in the same payload.
   * Our `SportsPlayer` table holds no Yahoo keys (0 of 139,610 rows, 2026-09-30), so this is the
   * only place a Yahoo player id gets a name.
   */
  players?: Record<string, { name: string; position: string | null; team: string | null }>
}

export interface YahooImportDraftPick {
  round: number
  pickNumber: number
  teamKey: string
  playerId: string
  playerName?: string | null
  position?: string | null
  team?: string | null
}

export interface YahooImportPayload {
  sourceInput: string
  resolvedFromLeagueList: boolean
  league: YahooImportLeague
  settings: YahooImportSettings | null
  teams: YahooImportTeam[]
  schedule: YahooImportScheduleWeek[]
  scheduleWeeksExpected: number | null
  scheduleWeeksCovered: number
  transactions: YahooImportTransaction[]
  draftPicks: YahooImportDraftPick[]
  previousSeasons: Array<{
    season: string
    sourceLeagueId: string
  }>
  /**
   * Yahoo team_key of the signed-in account's own team, or null when Yahoo did not name exactly one.
   * Read from Yahoo's own markers first, never from comparing guids Yahoo may hide: see
   * `lib/league-import/yahoo/yahooManagerIdentity.ts`.
   */
  viewerTeamKey?: string | null
  /** Which of Yahoo's signals named `viewerTeamKey`. Diagnostic only; nothing decides on it. */
  viewerSignal?: 'yahoo_marker' | 'guid' | 'user_team_list' | 'user_team_list_all_games' | null
  /** Team keys flagged as commissioner/co-commissioner in Yahoo manager metadata. */
  commissionerTeamKeys?: string[]
  /**
   * Team keys whose manager Yahoo marks `is_commissioner` — the league's commissioner and
   * nothing else. `commissionerTeamKeys` above is deliberately broader (co-commissioner and
   * team co-manager flags too) because the import gate uses it only to skip an attestation;
   * this one becomes `LeagueTeam.isCommissioner`, a permission, so it must not be.
   */
  headCommissionerTeamKeys?: string[]
  /**
   * Teams whose roster request REJECTED — IMP-04. Their `rosterPlayerIds` etc. are an
   * empty placeholder, not an observation, and must never replace stored roster rows.
   * Empty array means every team's roster was fetched successfully.
   */
  failedRosterTeamKeys?: string[]
}
