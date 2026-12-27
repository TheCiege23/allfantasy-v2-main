/**
 * Resolves deterministic player stats from multiple sources (Prompt 130):
 * - FantasyCalc
 * - Sleeper-linked identity / ADP
 * - ESPN injury feed cache (sports_injuries)
 * - Internal ADP snapshot
 * - Internal player projections
 * - League scoring settings
 */

import { matchInjuryRowsToPlayers } from '@/lib/injuries/matchInjuryRows';
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch';
import { prisma } from '@/lib/prisma';
import { loadRiSeasonRowsForName } from './riSeasonRowsByName';
import { findLiveAdp } from '@/lib/adp/liveAdpFallback';
import { findMultiADP, findUniqueMultiADP, primeMultiPlatformADP } from '@/lib/multi-platform-adp';
import { normalizePlayerName } from '@/lib/team-abbrev';
import { type FantasyCalcSettings } from '@/lib/fantasycalc';
import { getPlayerValuesForNamesDbFirst } from '@/lib/fantasycalc-db';
import type {
  ResolvedPlayerStats,
  HistoricalSeasonRow,
  MarketAdpSignal,
  ProjectionRow,
  ScoringFormat,
  LeagueScoringSettings,
  InjurySignal,
} from './types';
import { DEFAULT_SPORT, normalizeToSupportedSport } from '@/lib/sport-scope';
import {
  disambiguate,
  IDENTITY_MAP_SELECT,
} from '@/lib/shared-services/player-identity/PlayerIdentityResolver';

const HISTORICAL_SEASONS_LIMIT = 5;

type HistoricalResolved = {
  rows: HistoricalSeasonRow[];
  rollingInsightsPlayerId: string | null;
  team: string | null;
  position: string | null;
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function scoringToFantasyCalc(
  scoringFormat?: ScoringFormat,
  leagueScoringSettings?: LeagueScoringSettings | null
): FantasyCalcSettings {
  const toFantasyCalcPpr = (value: number): 0 | 0.5 | 1 => {
    if (value >= 0.75) return 1;
    if (value >= 0.25) return 0.5;
    return 0;
  };
  const pprFromFormat =
    scoringFormat === 'non_ppr' ? 0 : scoringFormat === 'half_ppr' ? 0.5 : 1;
  const pprRaw =
    typeof leagueScoringSettings?.ppr === 'number'
      ? leagueScoringSettings.ppr
      : pprFromFormat;
  const ppr = toFantasyCalcPpr(pprRaw);
  return {
    isDynasty: true,
    numQbs: leagueScoringSettings?.superflex ? 2 : 1,
    numTeams: 12,
    ppr,
  };
}

function inferTrendFromHistorical(historical: HistoricalSeasonRow[]): number {
  if (historical.length < 2) return 0;
  const points = [...historical]
    .reverse()
    .map((row) =>
      row.fantasyPointsPerGame ??
      (row.gamesPlayed && row.fantasyPoints ? row.fantasyPoints / row.gamesPlayed : null)
    )
    .filter((v): v is number => v != null && Number.isFinite(v));
  if (points.length < 2) return 0;
  const delta = points[points.length - 1] - points[0];
  return Math.round(delta * 10) / 10;
}

function scoreInjuryRisk(status: string | null, note: string | null): number | null {
  const raw = `${status ?? ''} ${note ?? ''}`.toLowerCase();
  if (!raw.trim()) return null;
  if (raw.includes('out') || raw.includes('ir') || raw.includes('pup')) return 90;
  if (raw.includes('doubtful')) return 75;
  if (raw.includes('questionable')) return 55;
  if (raw.includes('limited') || raw.includes('probable') || raw.includes('day-to-day')) return 35;
  if (raw.includes('healthy') || raw.includes('active')) return 15;
  return 45;
}

function applyScoringAdjustment(
  basePoints: number | null,
  position: string | null,
  historical: HistoricalSeasonRow[],
  leagueScoringSettings?: LeagueScoringSettings | null
): number | null {
  if (basePoints == null || !Number.isFinite(basePoints)) return null;
  if (!leagueScoringSettings) return basePoints;

  const ppr = typeof leagueScoringSettings.ppr === 'number' ? leagueScoringSettings.ppr : null;
  const tePremium =
    typeof leagueScoringSettings.tePremium === 'number'
      ? leagueScoringSettings.tePremium
      : null;
  const passTdPoints =
    typeof leagueScoringSettings.passTdPoints === 'number'
      ? leagueScoringSettings.passTdPoints
      : null;

  const latest = historical[0];
  const receptions = latest?.receptions ?? 0;
  let adjusted = basePoints;

  if (ppr != null) {
    // Baseline projections are approximately PPR=1 in this flow.
    adjusted += (ppr - 1) * receptions;
  }
  if (position === 'TE' && tePremium != null && tePremium > 0) {
    adjusted += tePremium * receptions;
  }
  if (position === 'QB' && passTdPoints != null) {
    const passTdsFromYards =
      latest?.passingYards != null ? Math.max(0, latest.passingYards / 150) : 0;
    adjusted += (passTdPoints - 4) * passTdsFromYards;
  }
  return Math.round(adjusted * 10) / 10;
}

export async function resolvePlayerStats(
  playerName: string,
  options?: {
    sport?: string | null;
    scoringFormat?: ScoringFormat;
    leagueScoringSettings?: LeagueScoringSettings | null;
    /** Verifying context when the caller knows which player it means (binds a shared name). */
    position?: string | null;
    team?: string | null;
  }
): Promise<ResolvedPlayerStats | null> {
  const name = playerName.trim();
  if (!name) return null;

  const sport = normalizeToSupportedSport(options?.sport ?? DEFAULT_SPORT);
  const settings = scoringToFantasyCalc(
    options?.scoringFormat,
    options?.leagueScoringSettings
  );
  if (sport === 'NFL') await primeMultiPlatformADP();

  /*
   * The FantasyCalc entry is read FIRST because it is also evidence of WHO the name means: it
   * carries only fantasy-relevant players, so for "Lamar Jackson" it names the Ravens QB, not the
   * Falcons CB who shares Rolling Insights' name index. See `resolveHistorical`.
   */
  const fcLookup = sport === 'NFL' ? await lookupFantasyCalc(name, settings) : null;
  const callerHint =
    options?.position || options?.team
      ? { position: options?.position ?? null, team: options?.team ?? null }
      : null;
  const fcHint =
    sport === 'NFL' && fcLookup && (fcLookup.position || fcLookup.team)
      ? { position: fcLookup.position ?? null, team: fcLookup.team ?? null }
      : null;
  const historicalResolved = await resolveHistorical(name, sport, callerHint ?? fcHint ?? {});
  const [projection, internalAdp, marketAdp, internalProjectionPoints, injury, sleeperSignal, scheduleDifficultyScore] =
    await Promise.all([
      Promise.resolve(buildProjection(fcLookup, name, historicalResolved.rows, sport)),
      resolveInternalAdp(name, sport, options?.scoringFormat),
      resolveMarketAdp(name, sport),
      resolveInternalProjectionPoints(sport, historicalResolved.rollingInsightsPlayerId),
      resolveInjurySignal(name, sport, { team: historicalResolved.team, position: historicalResolved.position }),
      resolveSleeperSignal(name, sport, historicalResolved.team),
      resolveScheduleDifficultyScore(
        sport,
        historicalResolved.team ??
          (sport === 'NFL' ? findMultiADP(name, historicalResolved.position ?? undefined)?.team ?? null : null)
      ),
    ]);

  /*
   * `marketAdp` sits LAST, after the market board, on purpose: it is the fallback for the players
   * the board does not price, not a replacement for it. Its identity comes from an `adp_data` row keyed to
   * a player id, so unlike the PlayerIdentityMap route it cannot hand back a name-twin's
   * position — which matters, because `resolveSleeperSignal` disambiguates with BOTH hints
   * null for any player with no history (every 2026 rookie), against 178 known NFL homonym
   * groups.
   */
  const nflAdp = sport === 'NFL' ? findMultiADP(name) : null;
  const fallbackPosition =
    historicalResolved.position ??
    projection?.position ??
    nflAdp?.position ??
    marketAdp?.position ??
    null;
  const fallbackTeam =
    historicalResolved.team ??
    projection?.team ??
    nflAdp?.team ??
    marketAdp?.team ??
    null;

  const adjustedProjection = applyScoringAdjustment(
    projection?.redraftValue ?? internalProjectionPoints,
    fallbackPosition,
    historicalResolved.rows,
    options?.leagueScoringSettings
  );

  const mergedProjection: ProjectionRow | null = projection
    ? {
        ...projection,
        redraftValue: adjustedProjection ?? projection.redraftValue,
      }
    : internalProjectionPoints != null
      ? {
          value: Math.round(internalProjectionPoints * 25),
          rank: 999,
          positionRank: 999,
          trend30Day: inferTrendFromHistorical(historicalResolved.rows),
          redraftValue: adjustedProjection ?? internalProjectionPoints,
          source: 'internal_projection',
          position: fallbackPosition,
          team: fallbackTeam,
          volatility: null,
        }
      : null;

  return {
    name,
    position: fallbackPosition,
    team: fallbackTeam,
    historical: historicalResolved.rows,
    projection: mergedProjection,
    internalAdp,
    sleeperAdp: sleeperSignal.sleeperAdp,
    marketAdp,
    internalProjectionPoints:
      adjustedProjection ?? internalProjectionPoints ?? mergedProjection?.redraftValue ?? null,
    injury,
    scheduleDifficultyScore,
    sourceFlags: {
      fantasyCalc: projection != null,
      sleeper: sleeperSignal.available,
      espnInjuryFeed: injury.source === 'espn',
      internalAdp: internalAdp != null,
      marketAdp: marketAdp != null,
      internalProjections: internalProjectionPoints != null,
      leagueScoringSettings:
        options?.leagueScoringSettings != null &&
        Object.keys(options.leagueScoringSettings).length > 0,
    },
  };
}

/**
 * 🛑 BOUND TO ONE ROLLING INSIGHTS ID, NOT TO A NAME (2026-10-11). This used to read every RI row
 * answering to the name and let `rows[0]` supply team, position and the RI id that
 * `resolveInternalProjectionPoints` then priced — 38 NFL names map to 79 RI ids, and Byron Young
 * LB (LAR) / DT (PHI) came back as one interleaved career. See `riSeasonRowsByName.ts`.
 *
 * The verifying hint is the caller's position/team when it has them, else FantasyCalc's entry for
 * the name, else the NFL ADP board's entry when the board holds exactly ONE player by that name —
 * the fantasy-relevant player a comparison is about. With none, a shared name yields NO history
 * rather than a guess.
 */
async function resolveHistorical(
  playerName: string,
  sport: string,
  hint: { position?: string | null; team?: string | null } = {}
): Promise<HistoricalResolved> {
  const normalized = playerName.trim();
  if (!normalized) {
    return {
      rows: [],
      rollingInsightsPlayerId: null,
      team: null,
      position: null,
    };
  }

  let position = hint.position ?? null;
  let team = hint.team ?? null;
  if (!position && !team && normalizeToSupportedSport(sport) === 'NFL') {
    // `findMultiADP(name)` falls back to its FIRST namesake — a guess. Only a unique entry is evidence.
    const adp = findUniqueMultiADP(normalized);
    position = adp?.position ?? null;
    team = adp?.team ?? null;
  }

  const resolved = await loadRiSeasonRowsForName({
    name: normalized,
    sport,
    position,
    team,
    limit: HISTORICAL_SEASONS_LIMIT,
  });

  return {
    rows: resolved.rows.map((row) => {
      const stats = (row.stats as Record<string, number | null>) ?? {};
      return {
        season: row.season,
        gamesPlayed: row.gamesPlayed ?? null,
        fantasyPoints: row.fantasyPoints ?? null,
        fantasyPointsPerGame:
          row.fantasyPointsPerGame ??
          (row.fantasyPoints && row.gamesPlayed
            ? row.fantasyPoints / row.gamesPlayed
            : null),
        passingYards: stats.passing_yards ?? stats.passingYards ?? null,
        rushingYards: stats.rushing_yards ?? stats.rushingYards ?? null,
        receivingYards: stats.receiving_yards ?? stats.receivingYards ?? null,
        receptions: stats.receptions ?? null,
      };
    }),
    rollingInsightsPlayerId: resolved.rollingInsightsPlayerId,
    team: resolved.team,
    position: resolved.position,
  };
}

type FantasyCalcLookup = NonNullable<
  ReturnType<Awaited<ReturnType<typeof getPlayerValuesForNamesDbFirst>>['get']>
>;

async function lookupFantasyCalc(
  playerName: string,
  settings: FantasyCalcSettings
): Promise<FantasyCalcLookup | null> {
  const normalized = playerName.trim();
  if (!normalized) return null;
  const map = await getPlayerValuesForNamesDbFirst([normalized], settings);
  const key = normalized.toLowerCase();
  return map.get(key) ?? map.get(playerName) ?? null;
}

function buildProjection(
  lookup: FantasyCalcLookup | null,
  playerName: string,
  historical: HistoricalSeasonRow[],
  sport: string
): ProjectionRow | null {
  const normalized = playerName.trim();
  if (!lookup || !normalized) return null;

  const trendFallback = inferTrendFromHistorical(historical);
  const normalizedSport = normalizeToSupportedSport(sport);
  const adp = normalizedSport === 'NFL'
    ? findMultiADP(normalized, lookup.position ?? undefined, lookup.team ?? undefined)
    : null;

  return {
    value: lookup.value,
    rank: lookup.rank,
    positionRank: lookup.positionRank,
    trend30Day: lookup.trend30Day ?? trendFallback,
    redraftValue: lookup.redraftValue ?? null,
    source: 'fantasycalc',
    position: lookup.position ?? null,
    team: lookup.team ?? adp?.team ?? null,
    volatility: lookup.volatility ?? null,
  };
}

/*
 * ⚠ NO NAME FALLBACK. This used to re-query `player_season_stats` by name when no RI id was
 * resolved — the same rows `resolveHistorical` had just read, so the only case it ever changed
 * was the one where that resolver REFUSED a shared name, and there it put a namesake's career
 * projection back. No id, no projection.
 */
async function resolveInternalProjectionPoints(
  sport: string,
  rollingInsightsPlayerId: string | null
): Promise<number | null> {
  const playerId = rollingInsightsPlayerId;
  if (!playerId) return null;

  const projection = await prisma.playerCareerProjection.findFirst({
    where: { sport, playerId },
    orderBy: { season: 'desc' },
    select: { projectedPointsYear1: true },
  });
  return projection?.projectedPointsYear1 ?? null;
}

/**
 * Draft cost from `adp_data`, for the players `findMultiADP`'s board does not price.
 *
 * ⚠ NFL ONLY, and that is not a stub — `lib/adp/liveAdpFallback.ts` defaults to the NFL
 * consensus board, and asking it for another sport would return an empty map and a null here
 * anyway. Guarding makes the no-op explicit and skips the query.
 *
 * ⚠ THE LEAGUE'S SCORING IS DELIBERATELY NOT PASSED THROUGH. `redraft`/`standard` is the
 * BLENDED board — it carries the CSV-derived veterans and ffc's rookies together — whereas
 * `redraft`/`ppr` is pure ffc and would drop most veterans. The superset is the right board;
 * the price of that choice is that the basis must be disclosed wherever the number renders,
 * which is why {@link MarketAdpSignal} carries `scoring`.
 */
async function resolveMarketAdp(playerName: string, sport: string): Promise<MarketAdpSignal | null> {
  if (normalizeToSupportedSport(sport) !== 'NFL') return null;
  const entry = await findLiveAdp(playerName).catch(() => null);
  if (!entry) return null;
  return {
    adp: entry.adp,
    providerCount: entry.providerCount,
    providers: entry.providers,
    season: entry.season,
    week: entry.week,
    format: entry.format,
    scoring: entry.scoring,
    position: entry.position,
    team: entry.team,
  };
}

async function resolveInternalAdp(
  playerName: string,
  sport: string,
  scoringFormat?: ScoringFormat
): Promise<number | null> {
  const formatCandidates = new Set<string>(['default', scoringFormat ?? 'ppr', 'ppr']);
  const snapshots = await prisma.aiAdpSnapshot.findMany({
    where: {
      sport,
      leagueType: 'redraft',
      formatKey: { in: Array.from(formatCandidates) },
    },
    orderBy: { computedAt: 'desc' },
    take: 4,
    select: { snapshotData: true },
  });
  const normalized = normalizePlayerName(playerName);
  for (const row of snapshots) {
    const data = Array.isArray(row.snapshotData)
      ? (row.snapshotData as Array<Record<string, unknown>>)
      : [];
    for (const item of data) {
      const candidateName = typeof item.playerName === 'string' ? item.playerName : '';
      if (!candidateName) continue;
      if (normalizePlayerName(candidateName) !== normalized) continue;
      const adp = typeof item.adp === 'number' ? item.adp : Number(item.adp);
      if (Number.isFinite(adp)) return adp;
    }
  }
  return null;
}

async function resolveInjurySignal(
  playerName: string,
  sport: string,
  identity: { team?: string | null; position?: string | null } = {}
): Promise<InjurySignal> {
  const injuries = await prisma.sportsInjury.findMany({
    where: {
      sport,
      source: 'espn',
      playerName: { contains: playerName, mode: 'insensitive' },
      // A healed player drops off ESPN's report; his last row is not today's word.
      expiresAt: { gt: new Date() },
    },
    orderBy: [{ date: 'desc' }, { updatedAt: 'desc' }],
    take: 12,
    select: {
      playerName: true,
      team: true,
      position: true,
      status: true,
      description: true,
      type: true,
      date: true,
      fetchedAt: true,
    },
  });

  /*
   * 🛑 NO MORE `?? injuries[0]`. The query is a substring match, so its first row could be anyone
   * whose name CONTAINS this one — and a name shared by two athletes (WR vs LB Justin Jefferson)
   * returned whichever was reported last. Bind by name verified with team and position, or not at all.
   */
  const match =
    matchInjuryRowsToPlayers(injuries, [{ name: playerName, ...identity }], sport)
      .byPlayer.get(normalizeMatchName(playerName))?.[0] ?? null;

  if (!match) {
    return { status: null, source: 'none', riskScore: null, note: null };
  }

  const note = match.description ?? match.type ?? null;
  return {
    status: match.status ?? null,
    source: 'espn',
    riskScore: scoreInjuryRisk(match.status ?? null, note),
    note,
  };
}

/**
 * ⚠ `PlayerIdentityMap` HOLDS MORE THAN ONE ROW PER NAME, so this cannot use
 * `findFirst`. Measured on production 2026-08-28: NFL has 178 duplicate
 * `normalizedName` groups covering 373 rows, and the twins routinely split the
 * provider ids — one row carries the `sleeperId` while the other carries none.
 * `findFirst` with no `orderBy` lets Postgres return either, so this reported a
 * player as unavailable roughly half the time for those names, purely on which
 * row the planner happened to hand back.
 *
 * The duplicates are NOT safely mergeable (some are real homonyms — two Kyle
 * Williamses, both WR, both NE, distinguishable only by birthday, and `dob` is
 * unpopulated on every row in every sport), so the fix is at the read: take all
 * candidates and let the shared scorer choose.
 *
 * `teamHint` is passed but a position hint deliberately is NOT — see the warning
 * on `disambiguate`, whose -3 mismatch penalty would fire on a third of correct
 * rows given this caller's fine-grained RI position vocabulary.
 */
async function resolveSleeperSignal(
  playerName: string,
  sport: string,
  teamHint: string | null
): Promise<{ available: boolean; sleeperAdp: number | null }> {
  const normalized = normalizePlayerName(playerName);
  const candidates = await prisma.playerIdentityMap.findMany({
    where: {
      normalizedName: normalized,
      sport,
    },
    select: IDENTITY_MAP_SELECT,
    // Stable input order so a scoring tie resolves the same way on every call.
    orderBy: { id: 'asc' },
  });
  const identity = candidates.length
    ? disambiguate(candidates, null, teamHint).best
    : null;

  const adp = sport === 'NFL' ? findMultiADP(playerName)?.redraft?.sleeper ?? null : null;
  if (identity?.sleeperId || adp != null) {
    return { available: true, sleeperAdp: adp };
  }

  const sleeperRow = await prisma.sportsPlayer.findFirst({
    where: {
      sport,
      source: 'sleeper',
      name: { equals: playerName, mode: 'insensitive' },
    },
    select: { id: true },
  });
  return {
    available: Boolean(sleeperRow),
    sleeperAdp: adp,
  };
}

async function resolveScheduleDifficultyScore(
  sport: string,
  team: string | null
): Promise<number | null> {
  if (!team) return null;

  const upcomingGames = await prisma.sportsGame.findMany({
    where: {
      sport,
      OR: [{ homeTeam: team }, { awayTeam: team }],
      startTime: { gte: new Date() },
    },
    orderBy: { startTime: 'asc' },
    take: 6,
    select: {
      homeTeam: true,
      awayTeam: true,
    },
  });

  if (upcomingGames.length === 0) return null;
  const opponents = upcomingGames
    .map((g) => (g.homeTeam === team ? g.awayTeam : g.homeTeam))
    .filter((o): o is string => Boolean(o));
  if (opponents.length === 0) return null;

  const teamStats = await prisma.teamSeasonStats.findMany({
    where: {
      sport,
      team: { in: opponents },
      gamesPlayed: { gt: 0 },
    },
    orderBy: { season: 'desc' },
    select: {
      team: true,
      pointsAgainst: true,
      gamesPlayed: true,
    },
  });

  if (teamStats.length === 0) return null;
  const latestByTeam = new Map<string, { pointsAgainst: number; gamesPlayed: number }>();
  for (const row of teamStats) {
    if (latestByTeam.has(row.team)) continue;
    if (row.pointsAgainst == null || row.gamesPlayed == null || row.gamesPlayed <= 0) continue;
    latestByTeam.set(row.team, {
      pointsAgainst: row.pointsAgainst,
      gamesPlayed: row.gamesPlayed,
    });
  }

  const values = opponents
    .map((opp) => latestByTeam.get(opp))
    .filter((v): v is { pointsAgainst: number; gamesPlayed: number } => Boolean(v))
    .map((v) => v.pointsAgainst / v.gamesPlayed);

  if (values.length === 0) return null;
  const avgPointsAllowed = values.reduce((sum, value) => sum + value, 0) / values.length;
  // Lower opponent points allowed means tougher schedule (higher difficulty score).
  const score = clamp(50 + (22 - avgPointsAllowed) * 4, 5, 95);
  return Math.round(score * 10) / 10;
}
