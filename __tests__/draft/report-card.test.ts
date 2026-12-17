import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DraftPickSnapshot, SlotOrderEntry } from '@/lib/live-draft-engine/types'

const aiAdp = vi.hoisted(() => ({ entries: [] as Array<{ playerName: string; position: string; team: string | null; adp: number }> }))
vi.mock('@/lib/ai-adp-engine', () => ({
  getAiAdpForLeague: vi.fn(async () => ({ entries: aiAdp.entries })),
}))

import { computeDraftResults } from '@/lib/post-draft-manager-ranking/scoringService'
import { buildDraftReportCard } from '@/lib/post-draft-manager-ranking/reportCard'

const slotOrder: SlotOrderEntry[] = [
  { slot: 1, rosterId: 'r1', displayName: 'Alpha' },
  { slot: 2, rosterId: 'r2', displayName: 'Bravo' },
]

function pick(overall: number, rosterId: string, playerName: string, position: string, adpAtPick?: number): DraftPickSnapshot {
  return {
    id: `p${overall}`,
    overall,
    round: Math.ceil(overall / 2),
    slot: rosterId === 'r1' ? 1 : 2,
    rosterId,
    displayName: rosterId === 'r1' ? 'Alpha' : 'Bravo',
    playerName,
    position,
    team: 'TM',
    byeWeek: null,
    playerId: null,
    tradedPickMeta: null,
    source: 'user',
    pickLabel: `x.${overall}`,
    ...(adpAtPick != null ? { adpAtPick } : {}),
    createdAt: new Date(0).toISOString(),
  } as DraftPickSnapshot
}

function input(picks: DraftPickSnapshot[]) {
  return {
    leagueId: 'L1', leagueName: 'Test League', sport: 'NFL', draftType: 'snake', season: '2026',
    status: 'completed', rounds: 2, teamCount: 2, slotOrder, picks, isDynasty: false,
  }
}

beforeEach(() => {
  aiAdp.entries = []
})

describe('draft grading uses ADP at pick time', () => {
  it('prefers pickMetadata.adpAtPick over today’s AI ADP', async () => {
    aiAdp.entries = [{ playerName: 'Star', position: 'RB', team: 'TM', adp: 30 }]
    const res = await computeDraftResults(input([pick(1, 'r1', 'Star', 'RB', 1.5)]))
    expect(res.pickLog[0].adp).toBe(1.5)
    expect(res.managerRankings.find((m) => m.rosterId === 'r1')!.picks[0].adpSource).toBe('at_pick')
  })

  it('falls back to AI ADP, then to neutral, and tags the source', async () => {
    aiAdp.entries = [{ playerName: 'Known', position: 'WR', team: 'TM', adp: 9 }]
    const res = await computeDraftResults(input([pick(1, 'r1', 'Known', 'WR'), pick(2, 'r2', 'Unknown', 'TE')]))
    const [a, b] = res.pickLog
    expect(a.adp).toBe(9)
    expect(b.adp).toBe(2)
    const sources = res.managerRankings.flatMap((m) => m.picks.map((p) => p.adpSource))
    expect(sources.sort()).toEqual(['current', 'none'])
  })
})

vi.mock('@/lib/post-draft-manager-ranking', () => ({ getDraftResults: vi.fn() }))
vi.mock('@/lib/post-draft/bestBallRecapLoader', () => ({ bestBallRecapForLeague: async () => null }))
vi.mock('@/lib/post-draft/PostDraftAutomationService', () => ({
  buildPostDraftSummary: async () => ({ leagueId: 'L1', leagueName: 'Practice', sport: 'NFL', draftType: 'snake',
    rounds: 10, teamCount: 2, pickCount: 20, byPosition: { WR: 20 }, teamResults: [] }),
}))

import { getDraftResults } from '@/lib/post-draft-manager-ranking'
import { buildDeterministicPostDraftRecap } from '@/lib/post-draft/PostDraftRecapService'

describe('D3.1 value direction', () => {
  it('agrees across manager grades, pick log, report cards and recap for picks 10 and 20', async () => {
    const board = Array.from({ length: 20 }, (_, index) => {
      const n = index + 1
      return pick(n, [0, 1].includes(n % 4) ? 'r1' : 'r2', 'Player ' + n, 'WR', n === 20 ? 10 : n === 10 ? 20 : n)
    })
    const result = await computeDraftResults({ ...input(board), rounds: 10 })
    expect(result.managerRankings[0]?.rosterId).toBe('r1')
    expect(result.pickLog[19]).toMatchObject({ valueScore: 10, adp: 10 })
    expect(result.pickLog[9]).toMatchObject({ valueScore: -10, adp: 20 })
    expect(buildDraftReportCard(result, 'r1')?.bestSteal).toMatchObject({ overall: 20, delta: 10 })
    expect(buildDraftReportCard(result, 'r2')?.biggestReach).toMatchObject({ overall: 10, delta: -10 })
    vi.mocked(getDraftResults).mockResolvedValueOnce(result)
    const recap = (await buildDeterministicPostDraftRecap('L1'))!.sections
    expect(recap.bestWorstValueExplanation).toContain('Player 20 (#20) fell 10.0 spots past ADP')
    expect(recap.bestWorstValueExplanation).toContain('Player 10 (#10) went 10.0 spots before ADP')
    expect(recap.teamGradeExplanations[0]?.explanation).toContain('Player 20 fell 10 spots past ADP')
    expect(recap.teamGradeExplanations[1]?.explanation).toContain('Player 10 went 10 spots before ADP')
  })

  it('excludes invalid ranks and auction nomination order from all highlights', async () => {
    for (const draftType of ['snake', 'auction']) {
      const result = await computeDraftResults({ ...input([
        pick(1, 'r1', 'A', 'WR', draftType === 'auction' ? 88 : NaN),
        pick(20, 'r1', 'B', 'RB', draftType === 'auction' ? 1 : 0),
      ]), draftType })
      expect(buildDraftReportCard(result, 'r1')).toMatchObject({
        bestSteal: null, biggestReach: null, totalValue: 0, evenPicks: 0,
        adpBasis: draftType === 'auction' ? 'auction' : 'none',
      })
      expect(result.pickLog.every(p => p.adpSource === 'none')).toBe(true)
      vi.mocked(getDraftResults).mockResolvedValueOnce(result)
      expect((await buildDeterministicPostDraftRecap('L1'))?.sections.bestWorstValueExplanation)
        .toBe(draftType === 'auction' ? 'Auction grades reflect roster build only.' : 'No ADP matched these picks.')
    }
  })
})

describe('buildDraftReportCard', () => {
  it('reports steal, reach, positions and value counts for one roster', async () => {
    const res = await computeDraftResults(
      input([
        pick(1, 'r1', 'Reach Guy', 'RB', 4), // taken 3 spots before his ADP
        pick(2, 'r2', 'Other', 'RB', 2),
        pick(3, 'r2', 'Other2', 'RB', 3),
        pick(14, 'r1', 'Steal Guy', 'QB', 3), // still there 11 spots after his ADP
      ]),
    )
    const card = buildDraftReportCard(res, 'r1')!
    expect(card.displayName).toBe('Alpha')
    expect(card.teamCount).toBe(2)
    expect(card.pickCount).toBe(2)
    expect(card.bestSteal).toMatchObject({ playerName: 'Steal Guy', delta: 11 })
    expect(card.biggestReach).toMatchObject({ playerName: 'Reach Guy', delta: -3, round: 1 })
    expect(card.valuePicks).toBe(1)
    expect(card.reachPicks).toBe(1)
    expect(card.totalValue).toBe(8)
    expect(card.adpBasis).toBe('at_pick')
    expect(card.positions.map((p) => p.position).sort()).toEqual(['QB', 'RB'])
  })

  it('picks the largest positive value as the steal and excludes unmatched picks', async () => {
    const res = await computeDraftResults(
      input([
        pick(1, 'r1', 'On Adp', 'WR', 1.4),
        pick(2, 'r2', 'x', 'RB', 2),
        pick(3, 'r2', 'y', 'RB', 3),
        pick(10, 'r1', 'Big Steal', 'RB', 4), // +6 (steal)
      ].concat([pick(11, 'r1', 'No Adp', 'K')])),
    )
    const card = buildDraftReportCard(res, 'r1')!
    expect(card.bestSteal).toMatchObject({ playerName: 'Big Steal', delta: 6, adp: 4, overall: 10 })
    expect(card.biggestReach).toBeNull()
    expect(card.valuePicks).toBe(1)
    expect(card.evenPicks).toBe(1)
    expect(card.reachPicks).toBe(0)
    expect(card.totalValue).toBe(5.6)
    expect(card.positions.find((p) => p.position === 'K')).toEqual({ position: 'K', count: 1, value: 0 })
  })

  it('labels the ADP basis when picks predate adpAtPick', async () => {
    aiAdp.entries = [{ playerName: 'Old', position: 'WR', team: 'TM', adp: 5 }]
    const res = await computeDraftResults(input([pick(1, 'r1', 'Old', 'WR'), pick(3, 'r1', 'New', 'RB', 4)]))
    expect(buildDraftReportCard(res, 'r1')!.adpBasis).toBe('mixed')
    const none = await computeDraftResults(input([pick(1, 'r1', 'Nobody', 'WR')]))
    expect(buildDraftReportCard(none, 'r1')!.adpBasis).toBe('none')
  })

  it('returns null for a roster not in the draft', async () => {
    const res = await computeDraftResults(input([pick(1, 'r1', 'A', 'WR', 1)]))
    expect(buildDraftReportCard(res, 'nope')).toBeNull()
  })
})
