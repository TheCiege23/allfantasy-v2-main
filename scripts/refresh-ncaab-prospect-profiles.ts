/**
 * Fill class year, recruiting rank and draft outlook on college basketball prospect rows
 * (lib/devy/ncaabProspectProfile.ts). The same refresh the `/api/cron/import-players` tick runs, to completion.
 *
 * It calls NO provider: it reads stored ESPN roster snapshots, stored recruiting classes and the stored athlete
 * link, and writes `DevyPlayer` rows (sport NCAAB, source espn_ncaab_roster) whose values changed.
 *
 * ⚠ IT WRITES TO WHATEVER DATABASE `DATABASE_URL` NAMES. Run it under `railway run` against the intended
 * service. `--dry-run` counts what would change and writes nothing.
 *
 * Usage:
 *   node --require ./scripts/_audit-preload.cjs --import tsx scripts/refresh-ncaab-prospect-profiles.ts [--dry-run]
 */
import { refreshNcaabProspectProfiles } from '../lib/devy/ncaabProspectProfile'

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const { prisma } = await import('../lib/prisma')
  try {
    const r = await refreshNcaabProspectProfiles(prisma, { now: new Date(), dryRun })
    console.log(`NCAAB prospect rows: ${r.rows}`)
    console.log(`  with a class year: ${r.withClassYear}`)
    console.log(`  with a recruiting rank: ${r.ranked}`)
    console.log(`  with a measured draft outlook: ${r.withOutlook}`)
    console.log(dryRun ? `  would change: ${r.changed} (dry run: nothing written)` : `  changed: ${r.changed}; written: ${r.written}${r.complete ? '' : ' (stopped early)'}`)
  } finally {
    await prisma.$disconnect().catch(() => undefined)
  }
}

main().catch((err) => {
  console.error(`prospect profile refresh failed: ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
})
