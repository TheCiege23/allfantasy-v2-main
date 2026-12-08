/**
 * Keeper list item 1 (owner, 2026-12-01): the bugs.
 *  - the commissioner's keeper deadline was saved and never read: every window opened with "7 days from now";
 *  - a keeper's pick on the board ignored a reversal round other than 3, so in a reversed round he landed in
 *    another team's column (`buildKeeperLocks` was called without `reversalRound` in five places).
 * The draft-type half (reversal round and timer changes carried to next season) is in __tests__/draft/next-league-draft.test.ts.
 */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  league: null as null | { leagueType: string; isDynasty: boolean; keeperSelectionDeadline: Date | null },
  open: vi.fn(async () => undefined),
  selectionWindow: vi.fn(),
  leagueUpdateMany: vi.fn(async () => ({ count: 1 })),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { updateMany: vi.fn(async () => ({ count: 1 })) },
    league: { update: vi.fn(async () => ({})), updateMany: m.leagueUpdateMany, findUnique: vi.fn(async () => m.league) },
    keeperSelectionSession: { findUnique: m.selectionWindow },
  },
}))
vi.mock('@/lib/keeper/eligibilityEngine', () => ({ computeKeeperEligibility: vi.fn(async () => []) }))
vi.mock('@/lib/keeper/selectionEngine', () => ({ openKeeperSelectionPhase: m.open }))
vi.mock('@/lib/commissioner/CommissionerRatingTrigger', () => ({ checkAndTriggerRatingIfOffseason: vi.fn(async () => undefined) }))
vi.mock('@/lib/redraft/offseason/ensureNextRedraftSeasonShell', () => ({ ensureNextRedraftSeasonShell: vi.fn(async () => ({ id: 'S2027' })) }))
vi.mock('@/lib/redraft/offseason/carryDynastyRosters', () => ({
  carryDynastyRostersForward: vi.fn(async () => ({})),
  isDynastyFamilyLeague: (l: { leagueType?: string; isDynasty?: boolean }) => l.isDynasty === true || l.leagueType === 'dynasty',
}))

import { DEFAULT_KEEPER_WINDOW_MS, applyKeeperDeadlineToOpenWindow, keeperWindowDeadline } from '@/lib/keeper/keeperDeadline'
import { triggerKeeperOffseason } from '@/lib/keeper/offseasonEngine'
import { buildKeeperLocks } from '@/lib/live-draft-engine/keeper/KeeperDraftOrder'

const NOW = new Date('2026-12-01T12:00:00Z')

beforeEach(() => { vi.clearAllMocks() })

describe('the keeper window deadline', () => {
  it("the commissioner's date when it is ahead; 7 days when it is unset or already behind", () => {
    const set = new Date('2027-08-20T23:59:00Z')
    expect(keeperWindowDeadline(set, NOW)).toEqual(set)
    expect(keeperWindowDeadline(null, NOW)).toEqual(new Date(NOW.getTime() + DEFAULT_KEEPER_WINDOW_MS))
    expect(keeperWindowDeadline(new Date('2026-08-20T00:00:00Z'), NOW)).toEqual(new Date(NOW.getTime() + DEFAULT_KEEPER_WINDOW_MS))
    expect(keeperWindowDeadline(new Date('nope'), NOW)).toEqual(new Date(NOW.getTime() + DEFAULT_KEEPER_WINDOW_MS))
  })

  it('the season end opens the window with the commissioner\'s deadline', async () => {
    const set = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    m.league = { leagueType: 'keeper', isDynasty: false, keeperSelectionDeadline: set }
    await triggerKeeperOffseason('L', 'S2026')
    expect(m.open).toHaveBeenCalledWith('L', 'S2027', set)
  })

  it('…and with 7 days when none is set', async () => {
    m.league = { leagueType: 'keeper', isDynasty: false, keeperSelectionDeadline: null }
    const before = Date.now()
    await triggerKeeperOffseason('L', 'S2026')
    const deadline = (m.open.mock.calls[0] as unknown as [string, string, Date])[2]
    expect(deadline.getTime() - before).toBeGreaterThanOrEqual(DEFAULT_KEEPER_WINDOW_MS - 1000)
    expect(deadline.getTime() - before).toBeLessThanOrEqual(DEFAULT_KEEPER_WINDOW_MS + 5000)
  })

  it.each(['open', 'locked'])('Pirate rollover preserves an existing %s Keeper window', async (status) => {
    m.selectionWindow.mockResolvedValueOnce({ status })
    await triggerKeeperOffseason('L', 'S2026', { preserveKeeperWindow: true })
    expect(m.open).not.toHaveBeenCalled()
    expect(m.leagueUpdateMany).toHaveBeenCalledTimes(status === 'open' ? 1 : 0)
  })

  it('changing the deadline in settings moves an OPEN window; clearing it or a past date moves nothing', async () => {
    const db = { keeperSelectionSession: { updateMany: vi.fn(async () => ({ count: 1 })) } }
    const later = new Date('2026-12-20T00:00:00Z')
    expect(await applyKeeperDeadlineToOpenWindow('L', later, db as never, NOW)).toBe(1)
    expect(db.keeperSelectionSession.updateMany).toHaveBeenCalledWith({ where: { leagueId: 'L', status: 'open' }, data: { deadline: later } })
    expect(await applyKeeperDeadlineToOpenWindow('L', null, db as never, NOW)).toBe(0)
    expect(await applyKeeperDeadlineToOpenWindow('L', new Date('2026-11-01T00:00:00Z'), db as never, NOW)).toBe(0)
    expect(db.keeperSelectionSession.updateMany).toHaveBeenCalledTimes(1)
  })

  it('the settings save calls it whenever the keeper deadline is submitted', () => {
    const src = readFileSync('lib/league/execute-league-settings-patch.ts', 'utf8')
    expect(src).toMatch(/^\s*if \(leagueKeys\.includes\('keeperSelectionDeadline'\)\) \{\s*await applyKeeperDeadlineToOpenWindow\(leagueId,/m)
  })
})

describe('a keeper\'s pick under a reversal round', () => {
  // 4 teams, snake, the reversal at round 4: round 4 runs the same way as round 3 (slot 1 picks first), where plain
  // snake would have it pick last. Slot 1's round-4 keeper is the 13th pick, not the 16th.
  const slotOrder = [1, 2, 3, 4].map((slot) => ({ slot, rosterId: `R${slot}`, displayName: `Team ${slot}` }))
  const keeper = [{ rosterId: 'R1', roundCost: 4, playerName: 'Kept Guy', position: 'WR', team: null, playerId: 'p1' }]

  it('reversal at round 4 puts him at pick 13 (plain snake: 16)', () => {
    const reversed = buildKeeperLocks(keeper as never, slotOrder, [], 4, 6, 'snake', false, 4)
    const plain = buildKeeperLocks(keeper as never, slotOrder, [], 4, 6, 'snake', false)
    expect(reversed[0]).toMatchObject({ round: 4, overall: 13, rosterId: 'R1' })
    expect(plain[0]).toMatchObject({ round: 4, overall: 16, rosterId: 'R1' })
  })

  it('every place that builds keeper picks passes the reversal round', () => {
    const sites: Array<[string, RegExp]> = [
      ['lib/live-draft-engine/keeper/KeeperAutomationService.ts', /session\.thirdRoundReversal,\s*session\.reversalRound \?\? null,\s*\)/],
      ['lib/live-draft-engine/PickSubmissionService.ts', /session\.thirdRoundReversal,\s*session\.reversalRound \?\? null,\s*\)/],
      ['lib/live-draft-engine/DraftSessionService.ts', /session\.thirdRoundReversal,\s*session\.reversalRound \?\? null,\s*\)/],
      ['lib/live-draft-engine/draftBoardProjection.ts', /args\.thirdRoundReversal,\s*args\.reversalRound \?\? null,\s*\)/],
      ['lib/core-app/draftPreparation.ts', /session\.thirdRoundReversal,\s*session\.reversalRound \?\? null,\s*\);/],
    ]
    for (const [file, re] of sites) {
      const src = readFileSync(file, 'utf8')
      const calls = src.split('buildKeeperLocks(').length - 1
      expect(calls, file).toBeGreaterThan(0)
      expect(src, file).toMatch(re)
    }
  })
})
