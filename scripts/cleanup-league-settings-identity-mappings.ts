/**
 * Remove the importer's old `identity_mappings` list from `leagues.settings`.
 *
 * Nothing reads that copy: the list's home is the `external_entity_mappings` table. Imports stopped
 * writing it (lib/league-import/identityMappingStore.ts), and this takes it out of the leagues that
 * still carry one.
 *
 * ⚠ DRY RUN BY DEFAULT. It reads inside READ ONLY transactions and prints counts and megabytes.
 * Pass --apply to write. Writing to production, or to a database db-target-identity.cjs does not
 * know, also needs ALLOW_PROD_BACKFILL=1.
 *
 * ⚠ WAIT UNTIL THE WORKER RUNS THE NEW CODE. The hourly league refresh runs on the worker, which
 * updates once each morning. Until then it still writes the list back within the hour. After that,
 * give it a few hours more: it also saves the entries the table is missing, so more leagues are ready.
 *
 * What it will and will not touch:
 *   - A league loses its list only when EVERY entry can be rebuilt from the table. The UPDATE itself
 *     checks that, so a league that changes while this runs is judged on what it holds at that moment.
 *   - A league with any entry missing from the table is left alone and counted.
 *   - No other settings key changes, and `updatedAt` does not move.
 *
 * A page or a refresh that read the settings a moment earlier can write the list back. Run it again
 * until the dry run says there is nothing left to remove.
 *
 *   railway run npx tsx scripts/cleanup-league-settings-identity-mappings.ts
 *   railway run npx tsx scripts/cleanup-league-settings-identity-mappings.ts --apply --record=cleaned.txt
 *   railway run npx tsx scripts/cleanup-league-settings-identity-mappings.ts --restore=cleaned.txt
 *
 * `--record` names a local file that gets the ids of the leagues being cleaned, written before each
 * batch. `--restore` reads that file and rebuilds the list from the table. Keep the file out of git.
 * `--batch=25` and `--pause=250` (milliseconds) set the pace.
 */
import fs from 'node:fs'
import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '../lib/prisma'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { describeTarget, identifyTarget } = require('./db-target-identity.cjs') as {
  describeTarget: (url: string) => string
  identifyTarget: (url: string) => { kind: string }
}

const MB = 1024 * 1024
const DEFAULT_BATCH = 25

const HAS_LIST = Prisma.sql`(jsonb_typeof(l."settings") = 'object' AND jsonb_exists(l."settings", 'identity_mappings'))`

/** The league's list as rows. A value that is not a list gives none, and `UNREADABLE` counts it. */
const ENTRIES = Prisma.sql`jsonb_array_elements(
  CASE WHEN jsonb_typeof(l."settings"->'identity_mappings') = 'array'
    THEN l."settings"->'identity_mappings' ELSE '[]'::jsonb END
)`
const UNREADABLE = Prisma.sql`(jsonb_typeof(l."settings"->'identity_mappings') <> 'array')`

/** One table row (alias `m`) in the shape the importer used to store. This is also what --restore writes. */
const REBUILT = Prisma.sql`jsonb_strip_nulls(jsonb_build_object(
  'source_provider', m."provider",
  'source_id', m."sourceId",
  'entity_type', m."entityType",
  'af_id', m."internalId",
  'stable_key', m."metadata"->'stable_key',
  'external_ids', m."metadata"->'external_ids'
))`

/** True when the table can give back everything `entry` says, including any field this script does not know. */
const IN_TABLE = Prisma.sql`EXISTS (
  SELECT 1 FROM "external_entity_mappings" AS m
  WHERE m."leagueId" = l."id"
    AND m."provider" = item."entry"->>'source_provider'
    AND m."entityType" = item."entry"->>'entity_type'
    AND m."sourceId" = item."entry"->>'source_id'
    AND ${REBUILT} @> jsonb_strip_nulls(item."entry")
)`

export type LeagueListState = {
  id: string
  entries: number
  missing: number
  unreadable: boolean
  settingsBytes: number
  listBytes: number
}

export type CleanupReport = {
  leaguesWithList: number
  /** Every entry is in the table: --apply removes these. */
  ready: { leagues: number; entries: number; bytes: number }
  /** Left alone. */
  partlyInTable: { leagues: number; missing: number; bytes: number }
  onlyInSettings: { leagues: number; entries: number; bytes: number }
  unreadable: { leagues: number; bytes: number }
  settingsBytesNow: number
}

type Db = Pick<PrismaClient, '$transaction' | '$queryRaw'>
type Tx = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>

async function limits(tx: Tx, readOnly: boolean): Promise<void> {
  if (readOnly) await tx.$executeRaw`SET TRANSACTION READ ONLY`
  await tx.$executeRaw`SET LOCAL statement_timeout = '60s'`
  await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`
}

/** The next leagues that still carry the key, in id order. */
async function nextLeagueIds(tx: Tx, after: string, take: number): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT l."id" FROM "leagues" AS l
    WHERE l."id" > ${after} AND ${HAS_LIST}
    ORDER BY l."id" LIMIT ${take}`
  return rows.map((row) => row.id)
}

async function inspect(tx: Tx, ids: string[]): Promise<LeagueListState[]> {
  return tx.$queryRaw<LeagueListState[]>`
    SELECT l."id",
      count(item."entry")::int AS "entries",
      (count(item."entry") FILTER (WHERE NOT ${IN_TABLE}))::int AS "missing",
      ${UNREADABLE} AS "unreadable",
      octet_length(l."settings"::text) AS "settingsBytes",
      octet_length((l."settings"->'identity_mappings')::text) AS "listBytes"
    FROM "leagues" AS l
    LEFT JOIN LATERAL ${ENTRIES} AS item("entry") ON true
    WHERE l."id" = ANY(${ids}) AND ${HAS_LIST}
    GROUP BY l."id"
    ORDER BY l."id"`
}

export const isReady = (league: LeagueListState): boolean => !league.unreadable && league.missing === 0

export function summarize(leagues: LeagueListState[]): CleanupReport {
  const report: CleanupReport = {
    leaguesWithList: leagues.length,
    ready: { leagues: 0, entries: 0, bytes: 0 },
    partlyInTable: { leagues: 0, missing: 0, bytes: 0 },
    onlyInSettings: { leagues: 0, entries: 0, bytes: 0 },
    unreadable: { leagues: 0, bytes: 0 },
    settingsBytesNow: 0,
  }
  for (const league of leagues) {
    report.settingsBytesNow += league.settingsBytes
    if (league.unreadable) {
      report.unreadable.leagues += 1
      report.unreadable.bytes += league.listBytes
    } else if (league.missing === 0) {
      report.ready.leagues += 1
      report.ready.entries += league.entries
      report.ready.bytes += league.listBytes
    } else if (league.missing === league.entries) {
      report.onlyInSettings.leagues += 1
      report.onlyInSettings.entries += league.entries
      report.onlyInSettings.bytes += league.listBytes
    } else {
      report.partlyInTable.leagues += 1
      report.partlyInTable.missing += league.missing
      report.partlyInTable.bytes += league.listBytes
    }
  }
  return report
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Walk every league that carries the list. Reads only. */
export async function dryRun(db: Db, batch = DEFAULT_BATCH): Promise<LeagueListState[]> {
  const found: LeagueListState[] = []
  for (let after = ''; ; ) {
    const ids = await db.$transaction(
      async (tx) => {
        await limits(tx, true)
        const next = await nextLeagueIds(tx, after, batch)
        if (next.length > 0) found.push(...(await inspect(tx, next)))
        return next
      },
      { timeout: 90_000, maxWait: 20_000 },
    )
    if (ids.length === 0) return found
    after = ids[ids.length - 1]
  }
}

/** Remove the list where the table holds all of it. `record` runs before each batch is written. */
export async function apply(
  db: Db,
  options: { record: (ids: string[]) => void; batch?: number; pauseMs?: number },
): Promise<number> {
  let cleaned = 0
  for (let after = ''; ; ) {
    const done = await db.$transaction(
      async (tx) => {
        await limits(tx, false)
        const ids = await nextLeagueIds(tx, after, options.batch ?? DEFAULT_BATCH)
        if (ids.length === 0) return true
        after = ids[ids.length - 1]
        const ready = (await inspect(tx, ids)).filter(isReady).map((league) => league.id)
        if (ready.length === 0) return false
        options.record(ready)
        cleaned += await tx.$executeRaw`
          UPDATE "leagues" AS l
          SET "settings" = l."settings" - 'identity_mappings'
          WHERE l."id" = ANY(${ready}) AND ${HAS_LIST} AND NOT ${UNREADABLE}
            AND NOT EXISTS (SELECT 1 FROM ${ENTRIES} AS item("entry") WHERE NOT ${IN_TABLE})`
        return false
      },
      { timeout: 90_000, maxWait: 20_000 },
    )
    if (done) return cleaned
    await pause(options.pauseMs ?? 0)
  }
}

/**
 * Put the list back from the table, for the leagues named. One that has a list again is skipped, and
 * so is one with nothing in the table. The entries come back in id order, not the order they had, and
 * there can be more of them, because the table also keeps players who have since left the league.
 */
export async function restore(
  db: Db,
  leagueIds: string[],
  options: { batch?: number; pauseMs?: number } = {},
): Promise<number> {
  const ids = [...new Set(leagueIds)]
  const batch = options.batch ?? DEFAULT_BATCH
  let restored = 0
  for (let at = 0; at < ids.length; at += batch) {
    restored += await db.$transaction(
      async (tx) => {
        await limits(tx, false)
        return tx.$executeRaw`
          UPDATE "leagues" AS l
          SET "settings" = l."settings" || jsonb_build_object('identity_mappings', kept."list")
          FROM (
            SELECT m."leagueId", jsonb_agg(${REBUILT} ORDER BY m."entityType", m."sourceId") AS "list"
            FROM "external_entity_mappings" AS m
            WHERE m."leagueId" = ANY(${ids.slice(at, at + batch)})
            GROUP BY m."leagueId"
          ) AS kept
          WHERE l."id" = kept."leagueId"
            AND jsonb_typeof(l."settings") = 'object'
            AND NOT jsonb_exists(l."settings", 'identity_mappings')`
      },
      { timeout: 90_000, maxWait: 20_000 },
    )
    await pause(options.pauseMs ?? 0)
  }
  return restored
}

const mb = (bytes: number) => `${(bytes / MB).toFixed(1)} MB`

function print(report: CleanupReport): void {
  const { ready, partlyInTable, onlyInSettings, unreadable } = report
  console.log(`Leagues that still carry the list: ${report.leaguesWithList}`)
  console.log(`  ready to clean (all of it is in the table): ${ready.leagues} leagues, ${ready.entries} entries, ${mb(ready.bytes)}`)
  console.log(`  left alone, partly in the table:            ${partlyInTable.leagues} leagues, ${partlyInTable.missing} entries missing, ${mb(partlyInTable.bytes)}`)
  console.log(`  left alone, only in settings:               ${onlyInSettings.leagues} leagues, ${onlyInSettings.entries} entries, ${mb(onlyInSettings.bytes)}`)
  if (unreadable.leagues > 0) console.log(`  left alone, not a list:                     ${unreadable.leagues} leagues, ${mb(unreadable.bytes)}`)
  console.log(`Their settings: ${mb(report.settingsBytesNow)} now, ${mb(report.settingsBytesNow - ready.bytes)} after`)
}

function option(name: string): string | undefined {
  return process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
}

function wholeNumber(name: string, fallback: number, least: number): number {
  const value = Number(option(name) ?? fallback)
  if (!Number.isInteger(value) || value < least) throw new Error(`--${name} must be a whole number, ${least} or more.`)
  return value
}

async function main(): Promise<void> {
  const applying = process.argv.includes('--apply')
  const recordFile = option('record')
  const restoreFile = option('restore')
  const batch = wholeNumber('batch', DEFAULT_BATCH, 1)
  const pauseMs = wholeNumber('pause', 250, 0)
  const url = process.env.DATABASE_URL ?? ''

  if (!url) throw new Error('DATABASE_URL is not set. Name the database to run against.')
  // Never the URL itself: it carries a password.
  console.log(`Target: ${describeTarget(url)}`)
  if (applying && restoreFile) throw new Error('Choose --apply or --restore, not both.')
  if (applying && !recordFile) throw new Error('--apply needs --record=<file>, so the change can be undone.')
  if ((applying || restoreFile) && identifyTarget(url).kind !== 'safe' && process.env.ALLOW_PROD_BACKFILL !== '1') {
    throw new Error('Refusing to write to production or an unknown database without ALLOW_PROD_BACKFILL=1.')
  }

  if (restoreFile) {
    const ids = fs.readFileSync(restoreFile, 'utf8').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    console.log(`Restored the list in ${await restore(prisma, ids, { batch, pauseMs })} of ${new Set(ids).size} leagues.`)
    return
  }

  print(summarize(await dryRun(prisma, batch)))
  if (!applying) {
    console.log('Dry run. Nothing was changed.')
    return
  }

  const cleaned = await apply(prisma, {
    batch,
    pauseMs,
    record: (ids) => fs.appendFileSync(recordFile as string, `${ids.join('\n')}\n`),
  })
  console.log(`Removed the list from ${cleaned} leagues.`)
  print(summarize(await dryRun(prisma, batch)))
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error)
      process.exitCode = 1
    })
    .finally(() => prisma.$disconnect())
}
