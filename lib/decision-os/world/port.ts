/**
 * Decision OS — Phase 2 Canonical World Assembly: the READ-ONLY data-access port.
 *
 * This is the ONLY file in the substrate permitted to import prisma, and it exposes ONLY read methods
 * (`findUnique` / `findMany`). There is intentionally no create/update/upsert/delete surface anywhere
 * in the world module, so the read-only guarantee is structural: nothing the assembler can reach is
 * able to write. In particular this NEVER calls `resolveRedraftRosterLookup` (which performs owner
 * repair via `prisma.redraftRoster.update`).
 */
import { prisma } from '@/lib/prisma'
import { loadAdpBySleeperId } from '@/lib/adp/resolveAdp'
import type {
  RawAdpRow,
  RawInjuryContextRow,
  RawLeagueActivityCounts,
  RawLeagueReputationRow,
  RawLeagueRow,
  RawMarketValueRow,
  RawMatchupFactRow,
  RawNewsRow,
  RawPerformanceRow,
  RawPlayerGameFactRow,
  RawPlayerMetadataRow,
  RawIdpValueRow,
  RawPlayerValueRow,
  RawProjectionRow,
  RawRosterRow,
  RawScheduleGameRow,
  RawTeamRow,
  RawWeatherRow,
} from './facts'
import { priceIdpBoard, resolveLeagueIdpScoring } from '@/lib/idp-projections/leagueIdpVorp'
import { memoizedIdpBoard } from '@/lib/idp-projections/idpBoardMemo'
import { projectRosterSlots } from './derive'
import { loadLatestPlayerValueSnapshots } from '@/lib/player-values/latestPlayerValueSnapshots'
import { mapRedraftRosterRowToRawRoster, unionRosterRows, type RawRedraftRosterRow } from './redraftRoster'
import { resolveLeagueConcept } from '@/lib/league/leagueConceptOptions'
import { espnSportOf, sleeperReadableRosters } from '@/lib/core-app/rosterIdSpace'
import { applyBridgeKeepingSlots, bridgeColumnFor, isDeclaredBridge, loadBridgedLeagues } from '@/lib/core-app/bridgedRosterIds'
import { nonSleeperExternalIdWhere } from '@/lib/player-identity/externalIdNamespace'
import { sharedRead } from '@/lib/af-projections/sharedReadCache'

export interface CanonicalWorldPort {
  loadLeague(leagueId: string): Promise<RawLeagueRow | null>
  loadTeams(leagueId: string): Promise<RawTeamRow[]>
  loadRosters(leagueId: string): Promise<RawRosterRow[]>
  loadPerformances(teamIds: string[], season: number): Promise<RawPerformanceRow[]>
}

export const defaultCanonicalWorldPort: CanonicalWorldPort = {
  async loadLeague(leagueId) {
    const row = await prisma.league.findUnique({
      where: { id: leagueId },
      select: {
        id: true,
        sport: true,
        season: true,
        scoring: true,
        scoringPresetId: true,
        leagueType: true,
        isDynasty: true,
        rosterSize: true,
        starters: true,
        irSlots: true,
        taxiSlots: true,
        waiverType: true,
        waiverBudget: true,
        waiverMinBid: true,
        waiverHours: true,
        tradeReviewHours: true,
        tradeDeadlineWeek: true,
        draftPickTrading: true,
        settings: true,
        lastSyncedAt: true,
        syncStatus: true,
        platform: true,
        platformLeagueId: true,
      },
    })
    if (!row) return null
    return {
      id: row.id,
      sport: String(row.sport),
      season: row.season,
      scoring: row.scoring ?? null,
      scoringPresetId: row.scoringPresetId ?? null,
      leagueType: resolveLeagueConcept(row.settings, row.leagueType),
      isDynasty: row.isDynasty,
      rosterSize: row.rosterSize ?? null,
      starters: row.starters ?? null,
      irSlots: row.irSlots ?? null,
      taxiSlots: row.taxiSlots ?? null,
      waiverType: row.waiverType ?? null,
      waiverBudget: row.waiverBudget ?? null,
      waiverMinBid: row.waiverMinBid ?? null,
      waiverHours: row.waiverHours ?? null,
      tradeReviewHours: row.tradeReviewHours ?? null,
      tradeDeadlineWeek: row.tradeDeadlineWeek ?? null,
      draftPickTrading: row.draftPickTrading ?? null,
      settings: row.settings ?? null,
      lastSyncedAt: row.lastSyncedAt ?? null,
      syncStatus: row.syncStatus ?? null,
      platform: row.platform ?? null,
      platformLeagueId: row.platformLeagueId ?? null,
    }
  },

  async loadTeams(leagueId) {
    const rows = await prisma.leagueTeam.findMany({
      where: { leagueId },
      select: {
        id: true,
        externalId: true,
        ownerName: true,
        teamName: true,
        wins: true,
        losses: true,
        ties: true,
        pointsFor: true,
        pointsAgainst: true,
        currentRank: true,
        role: true,
        isOrphan: true,
        isCommissioner: true,
        isCoCommissioner: true,
        platformUserId: true,
        claimedByUserId: true,
      },
    })
    return rows.map((row: {
      id: string
      externalId: string | null
      ownerName: string | null
      teamName: string | null
      wins: number | null
      losses: number | null
      ties: number | null
      pointsFor: number | null
      pointsAgainst: number | null
      currentRank: number | null
      role: string | null
      isOrphan: boolean | null
      isCommissioner: boolean | null
      isCoCommissioner: boolean | null
      platformUserId: string | null
      claimedByUserId: string | null
    }) => ({
      id: row.id,
      externalId: row.externalId ?? '',
      ownerName: row.ownerName ?? '',
      teamName: row.teamName ?? '',
      wins: row.wins ?? 0,
      losses: row.losses ?? 0,
      ties: row.ties ?? 0,
      pointsFor: row.pointsFor ?? 0,
      pointsAgainst: row.pointsAgainst ?? 0,
      currentRank: row.currentRank ?? null,
      role: row.role ?? 'member',
      isOrphan: row.isOrphan ?? false,
      isCommissioner: row.isCommissioner ?? false,
      isCoCommissioner: row.isCoCommissioner ?? false,
      platformUserId: row.platformUserId ?? null,
      claimedByUserId: row.claimedByUserId ?? null,
    }))
  },

  async loadRosters(leagueId) {
    // Source 1 — canonical `Roster.playerData` (imported leagues + some native AF leagues).
    /*
     * ⚠ THE ONE PLACE THIS SUBSTRATE KNOWS THE PROVIDER, ON PURPOSE. A Fleaflicker/MFL/Fantrax/Yahoo
     * roster holds that provider's own ids, short numbers that collide with real Sleeper ids, and every
     * enrichment read below (`loadPlayerMetadataRows`, injuries, values, projections) asks the Sleeper
     * space first — so a collision named, injured and priced a stranger. Such a roster contributes no
     * ids; the facts downstream stay origin-blind because they never see one. An ESPN roster is
     * translated into Sleeper ids (ids with no identity dropped): ESPN 12483 is Matthew Stafford, and
     * read raw it was Sleeper's Jack Bech.
     */
    const rawRows = await prisma.roster.findMany({
      where: { leagueId },
      select: {
        id: true,
        platformUserId: true,
        playerData: true,
        faabRemaining: true,
        waiverPriority: true,
        settings: true,
        league: { select: { platform: true, sport: true } },
      },
    })
    /*
     * A Fleaflicker / MFL league is read THROUGH the identity bridge (bridgedRosterIds.ts) when most of
     * it translates — the same `BRIDGE_MIN_COVERAGE` rule the Player Finder applies, so a miss here
     * can still be trusted as "not on this roster". Bridged ids become Sleeper ids; an empty slot
     * stays '0' and an unbridged id stays in its slot as `unbridged:<id>` (never a bare number), so
     * lineup readers keep slot order and can count what they cannot see. Below the coverage rule, or
     * on any failure, the roster is stripped exactly as before.
     */
    const platformOfLeague = rawRows[0]?.league?.platform ?? null
    /*
     * 🛑 THE BRIDGE IS NFL, SO THE SPORT IS CHECKED HERE TOO (2026-11-27). It reads NFL
     * `PlayerIdentityMap` rows only; a Fleaflicker / MFL league of another sport put through it would
     * read its ids as NFL players, and only the coverage rule happened to stop that. `bridgeColumnFor`
     * and `loadBridgedLeagues` both refuse a known non-NFL sport, so such a league is stripped below
     * (unreadable), never bridged — `espnSportOf` is the same rule for ESPN.
     */
    const sportOfLeague = rawRows[0]?.league?.sport ?? null
    let bridgedMap: ReadonlyMap<string, string> | null = null
    if (bridgeColumnFor(platformOfLeague, sportOfLeague)) {
      const bridged = await loadBridgedLeagues([{ id: leagueId, platform: platformOfLeague, sport: sportOfLeague }]).catch(() => null)
      const verdict = bridged?.get(leagueId)
      /*
       * A pasted Yahoo league (declared `sleeper:<id>` ids) is bridged even BELOW the coverage bar. The
       * strip it would otherwise get keeps its declared ids and silently drops the unmatched ones, so a
       * lineup reader would see a short roster; bridged, each unmatched player stays in his slot as
       * `unbridged:<id>`, which every reader can count and none can read as a Sleeper id.
       */
      if (verdict?.readable || (verdict && isDeclaredBridge(verdict.column))) bridgedMap = verdict.map
    }
    const prepared: Array<Omit<(typeof rawRows)[number], 'playerData'> & { playerData: unknown }> = bridgedMap
      ? rawRows.map((r) => ({ ...r, playerData: applyBridgeKeepingSlots(r.playerData, bridgedMap!) }))
      : rawRows
    const rows = await sleeperReadableRosters(
      prepared,
      // Bridged rows are already in Sleeper's space; anything else goes through the one translator.
      (row: { league: { platform: string | null } | null }) => (bridgedMap ? 'sleeper' : row.league?.platform),
      // An ESPN league of another sport is stripped, never put through the NFL crosswalk (rosterIdSpace.ts).
      // ESPN's sport only: a native league of another sport keeps its catalog ids, which the other-sport
      // readers of this world (start/sit, lineup builder) read by sport.
      (row: { league: { platform: string | null; sport?: string | null } | null }) => espnSportOf(row.league?.platform, row.league?.sport),
    )
    const canonical: RawRosterRow[] = rows.map((row: {
      id: string
      platformUserId: string | null
      playerData: unknown
      faabRemaining: number | null
      waiverPriority: number | null
      settings: unknown
      league: { platform: string | null } | null
    }) => ({
      id: row.id,
      platformUserId: row.platformUserId ?? '',
      playerData: row.playerData ?? null,
      faabRemaining: row.faabRemaining ?? null,
      waiverPriority: row.waiverPriority ?? null,
      settings: row.settings ?? null,
      sourceModel: 'Roster',
    }))

    // Source 2 — native redraft `RedraftRoster` / `RedraftRosterPlayer` (read-only; only non-dropped
    // players). Projected into the SAME RawRosterRow shape, then unioned with canonical (Roster wins on
    // owner conflict). See ADR_CANONICAL_WORLD_REDRAFT_COVERAGE.md. This NEVER calls the write-prone
    // `resolveRedraftRosterLookup`; it reads the rows directly with a `findMany`.
    const redraftRows = await prisma.redraftRoster.findMany({
      where: { leagueId },
      select: {
        id: true,
        ownerId: true,
        faabBalance: true,
        waiverPriority: true,
        players: {
          where: { droppedAt: null },
          select: { playerId: true, slotType: true },
        },
      },
    })
    const redraft: RawRosterRow[] = redraftRows.map((row: RawRedraftRosterRow) =>
      mapRedraftRosterRowToRawRoster(row),
    )

    return unionRosterRows(canonical, redraft)
  },

  async loadPerformances(teamIds, season) {
    if (teamIds.length === 0) return []
    const rows = await prisma.teamPerformance.findMany({
      where: { teamId: { in: teamIds }, season },
      select: {
        teamId: true,
        week: true,
        season: true,
        points: true,
        opponent: true,
        result: true,
      },
    })
    return rows.map((row: {
      teamId: string
      week: number
      season: number
      points: number | null
      opponent: string | null
      result: string | null
    }) => ({
      teamId: row.teamId,
      week: row.week,
      season: row.season,
      points: row.points ?? 0,
      opponent: row.opponent ?? null,
      result: row.result ?? null,
    }))
  },
}

/**
 * READ-ONLY player-metadata read for the canonical enrichment seam (lib/decision-os/world/playerMetadata).
 *
 * Resolves raw canonical roster ids (provider ids for imported leagues, native ids for AF leagues) to
 * persisted player rows from the SportsPlayer cache — the SAME table + key the existing imported-league
 * lineup scan reads (lib/lineup-actions/sleeperLineupScan.ts). This is a single `findMany` ONLY: it never
 * writes, never warms the cache, and NEVER calls a live provider API (it reads only already-persisted
 * rows; the live Sleeper players endpoint in players-cache.ts is deliberately NOT touched). Freshest row
 * per id wins (orderBy fetchedAt desc) so the projector's first-write-wins keeps the latest.
 */
export async function loadPlayerMetadataRows(
  sport: string,
  ids: string[],
): Promise<RawPlayerMetadataRow[]> {
  const clean = Array.from(new Set(ids.filter((x) => typeof x === 'string' && x.length > 0))).slice(0, 200)
  if (clean.length === 0) return []
  /*
   * ⚠ AUTHORITATIVE FIRST, BECAUSE `externalId` AND `sleeperId` ARE DIFFERENT ID SPACES THAT
   * COLLIDE. `SportsPlayer.externalId` is 83% bare numerics written by Rolling Insights, CFBD and
   * api_football; 42,032 of them also exist as a Sleeper id and 42,031 of those are a DIFFERENT
   * PERSON. A single `OR` over both columns therefore returns the right row and a stranger's row
   * with equal standing, and `orderBy fetchedAt desc` picks between them by which feed happened
   * to sync last.
   *
   * That matters more here than in a plain lookup: the projector in ./playerMetadata indexes each
   * row under BOTH its `externalId` and its `sleeperId`, first row wins. So a colliding provider
   * row could claim a Sleeper id's key and lock the real row out of it.
   *
   * These ids are mixed by design — provider ids for imported leagues, native ids for AF leagues
   * — so the answer is order rather than exclusion. The Sleeper space is asked first; a hit there
   * is no coincidence ONLY because `loadRosters` strips the foreign-id leagues (Fleaflicker, MFL,
   * Fantrax, Yahoo) whose short numeric ids ARE real Sleeper ids, and translates ESPN's. (This said
   * "an ESPN id is long and collides with nothing"; ESPN 12483 is Matthew Stafford and Sleeper 12483
   * is Jack Bech — 17 such ids, measured 2026-09-29.) The provider read then runs only for ids
   * nothing in the Sleeper space claimed, and never for one that `mayBeSleeperId`: an NFL Sleeper id
   * with no Sleeper row would otherwise match Rolling Insights' player of that number. Both keep `fetchedAt desc`, and the authoritative rows lead the returned array so the
   * projector's first-write-wins resolves to them.
   */
  const bySleeper = await prisma.sportsPlayer.findMany({
    where: {
      sport,
      OR: [{ sleeperId: { in: clean } }, { externalId: { in: clean.map((id) => `sleeper:${id}`) } }],
    },
    orderBy: { fetchedAt: 'desc' },
    select: {
      externalId: true,
      sleeperId: true,
      name: true,
      position: true,
      team: true,
      status: true,
      source: true,
    },
  })
  const claimed = new Set<string>()
  for (const r of bySleeper) {
    if (r.sleeperId) claimed.add(r.sleeperId)
    if (r.externalId.startsWith('sleeper:')) claimed.add(r.externalId.slice('sleeper:'.length))
  }
  const unclaimed = clean.filter((id) => !claimed.has(id))
  const byProvider =
    unclaimed.length > 0
      ? await prisma.sportsPlayer.findMany({
          where: nonSleeperExternalIdWhere(unclaimed, sport),
          orderBy: { fetchedAt: 'desc' },
          select: {
            externalId: true,
            sleeperId: true,
            name: true,
            position: true,
            team: true,
            status: true,
            source: true,
          },
        })
      : []
  const rows = [...bySleeper, ...byProvider]
  return rows.map(
    (row: {
      externalId: string
      sleeperId: string | null
      name: string | null
      position: string | null
      team: string | null
      status: string | null
      source: string | null
    }) => ({
      externalId: row.externalId,
      sleeperId: row.sleeperId ?? null,
      name: row.name ?? null,
      position: row.position ?? null,
      team: row.team ?? null,
      status: row.status ?? null,
      source: row.source ?? null,
    }),
  )
}

function cleanScheduleSeason(input: string | number): string {
  const raw = String(input ?? '').trim()
  return raw.includes('-') ? raw.split('-')[0]! : raw
}

function cleanScheduleTeam(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().toUpperCase()
  return trimmed ? trimmed : null
}

function scheduleGameKey(row: Pick<RawScheduleGameRow, 'week' | 'homeTeam' | 'awayTeam'>): string {
  return `${row.week}|${cleanScheduleTeam(row.homeTeam) ?? ''}|${cleanScheduleTeam(row.awayTeam) ?? ''}`
}

/** The same reuse as the other whole-season read of these games (`leagueProjectionSchedule.ts`). */
const SEASON_GAMES_TTL_MS = 5 * 60 * 1000

/** What was read when the `SportsGame` part failed. Thrown, so that `sharedRead` does not keep it. */
class PartialSeasonGames extends Error {
  constructor(readonly rows: RawScheduleGameRow[]) {
    super('SportsGame read failed')
  }
}

/**
 * READ-ONLY season-schedule read for the F2.2 schedule/bye enrichment seam.
 *
 * Reads ONLY already-persisted schedule rows. Preference order:
 *   1. `FantasyScheduleGame` (canonical fantasy cache: source + fetchedAt + expiresAt)
 *   2. `GameSchedule` (generic schedule cache fallback: updatedAt only)
 *
 * The first row per normalized matchup key wins, so fantasy-cache rows shadow generic schedule rows when
 * both exist. NO writes, NO refreshes, NO provider API calls.
 *
 * 🛑 A WHOLE SEASON (no `teamKeys`) IS READ ONCE FOR EVERYONE WHO ASKS IN FIVE MINUTES (2026-12-25). Bye weeks need every
 * team's games, so each request read about 2,400 rows: 205,000 times in 23 days. The array is shared: never change it.
 */
export async function loadScheduleGameRows(
  sport: string,
  season: number,
  teamKeys?: string[],
): Promise<readonly RawScheduleGameRow[]> {
  const cleanSport = String(sport ?? '').trim().toUpperCase()
  if (!cleanSport) return []
  const cleanTeams = Array.from(
    new Set(
      (teamKeys ?? [])
        .map((value) => cleanScheduleTeam(value))
        .filter((value): value is string => Boolean(value)),
    ),
  )
  const read = () => readScheduleGameRows(cleanSport, season, cleanTeams)
  try {
    return cleanTeams.length > 0
      ? await read()
      : await sharedRead('season-games', `${cleanSport}:${season}`, SEASON_GAMES_TTL_MS, read)
  } catch (error) {
    if (error instanceof PartialSeasonGames) return error.rows
    throw error
  }
}

async function readScheduleGameRows(cleanSport: string, season: number, cleanTeams: string[]): Promise<RawScheduleGameRow[]> {
  const fantasyWhere =
    cleanTeams.length > 0
      ? {
          sport: cleanSport,
          season: cleanScheduleSeason(season),
          OR: [{ homeTeam: { in: cleanTeams } }, { awayTeam: { in: cleanTeams } }],
        }
      : { sport: cleanSport, season: cleanScheduleSeason(season) }

  const gameWhere =
    cleanTeams.length > 0
      ? {
          sportType: cleanSport,
          season,
          OR: [{ homeTeam: { in: cleanTeams } }, { awayTeam: { in: cleanTeams } }],
        }
      : { sportType: cleanSport, season }

  // Slice 9 — SportsGame joined the read port. It's what syncAPISportsGamesToDb
  // (NFL/NCAAF api_sports schedule sync) actually writes; before this it was a
  // write-only table no schedule consumer ever read (REQ-WIRING class gap).
  const sportsGameWhere =
    cleanTeams.length > 0
      ? {
          sport: cleanSport,
          season,
          OR: [{ homeTeam: { in: cleanTeams } }, { awayTeam: { in: cleanTeams } }],
        }
      : { sport: cleanSport, season }

  let partial = false
  const [fantasyRows, gameRows, sportsGameRows] = await Promise.all([
    prisma.fantasyScheduleGame.findMany({
      where: fantasyWhere,
      orderBy: [{ week: 'asc' }, { fetchedAt: 'desc' }],
      select: {
        sport: true,
        season: true,
        week: true,
        homeTeam: true,
        awayTeam: true,
        kickoffTime: true,
        status: true,
        source: true,
        fetchedAt: true,
        expiresAt: true,
        updatedAt: true,
      },
    }),
    prisma.gameSchedule.findMany({
      where: gameWhere,
      orderBy: [{ weekOrRound: 'asc' }, { updatedAt: 'desc' }],
      select: {
        sportType: true,
        season: true,
        weekOrRound: true,
        homeTeam: true,
        awayTeam: true,
        startTime: true,
        status: true,
        updatedAt: true,
      },
    }),
    prisma.sportsGame
      .findMany({
        where: sportsGameWhere,
        orderBy: [{ week: 'asc' }, { fetchedAt: 'desc' }],
        select: {
          sport: true,
          season: true,
          week: true,
          homeTeam: true,
          awayTeam: true,
          startTime: true,
          status: true,
          source: true,
          fetchedAt: true,
          expiresAt: true,
          updatedAt: true,
        },
      })
      .catch(() => {
        partial = true
        return []
      }),
  ])

  const combined: RawScheduleGameRow[] = [
    ...fantasyRows.map((row: {
      sport: string
      season: string
      week: number
      homeTeam: string
      awayTeam: string
      kickoffTime: Date | null
      status: string | null
      source: string
      fetchedAt: Date
      expiresAt: Date
      updatedAt: Date
    }) => ({
      sport: cleanSport,
      season: Number.parseInt(cleanScheduleSeason(row.season), 10) || season,
      week: row.week,
      homeTeam: cleanScheduleTeam(row.homeTeam),
      awayTeam: cleanScheduleTeam(row.awayTeam),
      kickoffTime: row.kickoffTime ?? null,
      status: row.status ?? null,
      source: row.source ?? null,
      fetchedAt: row.fetchedAt ?? null,
      expiresAt: row.expiresAt ?? null,
      updatedAt: row.updatedAt ?? null,
      sourceModel: 'FantasyScheduleGame' as const,
    })),
    ...gameRows.map((row: {
      sportType: string
      season: number
      weekOrRound: number
      homeTeam: string | null
      awayTeam: string | null
      startTime: Date | null
      status: string
      updatedAt: Date
    }) => ({
      sport: cleanSport,
      season: row.season,
      week: row.weekOrRound,
      homeTeam: cleanScheduleTeam(row.homeTeam),
      awayTeam: cleanScheduleTeam(row.awayTeam),
      kickoffTime: row.startTime ?? null,
      status: row.status ?? null,
      source: null,
      fetchedAt: null,
      expiresAt: null,
      updatedAt: row.updatedAt ?? null,
      sourceModel: 'GameSchedule' as const,
    })),
    ...sportsGameRows.map((row: {
      sport: string
      season: number | null
      week: number | null
      homeTeam: string
      awayTeam: string
      startTime: Date | null
      status: string | null
      source: string
      fetchedAt: Date
      expiresAt: Date
      updatedAt: Date
    }) => ({
      sport: cleanSport,
      season: row.season ?? season,
      week: row.week ?? 0,
      homeTeam: cleanScheduleTeam(row.homeTeam),
      awayTeam: cleanScheduleTeam(row.awayTeam),
      kickoffTime: row.startTime ?? null,
      status: row.status ?? null,
      source: row.source ?? null,
      fetchedAt: row.fetchedAt ?? null,
      expiresAt: row.expiresAt ?? null,
      updatedAt: row.updatedAt ?? null,
      sourceModel: 'SportsGame' as const,
    })),
  ]

  // Weekly rows dedupe on (week, matchup) as before — fantasy-cache rows still
  // shadow generic rows. Slice 9: WEEKLESS rows (daily sports / SportsGame rows
  // without a week) are no longer dropped; they dedupe on (kickoff time,
  // matchup) instead, since the next-game model anchors on real timestamps.
  // Weekless rows WITHOUT a timestamp stay excluded — nothing could ever
  // consume them without guessing.
  const deduped = new Map<string, RawScheduleGameRow>()
  for (const row of combined) {
    let key: string
    if (row.week > 0) {
      key = scheduleGameKey(row)
    } else if (row.kickoffTime instanceof Date && !Number.isNaN(row.kickoffTime.getTime())) {
      key = `t|${row.kickoffTime.toISOString()}|${cleanScheduleTeam(row.homeTeam) ?? ''}|${cleanScheduleTeam(row.awayTeam) ?? ''}`
    } else {
      continue
    }
    if (!deduped.has(key)) deduped.set(key, row)
  }
  const rows = [...deduped.values()].sort((a, b) => a.week - b.week)
  if (partial) throw new PartialSeasonGames(rows)
  return rows
}

/**
 * READ-ONLY injury-context read for the F2.3 injury/availability enrichment seam.
 *
 * Reads the SAME SportsPlayer cache as F2.1 player metadata but selects freshness fields
 * (fetchedAt / expiresAt / updatedAt) that the F2.1 read does not include, plus the IDENTITY
 * (name / team / position) the injury feed is matched on — `status` here is a ROSTER status, never
 * the designation (see `resolveInjuryContext`). One `findMany` only —
 * no writes, no cache warming, no live API calls. Freshest row per id wins (orderBy fetchedAt desc).
 */
export async function loadInjuryContextRows(
  sport: string,
  ids: string[],
): Promise<RawInjuryContextRow[]> {
  const clean = Array.from(new Set(ids.filter((x) => typeof x === 'string' && x.length > 0))).slice(0, 200)
  if (clean.length === 0) return []
  // Same two-step, and the same reason, as `loadPlayerMetadataRows` above.
  const bySleeper = await prisma.sportsPlayer.findMany({
    where: {
      sport,
      OR: [{ sleeperId: { in: clean } }, { externalId: { in: clean.map((id) => `sleeper:${id}`) } }],
    },
    orderBy: { fetchedAt: 'desc' },
    select: {
      externalId: true,
      sleeperId: true,
      status: true,
      source: true,
      fetchedAt: true,
      expiresAt: true,
      updatedAt: true,
      name: true,
      team: true,
      position: true,
    },
  })
  const claimed = new Set<string>()
  for (const r of bySleeper) {
    if (r.sleeperId) claimed.add(r.sleeperId)
    if (r.externalId.startsWith('sleeper:')) claimed.add(r.externalId.slice('sleeper:'.length))
  }
  const unclaimed = clean.filter((id) => !claimed.has(id))
  const byProvider =
    unclaimed.length > 0
      ? await prisma.sportsPlayer.findMany({
          where: nonSleeperExternalIdWhere(unclaimed, sport),
          orderBy: { fetchedAt: 'desc' },
          select: {
            externalId: true,
            sleeperId: true,
            status: true,
            source: true,
            fetchedAt: true,
            expiresAt: true,
            updatedAt: true,
            name: true,
            team: true,
            position: true,
          },
        })
      : []
  const rows = [...bySleeper, ...byProvider]
  return rows.map(
    (row: {
      externalId: string
      sleeperId: string | null
      status: string | null
      source: string | null
      fetchedAt: Date
      expiresAt: Date
      updatedAt: Date
      name?: string | null
      team?: string | null
      position?: string | null
    }) => ({
      externalId: row.externalId,
      sleeperId: row.sleeperId ?? null,
      status: row.status ?? null,
      source: row.source ?? null,
      fetchedAt: row.fetchedAt ?? null,
      expiresAt: row.expiresAt ?? null,
      updatedAt: row.updatedAt ?? null,
      name: row.name ?? null,
      team: row.team ?? null,
      position: row.position ?? null,
    }),
  )
}

/**
 * READ-ONLY ADP read for the F2.4 ADP/market-value enrichment seam.
 *
 * Reads `AdpDataRecord` — the SAME table Phase E trade enrichment reads via
 * `lib/decision-os/trade/loader.ts`, but selects richer fields (format, scoring, adpChange,
 * adpSpread, confidenceScore, providerCount, week, season, createdAt) for the world layer. Returns
 * ALL matching rows (all format/scoring variants) ordered by `createdAt desc` — format selection
 * happens in the projector (`selectBestAdpRow`), not here, so port stays format-agnostic.
 *
 * Slice limit: 200 unique ids max (same as other enrichment ports).
 * NO writes, NO live provider calls, NO cache warming.
 */
/**
 * ⚠ THE `in` CLAUSE HERE NEVER MATCHED A ROW. `AdpDataRecord.playerId` holds
 * `NFL:brian-thomas:WR:JAX` slugs and `SportsPlayer.id` uuids; callers pass Sleeper ids. All
 * 94,116 rows were unreachable, and the empty result read as "no ADP on file".
 *
 * `loadAdpBySleeperId` translates the ids; this then re-queries by the ADP table's own key to
 * keep the richer columns (spread, confidence, provider count) that the resolver does not carry,
 * and maps the result back into Sleeper-id space so the caller's lookups land.
 */
export async function loadAdpRows(
  sport: string,
  ids: string[],
  format?: string | null,
): Promise<RawAdpRow[]> {
  const clean = Array.from(new Set(ids.filter((x) => typeof x === 'string' && x.length > 0))).slice(0, 200)
  if (clean.length === 0) return []

  const resolved = await loadAdpBySleeperId({ prisma, sport, sleeperIds: clean, format })
  if (resolved.size === 0) return []
  const sleeperByAdpId = new Map<string, string>()
  for (const r of resolved.values()) sleeperByAdpId.set(r.adpPlayerId, r.sleeperId)

  const rows = await prisma.adpDataRecord.findMany({
    where: { playerId: { in: [...sleeperByAdpId.keys()] }, sport },
    orderBy: { createdAt: 'desc' },
    select: {
      playerId: true,
      adp: true,
      adpChange: true,
      adpSpread: true,
      confidenceScore: true,
      providerCount: true,
      format: true,
      scoring: true,
      season: true,
      week: true,
      source: true,
      createdAt: true,
    },
  })
  return rows.map((row: {
    playerId: string
    adp: number
    adpChange: number | null
    adpSpread: number | null
    confidenceScore: number | null
    providerCount: number | null
    format: string
    scoring: string
    season: number
    week: number
    source: string
    createdAt: Date
  }) => ({
    // Back into the caller's id space — it looks these up by the ids it handed us.
    playerId: sleeperByAdpId.get(row.playerId) ?? row.playerId,
    adp: row.adp,
    adpChange: row.adpChange ?? null,
    adpSpread: row.adpSpread ?? null,
    confidenceScore: row.confidenceScore ?? null,
    providerCount: row.providerCount ?? null,
    format: row.format,
    scoring: row.scoring,
    season: row.season,
    week: row.week,
    source: row.source,
    createdAt: row.createdAt,
  }))
}

/**
 * READ-ONLY market-value read for the F2.4 ADP/market-value enrichment seam.
 *
 * Reads `AllFantasyMarketPlayerValue` filtered by `sport + published:true`. Returns one row per
 * player (freshest by `generatedAt desc`). Currently `leagueConcept` is always 'redraft' in the
 * database (see ADR_F2_4 §2.2) — no concept filter applied so new concepts land automatically.
 *
 * NO writes, NO live API calls. If the ID space doesn't match canonical roster IDs, the miss
 * is surfaced as `market_value_unavailable` (P2 honest degrade — never fabricated).
 */
export async function loadMarketValueRows(
  sport: string,
  ids: string[],
): Promise<RawMarketValueRow[]> {
  const clean = Array.from(new Set(ids.filter((x) => typeof x === 'string' && x.length > 0))).slice(0, 200)
  if (clean.length === 0) return []
  const rows = await prisma.allFantasyMarketPlayerValue.findMany({
    where: { playerId: { in: clean }, sport, published: true },
    orderBy: { generatedAt: 'desc' },
    select: {
      playerId: true,
      marketValue: true,
      baseValue: true,
      adjustmentPercent: true,
      confidence: true,
      sampleSize: true,
      direction: true,
      leagueConcept: true,
      scoringFormat: true,
      generatedAt: true,
      updatedAt: true,
    },
  })
  return rows.map((row: {
    playerId: string
    marketValue: number
    baseValue: number
    adjustmentPercent: number
    confidence: number
    sampleSize: number
    direction: string
    leagueConcept: string
    scoringFormat: string | null
    generatedAt: Date
    updatedAt: Date
  }) => ({
    playerId: row.playerId,
    marketValue: row.marketValue,
    baseValue: row.baseValue,
    adjustmentPercent: row.adjustmentPercent,
    confidence: row.confidence,
    sampleSize: row.sampleSize,
    direction: row.direction,
    leagueConcept: row.leagueConcept,
    scoringFormat: row.scoringFormat ?? null,
    generatedAt: row.generatedAt,
    updatedAt: row.updatedAt,
  }))
}

/**
 * READ-ONLY weekly projection read for the F2.5 projection enrichment seam.
 *
 * Reads `FantasyProjection` — the canonical fantasy projection cache (importers write provider-backed
 * values only; no AI-generated or heuristic values). Returns ALL scoring-preset variants for the given
 * player IDs + sport + season + week; format selection happens in the projector (`selectBestProjectionRow`),
 * not here, so this port remains format-agnostic.
 *
 * `season` must be passed as a string (matches the DB column type). `week` must be a known current week
 * (callers must resolve `LeagueFacts.currentWeek` before invoking — if week is null, skip this call).
 *
 * Ordered by `expiresAt desc` so freshest rows come first within each scoring preset.
 * Slice limit: 200 unique ids max (consistent with other enrichment ports).
 * NO writes, NO live provider calls, NO cache warming.
 */
/**
 * Persisted FantasyCalc valuations for a set of players.
 *
 * ⚠ READ-ONLY, LOCAL, AND FORMAT-MATCHED. `PlayerValueSnapshot` is written by
 * the daily `adp-refresh` cron; this never calls FantasyCalc. That distinction
 * is the reason this loader can exist at all — every previous attempt to give
 * the trade substrate a market value was deferred with "live external API", and
 * a local table with a dated series is not one.
 *
 * ⚠ FORMAT AND QB FORMAT ARE PARAMETERS, NOT CONSTANTS. `lib/core-app/trades.ts`
 * hardcodes DYNASTY/SUPERFLEX, which is fine for the one screen it serves and
 * wrong here: pricing a 1QB redraft league off the superflex dynasty chart is
 * exactly the class of error the value engine's scarcity model was written to
 * eliminate. The caller derives both from the league.
 *
 * ⚠ `source: 'FANTASYCALC'` IS A LICENCE BOUNDARY, NOT A TIDY FILTER. The
 * ingest deliberately excludes other vendors; see the note at the top of
 * lib/player-values/ingestPlayerValues.ts before widening it.
 */
/**
 * READ-ONLY: a league's IDP values, computed from persisted projections and its own roster.
 *
 * ⚠ THIS ONE COMPUTES RATHER THAN READS, AND THAT IS FORCED. Every other loader here selects
 * from a table. No table can hold this: replacement level depends on how many defenders the
 * league starts, so the same player is worth different amounts in two leagues on the same day
 * and a persisted row would be wrong for all but one of them.
 *
 * It stays inside the port's contract regardless — Postgres only, no provider call, never
 * writes, never throws. An unpriceable league returns an empty array, which the seam reads as
 * "no IDP value here" rather than as an error.
 *
 * 🛑 `sleeperIds` ARE THE PLAYERS TO PRICE, NOT THE BOARD TO PRICE THEM ON. Until 2026-09-16 they
 * were handed to `loadLeagueIdpVorp` as the league's roster, and every caller passes a TRADE's
 * players. Replacement level is the first NON-starter at a position, and on a board of two or three
 * traded defenders every one of them is a starter — so there was no replacement level and nobody
 * was priced. Measured on staging: 0 IDP values across all 9 real trades with a priced defender,
 * on the evaluator, its roster-impact variant and the capture path. The defenders were then graded
 * off the generic AF projection instead of the league's own board.
 *
 * So the board is the league's rostered players, read through the SAME roster reader the canonical
 * world uses (imported `Roster` rows and native redraft rosters alike), plus the requested ids in
 * case one is not on a roster, and rows come back for the requested ids only. The scoring gate runs
 * first, so a league that scores no IDP — nearly all of them — reads no roster and projects nobody.
 *
 * ⚠ THE PRICED BOARD IS MEMOISED IN-PROCESS (`memoizedIdpBoard`), BECAUSE PRICING IT IS THE COST.
 * Projecting every rostered defender took the evaluator from a 570 ms median to 1,468 ms on staging,
 * and the trades panel grades every pending offer in a league — the same board each time. The key
 * carries everything that shapes the board, including any requested id that is on no roster.
 */
export async function loadIdpValueRows(args: {
  leagueId: string
  starterSlots: string[] | null
  sleeperIds: string[]
  numTeams: number
  isDynasty: boolean
}): Promise<RawIdpValueRow[]> {
  const requested = Array.from(
    new Set(args.sleeperIds.filter((x) => typeof x === 'string' && x.length > 0)),
  )
  if (requested.length === 0 || !prisma) return []
  const db = prisma

  try {
    const resolved = await resolveLeagueIdpScoring(db, args.leagueId)
    if (!resolved.ok) return []

    const rosters = await defaultCanonicalWorldPort.loadRosters(resolved.leagueId)
    const rostered = new Set<string>()
    for (const r of rosters) {
      for (const id of projectRosterSlots(r.playerData).playerIds) rostered.add(id)
    }
    const offRoster = requested.filter((id) => !rostered.has(id)).sort()

    const key = [
      resolved.leagueId,
      args.isDynasty,
      args.numTeams,
      (args.starterSlots ?? []).join(','),
      JSON.stringify(resolved.scoring),
      JSON.stringify(resolved.projectionWindow ?? null),
      offRoster.join(','),
    ].join('|')
    const scoring = resolved.scoring
    const res = await memoizedIdpBoard(key, () =>
      priceIdpBoard({
        prisma: db,
        scoring,
        sleeperIds: [...rostered, ...offRoster],
        rosterSlots: args.starterSlots,
        numTeams: args.numTeams,
        isDynasty: args.isDynasty,
        projectionWindow: resolved.projectionWindow,
      }),
    )
    const out: RawIdpValueRow[] = []
    for (const sleeperId of requested) {
      const value = res.valueBySleeperId.get(sleeperId)
      if (value == null) continue
      out.push({
        sleeperId,
        value,
        positionRank: res.positionRankBySleeperId.get(sleeperId) ?? 0,
        vorp: res.vorpBySleeperId.get(sleeperId) ?? null,
      })
    }
    return out
  } catch {
    return []
  }
}

export async function loadPlayerValueRows(
  sleeperIds: string[],
  format: string,
  qbFormat: string,
): Promise<RawPlayerValueRow[]> {
  const clean = Array.from(
    new Set(sleeperIds.filter((x) => typeof x === 'string' && x.length > 0)),
  ).slice(0, 200)
  if (clean.length === 0) return []

  /*
   * ⚠ NEWEST ROW PER ID ONLY. This used to fetch every dated snapshot for every id and leave the
   * caller to keep the first — `players × days-since-ingest-began` rows, growing daily. The caller
   * (`enrichmentPort`) still dedups first-per-id, which is now a no-op rather than the mechanism.
   *
   * The mapped fields are exactly the ones the old `select` returned, so nothing downstream sees a
   * field it did not see before (`marketStdDev` in particular stays unread here).
   */
  const rows = await loadLatestPlayerValueSnapshots({
    sleeperIds: clean,
    source: 'FANTASYCALC',
    format,
    qbFormat,
  }).catch(() => [])

  return rows.map(
    (r): RawPlayerValueRow => ({
      sleeperId: r.sleeperId,
      source: r.source,
      format: r.format,
      qbFormat: r.qbFormat,
      value: r.value,
      overallRank: r.overallRank,
      positionRank: r.positionRank,
      tradeFrequency: r.tradeFrequency,
      trend30d: r.trend30d,
      capturedAt: r.capturedAt,
    }),
  )
}

export async function loadProjectionRows(
  sport: string,
  ids: string[],
  season: string,
  week: number,
): Promise<RawProjectionRow[]> {
  const clean = Array.from(new Set(ids.filter((x) => typeof x === 'string' && x.length > 0))).slice(0, 200)
  if (clean.length === 0) return []
  const rows = await prisma.fantasyProjection.findMany({
    // AF mirror rows (source 'allfantasy') are engine output for the accuracy loop, not a
    // provider feed; consumers of this port expect provider rows.
    where: { playerId: { in: clean }, sport, season, week, source: { not: 'allfantasy' } },
    orderBy: { expiresAt: 'desc' },
    select: {
      playerId: true,
      sport: true,
      season: true,
      week: true,
      scoringPresetId: true,
      projectedPoints: true,
      stats: true,
      source: true,
      fetchedAt: true,
      expiresAt: true,
    },
  })
  return rows.map((row: {
    playerId: string
    sport: string
    season: string
    week: number
    scoringPresetId: string
    projectedPoints: number
    stats: unknown
    source: string
    fetchedAt: Date
    expiresAt: Date
  }) => ({
    playerId: row.playerId,
    sport: row.sport,
    season: row.season,
    week: row.week,
    scoringPresetId: row.scoringPresetId,
    projectedPoints: row.projectedPoints,
    stats: row.stats,
    source: row.source,
    fetchedAt: row.fetchedAt,
    expiresAt: row.expiresAt,
  }))
}

/**
 * READ-ONLY warehouse matchup fact read for the F2.10 matchup enrichment seam (ADR F2.10).
 *
 * Two bounded find*-only reads per league — the whole league's matchup facts plus its
 * (id, externalId) team bridge — joined in-process. Prisma cannot express the bridge join
 * relationally (no schema relation), and the ADR's measured cost for the full shape is
 * 0.613 ms at worst-case current scale, so this stays two indexed lookups, no raw SQL.
 * Canonical ids only leave this function; unresolved mappings are null, never guessed.
 */
export async function loadMatchupFactRows(leagueId: string): Promise<RawMatchupFactRow[]> {
  if (!leagueId) return []
  // allSettled so a failure in one lookup cannot orphan the sibling's rejection (with
  // Promise.all, the unconsumed sibling surfaces as an unhandled rejection); both settle,
  // then exactly one clean error propagates.
  const [matchupsResult, teamsResult] = await Promise.allSettled([
    prisma.matchupFact.findMany({
      where: { leagueId },
      orderBy: [{ season: 'desc' }, { weekOrPeriod: 'asc' }],
      select: {
        leagueId: true,
        sport: true,
        season: true,
        weekOrPeriod: true,
        teamA: true,
        teamB: true,
        scoreA: true,
        scoreB: true,
        winnerTeamId: true,
        createdAt: true,
      },
    }),
    prisma.leagueTeam.findMany({
      where: { leagueId },
      select: { id: true, externalId: true },
    }),
  ])
  if (matchupsResult.status === 'rejected') throw matchupsResult.reason
  if (teamsResult.status === 'rejected') throw teamsResult.reason
  const matchups = matchupsResult.value
  const teams = teamsResult.value

  const canonicalByExternalId = new Map<string, string>()
  for (const team of teams) {
    if (team.externalId) canonicalByExternalId.set(team.externalId, team.id)
  }

  return matchups.map((row) => {
    // The 0–0-with-null-winner class is the stored representation of an UNPLAYED fixture
    // (verified: all 108 such prod rows are future-season fixtures). A completed matchup can
    // legitimately contain a zero score — completeness is judged on the trio, never one score.
    const isComplete = !(row.scoreA === 0 && row.scoreB === 0 && row.winnerTeamId == null)
    return {
      leagueId: row.leagueId,
      sport: row.sport,
      season: row.season,
      weekOrPeriod: row.weekOrPeriod,
      teamACanonicalId: canonicalByExternalId.get(row.teamA) ?? null,
      teamBCanonicalId: canonicalByExternalId.get(row.teamB) ?? null,
      scoreA: row.scoreA,
      scoreB: row.scoreB,
      winnerCanonicalId: row.winnerTeamId != null ? canonicalByExternalId.get(row.winnerTeamId) ?? null : null,
      isComplete,
      createdAt: row.createdAt,
    }
  })
}

/**
 * READ-ONLY warehouse per-game fact read for the F2.9 performance enrichment seam (ADR F2.9).
 *
 * One bounded batched query for the whole roster id set — this IS the batch-loading
 * optimization; callers must never loop per player. `season` is optional: when omitted the
 * newest season present in the warehouse for these players is served (offseason honesty —
 * the view reports which season the facts came from).
 */
export async function loadPlayerGameFactRows(
  sport: string,
  ids: string[],
  season?: number,
): Promise<RawPlayerGameFactRow[]> {
  const clean = Array.from(new Set(ids.filter((x) => typeof x === 'string' && x.length > 0))).slice(0, 200)
  if (clean.length === 0) return []
  const rows = await prisma.playerGameFact.findMany({
    where: {
      playerId: { in: clean },
      sport: sport.toUpperCase(),
      ...(season != null ? { season } : {}),
    },
    orderBy: [{ season: 'desc' }, { weekOrRound: 'asc' }],
    select: {
      playerId: true,
      sport: true,
      season: true,
      weekOrRound: true,
      fantasyPoints: true,
      normalizedStats: true,
      createdAt: true,
    },
  })
  return rows.map((row) => ({
    playerId: row.playerId,
    sport: row.sport,
    season: row.season,
    weekOrRound: row.weekOrRound,
    fantasyPoints: row.fantasyPoints,
    normalizedStats: row.normalizedStats,
    createdAt: row.createdAt,
  }))
}

/**
 * READ-ONLY weather read for the F2.6 weather enrichment seam.
 *
 * Reads `WeatherCache` by team-window cache-key prefix for each supplied team abbreviation.
 * Cache keys follow the pattern `weather:team-window:{TEAM}:{YYYY-MM-DD}` (see ADR_F2_6_WEATHER.md
 * §2.2). The query uses Prisma `startsWith` on `cacheKey` per team (OR-combined) so it picks up the
 * most recent entry for each team regardless of the exact game date — this keeps F2.6 independent of
 * F2.2 schedule context. Port returns ALL matching rows; the projector takes the freshest per team.
 *
 * `teamAbbrevs` must already be normalized to UPPERCASE (matching the cache key format).
 * Slice limit: 50 unique team abbreviations (one NFL roster has at most 32 teams).
 * NO writes, NO live API calls, NO cache warming.
 */
export async function loadWeatherRows(
  teamAbbrevs: string[],
): Promise<RawWeatherRow[]> {
  const clean = Array.from(new Set(teamAbbrevs.filter((x) => typeof x === 'string' && x.length > 0))).slice(0, 50)
  if (clean.length === 0) return []

  // WeatherCache is accessed via the escape hatch (prisma as any) because the model may not be
  // present in all schema variants; the weather service already does the same thing.
  const wc = (prisma as unknown as Record<string, unknown>)['weatherCache'] as {
    findMany(args: unknown): Promise<unknown[]>
  }
  if (!wc) return []

  const rows = await wc.findMany({
    where: {
      OR: clean.map((t) => ({ cacheKey: { startsWith: `weather:team-window:${t}:` } })),
    },
    orderBy: { expiresAt: 'desc' },
    take: clean.length * 4, // up to 4 entries per team (multiple game dates in cache)
    select: {
      cacheKey: true,
      sport: true,
      eventId: true,
      temperatureF: true,
      feelsLikeF: true,
      windSpeedMph: true,
      windGustsMph: true,
      windDirectionDeg: true,
      precipChancePct: true,
      rainInches: true,
      snowInches: true,
      conditionCode: true,
      conditionLabel: true,
      isIndoor: true,
      isDome: true,
      roofClosed: true,
      fetchedAt: true,
      expiresAt: true,
      dataSource: true,
    },
  })

  return (rows as Array<{
    cacheKey: string
    sport: string | null
    eventId: string | null
    temperatureF: number | null
    feelsLikeF: number | null
    windSpeedMph: number | null
    windGustsMph: number | null
    windDirectionDeg: number | null
    precipChancePct: number | null
    rainInches: number | null
    snowInches: number | null
    conditionCode: string | null
    conditionLabel: string | null
    isIndoor: boolean
    isDome: boolean
    roofClosed: boolean
    fetchedAt: Date
    expiresAt: Date
    dataSource: string
  }>).map((row) => ({
    cacheKey: row.cacheKey,
    sport: row.sport ?? null,
    eventId: row.eventId ?? null,
    temperatureF: row.temperatureF ?? null,
    feelsLikeF: row.feelsLikeF ?? null,
    windSpeedMph: row.windSpeedMph ?? null,
    windGustsMph: row.windGustsMph ?? null,
    windDirectionDeg: row.windDirectionDeg ?? null,
    precipChancePct: row.precipChancePct ?? null,
    rainInches: row.rainInches ?? null,
    snowInches: row.snowInches ?? null,
    conditionCode: row.conditionCode ?? null,
    conditionLabel: row.conditionLabel ?? null,
    isIndoor: row.isIndoor ?? false,
    isDome: row.isDome ?? false,
    roofClosed: row.roofClosed ?? false,
    fetchedAt: row.fetchedAt,
    expiresAt: row.expiresAt,
    dataSource: row.dataSource,
  }))
}

/**
 * READ-ONLY news read for the F2.7 news-signal enrichment seam.
 *
 * Queries `PlayerNewsRecord` by sport + playerName IN list within a configurable lookback
 * window. Rows where playerName = 'General Update' or is blank are excluded at the DB level
 * (they represent general sports news without player attribution).
 *
 * `playerNames` should be passed as-is from F2.1 EnrichedPlayer.name values — Prisma uses
 * `mode: 'insensitive'` for the case-insensitive match.
 *
 * NO writes, NO live API calls, NO cache warming.
 */
export async function loadNewsRows(
  sport: string,
  playerNames: string[],
  since: Date,
): Promise<RawNewsRow[]> {
  const clean = Array.from(new Set(playerNames.filter((n) => typeof n === 'string' && n.trim().length > 0))).slice(0, 200)
  if (clean.length === 0) return []

  const rows = await prisma.playerNewsRecord.findMany({
    where: {
      sport,
      publishedAt: { gte: since },
      playerName: { in: clean, mode: 'insensitive' },
      // Exclude general news rows with no player attribution
      NOT: { playerName: { in: ['General Update', ''], mode: 'insensitive' } },
    },
    orderBy: { publishedAt: 'desc' },
    take: clean.length * 5, // up to 5 news items per player name
    select: {
      id: true,
      sport: true,
      playerName: true,
      team: true,
      headline: true,
      body: true,
      impact: true,
      fantasyRelevant: true,
      source: true,
      publishedAt: true,
      createdAt: true,
    },
  })

  return rows.map((row) => ({
    id: row.id,
    sport: row.sport,
    playerName: row.playerName,
    team: row.team ?? null,
    headline: row.headline,
    body: row.body,
    impact: row.impact,
    fantasyRelevant: row.fantasyRelevant,
    source: row.source,
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
  }))
}

/**
 * F2.8 — Load league activity counts (waiver claims, trades, roster moves) for a lookback window.
 * Issues three `_count` queries — no row data fetched. Read-only.
 */
export async function loadLeagueActivityCounts(
  leagueId: string,
  since: Date,
  lookbackDays: number,
): Promise<RawLeagueActivityCounts> {
  const [waiverClaimCount, tradeCount, rosterMoveCount] = await Promise.all([
    prisma.waiverClaim.count({ where: { leagueId, createdAt: { gte: since } } }),
    prisma.afLeagueTrade.count({ where: { leagueId, createdAt: { gte: since } } }),
    prisma.afRosterMoveHistory.count({ where: { leagueId, createdAt: { gte: since } } }),
  ])
  return { waiverClaimCount, tradeCount, rosterMoveCount, lookbackDays, loadedAt: new Date() }
}

/**
 * F2.8 — Load the precomputed LeagueReputation row for a league (read-only carry).
 * Returns null when no row exists. Prisma Decimal fields are cast to number | null.
 */
export async function loadLeagueReputation(leagueId: string): Promise<RawLeagueReputationRow | null> {
  const row = await prisma.leagueReputation.findUnique({ where: { leagueId } })
  if (!row) return null
  return {
    leagueId: row.leagueId,
    overallScore: row.overallScore !== null ? Number(row.overallScore) : null,
    tier: row.tier ?? null,
    completionRate: row.completionRate !== null ? Number(row.completionRate) : null,
    retentionRate: row.retentionRate !== null ? Number(row.retentionRate) : null,
    stabilityScore: row.stabilityScore !== null ? Number(row.stabilityScore) : null,
    longevityScore: row.longevityScore !== null ? Number(row.longevityScore) : null,
    competitivenessScore: row.competitivenessScore !== null ? Number(row.competitivenessScore) : null,
    totalSeasons: row.totalSeasons,
    lastComputedAt: row.lastComputedAt,
  }
}

/** One `AFProjectionSnapshot` row, narrowed to what the trade seam consumes. */
export interface RawAfProjectionRow {
  playerId: string
  sport: string
  season: number
  /** Null on the season-long baseline row; a number on a week-scoped row. */
  week: number | null
  /** ⚠ PER GAME. Not comparable with `RawProjectionRow.projectedPoints`, which is per week. */
  afProjection: number
  /** Rest-of-season total. NULL on rows written before the ROS columns existed. */
  rosProjection: number | null
  /** Weeks `rosProjection` covers. Needed to re-project onto a shorter league season. */
  rosWeeksRemaining: number | null
  confidenceLevel: string
  computedAt: Date
}

/**
 * READ-ONLY: the AllFantasy projection engine's own output, from `AFProjectionSnapshot`.
 *
 * ── 🛑 WHY THIS EXISTS: THE ENGINE'S OUTPUT WAS UNREACHABLE FROM VALUATION ──────────────────
 * `lib/af-projections/` computes these rows on a daily cron. Nothing in the trade-value chain read
 * them. The chain read `fantasy_projections` instead — a DIFFERENT table — and
 * {@link loadProjectionRows} explicitly filters `source: { not: 'allfantasy' }`, so even the mirror
 * rows the writer copies there are excluded by design. The calculator was shut out twice over.
 *
 * ── PRECEDENCE: WEEK-SCOPED BEATS SEASON-LONG ───────────────────────────────────────────────
 * The writer emits a season-long baseline (`week = null`) and, in the regular season, a week-scoped
 * row carrying the opponent-history adjustment. The week row is strictly better informed, so it
 * wins; the season row is the fallback. Both are returned and ordered so the caller can see which
 * it got rather than being handed one silently.
 *
 * ⚠ `season` IS AN INTEGER HERE AND A STRING IN `fantasy_projections`. Passing the wrong one does
 * not throw — Prisma rejects the type at compile time for a literal, but a `String(season)` threaded
 * through from the other port would. The parameter is typed `number` deliberately.
 */
export async function loadAfProjectionRows(
  sport: string,
  ids: string[],
  season: number,
  week: number | null,
  /**
   * Which id space the caller's ids are in. `sleeper` (the default, and every caller before this
   * existed) crosses through `PlayerIdentityMap.sleeperId`. `rolling_insights` is a NATIVE NBA /
   * NCAAB / NHL league's roster: its ids are Rolling Insights numbers, and the registry rows they
   * reach carry NO Sleeper id at all (measured 2026-11-26: 0 of 874), so the Sleeper crossing found
   * nothing and every such player was unpriced.
   *
   * 🛑 NEVER BOTH. A Rolling Insights number is a valid Sleeper id for somebody else ("1232" is Deni
   * Avdija in RI and Robert Covington in Sleeper), so the crossing follows the caller's one space.
   */
  idSpace: 'sleeper' | 'rolling_insights' = 'sleeper',
): Promise<RawAfProjectionRow[]> {
  const clean = Array.from(new Set(ids.filter((x) => typeof x === 'string' && x.length > 0))).slice(0, 200)
  if (clean.length === 0) return []

  /*
   * ── 🛑 THE ID SPACES DIFFER, AND WITHOUT THIS THE JOIN RETURNS NOTHING ──────────────────────
   * `AFProjectionSnapshot.playerId` is a `PlayerIdentityMap.id` — measured on production
   * 2026-09-02: 1,576 of 1,576 NFL rows resolve to a registry row, and ZERO are numeric.
   * Most callers hold SLEEPER ids: `redraft_roster_players.playerId` is numeric Sleeper
   * (`7679` = Alim McNeill), 2,264 of 2,315 rows.
   *
   * Joining those two directly matched **0 of 2,315 rows** — and a zero-row result is
   * indistinguishable from "the engine has not computed these players yet", which is exactly
   * the failure `af_projection_no_rows` exists to name rather than hide.
   *
   * Crossing through `PlayerIdentityMap.sleeperId` recovers most of it, measured on the same
   * data: 1,125 distinct redraft ids -> 1,065 reach the registry (94.7%) -> **866 reach an AF
   * projection (77.0%)**. The remaining 23% are players the engine has genuinely not projected,
   * which is an honest absence rather than a broken join.
   *
   * ⚠ BOTH SPACES ARE ACCEPTED AND THE RESULT IS KEYED BACK TO WHAT THE CALLER ASKED FOR, so no
   * consumer has to know which it holds. A caller passing registry ids is unaffected.
   */
  const registryRows = await prisma.playerIdentityMap
    .findMany({
      // Rolling Insights numbers are per sport, so that crossing is scoped to the sport.
      where: idSpace === 'rolling_insights'
        ? { sport, rollingInsightsId: { in: clean } }
        : { sleeperId: { in: clean } },
      select: { id: true, sleeperId: true, rollingInsightsId: true },
    })
    .catch(() => [] as Array<{ id: string; sleeperId: string | null; rollingInsightsId: string | null }>)

  /** registry id -> the id the caller asked with, so rows come back in the caller's space. */
  const backToCaller = new Map<string, string>()
  for (const r of registryRows) {
    const asked = idSpace === 'rolling_insights' ? r.rollingInsightsId : r.sleeperId
    if (asked) backToCaller.set(r.id, asked)
  }

  const lookupIds = Array.from(new Set([...clean, ...backToCaller.keys()]))

  const rows = await prisma.aFProjectionSnapshot
    .findMany({
      where: {
        playerId: { in: lookupIds },
        sport,
        season,
        // Both the week-scoped row for THIS week and the season-long baseline.
        ...(week != null ? { OR: [{ week }, { week: null }] } : { week: null }),
      },
      /*
       * Week-scoped first, then freshest — so the caller's first hit per player is the
       * best-informed row available.
       *
       * 🛑 `nulls: 'last'` IS LOAD-BEARING AND WAS MISSING. `week` is NULL for the season
       * baseline and Postgres sorts NULLS FIRST on DESC, so the bare `week: 'desc'` this used to
       * carry returned the BASELINE ahead of the week-scoped row — the opposite of the line
       * above. See `lib/core-app/playerFinder.ts` for the same trap, measured.
       */
      orderBy: [{ week: { sort: 'desc', nulls: 'last' } }, { computedAt: 'desc' }],
      select: {
        playerId: true,
        sport: true,
        season: true,
        week: true,
        afProjection: true,
        rosProjection: true,
        rosWeeksRemaining: true,
        confidenceLevel: true,
        computedAt: true,
      },
    })
    .catch(() => [])

  /*
   * Re-key to the caller's id space. A row found via the crosswalk is returned under the SLEEPER
   * id that was asked for; a row found directly keeps its own id. Without this the caller would
   * receive rows it cannot match to its own request and would count them as misses.
   */
  return (rows as RawAfProjectionRow[]).map((r) =>
    backToCaller.has(r.playerId) ? { ...r, playerId: backToCaller.get(r.playerId)! } : r,
  )
}
