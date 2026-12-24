import 'server-only'

import { isCurrentDraftPickLeague } from '@/lib/league/keeper-policy'
import { inventoryPickId } from '@/lib/league-trade-engine/futurePickInventory'
import { loadImportedFuturePicks } from '@/lib/league-trade-engine/importedFuturePicks'
import { isNativeFuturePickLeague, loadNativeFuturePicks } from '@/lib/league-trade-engine/nativeFuturePicks'
import { isDraftPickTradingAllowed } from '@/lib/league-trade-engine/tradeSettingsResolver'
import { teamForTradeRoster } from './tradeSeasonOutlook'

export type TradablePick = {
  /** The id the trade screens list this pick by (`inventoryPickId`), and the one a native offer sends. */
  id: string
  /** Who holds it now, by `Roster.id`. */
  rosterId: string
  season: number
  round: number
  /** Its first owner, in the league's own team ids: what the grader reads the pick's place from. */
  originalRosterId: string
  /** That team's name when the pick started with somebody else. */
  fromTeam: string | null
  /** A native pick always buys from the pro draft, and is priced that way when it is sent. */
  native: boolean
}

type PickLeague = {
  id: string; season: number; status: string | null; settings: unknown; platform: string; leagueType: string | null
  leagueVariant?: string | null; isDynasty: boolean | null; draftPickTrading?: boolean | null
}

const savedStatus = (league: PickLeague): string | null => {
  const status = league.settings && typeof league.settings === 'object' && !Array.isArray(league.settings)
    ? (league.settings as Record<string, unknown>).status : null
  return typeof status === 'string' ? status : league.status
}

/**
 * Every pick each team can still trade in drafts still ahead, soonest and highest first: the list the Trade Center
 * shows, from the same two loaders. An unreadable inventory is no picks.
 *
 * 🛑 NEVER READ `future_draft_picks` ON ITS OWN. For Sleeper, MFL and native leagues that table holds only picks that
 * have CHANGED HANDS, so a team's own next first-rounder, the pick managers trade most, is not a row anywhere. Read
 * alone (until 2026-12-24) it made every suggestion skip those picks, and the rule check call them unverified.
 */
export async function loadTradablePicks(args: {
  league: PickLeague
  rosters: ReadonlyArray<{ id: string; platformUserId: string; redraftRosterId: string | null; playerData: unknown }>
  teams: Parameters<typeof teamForTradeRoster>[1]
}): Promise<TradablePick[]> {
  const { league, rosters, teams } = args
  if (!isDraftPickTradingAllowed(league)) return []
  // The trade engine refuses a later season's pick in a league that keeps no future picks.
  const lastSeason = isCurrentDraftPickLeague(league) ? league.season : Infinity
  const listed = (pick: { season: number; round: number; originalTeamId: string }, rosterId: string, fromTeam: string | null, native: boolean): TradablePick[] =>
    pick.season > lastSeason ? [] : [{ id: inventoryPickId(pick), rosterId, season: pick.season, round: pick.round,
      originalRosterId: pick.originalTeamId, fromTeam, native }]

  if (isNativeFuturePickLeague(league)) {
    const inventory = await loadNativeFuturePicks(league.id).catch(() => null)
    const nameOf = (rosterId: string) => {
      const roster = rosters.find((row) => row.id === rosterId)
      return (roster && teamForTradeRoster(roster, teams)?.teamName) || 'another team'
    }
    return (inventory?.picks ?? []).flatMap((pick) =>
      listed(pick, pick.ownerTeamId, pick.originalTeamId === pick.ownerTeamId ? null : nameOf(pick.originalTeamId), true))
  }
  const inventory = await loadImportedFuturePicks({
    leagueId: league.id, platform: league.platform, isDynasty: Boolean(league.isDynasty), leagueSeason: league.season, status: savedStatus(league),
    teams: teams.map((team) => ({ id: team.id, externalId: String(team.externalId ?? ''), platformUserId: team.platformUserId,
      claimedByUserId: team.claimedByUserId ?? null, teamName: team.teamName })),
    rosters,
  }).catch(() => null)
  return [...(inventory?.picksByRosterId ?? [])].flatMap(([rosterId, picks]) => picks.flatMap((pick) =>
    listed(pick, rosterId, pick.originalTeamId === pick.ownerTeamId ? null : pick.fromTeamName ?? 'another team', false)))
    .sort((a, b) => a.season - b.season || a.round - b.round || a.originalRosterId.localeCompare(b.originalRosterId))
}
