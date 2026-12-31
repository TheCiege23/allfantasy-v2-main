/**
 * Remove two kinds of wrong season projection from `AFProjectionSnapshot` (NBA, NHL, MLB, NCAAB):
 *
 *   1. LEFTOVER SEASON. Rows filed under a season that has not begun, while a newer run has since written
 *      the right one. Nothing refreshes them. On 2026-12-30: 7,983 college basketball and 1,050 hockey rows.
 *   2. IMPOSSIBLE. Rows whose own per-game numbers are more than anyone can do in one game, by the same rule
 *      the projection job now applies (lib/af-projections/impossibleStatLine.ts). On 2026-12-30: 9 hockey rows.
 *
 * ⚠ DRY RUN BY DEFAULT. It reads inside a READ ONLY transaction and prints counts and examples. Pass --apply
 * to delete. Writing to production, or to a database db-target-identity.cjs does not know, also needs
 * ALLOW_PROD_BACKFILL=1.
 *
 * ⚠ WAIT UNTIL THE WORKER RUNS THE NEW CODE and has made one daily run (07:50 UTC). The old job can write
 * both kinds back. The new one also removes the impossible rows itself, so the second count may already be 0.
 *
 *   railway run npx tsx scripts/cleanup-stale-season-projections.ts
 *   railway run npx tsx scripts/cleanup-stale-season-projections.ts --apply --backup=removed.jsonl
 *   railway run npx tsx scripts/cleanup-stale-season-projections.ts --restore=removed.jsonl
 *
 * `--backup` names a new local file that gets every row in full, written before the row is deleted.
 * `--restore` puts them back exactly as they were, and leaves alone any row that exists again. Keep the file
 * out of git. Football is never read or touched.
 */
import fs from 'node:fs'
import type { Prisma, PrismaClient } from '@prisma/client'
import { impossibleStatLine } from '../lib/af-projections/impossibleStatLine'
import { latestSeasonOnCalendar } from '../lib/af-projections/targetSeason'
import { prisma } from '../lib/prisma'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { describeTarget, identifyTarget } = require('./db-target-identity.cjs') as {
  describeTarget: (url: string) => string
  identifyTarget: (url: string) => { kind: string }
}

const SPORTS = ['NBA', 'NHL', 'MLB', 'NCAAB'] as const
const BATCH = 500

type Reason = 'leftover_season' | 'impossible'
export type StoredRow = {
  id: string
  sport: string
  season: number
  playerName: string
  position: string
  afProjection: number
  computedAt: Date
  /** The per-game numbers the projection was made from. */
  rates: Record<string, unknown> | null
}
export type FoundRow = Omit<StoredRow, 'rates'> & { reason: Reason; why: string }

type Db = Pick<PrismaClient, '$transaction'>
type Tx = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>

/** Which of the stored rows are wrong. PURE. */
export function wrongRows(rows: StoredRow[], now: Date): FoundRow[] {
  const newest = new Map<string, StoredRow>()
  for (const row of rows) {
    const held = newest.get(row.sport)
    if (!held || row.computedAt > held.computedAt) newest.set(row.sport, row)
  }
  const found: FoundRow[] = []
  for (const { rates, ...row } of rows) {
    const current = newest.get(row.sport)!.season
    const ceiling = latestSeasonOnCalendar(row.sport, now)
    // Both must agree: a later run wrote an earlier season, AND the calendar says this one has not begun.
    if (ceiling != null && row.season > ceiling && row.season > current) {
      found.push({ ...row, reason: 'leftover_season', why: `season ${row.season}, while the job writes ${current}` })
      continue
    }
    const why = rates ? impossibleStatLine(row.sport, { position: row.position, regular_season: { games_played: 1, ...rates } }) : null
    if (why) found.push({ ...row, reason: 'impossible', why })
  }
  return found
}

async function limits(tx: Tx, readOnly: boolean): Promise<void> {
  if (readOnly) await tx.$executeRaw`SET TRANSACTION READ ONLY`
  await tx.$executeRaw`SET LOCAL statement_timeout = '60s'`
  await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`
}

/** Reads only. */
export async function find(db: Db, now = new Date()): Promise<{ stored: Map<string, number>; found: FoundRow[] }> {
  const rows: StoredRow[] = []
  for (const sport of SPORTS) {
    rows.push(...(await db.$transaction(
      async (tx) => {
        await limits(tx, true)
        return tx.$queryRaw<StoredRow[]>`
          SELECT "id", "sport", "season", "playerName", "position", "afProjection", "computedAt",
            "adjustmentFactors"->'perGameRates' AS "rates"
          FROM "AFProjectionSnapshot"
          WHERE "sport" = ${sport} AND "week" IS NULL`
      },
      { timeout: 90_000, maxWait: 20_000 },
    )))
  }
  const stored = new Map<string, number>()
  for (const row of rows) stored.set(`${row.sport} ${row.season}`, (stored.get(`${row.sport} ${row.season}`) ?? 0) + 1)
  return { stored, found: wrongRows(rows, now) }
}

/**
 * Delete the rows found. Each batch is locked, handed to `backup` in full, then deleted, in one transaction.
 * A row the job has recalculated since it was found is left alone.
 */
export async function apply(db: Db, found: FoundRow[], backup: (rows: string[]) => void): Promise<number> {
  let removed = 0
  for (let at = 0; at < found.length; at += BATCH) {
    const batch = found.slice(at, at + BATCH)
    removed += await db.$transaction(
      async (tx) => {
        await limits(tx, false)
        const locked = await tx.$queryRaw<{ id: string; row: string }[]>`
          SELECT s."id", to_jsonb(s)::text AS "row"
          FROM "AFProjectionSnapshot" AS s
          JOIN unnest(${batch.map((r) => r.id)}::text[], ${batch.map((r) => r.computedAt.toISOString())}::text[]) AS f("id", "at")
            ON f."id" = s."id" AND s."computedAt" = (f."at"::timestamptz AT TIME ZONE 'UTC')
          FOR UPDATE OF s`
        if (locked.length === 0) return 0
        backup(locked.map((r) => r.row))
        return tx.$executeRaw`DELETE FROM "AFProjectionSnapshot" WHERE "id" = ANY(${locked.map((r) => r.id)}::text[])`
      },
      { timeout: 90_000, maxWait: 20_000 },
    )
  }
  return removed
}

/** Put backed-up rows back. A row whose id or player and season exists again is skipped. */
export async function restore(db: Db, rows: string[]): Promise<number> {
  let restored = 0
  for (let at = 0; at < rows.length; at += BATCH) {
    restored += await db.$transaction(
      async (tx) => {
        await limits(tx, false)
        return tx.$executeRaw`
          INSERT INTO "AFProjectionSnapshot"
          SELECT kept.* FROM unnest(${rows.slice(at, at + BATCH)}::text[]) AS line,
            LATERAL jsonb_populate_record(NULL::"AFProjectionSnapshot", line::jsonb) AS kept
          ON CONFLICT DO NOTHING`
      },
      { timeout: 90_000, maxWait: 20_000 },
    )
  }
  return restored
}

function print({ stored, found }: Awaited<ReturnType<typeof find>>): void {
  console.log('Season projections stored:')
  for (const [key, count] of [...stored].sort()) console.log(`  ${key}: ${count}`)
  const of = (reason: Reason) => found.filter((row) => row.reason === reason)
  const bySeason = new Map<string, number>()
  for (const row of of('leftover_season')) bySeason.set(`${row.sport} ${row.season}`, (bySeason.get(`${row.sport} ${row.season}`) ?? 0) + 1)
  console.log(`Leftover season: ${of('leftover_season').length} rows`)
  for (const [key, count] of [...bySeason].sort()) console.log(`  ${key}: ${count}`)
  console.log(`Impossible numbers: ${of('impossible').length} rows`)
  for (const row of of('impossible').slice(0, 20)) {
    console.log(`  ${row.playerName} (${row.sport} ${row.season}), ${row.afProjection} points a game: ${row.why}`)
  }
  console.log(`Total to remove: ${found.length} rows`)
}

const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)

async function main(): Promise<void> {
  const applying = process.argv.includes('--apply')
  const backupFile = option('backup')
  const restoreFile = option('restore')
  const url = process.env.DATABASE_URL ?? ''

  if (!url) throw new Error('DATABASE_URL is not set. Name the database to run against.')
  // Never the URL itself: it carries a password.
  console.log(`Target: ${describeTarget(url)}`)
  if (applying && restoreFile) throw new Error('Choose --apply or --restore, not both.')
  if (applying && !backupFile) throw new Error('--apply needs --backup=<file>, so the change can be undone.')
  if (applying && fs.existsSync(backupFile as string)) throw new Error('The backup file already exists. Name a new one.')
  if ((applying || restoreFile) && identifyTarget(url).kind !== 'safe' && process.env.ALLOW_PROD_BACKFILL !== '1') {
    throw new Error('Refusing to write to production or an unknown database without ALLOW_PROD_BACKFILL=1.')
  }

  if (restoreFile) {
    const rows = fs.readFileSync(restoreFile, 'utf8').split('\n').filter((line) => line.trim())
    console.log(`Restored ${await restore(prisma, rows)} of ${rows.length} rows.`)
    return
  }

  const before = await find(prisma)
  print(before)
  if (!applying) {
    console.log('Dry run. Nothing was changed.')
    return
  }
  const removed = await apply(prisma, before.found, (rows) => fs.appendFileSync(backupFile as string, `${rows.join('\n')}\n`))
  console.log(`Removed ${removed} rows. They are saved in ${backupFile}.`)
  print(await find(prisma))
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error)
      process.exitCode = 1
    })
    .finally(() => prisma.$disconnect())
}
