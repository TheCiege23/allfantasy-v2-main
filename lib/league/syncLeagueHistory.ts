import { prisma } from "@/lib/prisma";
import {
  getLeagueInfo,
  getLeagueRosters,
  getLeagueUsers,
  getPlayoffBracket,
  type SleeperLeague,
  type SleeperPlayoffBracket,
  type SleeperRoster,
} from "@/lib/sleeper-client";
import type { LeagueSeasonTeamRecord } from "@/lib/league/history-aggregates";
import { resolveBracketPlacements } from "@/lib/league-import/sleeper/bracketPlacements";
import { sleeperEliminatedWeek } from "@/lib/league-import/adapters/sleeper/SleeperRosterMapper";
import { lastTeamStanding } from "@/lib/guillotine/lastTeamStanding";

const MAX_CHAIN = 10;
const DELAY_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function scoringFormatFromSettings(rec: number | undefined): string {
  if (rec === 1) return "ppr";
  if (rec === 0.5) return "half_ppr";
  return "standard";
}

/**
 * Champion and runner-up from the title game.
 *
 * ⚠ THIS USED TO TAKE `finals.find((b) => b.m === 1) ?? finals[0]`. `m` is a
 * bracket-wide match id, so no last-round game is ever `m === 1`, and the fallback
 * took whichever last-round game Sleeper listed first — the third- or fifth-place
 * game as often as the final. The title game is the one with `p === 1`; see
 * `bracketPlacements.ts`.
 *
 * The champion falls back to the league's own `winner_roster_id`, then
 * `metadata.latest_league_winner_roster_id` (the fallback `sleeperLeagueHistoryService`
 * uses) — but the runner-up never does: nothing but the title game says who lost it.
 */
export function parseChampionFromBracket(
  bracket: SleeperPlayoffBracket[],
  /** The league row as Sleeper returned it; only its winner fields are read. */
  league?: { metadata?: unknown; winner_roster_id?: unknown } | null,
): {
  winnerRosterId: number | null;
  loserRosterId: number | null;
} {
  const placements = resolveBracketPlacements(bracket);
  let winnerRosterId = placements.championRosterId;
  const loserRosterId = placements.runnerUpRosterId;
  if (winnerRosterId == null && league) {
    const meta =
      league.metadata && typeof league.metadata === "object"
        ? (league.metadata as Record<string, unknown>)
        : null;
    for (const raw of [league.winner_roster_id, meta?.latest_league_winner_roster_id]) {
      const n = Number(raw);
      if (raw != null && Number.isFinite(n) && n > 0) {
        winnerRosterId = n;
        break;
      }
    }
  }
  return { winnerRosterId, loserRosterId };
}

/**
 * The winner and runner-up of a finished season with no bracket winner: a Guilly league's last team left, from
 * Sleeper's own chops, or from the season's stored scores when its commissioner chopped by hand
 * (lib/guillotine/lastTeamStanding.ts). Null in any other league.
 */
async function lastStandingFor(
  season: { platformLeagueId: string; year: number; metadata: unknown },
  rosters: SleeperRoster[],
): Promise<{ winnerRosterId: number; loserRosterId: number | null } | null> {
  const teams = rosters.map((r) => ({
    rosterId: String(r.roster_id),
    choppedAfter: sleeperEliminatedWeek((r.settings as { eliminated?: unknown } | null)?.eliminated),
  }));
  const rows = teams.some((t) => t.choppedAfter != null)
    ? []
    : await prisma.weeklyMatchup.findMany({
        where: { leagueId: season.platformLeagueId, seasonYear: season.year },
        select: { week: true, rosterId: true, pointsFor: true },
      });
  const winner = (season.metadata as { latest_league_winner_roster_id?: unknown } | null | undefined)?.latest_league_winner_roster_id;
  const finish = lastTeamStanding({ teams, rows, platformWinner: winner == null ? null : String(winner) });
  return finish && { winnerRosterId: Number(finish.champion), loserRosterId: finish.runnerUp == null ? null : Number(finish.runnerUp) };
}

/**
 * A Sleeper roster's season points against: `fpts_against` plus its hundredths.
 *
 * ⚠ NOT `ppts`. This used to return `settings.ppts` whenever Sleeper sent it, but `ppts` is POTENTIAL
 * points — the best lineup the team could have set — a different quantity entirely, and usually larger
 * than either points for or points against. Every Sleeper season that carried it was imported with its
 * potential points standing in for points against. Exported so the rule is pinned by a test.
 */
export function pointsAgainst(roster: SleeperRoster): number {
  const s = roster.settings;
  if (!s) return 0;
  return (s.fpts_against ?? 0) + (s.fpts_against_decimal ?? 0) / 100;
}

export function pointsFor(roster: SleeperRoster): number {
  const s = roster.settings;
  if (!s) return 0;
  return (s.fpts ?? 0) + (s.fpts_decimal ?? 0) / 100;
}

type SleeperUserRow = {
  user_id?: string;
  display_name?: string;
  avatar?: string | null;
  metadata?: { team_name?: string } | null;
};

export type SyncLeagueHistorySummary = {
  seasons: number;
  yearsFound: number[];
};

/**
 * Walks Sleeper previous_league_id chain and stores LeagueSeason rows for this AF league.
 */
export async function syncLeagueHistory(
  leagueId: string,
  platformLeagueId: string,
  userId: string
): Promise<SyncLeagueHistorySummary> {
  const leagueRow = await prisma.league.findFirst({
    where: { id: leagueId, userId },
    select: { id: true, platform: true },
  });
  if (!leagueRow || leagueRow.platform !== "sleeper") {
    return { seasons: 0, yearsFound: [] };
  }

  let currentId: string | null = platformLeagueId;
  let count = 0;
  const yearsFound: number[] = [];

  for (let step = 0; step < MAX_CHAIN && currentId; step++) {
    const [sleeperLeague, rosters, users, bracket] = (await Promise.all([
      getLeagueInfo(currentId),
      getLeagueRosters(currentId),
      getLeagueUsers(currentId),
      getPlayoffBracket(currentId),
    ])) as [SleeperLeague | null, SleeperRoster[], SleeperUserRow[], SleeperPlayoffBracket[]];

    if (!sleeperLeague) break;

    const seasonYear = parseInt(String(sleeperLeague.season), 10);
    if (!Number.isFinite(seasonYear)) break;

    const userByOwner = new Map<string, SleeperUserRow>();
    for (const u of users as SleeperUserRow[]) {
      if (u.user_id) userByOwner.set(u.user_id, u);
    }

    /*
     * Only a FINISHED season has a champion. Sleeper leaves `w`/`l` null on undecided
     * games, but the metadata fallback is a league-level field that can outlive the
     * season it describes — so an in-season row must not read it.
     */
    const seasonComplete = String(sleeperLeague.status ?? "").toLowerCase() === "complete";
    const winnerFields = sleeperLeague as unknown as { metadata?: unknown; winner_roster_id?: unknown };
    const lastStanding =
      seasonComplete && resolveBracketPlacements(bracket).championRosterId == null
        ? await lastStandingFor({ platformLeagueId: currentId, year: seasonYear, metadata: winnerFields.metadata }, rosters)
        : null;
    const { winnerRosterId, loserRosterId } =
      lastStanding ??
      (seasonComplete ? parseChampionFromBracket(bracket, winnerFields) : { winnerRosterId: null, loserRosterId: null });

    let championName: string | null = null;
    let championAvatar: string | null = null;
    let runnerUpName: string | null = null;
    let championTeamId: string | null = null;

    if (winnerRosterId != null) {
      const winRoster = rosters.find((r) => r.roster_id === winnerRosterId);
      const ownerId = winRoster?.owner_id;
      const u = ownerId ? userByOwner.get(ownerId) : undefined;
      championName = u?.display_name ?? null;
      championAvatar = u?.avatar ?? null;
      // Sleeper reuses roster numbers. A former champion keeps their name and
      // portrait, but their replacement must never inherit the championship.
      if (ownerId) {
        const matches = await prisma.leagueTeam.findMany({
          where: { leagueId, platformUserId: ownerId },
          select: { id: true },
          take: 2,
        });
        championTeamId = matches.length === 1 ? matches[0]!.id : null;
      }
    }

    if (loserRosterId != null) {
      const loseRoster = rosters.find((r) => r.roster_id === loserRosterId);
      const ownerId = loseRoster?.owner_id;
      const u = ownerId ? userByOwner.get(ownerId) : undefined;
      runnerUpName = u?.display_name ?? null;
    }

    const teamRecords: LeagueSeasonTeamRecord[] = rosters.map((r) => {
      const u = r.owner_id ? userByOwner.get(r.owner_id) : undefined;
      const pf = pointsFor(r);
      const pa = pointsAgainst(r);
      const isChampion = winnerRosterId != null && r.roster_id === winnerRosterId;
      const isRunnerUp = loserRosterId != null && r.roster_id === loserRosterId;
      return {
        rosterId: r.roster_id,
        ownerId: r.owner_id,
        managerName: u?.display_name ?? "Unknown",
        managerAvatar: u?.avatar ? `https://sleepercdn.com/avatars/thumbs/${u.avatar}` : null,
        teamName: u?.metadata?.team_name ?? null,
        wins: r.settings?.wins ?? 0,
        losses: r.settings?.losses ?? 0,
        ties: r.settings?.ties ?? 0,
        pointsFor: pf,
        pointsAgainst: pa,
        isChampion,
        isRunnerUp,
      };
    });

    const sortedByRecord = [...teamRecords].sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      return b.pointsFor - a.pointsFor;
    });
    const regularSeasonWinnerName =
      sortedByRecord[0] && sortedByRecord[0].wins + sortedByRecord[0].losses + sortedByRecord[0].ties > 0
        ? sortedByRecord[0].managerName
        : null;

    const recRaw = sleeperLeague.scoring_settings as Record<string, number> | undefined;
    const rec = recRaw?.rec;
    const settings = sleeperLeague.settings as Record<string, unknown> | undefined;
    const typeVal = settings?.type;
    const isDynasty = typeVal === 2 || typeVal === "2";

    await prisma.leagueSeason.upsert({
      where: {
        leagueId_season: {
          leagueId,
          season: seasonYear,
        },
      },
      update: {
        platformLeagueId: currentId,
        championTeamId,
        championName,
        championAvatar,
        runnerUpName,
        regularSeasonWinnerName,
        teamRecords: teamRecords as unknown as object[],
        teamCount: sleeperLeague.total_rosters ?? null,
        scoringFormat: scoringFormatFromSettings(rec),
        isDynasty,
        status: sleeperLeague.status === "complete" ? "complete" : "in_season",
      },
      create: {
        leagueId,
        season: seasonYear,
        platformLeagueId: currentId,
        championTeamId,
        championName,
        championAvatar,
        runnerUpName,
        regularSeasonWinnerName,
        teamRecords: teamRecords as unknown as object[],
        teamCount: sleeperLeague.total_rosters ?? null,
        scoringFormat: scoringFormatFromSettings(rec),
        isDynasty,
        status: sleeperLeague.status === "complete" ? "complete" : "in_season",
      },
    });

    count += 1;
    yearsFound.push(seasonYear);

    const previousLeagueId = sleeperLeague.previous_league_id as string | null | undefined;
    currentId =
      previousLeagueId != null && String(previousLeagueId).length > 0 ? String(previousLeagueId) : null;
    if (currentId) await sleep(DELAY_MS);
  }

  yearsFound.sort((a, b) => a - b);

  return { seasons: count, yearsFound };
}
