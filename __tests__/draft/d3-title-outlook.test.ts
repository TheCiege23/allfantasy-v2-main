import { describe, expect, it, vi } from 'vitest'
import { draftTitleOutlook } from '@/lib/post-draft-manager-ranking/draftTitleOutlook'
import { computeDraftResults } from '@/lib/post-draft-manager-ranking/scoringService'
import { starterGuardFor, guardCandidates } from '@/lib/live-draft-engine/autopickStarterGuard'
import { getSlotInRoundForOverall } from '@/lib/live-draft-engine/DraftOrderService'
import type { DraftPickSnapshot, AuctionSessionSnapshot } from '@/lib/live-draft-engine/types'

vi.mock('@/lib/league/league-draft-template-payload', () => ({ getLeagueDraftTemplatePayload: vi.fn() }))
vi.mock('@/lib/ai-adp-engine', () => ({ getAiAdpForLeague: async () => ({ entries: [] }) }))

type Input = Parameters<typeof draftTitleOutlook>[0]

function board(count = 6, format: 'snake' | 'linear' | 'auction' = 'snake'): Input {
  const rounds = 5
  const picks = Array.from({ length: count * rounds }, (_, i): DraftPickSnapshot => {
    const round = Math.floor(i / count) + 1
    const slot = getSlotInRoundForOverall({ overall: i + 1, teamCount: count, draftType: format, thirdRoundReversal: false, reversalRound: null })
    return { id: 'id' + i, playerId: 'p' + i, rosterId: 'r' + slot, slot, playerName: 'Pick ' + i, displayName: null,
      adpAtPick: i + 1, overall: i + 1, round, team: null, byeWeek: null, tradedPickMeta: null, pickLabel: String(i),
      source: 'cpu', createdAt: '2026-05-10', amount: format === 'auction' ? 10 : null,
      position: ['QB','WR','RB','TE','WR'][round - 1]! }
  })
  return { teamCount: count, rounds, draftType: format, status: 'completed', picks,
    titleRules: { playoffTeams: Math.min(4, count), auction: format === 'auction' ? { budgetPerTeam: 50 } as AuctionSessionSnapshot : undefined },
    slotOrder: Array.from({ length: count }, (_, i) => ({ rosterId: 'r' + (i + 1), slot: i + 1, displayName: "Team " + (i+1) })) }
}

function run(input: Input) {
  const result = draftTitleOutlook(input)
  if (!result.available) throw Error(result.reason)
  return result
}

describe('D3 draft replay', () => {
  it.each([4, 5, 12])('compares the same seats against ADP, including byes, in a %i-team draft', n => {
    const input = board(n)
    const result = run(input)
    expect(result.estimates.reduce((sum,r) => sum + r.odds, 0)).toBeCloseTo(100, 6)
    expect(result.estimates.every(r => r.change === 0 && r.grade === 'B')).toBe(true)
    expect(run({ ...input, picks: [...input.picks].reverse(), slotOrder: [...input.slotOrder].reverse() })).toEqual(result)
  })

  it('captures a fall to a later team and keeps the deterministic manager ranking separate', async () => {
    const input = board()
    input.picks[0]!.autoPickReason = 'Last chance to fill QB'
    input.picks[0]!.adpAtPick = 30
    input.picks[29]!.adpAtPick = 1
    const result = await computeDraftResults({ ...input, sport: 'NFL', leagueId: 'L', leagueName: null, season: '2026', isDynasty: false })
    expect(result.managerRankings.find(r => r.rosterId === 'r6')?.titleEstimate?.change).toBeGreaterThan(0)
    expect(result.managerRankings.find(r => r.rosterId === 'r1')?.titleEstimate?.change).toBeLessThan(0)
    expect(result.pickLog[0]?.autoPickReason).toBe('Last chance to fill QB')
    expect(result.pickLog.map(p => p.overall)).toEqual(input.picks.map(p => p.overall))
  })

  it('holds keeper costs fixed and rejects a swapped lock', () => {
    const input = board()
    input.picks[0]!.adpAtPick = 150
    const lock = { ...input.picks[0]!, roundCost: 1, isKeeper: true as const }
    input.titleRules!.keeper = { locks: [lock], config: { maxKeepers: 1 }, selections: [lock] }
    expect(run(input).estimates.every(row => row.change === 0)).toBe(true)
    lock.rosterId = 'r2'
    expect(draftTitleOutlook(input).available).toBe(false)
  })

  it('respects auction reserves, never treats nomination order as draft capital', () => {
    const input = board(4, 'auction')
    expect(run(input).estimates.every(row => row.baseline === 25)).toBe(true)
    input.picks[0]!.amount = 47
    expect(draftTitleOutlook(input)).toMatchObject({ available: false, reason: expect.stringMatching(/budget/) })
    input.picks[0]!.amount = 0
    expect(draftTitleOutlook(input).available).toBe(false)
  })

  it('does not fill holes from current ADP and checks coverage per team', () => {
    const input = board()
    input.picks[29]!.adpAtPick = null
    expect(run(input).confidence).toBe('limited')
    input.picks[18]!.adpAtPick = NaN
    expect(draftTitleOutlook(input)).toMatchObject({ available: false, reason: expect.stringContaining('80%') })
  })

  it('withholds estimates for duplicates, cleared cells, incomplete drafts and incompatible formats', () => {
    const input = board()
    for (const rules of [{ variant: 'zombie' }, { leagueType: 'guillotine' }, { pool: 'rookie' }, { playoffTeams: 0 }, { playoffTeams: 99 }, { specialty: true }]) {
      expect(draftTitleOutlook({ ...input, titleRules: { ...input.titleRules!, ...rules } }).available).toBe(false)
    }
    expect(draftTitleOutlook({ ...input, status: 'in_progress' }).available).toBe(false)
    for (const invalid of [{ slot: 2 }, { round: 2 }, { adpAtPick: null }, { playerId: 'p1' }, { overall: 2 }, { pickEditorEmpty: true }, { rosterId: 'unknown' }]) {
      expect(draftTitleOutlook({ ...input, picks: [{ ...input.picks[0]!, ...invalid }, ...input.picks.slice(1)] }).available).toBe(false)
    }
  })

  it('keeps the CPU on a legal starter when a higher ADP duplicate would strand the roster', () => {
    const slots = ['QB','RB','TE'].map(slotName => ({ slotName, starterCount: 1, allowedPositions: [slotName] }))
    const guard = starterGuardFor(slots, ['QB','RB'], 3)
    expect(guard.mustFill).toBe(true)
    expect(guardCandidates(guard, ['QB', 'TE'], p => p)).toEqual(['TE'])
  })
})
