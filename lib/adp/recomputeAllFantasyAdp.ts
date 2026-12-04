/**
 * D.5-scheduler ÃÂ¢ÃÂÃÂ reusable recompute service for AllFantasy AI ADP.
 *
 * Lifts the aggregation + upsert flow out of `scripts/recompute-allfantasy-adp.ts`
 * so a Vercel cron route (or any future caller) can run the recompute without
 * duplicating math. The CLI script is a thin wrapper around this module.
 *
 * Default behavior (matches D.5 spec):
 *   - Real-mode picks only.
 *   - `source` NOT IN ('test_seed', 'undone', 'corrected', 'deleted').
 *   - `assetType` IN (null, 'player') ÃÂ¢ÃÂÃÂ devy / dispersal picks excluded.
 *   - Sport NFL by default, but `options.sport` is overridable.
 *   - Mock and test draftModes can be opted in via flags (used by the CLI).
 *
 * The cron route MUST NOT include test picks unless explicitly told to.
 */

import { prisma } from '@/lib/prisma'
import { persistPreparationSnapshotHistory } from '@/lib/adp/preparationSnapshotWriter'
import { collectDraftFactSamples } from '@/lib/adp/draftFactSamples'
import { buildDraftContext } from '@/lib/adp/draftContextKey'
import { isDraftPickRowEmpty } from '@/lib/live-draft-engine/draftPickEmpty'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import type { Prisma } from '@prisma/client'
import {
  aggregateAdp,
  applyTrends,
  isPickValidForAdp,
  snapshotKey,
  type AdpSnapshot,
  type AggregatablePick,
  type DraftMode,
} from '@/lib/adp/computeAllFantasyAdp'

/**
 * Upsert computed **`AllFantasyAdpSnapshot`** rows ÃÂ¢ÃÂÃÂ shared by cron/CLI and tests.
 * Does not run aggregation; pass **`AdpSnapshot`** from **`aggregateAdp`** / **`applyTrends`**.
 */
function snapshotRow(s: AdpSnapshot): Prisma.AllFantasyAdpSnapshotCreateInput {
  return {
    playerKey: s.playerKey,
    playerName: s.playerName,
    sport: s.context.sport,
    leagueType: s.context.leagueType,
    draftType: s.context.draftType,
    scoringFormat: s.context.scoringFormat,
    rosterFormat: s.context.rosterFormat,
    teamCount: s.context.teamCount,
    season: s.context.season,
    draftMode: s.draftMode,
    sampleSize: s.sampleSize,
    averageOverallPick: s.averageOverallPick,
    averageRound: s.averageRound,
    averagePickInRound: s.averagePickInRound,
    minOverallPick: s.minOverallPick,
    maxOverallPick: s.maxOverallPick,
    standardDeviation: s.standardDeviation,
    sevenDayTrend: s.sevenDayTrend,
    thirtyDayTrend: s.thirtyDayTrend,
    contextHash: s.contextHash,
  }
}

async function persistSnapshotBatch(rows: readonly Prisma.AllFantasyAdpSnapshotCreateInput[]): Promise<number> {
  return prisma.$executeRaw`
    INSERT INTO allfantasy_adp_snapshots (
      id, "playerKey", "playerName", sport, "leagueType", "draftType", "scoringFormat",
      "rosterFormat", "teamCount", season, "draftMode", "sampleSize", "averageOverallPick",
      "averageRound", "averagePickInRound", "minOverallPick", "maxOverallPick", "standardDeviation",
      "sevenDayTrend", "thirtyDayTrend", "contextHash", "createdAt", "lastUpdatedAt"
    )
    SELECT gen_random_uuid()::text, r."playerKey", r."playerName", r.sport, r."leagueType",
      r."draftType", r."scoringFormat", r."rosterFormat", r."teamCount", r.season, r."draftMode",
      r."sampleSize", r."averageOverallPick", r."averageRound", r."averagePickInRound",
      r."minOverallPick", r."maxOverallPick", r."standardDeviation", r."sevenDayTrend",
      r."thirtyDayTrend", r."contextHash", timezone('UTC', CURRENT_TIMESTAMP), timezone('UTC', CURRENT_TIMESTAMP)
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(
      "playerKey" text, "playerName" text, sport text, "leagueType" text, "draftType" text,
      "scoringFormat" text, "rosterFormat" text, "teamCount" integer, season text, "draftMode" text,
      "sampleSize" integer, "averageOverallPick" double precision, "averageRound" double precision,
      "averagePickInRound" double precision, "minOverallPick" integer, "maxOverallPick" integer,
      "standardDeviation" double precision, "sevenDayTrend" double precision,
      "thirtyDayTrend" double precision, "contextHash" text
    )
    ON CONFLICT ("playerKey", "contextHash", "draftMode") DO UPDATE SET
      "playerName" = EXCLUDED."playerName",
      sport = EXCLUDED.sport,
      "leagueType" = EXCLUDED."leagueType",
      "draftType" = EXCLUDED."draftType",
      "scoringFormat" = EXCLUDED."scoringFormat",
      "rosterFormat" = EXCLUDED."rosterFormat",
      "teamCount" = EXCLUDED."teamCount",
      season = EXCLUDED.season,
      "sampleSize" = EXCLUDED."sampleSize",
      "averageOverallPick" = EXCLUDED."averageOverallPick",
      "averageRound" = EXCLUDED."averageRound",
      "averagePickInRound" = EXCLUDED."averagePickInRound",
      "minOverallPick" = EXCLUDED."minOverallPick",
      "maxOverallPick" = EXCLUDED."maxOverallPick",
      "standardDeviation" = EXCLUDED."standardDeviation",
      "sevenDayTrend" = EXCLUDED."sevenDayTrend",
      "thirtyDayTrend" = EXCLUDED."thirtyDayTrend",
      "lastUpdatedAt" = EXCLUDED."lastUpdatedAt"
  `
}

export async function persistAllFantasyAdpSnapshots(
  snapshots: readonly AdpSnapshot[],
): Promise<{ written: number; errors: string[] }> {
  let written = 0
  const errors: string[] = []
  async function persistOne(data: Prisma.AllFantasyAdpSnapshotCreateInput) {
    try {
      await prisma.allFantasyAdpSnapshot.upsert({
        where: {
          playerKey_contextHash_draftMode: {
            playerKey: data.playerKey,
            contextHash: data.contextHash,
            draftMode: data.draftMode,
          },
        },
        create: data,
        update: { ...data, lastUpdatedAt: new Date() },
      })
      return null
    } catch (err) {
      return `upsert ${data.playerName} (${data.draftMode}): ${err instanceof Error ? err.message : String(err)}`
    }
  }
  const batchSize = 500
  const fallbackConcurrency = 16
  for (let offset = 0; offset < snapshots.length; offset += batchSize) {
    const rows = snapshots.slice(offset, offset + batchSize).map(snapshotRow)
    if (rows.length > 1) {
      try {
        written += await persistSnapshotBatch(rows)
        continue
      } catch {
        // The statement is atomic. Retry individually to isolate an invalid row.
      }
    }
    for (let start = 0; start < rows.length; start += fallbackConcurrency) {
      const results = await Promise.all(rows.slice(start, start + fallbackConcurrency).map(persistOne))
      for (const result of results) {
        if (result === null) written++
        else errors.push(result)
      }
    }
  }
  return { written, errors }
}

export interface RecomputeAllFantasyAdpOptions {
  /** Default 'NFL'. Pass null to recompute across all sports (CLI use). */
  sport?: string | null
  /** Default null = all seasons. */
  season?: string | null
  /** Default 'real'. Pass 'all' or another mode to widen ÃÂ¢ÃÂÃÂ cron should leave default. */
  draftMode?: DraftMode | 'all'
  /** When false (default), test_seed picks AND draftMode='test' rows are excluded. */
  includeTest?: boolean
  /** Default true. Set false to perform a dry-run. Cron uses true. */
  apply?: boolean
  /** Optional overrides used only by the CLI script. */
  leagueType?: string | null
  draftType?: string | null
  teamCount?: number | null
  /** Override the wall-clock used for trend windows; tests pass a fixed Date. */
  now?: Date
  /*
   * Fold in drafts imported from other platforms (`DraftFact`). Default ON: an imported league's
   * draft history is the single largest body of real picks we hold, and it reached NOTHING before
   * - the historical sync writes `DraftFact` while this reads `DraftPick`.
   *
   * They land on their own `draftType: 'imported'` board and so cannot alter a live one. See
   * lib/adp/draftFactSamples.ts for why the draft type is not assumed.
   */
  includeImportedDrafts?: boolean
}

export interface RecomputeAllFantasyAdpReport {
  mode: 'dry-run' | 'apply'
  startedAt: string
  finishedAt: string
  durationMs: number
  sport: string | null
  season: string | null
  draftMode: DraftMode | 'all'
  includeTest: boolean
  picksScanned: number
  picksKept: number
  filteredOutBySource: number
  filteredOutByAsset: number
  filteredOutByMode: number
  /** Commissioner-cleared placeholder slots. Was silently folded into `filteredOutByAsset`. */
  filteredOutByEmptyRow: number
  /** Autopicks (a timed-out manager or a CPU team picked from our own board) — never ADP evidence. */
  filteredOutByAutopick?: number
  /** Picks contributed by imported (`DraftFact`) drafts, and what could not be used. */
  importedFactsScanned: number
  importedPicksKept: number
  importedDraftsCovered: number
  importedSkippedUnresolvedPlayer: number
  /** `importedSkippedUnresolvedPlayer` split by import platform (Yahoo has no id column yet). */
  importedSkippedUnresolvedByPlatform: Record<string, number>
  uniquePlayers: number
  uniqueContexts: number
  snapshotsWritten: number
  byDraftMode: Record<DraftMode, number>
  errors: string[]
}

interface DraftPickWithSession {
  team?: string | null
  playerId?: string | null
  playerName: string
  position: string | null
  overall: number
  round: number
  roundPick: number | null
  pickedAt: Date | null
  /** When the row was written — the pick time for every writer that leaves `pickedAt` null. */
  createdAt?: Date | null
  source: string | null
  assetType: string | null
  pickMetadata: unknown | null
  session: {
    sessionKind: string
    status: string
    teamCount: number
    draftType: string
    sportType: string | null
    id?: string
    playerPool?: string
    draftModeLabel?: string | null
    league: {
      sport: string
      season: number
      scoring: string | null
      isDynasty: boolean
      leagueVariant: string | null
      settings?: unknown
      bestBallMode?: boolean | null
      leagueType?: string | null
    } | null
  }
}

function deriveDraftMode(row: DraftPickWithSession): DraftMode {
  if (row.session.sessionKind === 'mock') return 'mock'
  if (row.session.sessionKind === 'test' || (row.source ?? '').toLowerCase() === 'test_seed') return 'test'
  return 'real'
}

/*
 * ð BOTH OF THESE DELEGATE TO `buildDraftContext`. DO NOT REINLINE THEM.
 * The reader (`lib/adp/readSnapshotForLeague.ts`) had its own copy of this derivation and the two
 * disagreed on three of seven fields, so a reader found ZERO rows for players the recompute had
 * just written - and an empty AI ADP board is what the product is SUPPOSED to render when there
 * are genuinely no samples, so the mismatch was invisible. One function, both sides.
 */
function deriveLeagueType(row: DraftPickWithSession): string {
  return deriveContext(row).leagueType
}

function deriveContext(row: DraftPickWithSession) {
  const league = row.session.league
  return buildDraftContext({
    league: {
      /* `League.sport` is a non-nullable enum on a required relation; the fallbacks are belt-and-braces. */
      sport: (league?.sport ?? row.session.sportType ?? 'NFL').toString(),
      season: Number(league?.season ?? new Date().getUTCFullYear()),
      scoring: league?.scoring ?? null,
      isDynasty: Boolean(league?.isDynasty),
      leagueVariant: league?.leagueVariant ?? null,
      /* The SESSION is authoritative for both of these - it is the draft these picks came from. */
      leagueSize: null,
      /*
       * Settings are read for the QB format (superflex vs 1QB boards). They cannot change `draftType` here:
       * the session's draftType is a required column, and `buildDraftContext` prefers it.
       */
      settings: league?.settings ?? null,
      bestBallMode: league?.bestBallMode ?? null,
      leagueType: league?.leagueType ?? null,
    },
    session: { draftType: row.session.draftType, teamCount: row.session.teamCount, playerPool: row.session.playerPool ?? null },
  })
}

/**
 * Runs the recompute end-to-end and returns a structured report. Safe to call
 * from a Next route handler. Errors during individual upserts are captured in
 * `report.errors` rather than thrown ÃÂ¢ÃÂÃÂ the caller decides on the HTTP status.
 */
export async function recomputeAllFantasyAdp(
  options: RecomputeAllFantasyAdpOptions = {},
): Promise<RecomputeAllFantasyAdpReport> {
  const startedAt = new Date()
  const sport = options.sport === undefined ? 'NFL' : options.sport
  const season = options.season ?? null
  const draftMode: DraftMode | 'all' = options.draftMode ?? 'real'
  const includeTest = Boolean(options.includeTest)
  const apply = options.apply !== false
  const now = options.now ?? new Date()

  const report: RecomputeAllFantasyAdpReport = {
    mode: apply ? 'apply' : 'dry-run',
    startedAt: startedAt.toISOString(),
    finishedAt: '',
    durationMs: 0,
    sport,
    season,
    draftMode,
    includeTest,
    picksScanned: 0,
    picksKept: 0,
    filteredOutBySource: 0,
    filteredOutByAsset: 0,
    filteredOutByMode: 0,
    filteredOutByEmptyRow: 0,
    filteredOutByAutopick: 0,
    importedFactsScanned: 0,
    importedPicksKept: 0,
    importedDraftsCovered: 0,
    importedSkippedUnresolvedPlayer: 0,
    importedSkippedUnresolvedByPlatform: {},
    uniquePlayers: 0,
    uniqueContexts: 0,
    snapshotsWritten: 0,
    byDraftMode: { real: 0, mock: 0, test: 0 },
    errors: [],
  }

  /*
   * `normalizeToSupportedSport` maps vendor spellings onto the Prisma enum - notably
   * NCAAFB / CFB -> NCAAF, which is how a college recompute reaches college leagues at all.
   * `sport: null` (CLI "every sport") stays null and skips the filter entirely.
   */
  const sportFilter = sport ? normalizeToSupportedSport(sport) : null
  const importedOnly = options.draftType?.toLowerCase() === 'imported'

  try {
    const picksRaw = importedOnly ? [] : (await prisma.draftPick.findMany({
      where: {
        /*
         * Ã°ÂÂÂ SPORT IS SELECTED THROUGH THE LEAGUE, NOT `DraftPick.sportType`.
         *
         * `sportType` is nullable on BOTH DraftPick and DraftSession, and the writers that
         * matter most leave it null. `lib/draft/sleeperSync.ts` - the mirror for externally
         * hosted (live) Sleeper drafts - never sets the column on either table, and
         * `PickSubmissionService` / `AuctionEngine` copy `session.sportType`, which that same
         * mirror never populated. Prisma equality never matches NULL, so `sportType: 'NFL'`
         * excluded every one of those rows.
         *
         * `deriveContext` below reads `league.sport` FIRST and would have classified the very
         * same rows as NFL. The query and the classifier disagreed about what "NFL" means, and
         * the query won by returning nothing - a recompute that writes zero snapshots and
         * still exits 200.
         *
         * `League.sport` is a non-nullable enum (`@default(NFL)`) and `DraftSession.league` is a
         * required relation, so `deriveContext` ALWAYS resolves to `league.sport`. Filtering on
         * it is exactly faithful to the value each snapshot is written under.
         */
        ...(sportFilter ? { session: { league: { sport: sportFilter } } } : {}),
      },
      select: {
        team: true,
        playerId: true,
      playerName: true,
        position: true,
        overall: true,
        round: true,
        roundPick: true,
        pickedAt: true,
        createdAt: true,
        source: true,
        assetType: true,
        pickMetadata: true,
        session: {
          select: {
            id: true,
            sessionKind: true,
            status: true,
            teamCount: true,
            draftType: true,
            sportType: true,
            sleeperDraftId: true,
            playerPool: true,
            draftModeLabel: true,
            league: {
              select: {
                sport: true,
                season: true,
                scoring: true,
                isDynasty: true,
                leagueVariant: true,
                settings: true,
                bestBallMode: true,
                leagueType: true,
              },
            },
          },
        },
      },
    })) as unknown as DraftPickWithSession[]
    report.picksScanned = picksRaw.length

    const valid: AggregatablePick[] = []
    for (const row of picksRaw) {
      const mode = deriveDraftMode(row)
      // Caller-provided narrowing.
      if (season && String(row.session.league?.season ?? '') !== season) continue
      if (options.leagueType && deriveLeagueType(row) !== options.leagueType.toLowerCase()) continue
      if (options.draftType && (row.session.draftType ?? '').toLowerCase() !== options.draftType.toLowerCase())
        continue
      if (options.teamCount != null && (row.session.teamCount ?? 0) !== options.teamCount) continue
      if (draftMode !== 'all' && mode !== draftMode) continue

      const ok = isPickValidForAdp(
        {
          source: row.source,
          assetType: row.assetType,
          draftMode: mode,
          playerName: row.playerName,
          position: row.position,
          pickMetadata: row.pickMetadata,
        },
        { includeTest },
      )
      if (!ok) {
        const src = (row.source ?? '').toLowerCase()
        if (src === 'undone' || src === 'corrected' || src === 'deleted') {
          report.filteredOutBySource++
        } else if (mode === 'test') {
          report.filteredOutByMode++
        } else if (isDraftPickRowEmpty(row)) {
          report.filteredOutByEmptyRow++
        } else {
          report.filteredOutByAsset++
        }
        continue
      }
      /*
       * 🛑 AN AUTOPICK IS OUR OWN RANKING TALKING BACK. A manager who timed out (or a CPU team) is picked for from the
       * queue and the default board, so counting it would pull AF ADP toward the board AF ADP feeds — a loop that
       * hides exactly the slide this measures. The AI ADP engine already leaves these out.
       */
      if ((row.source ?? '').trim().toLowerCase() === 'auto') {
        report.filteredOutByAutopick = (report.filteredOutByAutopick ?? 0) + 1
        continue
      }
      valid.push({
        playerName: row.playerName,
        position: row.position ?? '',
        overall: row.overall,
        round: row.round,
        roundPick: row.roundPick ?? null,
        /*
         * WHEN THE PICK WAS MADE, for recency. `pickedAt` is written by one caller only, so the row's insert time
         * stands in: a pick row is created when the pick is made. (A Sleeper-mirror row is inserted at first sync,
         * within minutes of a live pick.)
         */
        pickedAt: row.pickedAt ?? row.createdAt ?? null,
        context: deriveContext(row),
        draftMode: mode,
      })
    }
    report.picksKept = valid.length

    /*
     * Imported drafts, folded in AFTER the DraftPick pass so a failure here cannot cost us the
     * live samples. `sport: null` (CLI all-sports) skips them: `collectDraftFactSamples` scans one
     * sport at a time by design, and quietly picking one would misreport the run.
     */
    if (options.includeImportedDrafts !== false && sportFilter && draftMode !== 'mock') {
      try {
        const imported = await collectDraftFactSamples({ sport: sportFilter, season })
        report.importedFactsScanned = imported.factsScanned
        report.importedDraftsCovered = imported.draftsCovered
        report.importedSkippedUnresolvedPlayer = imported.skippedUnresolvedPlayer
        report.importedSkippedUnresolvedByPlatform = imported.skippedUnresolvedByPlatform

        const usable = imported.picks.filter((p) => {
          if (options.leagueType && p.context.leagueType !== options.leagueType.toLowerCase()) return false
          if (options.draftType && p.context.draftType !== options.draftType.toLowerCase()) return false
          if (options.teamCount != null && p.context.teamCount !== options.teamCount) return false
          if (draftMode !== 'all' && p.draftMode !== draftMode) return false
          return true
        })
        report.importedPicksKept = usable.length
        // Imported history can exceed V8's maximum argument count for a single call.
        for (const pick of usable) valid.push(pick)
        report.picksKept = valid.length
      } catch (err) {
        report.errors.push(
          `imported drafts: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }

    const snapshots = aggregateAdp(valid, { now })
    report.uniquePlayers = new Set(snapshots.map((s) => s.playerKey)).size
    report.uniqueContexts = new Set(snapshots.map((s) => s.contextHash)).size
    for (const s of snapshots) report.byDraftMode[s.draftMode]++

    // Trend windows.
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
    const sevenMap = new Map<string, number>()
    const thirtyMap = new Map<string, number>()
    if (snapshots.length) {
      /*
       * 🛑 THIS USED TO BUILD ONE `OR` CLAUSE PER SNAPSHOT, AND POSTGRES REFUSES THAT AT SCALE.
       * Three bind variables each (playerKey, contextHash, draftMode), so 27,061 snapshots asked
       * for 81,185 against a hard ceiling of 32,767:
       *
       *   Assertion violation on the database: too many bind variables in prepared statement,
       *   expected maximum of 32767, received 81185
       *
       * ⚠ IT WAS LATENT UNTIL THE CORPUS GREW. The query is unchanged in intent; what changed is
       * that folding in imported drafts took this run from a few hundred snapshots to 27,061, and
       * the ceiling sits in between. A dry run against production is what surfaced it - no test
       * fixture is big enough to cross a 32,767-variable limit, and the failure lands in
       * `report.errors` rather than throwing, so the job would have kept exiting 200 with trends
       * silently missing.
       *
       * Filtering by contextHash instead costs one bind variable per CONTEXT (163 here, not 27,061)
       * and returns a superset: every prior row in those contexts rather than only the exact
       * triples. That is harmless - `applyTrends` looks up only the keys it holds - and it is one
       * query rather than a chunked loop.
       */
      const contextHashes = Array.from(new Set(snapshots.map((s) => s.contextHash)))
      const draftModes = Array.from(new Set(snapshots.map((s) => s.draftMode)))
      const priorRows = await prisma.allFantasyAdpSnapshot.findMany({
        where: {
          contextHash: { in: contextHashes },
          draftMode: { in: draftModes },
          lastUpdatedAt: { lt: sevenDaysAgo },
        },
        select: {
          playerKey: true,
          contextHash: true,
          draftMode: true,
          averageOverallPick: true,
          lastUpdatedAt: true,
        },
      })
      const sortedDesc = [...priorRows].sort(
        (a, b) => b.lastUpdatedAt.getTime() - a.lastUpdatedAt.getTime(),
      )
      for (const r of sortedDesc) {
        const k = snapshotKey({
          playerKey: r.playerKey,
          contextHash: r.contextHash,
          draftMode: r.draftMode as DraftMode,
        })
        if (r.lastUpdatedAt < sevenDaysAgo && !sevenMap.has(k)) sevenMap.set(k, r.averageOverallPick)
        if (r.lastUpdatedAt < thirtyDaysAgo && !thirtyMap.has(k))
          thirtyMap.set(k, r.averageOverallPick)
      }
    }
    const final: AdpSnapshot[] = applyTrends(snapshots, { sevenDay: sevenMap, thirtyDay: thirtyMap })

    if (apply) {
      const historyErrors = await persistPreparationSnapshotHistory(picksRaw, new Date())
      report.errors.push(...historyErrors)
      const { written, errors: persistErrors } = await persistAllFantasyAdpSnapshots(final)
      report.snapshotsWritten = written
      report.errors.push(...persistErrors)
    }
  } catch (err) {
    report.errors.push(err instanceof Error ? err.message : String(err))
  }

  const finishedAt = new Date()
  report.finishedAt = finishedAt.toISOString()
  report.durationMs = finishedAt.getTime() - startedAt.getTime()
  return report
}
