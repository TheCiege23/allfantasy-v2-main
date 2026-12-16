/**
 * Dynasty historical import — Sleeper: fetch prior seasons, standings, champion, trades.
 * Uses existing sleeper-client; no duplicate fetch logic.
 */

import { getLeagueHistory, getLeagueRosters, getLeagueTransactions, getPlayoffBracket, type SleeperRoster, type SleeperTransaction } from "@/lib/sleeper-client";
import type { HistoricalSeasonRef, NormalizedStandingRow, NormalizedTradeFact } from "./types";
import { sleeperTradeWaiverBudget } from "@/lib/league-import/adapters/sleeper/types";

const DEFAULT_WEEKS = 18;

/**
 * Discover all historical seasons for a dynasty league (Sleeper previous_league_id chain + name match).
 */
export async function discoverSleeperSeasons(
  currentPlatformLeagueId: string,
  userIdentifier?: string
): Promise<HistoricalSeasonRef[]> {
  const history = await getLeagueHistory(currentPlatformLeagueId, userIdentifier);
  return history.map((h) => ({
    platformLeagueId: String(h.league_id),
    season: parseInt(String(h.season), 10) || 0,
    provider: "sleeper",
    // Sleeper already tells us whether the season ended; dropping it here is what forced the
    // orchestrator's gate to guess from row existence instead.
    status: h.status ?? null,
  }));
}

/**
 * Fetch and normalize standings for one Sleeper league (one season).
 */
export async function fetchSleeperStandings(
  platformLeagueId: string
): Promise<{ rows: NormalizedStandingRow[]; championRosterId: string | null }> {
  const rosters = await getLeagueRosters(platformLeagueId);
  if (!Array.isArray(rosters) || rosters.length === 0) {
    return { rows: [], championRosterId: null };
  }

  let championRosterId: string | null = null;
  try {
    const bracket = await getPlayoffBracket(platformLeagueId);
    if (Array.isArray(bracket) && bracket.length > 0) {
      const highestRound = Math.max(
        ...bracket
          .map((round: any) => Number(round?.r))
          .filter((round: number) => Number.isFinite(round))
      );
      const championshipMatch = bracket.find(
        (matchup: any) =>
          Number(matchup?.r) === highestRound && matchup?.w != null
      );

      if (championshipMatch?.w != null) {
        championRosterId = String(championshipMatch.w);
      }
    }
  } catch {
    // ignore and fall back to roster standings below
  }

  if (!championRosterId) {
    const champ = (rosters as SleeperRoster[]).find(
      (r) => (r.settings?.final_rank ?? r.settings?.rank) === 1
    );
    if (champ) championRosterId = String(champ.roster_id);
  }

  const rows: NormalizedStandingRow[] = rosters.map((r: any) => {
    const s = r.settings || {};
    const wins = s.wins ?? null;
    const losses = s.losses ?? null;
    const fpts = s.fpts ?? 0;
    const fptsDec = s.fpts_decimal ?? 0;
    const fptsAgainst = s.fpts_against ?? 0;
    const fptsAgainstDec = s.fpts_against_decimal ?? 0;
    return {
      rosterId: String(r.roster_id),
      wins: typeof wins === "number" ? wins : null,
      losses: typeof losses === "number" ? losses : null,
      pointsFor: typeof fpts === "number" ? fpts + fptsDec / 100 : null,
      pointsAgainst: typeof fptsAgainst === "number" ? fptsAgainst + fptsAgainstDec / 100 : null,
      champion: championRosterId === String(r.roster_id),
    };
  });

  return { rows, championRosterId };
}

/**
 * Sleeper serves roster ids as JSON numbers; `NormalizedTradeFact` carries provider-native
 * strings, because Yahoo's and MFL's are not numbers at all (see that type's docblock). For
 * Sleeper the conversion is lossless in both directions — these are 1..12.
 *
 * An absent id becomes `""`, which matches no roster. That is the same outcome the previous `?? 0`
 * gave, since Sleeper roster ids start at 1 — but `""` cannot be confused with a real id on a
 * provider whose team ids DO start at zero.
 */
function rosterKey(raw: unknown): string {
  return raw === null || raw === undefined ? "" : String(raw);
}

function stringifyRosterMap(
  raw: Record<string, unknown> | null | undefined
): Record<string, string> | null {
  if (!raw) return null;
  const out: Record<string, string> = {};
  for (const [playerId, rosterId] of Object.entries(raw)) out[playerId] = rosterKey(rosterId);
  return out;
}

/**
 * When the trade HAPPENED — Sleeper's `status_updated` on a completed trade, else `created`.
 *
 * 🛑 THIS USED TO BE `created` ALONE, AND `created` IS WHEN THE TRADE WAS PROPOSED. The live sync
 * (`persistLiveTrades`, via `SleeperHistoryMapper`) writes the completion time, and both writers
 * upsert the same `LeagueTrade` row on `historyId_transactionId`, updating `tradeDate` — so every
 * 4-hourly backfill pass dragged a trade accepted today back to the day it was offered. A trade
 * proposed Thursday and accepted Sunday read "3d ago" on Core the moment the backfill reached its
 * league. Same rule as the mapper, so the two writers can no longer disagree about the date.
 */
export function sleeperTradeCompletedAt(t: {
  status?: unknown;
  status_updated?: unknown;
  created?: unknown;
}): number {
  if (t.status === "complete" && typeof t.status_updated === "number" && t.status_updated > 0) {
    return t.status_updated;
  }
  return typeof t.created === "number" ? t.created : 0;
}

/**
 * Fetch all trades for one Sleeper league (one season), normalized (with week).
 */
export async function fetchSleeperTradesForSeason(
  platformLeagueId: string,
  season: number,
  totalWeeks: number = DEFAULT_WEEKS
): Promise<NormalizedTradeFact[]> {
  const feeds = [];
  for (let week = 1; week <= totalWeeks; week++) {
    feeds.push({ week, transactions: await getLeagueTransactions(platformLeagueId, week) });
  }
  return normalizeSleeperTrades(season, feeds);
}

export type SleeperTradeArchive = Map<string, {
  season: number;
  status: string;
  sport?: string;
  settled?: boolean;
  evidence?: SleeperTransaction[];
  moves?: SleeperTransaction[];
  seasonOwners?: Map<string, string>;
  currentOwnersHash?: string;
  expectedTeams?: number;
  feeds?: Array<{ week: number; transactions: SleeperTransaction[] }>;
}>;

export function normalizeSleeperTrades(season: number, feeds: Array<{ week: number; transactions: SleeperTransaction[] }>): NormalizedTradeFact[] {
  const facts: NormalizedTradeFact[] = [];
  const seen = new Set<string>();
  for (const { week, transactions: txList } of feeds) {
    /*
     * ⚠ A STATUS OTHER THAN `complete` IS A TRADE THAT DID NOT HAPPEN. This backfill runs on the
     * CURRENT season too (sleeper-historical-refresh), where a failed trade can still be in the
     * feed; the live path already refuses those via `isCompletedTrade`. A row with NO status is
     * kept, as before — old seasons are the reason this filter was `type` alone, and dropping an
     * unlabelled finalized trade would lose history.
     */
    const trades = (txList ?? []).filter(
      (t: any) => t.type === "trade" && (t.status == null || t.status === "complete")
    );
    for (const t of trades) {
      if (!t.transaction_id || seen.has(t.transaction_id)) continue;
      seen.add(t.transaction_id);
      facts.push({
        transactionId: t.transaction_id,
        season,
        week,
        rosterIds: (t.roster_ids ?? []).map(rosterKey),
        adds: stringifyRosterMap(t.adds),
        drops: stringifyRosterMap(t.drops),
        draftPicks: (t.draft_picks ?? []).map((p: any) => ({
          season: String(p.season),
          round: p.round ?? 0,
          rosterId: rosterKey(p.roster_id),
          previousOwnerId: rosterKey(p.previous_owner_id),
          ownerId: rosterKey(p.owner_id),
        })),
        created: sleeperTradeCompletedAt(t),
        creator: t.creator ?? "",
        // FAAB each way (`waiver_budget`), when Sleeper stated it; absent stays absent — never read is not none moved.
        ...(sleeperTradeWaiverBudget(t.waiver_budget) ? { waiverBudget: sleeperTradeWaiverBudget(t.waiver_budget) } : {}),
      });
    }
  }
  return facts.sort((a, b) => b.created - a.created);
}

/**
 * Get roster_id -> owner_id (Sleeper user_id) for a league.
 */
export async function fetchSleeperRosterToOwner(
  platformLeagueId: string
): Promise<Map<string, string>> {
  const rosters = await getLeagueRosters(platformLeagueId);
  const map = new Map<string, string>();
  for (const r of rosters) {
    if (r.owner_id) map.set(String(r.roster_id), r.owner_id);
  }
  return map;
}

