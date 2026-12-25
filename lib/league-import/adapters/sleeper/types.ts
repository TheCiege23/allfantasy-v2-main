/**
 * Sleeper API / legacy transfer raw shapes used by the Sleeper adapter.
 */

import type { SleeperBracketGame } from '../../sleeper/bracketPlacements'

export interface SleeperLeagueRaw {
  league_id: string
  name: string
  sport: string
  season: string
  season_type?: string
  commissioner_id?: string
  total_rosters: number
  status?: string
  metadata?: {
    co_commissioners?: string[] | null
    keeper_deadline?: string | number | null
    /** The roster that won the league's latest finished season. Until this season ends, that is LAST season's winner. */
    latest_league_winner_roster_id?: string | number | null
    /** `division_1`, `division_2` … — the division names, when the league has divisions. */
    [divisionName: `division_${number}`]: string | undefined
  }
  settings?: {
    leg?: number
    type?: number
    playoff_teams?: number
    playoff_round_type?: number
    playoff_seed_type?: number
    num_teams?: number
    /** Number of divisions; 0 or absent when the league has none. */
    divisions?: number
  }
  scoring_settings?: Record<string, number>
  roster_positions?: string[]
  avatar?: string
  previous_league_id?: string
  draft_id?: string | null
}

export interface SleeperUserRaw {
  user_id: string
  username: string
  display_name?: string
  avatar?: string
  is_owner?: boolean
  metadata?: {
    team_name?: string
    is_commissioner?: string | boolean
    co_owner?: string | boolean
  } | null
}

export interface SleeperRosterRaw {
  roster_id: number
  owner_id?: string | null
  /** Sleeper user ids that share this team with its owner. */
  co_owners?: string[] | null
  players?: string[]
  starters?: string[]
  reserve?: string[]
  taxi?: string[]
  settings?: {
    wins?: number
    losses?: number
    ties?: number
    fpts?: number
    fpts_decimal?: number
    fpts_against?: number
    fpts_against_decimal?: number
    waiver_budget_used?: number
    waiver_position?: number
    /** 1-based division, when the league has divisions. */
    division?: number
    /**
     * Native Chopped (`league.settings.type === 3`): the week this roster was chopped. Absent while it
     * is alive. Read the same way by `lib/league-import/sleeper/survivalEvidence.ts`.
     */
    eliminated?: number | null
  }
}

interface SleeperMatchupRaw {
  roster_id: number
  matchup_id: number
  points: number
  /** A score the commissioner set by hand. It replaces `points`, here and in Sleeper's own standings. */
  custom_points?: number | null
}

export interface SleeperTransactionRaw {
  status_updated?: number
  transaction_id: string
  type: string
  status: string
  created: number
  adds?: Record<string, string>
  drops?: Record<string, string>
  draft_picks?: unknown[]
  roster_ids?: number[]
  /**
   * Scoring week, stamped by `SleeperLeagueFetchService` from its per-week fetch loop — NOT a
   * field Sleeper is relied on to return. The endpoint is `/transactions/{week}`, so the caller
   * always knows it; reading it off the payload instead would be a provider-shape assumption with
   * no contract behind it.
   */
  week?: number
  /**
   * Per-transaction settings. On a waiver claim this is where the winning bid
   * lives (`waiver_bid`). Left as an open record rather than a narrow shape:
   * the emitter copies it wholesale and the reader picks out what it
   * recognises, so a key we have not seen is preserved rather than dropped at
   * the boundary.
   */
  settings?: Record<string, unknown>
  /**
   * FAAB moved BETWEEN two rosters in a trade, roster ids as Sleeper sends them. Not a waiver bid — that is
   * `settings.waiver_bid`. Already relied on by `SleeperHistoricalTransactionSyncService`.
   */
  waiver_budget?: Array<{ sender?: number | string; receiver?: number | string; amount?: number | string }>
}

/**
 * A trade's FAAB transfers, normalized: roster ids as strings, amounts as numbers. PURE.
 *
 * ⚠ ABSENT IS NOT EMPTY. An array — even an empty one — means Sleeper stated the trade's FAAB, so "none moved" is a
 * fact and each side's `LeagueTrade.budgetGiven/Received` is written (0 included). No array means it was never read,
 * and the columns stay NULL — the contract `NormalizedTradeFact.waiverBudget` already states. A malformed entry
 * makes the whole statement unreadable rather than silently dropping one transfer.
 */
export function sleeperTradeWaiverBudget(raw: unknown): Array<{ sender: string; receiver: string; amount: number }> | null {
  if (!Array.isArray(raw)) return null
  const out: Array<{ sender: string; receiver: string; amount: number }> = []
  for (const b of raw) {
    if (!b || typeof b !== 'object') return null
    const r = b as Record<string, unknown>
    const amount = Number(r.amount)
    const sender = r.sender == null ? '' : String(r.sender)
    const receiver = r.receiver == null ? '' : String(r.receiver)
    if (!Number.isFinite(amount) || amount < 0 || !sender || !receiver) return null
    out.push({ sender, receiver, amount })
  }
  return out
}

export interface SleeperDraftPickRaw {
  round: number
  roster_id: number
  player_id: string
  picked_by?: string
  pick_no: number
  season?: string
  draft_id?: string
  metadata?: {
    first_name?: string
    last_name?: string
    position?: string
    team?: string
  }
}

/**
 * Block F — Sleeper `/v1/league/{leagueId}/traded_picks` row shape.
 *
 * Sleeper's field semantics (verified against real leagues during the fidelity audit):
 *   - `roster_id`: the ORIGINAL owner's roster_id (identity of the "home" team's pick).
 *   - `owner_id`: the CURRENT owner's roster_id (the roster that holds the pick right now).
 *   - `previous_owner_id`: the most recent prior owner before the current one.
 *
 * These are all Sleeper integer roster IDs (1..total_rosters), NOT user IDs.
 * `season` is a string like "2026".
 */
interface SleeperTradedPickRaw {
  round: number
  season: string
  roster_id: number
  owner_id: number
  previous_owner_id?: number
}

/** Payload passed to Sleeper adapter (assembled from API or legacy transfer). */
export interface SleeperImportPayload {
  league: SleeperLeagueRaw
  users?: SleeperUserRaw[]
  rosters?: SleeperRosterRaw[]
  matchupsByWeek?: { week: number; matchups: SleeperMatchupRaw[] }[]
  transactions?: SleeperTransactionRaw[]
  draftPicks?: SleeperDraftPickRaw[]
  drafts?: Array<{ draft_id: string; status?: string; start_time?: number }>
  /** Block F — future traded draft picks (Sleeper `/league/{id}/traded_picks`). */
  tradedPicks?: SleeperTradedPickRaw[]
  playerMap?: Record<string, { name: string; position: string; team: string }>
  /**
   * `/league/{id}/winners_bracket` — fetched only once the season is `complete`,
   * because a bracket is the only thing that says who won the title and who lost
   * it. Absent = not fetched (season not over, or the fetch failed).
   */
  winnersBracket?: SleeperBracketGame[]
  previousSeasons?: Array<{ season: string; league: SleeperLeagueRaw }>
  /**
   * Phase 2.3 — non-fatal fetch failures surfaced instead of silently swallowed
   * (e.g. a matchup/transaction week that failed after retries). The commit layer
   * can persist these as `importWarning` records so an incomplete import is never
   * presented as complete. Empty/absent = every requested resource fetched cleanly.
   */
  fetchWarnings?: string[]
}
