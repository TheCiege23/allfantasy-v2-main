export interface EspnImportLeague {
  leagueId: string
  name: string
  sport: string
  season: number | null
  size: number
  currentWeek: number | null
  isFinished: boolean
  playoffTeamCount: number | null
  regularSeasonLength: number | null
}

export interface EspnImportSettings {
  scoringType: string | null
  draftType: string | null
  lineupSlotCounts: Array<{ slotId: number; slot: string; count: number }>
  scoringItems: Array<{ statId: number; points: number }>
  usesFaab: boolean
  acquisitionBudget: number | null
  waiverProcessDay: number | null
  playoffTeamCount: number | null
  matchupPeriodCount: number | null
  regularSeasonMatchupCount: number | null
  raw: Record<string, unknown>
}

export interface EspnImportTeam {
  teamId: string
  managerId: string
  managerName: string
  teamName: string
  logoUrl: string | null
  wins: number
  losses: number
  ties: number
  rank: number | null
  pointsFor: number
  pointsAgainst: number | null
  /** ESPN `team.divisionId`. Optional so fixtures that predate it still type. */
  divisionId?: string | null
  faabRemaining: number | null
  waiverPriority: number | null
  seasonCategoryTotals?: Record<string, number>
  rosterPlayerIds: string[]
  starterPlayerIds: string[]
  /** ESPN's own slot per starter, keyed by player id. Optional: the MLB service does not fill it. */
  starterSlotById?: Record<string, string>
  reservePlayerIds: string[]
  playerMap: Record<string, { name: string; position: string; team: string; eligibleSlots?: string[] }>
}

export interface EspnImportScheduleWeek {
  week: number
  season: number
  matchups: Array<{
    teamId1: string
    /** Null for a total-points / knockout league: ESPN serves a side with no opponent. */
    teamId2: string | null
    points1?: number
    points2?: number
    categories1?: Record<string, number>
    categories2?: Record<string, number>
    /**
     * ESPN's `winner === 'UNDECIDED'`: not played yet, or still being played. Its `totalPoints` are
     * 0 (future) or partial (live). Kept on the matchup so the IMPORT can leave its result unset —
     * the live-scoring path (`fetchEspnScheduleForSync`) still wants the partial points.
     */
    undecided?: boolean
  }>
}

export interface EspnImportTransaction {
  transactionId: string
  type: string
  typeDescription: string | null
  status: string
  createdAt: string | null
  teamIds: string[]
  adds: Record<string, string>
  drops: Record<string, string>
  playerId?: string | null
  playerName?: string | null
  position?: string | null
  team?: string | null
  bidAmount?: number | null
  tradePartnerTeamId?: string | null
  messageTypeId?: number | null
  /**
   * Only on a trade of two or more players: ESPN's own messages for it, one per player moved, each as the
   * one-player transaction it used to be imported as. `transactionId` there is the message id. Kept so the
   * per-player fact rows keep their ids, and so the rows saved from those one-player imports can be found
   * and replaced (`supersededEspnTradePieceIds`).
   */
  pieces?: EspnImportTransaction[]
}

/**
 * The one-player "trades" a whole trade replaces: its message ids, never the trade's own id.
 * Empty for anything that was always imported as one transaction.
 */
export function supersededEspnTradePieceIds(transaction: Pick<EspnImportTransaction, 'transactionId' | 'pieces'>): string[] {
  if (!transaction.pieces || transaction.pieces.length < 2) return []
  return [...new Set(transaction.pieces.map((p) => p.transactionId).filter((id) => id && id !== transaction.transactionId))]
}

export interface EspnImportDraftPick {
  round: number
  pickNumber: number
  overallPickNumber: number
  teamId: string
  playerId: string
  playerName?: string | null
  position?: string | null
  team?: string | null
  sourceDraftId?: string | null
  bidAmount?: number | null
  isKeeper?: boolean | null
}

export interface EspnImportPayload {
  sourceInput: string
  league: EspnImportLeague
  settings: EspnImportSettings | null
  teams: EspnImportTeam[]
  schedule: EspnImportScheduleWeek[]
  transactions: EspnImportTransaction[]
  draftPicks: EspnImportDraftPick[]
  transactionsFetched: boolean
  draftFetched: boolean
  previousSeasons: Array<{
    season: string
    sourceLeagueId: string
  }>
  /**
   * The importing user's team id: from the SWID cookie when one is saved, otherwise from the ESPN
   * team code they set on their team (`espnTeamCode.ts`). `viewerTeamProof` says which.
   */
  viewerTeamId?: string | null
  /** How `viewerTeamId` was established. Absent/null when it was not. */
  viewerTeamProof?: 'swid' | 'team_code' | null
  /**
   * True when this user has ESPN cookies saved. With `viewerTeamId` null, this means the saved
   * ESPN account has no team in this league — not that ESPN is unconnected.
   */
  viewerEspnConnected?: boolean
  /** Team ids owned by members flagged as league manager/commissioner in ESPN member data. */
  commissionerTeamIds?: string[]
}
