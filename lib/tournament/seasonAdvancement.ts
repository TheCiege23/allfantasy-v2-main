import 'server-only'
import { prisma } from '@/lib/prisma'
import { seasonResourceId } from '@/lib/domain/seasonTournamentLeague'
import { calculateSeasonQualifierCut, loadSeasonStage } from './seasonRounds'
import { seasonRecoveryHeld } from './seasonRecoveryState'
import { readSeasonStageScores } from './seasonStageScores'

export async function loadSeasonAdvancement(tournamentId: string, now: Date) {
  return prisma.$transaction(async tx => {
    const round = await tx.tournamentRound.findFirst({
      where: { tournamentId, status: 'active', roundNumber: { in: [1, 2] } },
      select: { roundNumber: true, weekStart: true, weekEnd: true },
    })
    if (!round) return null
    const field = await loadSeasonStage(tournamentId, round.roundNumber, tx)
    if (!field) return null
    const { manifest } = field
    const rules = manifest.config.rules!.calendar.periods.filter(period => period.number >= round.weekStart && period.number <= round.weekEnd)
    const cutoff = rules.find(period => period.number === round.weekEnd)
    if (!cutoff || now.getTime() < Date.parse(cutoff.endsAt)) return null

    const periods = rules.map(period => period.number)
    const rooms = manifest.leagues.map(pool => ({ pool, id: seasonResourceId(field.id, pool.key) }))
    const ledger = await readSeasonStageScores(tx, manifest, rooms.map(room => room.id), periods).catch(() => null)
    const checked = new Map<string, Awaited<ReturnType<typeof readSeasonStageScores>>>()
    if (!ledger) {
      // A malformed room ledger must not hide the other rooms or mark them ready without checking.
      for (const { pool, id } of rooms) {
        checked.set(id, await readSeasonStageScores(tx, { ...manifest, leagues: [pool] }, [id], periods).catch(() => null))
      }
    }

    const blockers = rooms.flatMap(({ pool, id }) => {
      const results = ledger ? ledger.filter(row => row.leagueId === id) : checked.get(id)
      const pending = new Set(periods)
      if (results) {
        for (const period of periods) {
          if (results.filter(row => row.period === period && row.status === 'final').length === pool.members.length) pending.delete(period)
        }
      }
      return pending.size ? [{ key: pool.key, name: pool.name, periods: [...pending], needsReview: !results }] : []
    })
    const held = await seasonRecoveryHeld(tx, tournamentId)
    const waitingOnWindow = rules.some(period => now.getTime() < Date.parse(period.finalizesAt))
    let cutIssue = !ledger && !blockers.length ? 'The tournament score ledger needs review before advancing.' : null
    if (ledger && !blockers.length && !held && !waitingOnWindow) {
      const { cut } = calculateSeasonQualifierCut(field, periods, ledger)
      if (!cut.ok) cutIssue = cut.reason
    }
    return { stage: round.roundNumber, period: round.weekEnd, sport: manifest.config.sport, rooms: rooms.length,
      ready: rooms.length - blockers.length, blockers, held, waitingOnWindow, finalizesAt: cutoff.finalizesAt, cutIssue }
  }, { isolationLevel: 'RepeatableRead', timeout: 12_000 })
}
