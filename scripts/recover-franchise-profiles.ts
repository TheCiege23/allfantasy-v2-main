/**
 * Preview only unless the operator pins the reviewed batch and requests a rollback
 * rehearsal or an insert. See docs/franchise-profile-recovery.md.
 */
import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { loadCommunity } from '@/lib/core-app/rankingsCommunity'
import { franchiseRecords } from '@/lib/gm-economy/ledgerProfiles'

async function main() {
  const args = process.argv.slice(2)
  if (args.length > 1 || (args.length && !/^--(rehearse|apply)=[0-9a-f]{64}$/.test(args[0]!))) {
    throw new Error('Invalid recovery options')
  }
  const { rowsByUser, rows } = await loadCommunity({ fresh: true })
  const records = franchiseRecords(rowsByUser)
  const batch = records.map(r => r.profile).sort((a, b) => a.managerId.localeCompare(b.managerId))
  const fingerprint = createHash('sha256').update(JSON.stringify(batch)).digest('hex')
  const existing = await prisma.managerFranchiseProfile.count()
  console.log(JSON.stringify({
    existing, fingerprint, ledgerRows: rows.length, profiles: batch.length,
    seasons: batch.reduce((n, p) => n + p.totalCareerSeasons, 0),
    champions: batch.filter(p => p.championshipCount > 0).length,
    titles: batch.reduce((n, p) => n + p.championshipCount, 0),
    eligible: records.filter(r => r.leaguesWithGames >= 5).length,
    games: records.reduce((n, r) => n + r.wins + r.losses + r.ties, 0),
    ties: records.reduce((n, r) => n + r.ties, 0),
  }))
  if (!args.length) return
  if (!batch.length || args[0]?.split('=')[1] !== fingerprint) throw new Error('Recovery batch changed')
  if (existing) throw new Error('Recovery requires an empty target')

  const rehearsal = args[0].startsWith('--rehearse=')
  const rollback = new Error('Intentional rollback')
  try {
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`
      await tx.$executeRaw`LOCK TABLE manager_franchise_profiles IN SHARE ROW EXCLUSIVE MODE`
      if (await tx.managerFranchiseProfile.count()) throw new Error('Target changed')
      const result = await tx.managerFranchiseProfile.createMany({ data: batch })
      const readback = await tx.managerFranchiseProfile.findMany()
      if (result.count !== batch.length || readback.length !== batch.length) throw new Error('Incomplete insert')
      const saved = new Map(readback.map(p => [p.managerId, p]))
      for (const p of batch) {
        const actual = saved.get(p.managerId)
        if (!actual || actual.totalLeaguesPlayed !== p.totalLeaguesPlayed ||
            actual.totalCareerSeasons !== p.totalCareerSeasons ||
            actual.championshipCount !== p.championshipCount ||
            actual.playoffAppearances !== p.playoffAppearances ||
            Math.abs(Number(actual.careerWinPercentage) - p.careerWinPercentage) > 0.00005001 ||
            Number(actual.franchiseValue) !== p.franchiseValue ||
            Number(actual.gmPrestigeScore) !== p.gmPrestigeScore) {
          throw new Error('Profile verification failed')
        }
      }
      if (rehearsal) throw rollback
    }, { timeout: 20000 })
  } catch (error) {
    if (error !== rollback) throw error
  }
  const count = await prisma.managerFranchiseProfile.count()
  if (count !== (rehearsal ? 0 : batch.length)) throw new Error('Check final profile count')
  console.log(JSON.stringify({ verified: batch.length, rolledBack: rehearsal, stored: count }))
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Recovery failed')
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
