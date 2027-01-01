/**
 * Saves computed projections, a batch of players at a time.
 *
 * The nightly job used to save one player per call. Production, 2026-12-02 to 12-31: the database spent 0.12 ms on
 * each save and the job waited about 6.4 ms for it. On the slow night of 2027-01-01 it waited 16 to 22 ms, and the
 * database still spent under 0.2. The rest is the trips to the database and the work repeated for every call. College
 * football saves 17,212 players, so on a slow night the two college sports did not both fit in the time.
 *
 * One batch is ONE statement on ONE connection. The worker's pool holds five (lib/env/database-pool.ts) and other
 * jobs need them, so do not "speed this up" by saving rows side by side.
 *
 * 🛑 A BAD ROW COSTS ITSELF, NEVER ITS BATCH. A statement saves every row or none, so a batch that is refused is
 * saved again one row at a time, through the same `upsert` as before. That also keeps each row's own error message.
 */
import type { Prisma } from '@prisma/client'

import { prisma } from '@/lib/prisma'

/** Players per batch. Bigger saves almost nothing more, and a refused batch would take longer to redo. */
export const PROJECTION_BATCH_SIZE = 100

export interface SnapshotRow {
  playerId: string
  playerName: string
  sport: string
  position: string
  week: number | null
  season: number
  baselineProjection: number
  weatherAdjustment: number
  afProjection: number
  rosProjection: number | null
  rosWeeksRemaining: number | null
  adjustmentFactors: Prisma.InputJsonValue
  adjustmentReason: string | null
  confidenceLevel: string
  computedAt: Date
  snapshotLookupKey: string
}

/** The week's number in `fantasy_projections`, beside the provider's own. */
export interface MirrorRow {
  playerId: string
  sport: string
  season: string
  week: number
  scoringPresetId: string
  source: string
  projectedPoints: number
  stats: Prisma.InputJsonValue
  fetchedAt: Date
  expiresAt: Date
}

export interface ProjectedPlayer {
  season: SnapshotRow
  weekly: SnapshotRow | null
  /** Saved only once this player's weekly row is. */
  mirror: MirrorRow | null
}

/** What happened to one player's rows. An error is null when there was none. */
export interface SavedPlayer {
  seasonError: unknown
  weeklySaved: boolean
  mirrorSaved: boolean
  /** From the weekly row, or from its mirror. */
  weeklyError: unknown
}

export interface SaveOutcome {
  players: SavedPlayer[]
  /** Rows whose batch was refused, so each was saved by itself. Above 0 means the slow path ran. */
  rowsSavedOneByOne: number
}

async function saveRows<Row>(
  what: string,
  rows: Row[],
  keyOf: (row: Row) => string,
  together: (rows: Row[]) => Promise<unknown>,
  one: (row: Row) => Promise<unknown>,
): Promise<{ errors: unknown[]; oneByOne: number }> {
  if (rows.length === 0) return { errors: [], oneByOne: 0 }
  try {
    // Postgres refuses a statement that touches one row twice. Saved in turn, the last one stood, so it does here.
    await together([...new Map(rows.map((row) => [keyOf(row), row])).values()])
    return { errors: rows.map(() => null), oneByOne: 0 }
  } catch (err) {
    console.warn(
      `[af-projections] a batch of ${rows.length} ${what} was refused, saving them one at a time:`,
      err instanceof Error ? err.message.slice(-300) : String(err),
    )
  }
  const errors: unknown[] = []
  for (const row of rows) {
    try {
      await one(row)
      errors.push(null)
    } catch (err) {
      errors.push(err ?? new Error('unknown error'))
    }
  }
  return { errors, oneByOne: rows.length }
}

/**
 * The batch as one JSON value, its decimals cut to 16 digits.
 *
 * Prisma's `upsert` stores 22/13 as 1.692307692307692 and raw SQL stores 1.6923076923076923. Without the same cut
 * here, a row saved in a batch and the same row saved by itself would differ, and every stored rate would move once.
 */
const batchJson = (rows: unknown[]): string =>
  JSON.stringify(rows, (_key, value) =>
    typeof value === 'number' && !Number.isInteger(value) ? Number(value.toPrecision(16)) : value,
  )

/*
 * The rows travel as one value, so the statement is the same text for every batch size. They go in key order so two
 * saves that overlap cannot lock each other. Columns the writer never sets keep the table's own defaults.
 */
const saveSnapshots = (rows: SnapshotRow[]) =>
  saveRows(
    'projection rows',
    rows,
    (row) => row.snapshotLookupKey,
    (batch) => prisma.$executeRaw`
      INSERT INTO "AFProjectionSnapshot" (
        "id", "playerId", "playerName", "sport", "position", "week", "season", "baselineProjection",
        "weatherAdjustment", "afProjection", "rosProjection", "rosWeeksRemaining", "adjustmentFactors",
        "adjustmentReason", "confidenceLevel", "computedAt", "snapshotLookupKey"
      )
      SELECT
        gen_random_uuid()::text, r."playerId", r."playerName", r."sport", r."position", r."week", r."season",
        r."baselineProjection", r."weatherAdjustment", r."afProjection", r."rosProjection", r."rosWeeksRemaining",
        r."adjustmentFactors", r."adjustmentReason", r."confidenceLevel", r."computedAt", r."snapshotLookupKey"
      FROM jsonb_to_recordset(${batchJson(batch)}::jsonb) AS r(
        "playerId" text, "playerName" text, "sport" text, "position" text, "week" int, "season" int,
        "baselineProjection" double precision, "weatherAdjustment" double precision,
        "afProjection" double precision, "rosProjection" double precision, "rosWeeksRemaining" int,
        "adjustmentFactors" jsonb, "adjustmentReason" text, "confidenceLevel" text, "computedAt" timestamp(3),
        "snapshotLookupKey" text
      )
      ORDER BY r."snapshotLookupKey"
      ON CONFLICT ("snapshotLookupKey") DO UPDATE SET
        "playerId" = EXCLUDED."playerId",
        "playerName" = EXCLUDED."playerName",
        "sport" = EXCLUDED."sport",
        "position" = EXCLUDED."position",
        "week" = EXCLUDED."week",
        "season" = EXCLUDED."season",
        "baselineProjection" = EXCLUDED."baselineProjection",
        "weatherAdjustment" = EXCLUDED."weatherAdjustment",
        "afProjection" = EXCLUDED."afProjection",
        "rosProjection" = EXCLUDED."rosProjection",
        "rosWeeksRemaining" = EXCLUDED."rosWeeksRemaining",
        "adjustmentFactors" = EXCLUDED."adjustmentFactors",
        "adjustmentReason" = EXCLUDED."adjustmentReason",
        "confidenceLevel" = EXCLUDED."confidenceLevel",
        "computedAt" = EXCLUDED."computedAt"`,
    (row) =>
      prisma.aFProjectionSnapshot.upsert({
        where: { snapshotLookupKey: row.snapshotLookupKey },
        create: row,
        update: row,
      }),
  )

const saveMirrors = (rows: MirrorRow[]) =>
  saveRows(
    'weekly mirror rows',
    rows,
    (row) => [row.playerId, row.sport, row.season, row.week, row.scoringPresetId, row.source].join('|'),
    (batch) => prisma.$executeRaw`
      INSERT INTO "fantasy_projections" (
        "id", "player_id", "sport", "season", "week", "scoring_preset_id", "source", "projected_points", "stats",
        "fetched_at", "expires_at", "updated_at"
      )
      SELECT
        gen_random_uuid()::text, r."playerId", r."sport", r."season", r."week", r."scoringPresetId", r."source",
        r."projectedPoints", r."stats", r."fetchedAt", r."expiresAt", ${new Date()}::timestamptz
      FROM jsonb_to_recordset(${batchJson(batch)}::jsonb) AS r(
        "playerId" text, "sport" text, "season" text, "week" int, "scoringPresetId" text, "source" text,
        "projectedPoints" double precision, "stats" jsonb, "fetchedAt" timestamptz, "expiresAt" timestamptz
      )
      ORDER BY r."playerId"
      ON CONFLICT ("player_id", "sport", "season", "week", "scoring_preset_id", "source") DO UPDATE SET
        "projected_points" = EXCLUDED."projected_points",
        "stats" = EXCLUDED."stats",
        "fetched_at" = EXCLUDED."fetched_at",
        "expires_at" = EXCLUDED."expires_at",
        "updated_at" = EXCLUDED."updated_at"`,
    ({ projectedPoints, stats, fetchedAt, expiresAt, ...key }) =>
      prisma.fantasyProjection.upsert({
        where: { uniq_fantasy_projection_player_week_scoring_source: key },
        update: { projectedPoints, stats, fetchedAt, expiresAt },
        create: { ...key, projectedPoints, stats, fetchedAt, expiresAt },
      }),
  )

/** Save one batch of players: their season rows, their weekly rows, then the mirrors of the weekly rows saved. */
export async function saveProjectedPlayers(batch: ProjectedPlayer[]): Promise<SaveOutcome> {
  const players: SavedPlayer[] = batch.map(() => ({
    seasonError: null,
    weeklySaved: false,
    mirrorSaved: false,
    weeklyError: null,
  }))

  const season = await saveSnapshots(batch.map((p) => p.season))
  season.errors.forEach((err, i) => {
    players[i].seasonError = err
  })

  const withWeekly = batch.flatMap((p, i) => (p.weekly ? [{ i, row: p.weekly }] : []))
  const weekly = await saveSnapshots(withWeekly.map((w) => w.row))
  weekly.errors.forEach((err, n) => {
    const player = players[withWeekly[n].i]
    player.weeklySaved = err == null
    player.weeklyError = err
  })

  const withMirror = batch.flatMap((p, i) => (p.mirror && players[i].weeklySaved ? [{ i, row: p.mirror }] : []))
  const mirror = await saveMirrors(withMirror.map((m) => m.row))
  mirror.errors.forEach((err, n) => {
    const player = players[withMirror[n].i]
    player.mirrorSaved = err == null
    player.weeklyError = err
  })

  return { players, rowsSavedOneByOne: season.oneByOne + weekly.oneByOne + mirror.oneByOne }
}
