/**
 * Read-only historical ADP audit. Run with npx tsx scripts/audit-draft-grade-recovery.ts.
 * The query returns anonymous seat data. No grade writes, live ADP, finalizers or chat.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { prisma } from '@/lib/prisma'
import { replayHistoricalBoard, summarizeRecovery, type HistoricalBoard } from '@/lib/post-draft-manager-ranking/historicalReplay'

async function audit() {
  const query = readFileSync(join(process.cwd(), 'scripts/draft-grade-recovery.sql'), 'utf8')
  const boards = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`
    // Fixed SQL from the repository. No command-line arguments or user inputs.
    return tx.$queryRawUnsafe<HistoricalBoard[]>(query)
  }, { timeout: 30000 })
  const proposals = []
  for (const board of boards) proposals.push(...await replayHistoricalBoard(board))
  console.log(JSON.stringify({
    ...summarizeRecovery(proposals),
    candidates: boards.map(b => ({ sport: b.sport, season: b.season, teams: b.teams, picks: b.picks.length })),
  }, null, 2))
}

audit().catch(error => {
  console.error('Historical draft audit failed', error instanceof Error ? error.message : 'unknown error')
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
