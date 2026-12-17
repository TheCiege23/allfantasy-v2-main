import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DraftPickSnapshot, SlotOrderEntry } from '@/lib/live-draft-engine/types'

const aiAdp = vi.hoisted(() => ({ entries: [] as Array<{ playerName: string; position: string; team: string | null; adp: number }> }))
vi.mock('@/lib/ai-adp-engine', () => ({ getAiAdpForLeague: vi.fn(async () => ({ entries: aiAdp.entries })) }))

import { computeDraftResults, gradesAgainstLeague } from '@/lib/post-draft-manager-ranking/scoringService'
import { scoreToLetterGrade } from '@/lib/post-draft-manager-ranking/gradeMapper'

/*
 * Production, 2026-12-17: 36 of 44 NBA teams were graded A or A+ and 49 of 54 NCAAB teams D. A grade now
 * compares a team with its own league, and every sport's real position names count toward its roster.
 */

const TEAMS = 8
const slotOrder: SlotOrderEntry[] = Array.from({ length: TEAMS }, (_, i) => ({ slot: i + 1, rosterId: `r${i + 1}`, displayName: `Team ${i + 1}` }))

/** A straight (linear) draft: team i makes pick i of every round. `adp(overall, team)` null = no market. */
function draft(sport: string, positions: string[], adp: (overall: number, team: number, round: number) => number | null) {
  const picks = positions.flatMap((position, r) =>
    slotOrder.map((slot, t) => {
      const overall = r * TEAMS + t + 1
      const adpAtPick = adp(overall, t + 1, r + 1)
      return {
        id: `p${overall}`, overall, round: r + 1, slot: t + 1, rosterId: slot.rosterId, displayName: slot.displayName,
        playerName: `Player ${overall}`, position, team: 'TM', byeWeek: null, playerId: null, tradedPickMeta: null,
        source: 'user', pickLabel: `${r + 1}.${t + 1}`, createdAt: new Date(0).toISOString(),
        ...(adpAtPick != null ? { adpAtPick } : {}),
      } as unknown as DraftPickSnapshot
    }),
  )
  return computeDraftResults({
    leagueId: 'L', leagueName: 'L', sport, draftType: 'linear', season: '2026', status: 'completed',
    rounds: positions.length, teamCount: TEAMS, slotOrder, picks, isDynasty: false,
  })
}

const NBA = ['PG', 'SG', 'SF', 'PF', 'C', 'PG', 'SG', 'C']

beforeEach(() => {
  aiAdp.entries = []
})

describe('draft grades compare a team with its own league', () => {
  it('an ADP list deeper than the draft does not mark the whole league down', async () => {
    const res = await draft('NBA', NBA, (overall, _t, round) => overall + round * 12)
    expect(new Set(res.managerRankings.map((m) => m.grade))).toEqual(new Set(['B']))
    for (const m of res.managerRankings) expect(Math.abs(m.totalValueScore)).toBeLessThan(0.1)
  })

  it('still ranks the team that found value first and the team that reached last, on that same list', async () => {
    const res = await draft('NBA', NBA, (overall, team, round) => overall + round * 12 + (team === 3 ? -10 : team === 6 ? 10 : 0))
    expect(res.managerRankings[0]!.rosterId).toBe('r3')
    expect(res.managerRankings[0]!.grade.startsWith('A')).toBe(true)
    expect(res.managerRankings.at(-1)!.rosterId).toBe('r6')
    expect(['C', 'D']).toContain(res.managerRankings.at(-1)!.grade)
    expect(res.managerRankings[0]!.explanation).toContain('got more value against ADP than the league did')
    expect(res.managerRankings.at(-1)!.explanation).toContain('picked earlier than the league did relative to ADP')
  })

  it('says so when no ADP matched, instead of claiming the team stayed close to it', async () => {
    const res = await draft('NBA', NBA, () => null)
    for (const m of res.managerRankings) {
      expect(m.explanation).toContain('No ADP matched these picks')
      expect(m.grade).toBe('B')
    }
  })

  it('a pick with no ADP is neither value nor a reach', async () => {
    const res = await draft('NBA', NBA, (overall, team) => (team === 1 ? null : overall + 30))
    expect(res.managerRankings.find((m) => m.rosterId === 'r1')!.totalValueScore).toBe(0)
  })
})

describe('steals and reaches', () => {
  it('taking a player long before his ADP is a reach; one who falls past it is a steal', async () => {
    const res = await draft('NFL', ['QB', 'RB', 'WR', 'TE'], (overall, team, round) =>
      team === 2 && round === 2 ? 160 : team === 5 && round === 3 ? 4 : overall)
    expect(res.worstReachOfDraft).toMatchObject({ overall: 10, adp: 160, valueScore: -150 })
    expect(res.stealOfDraft).toMatchObject({ overall: 21, adp: 4, valueScore: 17 })
    expect(res.managerRankings[0]!.rosterId).toBe('r5')
    expect(res.managerRankings.at(-1)!.rosterId).toBe('r2')
  })

  it('never calls a good-value pick a reach, and shows no floating-point tails', async () => {
    const res = await draft('NBA', NBA, (overall) => Math.max(1, overall - 3.1))
    expect(res.worstReachOfDraft).toBeNull()
    expect(res.stealOfDraft!.valueScore).toBe(3.1)
    for (const m of res.managerRankings) expect(m.worstReach).toBeNull()
    for (const p of res.pickLog) expect(String(p.valueScore).length).toBeLessThanOrEqual(5)
  })

  it('a team that reached is never told it controlled its reaches', async () => {
    const res = await draft('NBA', NBA, (overall, team) => overall + (team === 6 ? 25 : 0))
    const last = res.managerRankings.at(-1)!
    expect(last.rosterId).toBe('r6')
    expect(last.explanation).toContain('picked earlier than the league did relative to ADP')
    expect(last.explanation).toMatch(/biggest reach was Player \d+, 25 spots before ADP/)
    expect(res.managerRankings[0]!.explanation).toContain('made no big reaches')
  })

  it.each([0, 0.3, -2.9])('names neither when every pick went within 3 spots of its ADP (%d)', async (gap) => {
    const res = await draft('NBA', NBA, (overall) => Math.max(1, overall - gap))
    expect(res.stealOfDraft).toBeNull()
    expect(res.worstReachOfDraft).toBeNull()
  })
})

describe('every sport’s own position names fill its roster', () => {
  it.each([
    ['NCAAB', ['G', 'G', 'F', 'F', 'C']],
    ['NCAAB', ['PG', 'SG', 'SF', 'PF', 'C']],
    ['MLB', ['P', 'SP', 'RP', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF']],
    ['SOCCER', ['FWD', 'MID', 'MID', 'DEF', 'DEF', 'GK']],
    ['NHL', ['C', 'LW', 'RW', 'D', 'D', 'G']],
    ['NBA', ['PG', 'SG', 'SF', 'PF', 'C']],
    ['NFL', ['QB', 'RB', 'RB', 'WR', 'WR', 'TE']],
  ])('%s %j', async (sport, positions) => {
    const res = await draft(sport, positions, (overall) => overall)
    for (const m of res.managerRankings) {
      expect(m.positionalScore).toBe(14)
      expect(m.positionalDepthScore).toBe(12)
    }
  })

  it('a missing position still costs the team', async () => {
    const res = await draft('NCAAB', ['G', 'G', 'G', 'G', 'G'], (overall) => overall)
    expect(res.managerRankings[0]!.positionalScore).toBeLessThan(5)
  })
})

describe('gradesAgainstLeague', () => {
  it('keeps the order, centres on B, and does not stretch near-identical drafts', () => {
    const close = gradesAgainstLeague([71.3, 71.4, 71.3, 71.4])
    expect(new Set(close.map(scoreToLetterGrade))).toEqual(new Set(['B']))
    const spread = gradesAgainstLeague([50, 60, 70, 80, 90])
    expect([...spread].sort((a, b) => a - b)).toEqual(spread)
    expect(scoreToLetterGrade(spread[2]!)).toBe('B')
    expect(scoreToLetterGrade(spread[4]!).startsWith('A')).toBe(true)
    expect(['C', 'D']).toContain(scoreToLetterGrade(spread[0]!))
    for (const s of gradesAgainstLeague([0, 1000])) expect(s).toBeGreaterThanOrEqual(0)
  })

  it('handles an empty and a one-team league', () => {
    expect(gradesAgainstLeague([])).toEqual([])
    expect(scoreToLetterGrade(gradesAgainstLeague([40])[0]!)).toBe('B')
  })
})
