import { GRADE_VERSION } from './types'
import { computeDraftResults } from './scoringService'
import type { DraftPickSnapshot } from '@/lib/live-draft-engine/types'

/** Anonymous data from scripts/draft-grade-recovery.sql, ordered by overall pick. */
export interface HistoricalBoard {
  fingerprint: string
  sport: string
  season: string
  teams: number
  rounds: number
  format: 'snake' | 'linear'
  picks: [number, string, number | null, number | null][]
  previous: [number, number, string, number, boolean][]
}

/** Never fetch a current market, persist a synthetic name or invoke finalizers. */
export async function replayHistoricalBoard(board: HistoricalBoard) {
  const { fingerprint, teams, rounds, sport, season, format, previous } = board
  const complete = (values: number[]) => values.length === teams &&
    values.every(v => Number.isInteger(v) && v > 0 && v <= teams) && new Set(values).size === teams
  if (!/^[a-f0-9]{32}$/.test(fingerprint) || !['snake','linear'].includes(format) ||
      !Number.isInteger(teams) || teams < 2 || !Number.isInteger(rounds) || rounds < 1 ||
      board.picks.length !== teams * rounds || !complete(previous.map(p => p[0])) || !complete(previous.map(p => p[1]))) {
    throw new Error('Invalid draft or prior rankings')
  }
  const slotOrder = previous.map(([slot]) => ({ slot, rosterId: String(slot), displayName: 'Seat ' + slot }))
    .sort((a,b) => a.slot - b.slot)
  const picks: DraftPickSnapshot[] = board.picks.map(([slot, position, byeWeek, adpAtPick], i) => {
    if (!position || (adpAtPick != null && (!Number.isFinite(adpAtPick) || adpAtPick <= 0))) throw new Error('Invalid pick')
    return {
      id: String(i + 1), overall: i + 1, round: Math.floor(i / teams) + 1, slot, rosterId: String(slot),
      displayName: null, playerName: 'Pick #' + (i+1), playerId: null, byeWeek, position, adpAtPick,
      team: null, source: 'replay', pickLabel: String(i + 1), tradedPickMeta: null, createdAt: '',
    }
  })
  for (let i = 0; i < picks.length; i += teams) {
    if (!complete(picks.slice(i,i+teams).map(p => p.slot))) throw new Error('Incomplete round')
  }
  for (const { slot } of slotOrder) {
    const matches = picks.filter(p => p.slot === slot && p.adpAtPick != null)
    if (matches.length === 0) throw new Error('Incomplete draft-day ADP')
  }
  const { managerRankings } = await computeDraftResults({
    leagueId: '', leagueName: null, sport, season, draftType: format, status: 'completed', slotOrder,
    rounds, teamCount: teams, picks, isDynasty: false, recordedOnly: true,
  })
  return managerRankings.map(r => {
    const [, oldRank, oldGrade, oldScore, managed] = previous.find(row => row[0] === r.slot)!
    const { slot, score, grade, rank, totalValueScore, positionalScore, positionalDepthScore, benchScore,
      balanceScore, upsideScore, reachPenaltyScore, byeWeekScore, explanation } = r
    return {
      fingerprint, slot, oldRank, oldGrade, oldScore, managed, score, grade,
      deltas: r.picks.map(p => p.valueScore),
      best: r.bestPick?.overall ?? null, worst: r.worstReach?.overall ?? null,
      metrics: { gradeVersion: GRADE_VERSION, rank, totalValueScore, positionalScore, positionalDepthScore, benchScore,
        balanceScore, upsideScore, reachPenaltyScore, byeWeekScore, explanation, explanationSource: 'deterministic' },
    }
  })
}

export function summarizeRecovery(changes: Awaited<ReturnType<typeof replayHistoricalBoard>>) {
  return {
    boards: new Set(changes.map(c => c.fingerprint)).size,
    rows: changes.length,
    lettersChanged: changes.filter(c => c.grade !== c.oldGrade).length,
    ranksChanged: changes.filter(c => c.metrics.rank !== c.oldRank).length,
    scoresChanged: changes.filter(c => c.score !== c.oldScore).length,
    leadersChanged: changes.filter(c => c.metrics.rank === 1 && c.oldRank !== 1).length,
  }
}
