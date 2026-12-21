/**
 * Measure P(drafted | recruiting rank band, position) and the NBA draft slot given drafted, for college
 * basketball, and write lib/devy/basketballDraftRates.generated.ts. The basketball mirror of
 * scripts/devy-draft-rate-backfill.ts (contracts/cbbd/GAPS.md B-02, B-05).
 *
 * ⚠ READS STORED ROWS ONLY. It makes no provider call: the recruiting classes come from `cbbd:recruits:v1:<year>`
 * and the drafts from `cbbd:draft-history:v1:<year>` (scripts/backfill-cbbd-draft-history.ts). It needs a
 * DATABASE_URL to READ them, and writes nothing to the database — its only output is the generated file.
 *
 * ⚠ ABORTS RATHER THAN EMITTING PARTIAL RATES, like football's. A measured class whose five-draft outcome window
 * is not fully stored would undercount every cell invisibly. A recruit -> pick link below `--min-join` (default
 * 0.5) also aborts: a low link is a broken id, and the rates would be a statement about the join rather than
 * about basketball. The link is checked on drafts whose whole feeder window of classes (Y-5..Y-1) is stored,
 * against every stored class, so a pick from a class nobody fetched is not counted as a miss.
 *
 * ⚠ A CLASS WHOSE DRAFTS LACK ATHLETE IDS IS LEFT OUT (`--min-id-share`, default 0.95; GAPS B-06). CBBD returns no
 * athlete id for most college picks before 2018, so a class drafted in those years would count its drafted
 * recruits as undrafted, and the join check above cannot see it. The classes left out are printed and recorded
 * in the generated file's provenance.
 *
 * With nothing stored it prints why and leaves the committed EMPTY table alone (exit 1).
 *
 * Usage:
 *   node --require ./scripts/_audit-preload.cjs --import tsx scripts/basketball-devy-draft-rate-backfill.ts [--dry-run] [--min-join=0.5] [--min-id-share=0.95]
 */
import fs from 'node:fs'
import path from 'node:path'

import {
  BasketballMeasurementAbort,
  BASKETBALL_MIN_DRAFTED,
  BASKETBALL_MIN_RECRUITS,
  classIdCoverage,
  recruitLinkCheck,
  measureBasketballDraftRates,
  MIN_WINDOW_ID_SHARE,
  OUTCOME_WINDOW_YEARS,
  renderBasketballDraftRatesFile,
} from '../lib/devy/basketballDraftRates'
import { lastFinalDraftYear, readDraftHistory } from '../lib/devy/cbbdDraftHistoryIngest'
import { readRecruitClasses } from '../lib/devy/cbbdRecruitsStore'

const OUT_FILE = path.resolve(process.cwd(), 'lib/devy/basketballDraftRates.generated.ts')
const EARLIEST_CLASS = 2000

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const minJoinArg = process.argv.find((a) => a.startsWith('--min-join='))?.split('=')[1]
  const minJoin = minJoinArg == null ? 0.5 : Number(minJoinArg)
  if (!Number.isFinite(minJoin) || minJoin < 0 || minJoin > 1) throw new BasketballMeasurementAbort('--min-join must be between 0 and 1')
  const minIdShareArg = process.argv.find((a) => a.startsWith('--min-id-share='))?.split('=')[1]
  const minIdShare = minIdShareArg == null ? MIN_WINDOW_ID_SHARE : Number(minIdShareArg)
  if (!Number.isFinite(minIdShare) || minIdShare < 0 || minIdShare > 1) throw new BasketballMeasurementAbort('--min-id-share must be between 0 and 1')

  const { prisma } = await import('../lib/prisma')
  try {
    // A class is measurable once its last outcome draft (C+5) has closed.
    const newestClass = lastFinalDraftYear(new Date()) - Math.max(...OUTCOME_WINDOW_YEARS)
    const candidateClasses: number[] = []
    for (let c = EARLIEST_CLASS; c <= newestClass; c++) candidateClasses.push(c)
    const classes = await readRecruitClasses(candidateClasses, prisma as never)
    console.log(`stored recruiting classes with a closed outcome window: ${[...classes.keys()].sort().join(', ') || 'none'}`)
    if (classes.size === 0) {
      throw new BasketballMeasurementAbort(
        'no stored basketball recruiting classes. The recruiting feed is not built yet: capture it first ' +
          '(contracts/cbbd/scripts/probe.sh recruiting <YEAR>, GAPS B-04). The committed table stays EMPTY.',
      )
    }
    const draftYears = new Set<number>()
    for (const c of classes.keys()) for (const d of OUTCOME_WINDOW_YEARS) draftYears.add(c + d)
    const drafts = await readDraftHistory([...draftYears], prisma as never)
    console.log(`stored NBA drafts needed: ${[...draftYears].sort().join(', ')}; found ${drafts.size}`)

    // GAPS B-06: a class whose drafts mostly lack athlete ids would read as "nobody was drafted". Leave it out.
    const coverage = classIdCoverage({ classes, drafts, minShare: minIdShare })
    console.log('\nclass  recruits-with-id  window-college-picks  with-athlete-id  share')
    for (const c of coverage) {
      console.log(
        `${c.classYear}${String(c.recruitsWithId).padStart(15)}${String(c.collegePicks).padStart(20)}${String(c.withAthleteId).padStart(17)}` +
          `${(c.windowIdShare * 100).toFixed(0).padStart(6)}%${c.excluded ? `   LEFT OUT: ${c.excluded}` : ''}`,
      )
    }
    const kept = new Map([...classes].filter(([y]) => coverage.find((c) => c.classYear === y)?.excluded == null))
    if (kept.size === 0) {
      throw new BasketballMeasurementAbort(`no stored class has ${(minIdShare * 100).toFixed(0)}% of its draft window carrying an athlete id (contracts/cbbd GAPS B-06). The committed table stays as it is.`)
    }
    console.log(`\nmeasuring classes: ${[...kept.keys()].sort().join(', ')}`)

    const measured = measureBasketballDraftRates({ classes: kept, drafts })
    measured.provenance.minWindowIdShare = minIdShare
    measured.provenance.excludedClasses = coverage
      .filter((c) => c.excluded != null)
      .map((c) => ({ classYear: c.classYear, windowIdShare: c.windowIdShare, reason: c.excluded! }))
    const { provenance, cells } = measured
    console.log(`\nposition rank      recruits drafted   rate   (prices only at >=${BASKETBALL_MIN_RECRUITS} recruits and >=${BASKETBALL_MIN_DRAFTED} drafted)`)
    for (const c of cells) {
      const ok = c.recruits >= BASKETBALL_MIN_RECRUITS && c.drafted >= BASKETBALL_MIN_DRAFTED
      console.log(
        `${c.position.padEnd(9)}${`${c.rankMin}-${c.rankMax - 1}`.padEnd(10)}${String(c.recruits).padStart(8)}${String(c.drafted).padStart(8)}` +
          `${(c.rate * 100).toFixed(1).padStart(7)}%${ok ? '' : '   (below min-n: will not price)'}`,
      )
    }
    console.log(`\noverall: ${provenance.totalDrafted}/${provenance.totalRecruits}`)
    const join = provenance.join!
    console.log(`measured classes' recruits among all college picks in their drafts: ${join.matchedToRecruit}/${join.collegePicksInWindow} (${(join.matchRate * 100).toFixed(1)}%; the rest belong to classes not measured)`)
    // The id-link check: only drafts whose whole feeder window (Y-5..Y-1) is stored, against every stored class.
    const link = recruitLinkCheck({ classes, drafts, draftYears: provenance.draftYears })
    provenance.link = link
    if (!link) {
      throw new BasketballMeasurementAbort('no measured draft has its whole feeder window of recruiting classes stored, so the athlete-id link cannot be checked.')
    }
    console.log(`id link: ${link.matchedToRecruit}/${link.collegePicksInWindow} college picks in drafts ${link.draftYears.join(', ')} matched a stored recruit (${(link.matchRate * 100).toFixed(1)}%)`)
    if (link.matchRate < minJoin) {
      throw new BasketballMeasurementAbort(`the recruit -> pick link matched ${(link.matchRate * 100).toFixed(1)}%, under --min-join ${minJoin}. Fix the athlete-id link before trusting any rate.`)
    }

    if (dryRun) {
      console.log('\n--dry-run: nothing written')
      return
    }
    fs.writeFileSync(OUT_FILE, renderBasketballDraftRatesFile(measured), 'utf8')
    console.log(`\nwrote ${OUT_FILE}`)
  } finally {
    await prisma.$disconnect().catch(() => undefined)
  }
}

main().catch((err) => {
  console.error(err instanceof BasketballMeasurementAbort ? `\nNOT MEASURED — ${err.message}` : `measurement failed: ${err}`)
  process.exitCode = 1
})
