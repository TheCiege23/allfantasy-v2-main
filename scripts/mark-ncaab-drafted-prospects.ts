/**
 * Mark college basketball prospects the NBA has drafted (lib/devy/ncaabDraftGraduation.ts). The same pass the
 * `/api/cron/import-players` tick runs, to completion.
 *
 * It calls NO provider: it reads the stored NBA draft and writes `DevyPlayer` rows (sport NCAAB, source
 * espn_ncaab_roster), matched by ESPN id.
 *
 * ⚠ IT WRITES TO WHATEVER DATABASE `DATABASE_URL` NAMES. Run it under `railway run` against the intended
 * service. `--dry-run` counts what would change and writes nothing.
 *
 * Usage:
 *   node --require ./scripts/_audit-preload.cjs --import tsx scripts/mark-ncaab-drafted-prospects.ts [--dry-run]
 */
import { markNcaabDraftedProspects } from '../lib/devy/ncaabDraftGraduation'

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const { prisma } = await import('../lib/prisma')
  try {
    const r = await markNcaabDraftedProspects(prisma, { now: new Date(), dryRun })
    console.log(`College picks on file: ${r.picks}`)
    console.log(`  with a prospect row: ${r.inPool}`)
    console.log(`  on a later college roster (left as prospects): ${r.stillInCollege}`)
    console.log(`  already marked: ${r.alreadyMarked}`)
    console.log(dryRun ? `  would mark: ${r.marked} (dry run: nothing written)` : `  marked: ${r.marked}${r.complete ? '' : ' (stopped early)'}`)
  } finally {
    await prisma.$disconnect().catch(() => undefined)
  }
}

main().catch((err) => {
  console.error(`draft graduation failed: ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
})
