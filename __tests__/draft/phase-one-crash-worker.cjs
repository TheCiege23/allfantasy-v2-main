// Only the disposable PostgreSQL integration fixture may launch this worker.
const target = process.env.PHASE_ONE_FULL_DB
if (!/^postgresql:\/\/draft_test@127\.0\.0\.1:\d+\/phase1_full_test$/.test(target || '') ||
    process.env.DATABASE_URL !== target || process.env.DIRECT_URL !== target) {
  throw new Error('Expected the disposable loopback database')
}
async function main() {
  const [leagueId, sessionId, checkpoint = 'season'] = process.argv.slice(2)
  const { PrismaClient } = require('@prisma/client')
  const db = new PrismaClient({ datasourceUrl: target })
  const { claimFinalization } = require('../../lib/live-draft-engine/finalizationJob.ts')
  const { finalizeRosterAssignments } = require('../../lib/live-draft-engine/RosterAssignmentService.ts')
  const job = await claimFinalization(leagueId,sessionId)
  if (!job || job.attempt !== 1) throw new Error('Fresh job expected')
  const seats = (await db.roster.findMany({ where: { leagueId } })).map(r=>r.id)
  await db.draftFinalization.update({ where: { sessionId, leagueId, attempt: job.attempt }, data: { step:'rosters' } })
  await finalizeRosterAssignments(leagueId,sessionId,{ seats,attempt:job.attempt })
  if (checkpoint !== 'season') {
    const { syncCompletedDraftToRedraftSeason } = require('../../lib/redraft/finalizeDraftToRedraftSeason.ts')
    const result = await syncCompletedDraftToRedraftSeason(leagueId, { sessionId, seats, attempt: job.attempt })
    if (result.skipped || !result.seasonId) throw new Error('Expected season initialization')
    const where = { sessionId, leagueId, attempt: job.attempt, state: 'processing' }
    await db.draftFinalization.update({ where, data: { step: 'specialty', seasonId: result.seasonId } })
    if (checkpoint === 'verify') {
      const { initializeSpecialty } = require('../../lib/live-draft-engine/postDraftFinalizeArtifacts.ts')
      await initializeSpecialty(leagueId, result.seasonId)
      await db.draftFinalization.update({ where, data: { step: 'verify' } })
    }
  }
  // Terminate without releasing the lease so a different process must recover it.
  process.exit(73)
}
main().catch(error=>{ console.error(error); process.exit(1) })
