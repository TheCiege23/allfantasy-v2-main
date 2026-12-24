/**
 * Backfill college basketball recruiting classes from CollegeBasketballData into `cbbd:recruits:v1:<classYear>`
 * (contracts/cbbd/GAPS.md B-04 step 2, B-05 step 3). Ingestion, run by hand: one call per class not already stored.
 *
 * ⚠ THE QUOTA IS CFBD FOOTBALL'S. Same key, same month. The run stops at the shared background reserve and paces
 * its calls. Default range: 2009 through the newest class whose five-draft window has closed (2021 on 2026-12-21,
 * 13 calls); a re-run makes none. `--refresh` fetches stored classes again (one call each), for athlete ids CBBD has
 * filled in since, and keeps the stored class if the answer is poorer. The weekly job does this by itself for the
 * classes still in their draft window (lib/devy/cbbdRecruitingRefresh.ts).
 *
 * ⚠ IT WRITES TO WHATEVER DATABASE `DATABASE_URL` NAMES. Run it under `railway run` against the intended
 * service, or with a `.env` you have checked. `--dry-run` reads the stored rows and makes no CBBD call.
 *
 * The key is read by lib/cfbd-env.ts, sent only as a header and never printed: this script prints counts and
 * failure kinds only.
 *
 * Usage:
 *   node --require ./scripts/_audit-preload.cjs --import tsx scripts/backfill-cbbd-recruits.ts [--from=2009] [--to=2021] [--delay-ms=2000] [--refresh] [--dry-run]
 */
import { hasCfbdApiKey } from '../lib/cfbd-env'
import {
  backfillCbbdRecruits,
  DEFAULT_RECRUIT_BACKFILL_DELAY_MS,
  DEFAULT_RECRUIT_BACKFILL_FROM,
  lastClosedRecruitClass,
} from '../lib/devy/cbbdRecruitsIngest'

function intArg(name: string): number | undefined {
  const raw = process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
  if (raw == null) return undefined
  const n = Number(raw)
  if (!Number.isInteger(n)) throw new Error(`--${name} must be a whole number`)
  return n
}

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const refresh = process.argv.includes('--refresh')
  const now = new Date()
  const from = intArg('from') ?? DEFAULT_RECRUIT_BACKFILL_FROM
  const to = intArg('to') ?? lastClosedRecruitClass(now)
  const delayMs = intArg('delay-ms') ?? DEFAULT_RECRUIT_BACKFILL_DELAY_MS
  if (!dryRun && !hasCfbdApiKey()) throw new Error('No CFBD/CBBD key in CFBD_API_KEY, CFBD_KEY or COLLEGE_FOOTBALL_DATA_API_KEY.')

  console.log(`Basketball recruiting classes ${from}-${to}${dryRun ? ' (dry run: no CBBD calls)' : `, ${delayMs} ms between calls`}`)
  const result = await backfillCbbdRecruits({ from, to, now, delayMs, dryRun, refresh })
  for (const y of result.years) {
    if (y.status === 'stored') console.log(`  ${y.year}  stored   ${y.recruits} recruits, ${y.withAthleteId} with a CBBD athlete id, ${y.ranked} ranked, ${y.withPosition} with a position`)
    else console.log(`  ${y.year}  ${y.status.padEnd(8)} ${y.reason}`)
  }
  console.log(`CBBD calls made: ${result.calls}`)
  if (result.stoppedEarly) {
    console.log(`STOPPED EARLY: ${result.stoppedEarly}. Rows already written stand; re-run to continue.`)
    process.exitCode = 1
  }
}

main()
  .catch((err) => {
    console.error(`recruiting backfill failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  })
  .finally(async () => {
    const { prisma } = await import('../lib/prisma')
    await prisma.$disconnect().catch(() => undefined)
  })
