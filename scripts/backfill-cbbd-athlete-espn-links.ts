/**
 * Store this college basketball season's CBBD athlete id -> ESPN athlete id links into
 * `cbbd:athlete-espn:v1:<season>` (contracts/cbbd/GAPS.md B-07). Ingestion, run by hand: one CBBD call per school.
 *
 * The schools are the ones stored recruits committed to (`committedTo` on `cbbd:recruits:v1:<classYear>`), for
 * the classes that can still be in college: `--classes-from` through `--classes-to`, default the five classes
 * before the season's end year. A class stored before 2026-12-21 carries no school and contributes none: store
 * the class again first (scripts/backfill-cbbd-recruits.ts) if it is one you need.
 *
 * ⚠ THE QUOTA IS CFBD FOOTBALL'S. Same key, same month. About 350 calls for a full season. The run stops at the
 * shared background reserve and paces its calls.
 *
 * ⚠ IT WRITES TO WHATEVER DATABASE `DATABASE_URL` NAMES. Run it under `railway run` against the intended
 * service. `--dry-run` reads the stored classes, prints the school count and makes no CBBD call.
 *
 * The key is read by lib/cfbd-env.ts, sent only as a header and never printed.
 *
 * Usage:
 *   node --require ./scripts/_audit-preload.cjs --import tsx scripts/backfill-cbbd-athlete-espn-links.ts [--season=2027] [--classes-from=2022] [--classes-to=2026] [--delay-ms=1500] [--schools=Duke,Kansas] [--dry-run]
 *
 * ⚠ `--schools` REPLACES the season's stored row with links from those schools only. Use it against a season
 * not yet stored, as a check, and follow it with a full run.
 */
import { hasCfbdApiKey } from '../lib/cfbd-env'
import { DEFAULT_LINK_DELAY_MS, refreshCbbdAthleteEspnLinks } from '../lib/devy/cbbdAthleteEspnLinkIngest'
import { readRecruitClasses } from '../lib/devy/cbbdRecruitsStore'
import { currentNcaabSeasonYear } from '../lib/espn/ncaabRosterSnapshot'

function intArg(name: string): number | undefined {
  const raw = process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
  if (raw == null) return undefined
  const n = Number(raw)
  if (!Number.isInteger(n)) throw new Error(`--${name} must be a whole number`)
  return n
}

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const now = new Date()
  const season = intArg('season') ?? currentNcaabSeasonYear(now)
  const from = intArg('classes-from') ?? season - 5
  const to = intArg('classes-to') ?? season - 1
  const delayMs = intArg('delay-ms') ?? DEFAULT_LINK_DELAY_MS
  if (from > to || to - from > 9) throw new Error('--classes-from / --classes-to must span one to ten classes')
  if (!dryRun && !hasCfbdApiKey()) throw new Error('No CFBD/CBBD key in CFBD_API_KEY, CFBD_KEY or COLLEGE_FOOTBALL_DATA_API_KEY.')

  const { prisma } = await import('../lib/prisma')
  try {
    const years = Array.from({ length: to - from + 1 }, (_, i) => from + i)
    const classes = await readRecruitClasses(years, prisma as never)
    const schools = new Set<string>()
    for (const y of years) {
      const c = classes.get(y)
      const named = c?.recruits.filter((r) => r.committedTo).length ?? 0
      console.log(`  class ${y}  ${c ? `${c.recruits.length} recruits, ${named} with a school` : 'NOT STORED'}`)
      for (const r of c?.recruits ?? []) if (r.committedTo) schools.add(r.committedTo)
    }
    // `--schools=Duke,Kansas` reads only those: a cheap check that the season has rosters before a full run.
    const only = process.argv.find((x) => x.startsWith('--schools='))?.slice('--schools='.length).split(',').map((x) => x.trim()).filter(Boolean)
    if (only?.length) {
      schools.clear()
      for (const x of only) schools.add(x)
    }
    console.log(`Season ${season}: ${schools.size} schools${dryRun ? ' (dry run: no CBBD calls)' : `, ${delayMs} ms between calls`}`)
    const result = await refreshCbbdAthleteEspnLinks({ season, schools: [...schools], now, delayMs, dryRun })
    if (result.status === 'stored') {
      console.log(`stored: ${result.links} links from ${result.schoolsRead} schools; ${result.schoolsUnread.length} schools unread; ${result.conflicts} conflicting ids dropped`)
      if (result.schoolsUnread.length) console.log(`unread: ${result.schoolsUnread.join(', ')}`)
      console.log(`CBBD calls made: ${result.calls}`)
    } else if (result.status === 'dry-run') {
      console.log(`would read ${result.schools} rosters`)
    } else {
      console.log(`${result.status.toUpperCase()}: ${result.reason}. Nothing was stored. CBBD calls made: ${result.calls}`)
      process.exitCode = 1
    }
  } finally {
    await prisma.$disconnect().catch(() => undefined)
  }
}

main().catch((err) => {
  console.error(`athlete link backfill failed: ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
})
