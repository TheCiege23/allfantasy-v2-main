import { describe, expect, it, vi } from 'vitest'
import { tradeDeadlineAdviceLine, tradeDeadlineAdviceText } from '@/lib/trade-deadline/tradeDeadlineAdviceLine'
import { renderDecisionScenario } from '@/lib/chimmy/decisionAnswerService'

vi.mock('server-only', () => ({}))

/** Owner, 2026-11-30: Chimmy's trade advice in an AllFantasy league never mentioned the trade deadline. */
describe('the trade deadline in trade advice', () => {
  it('says how many weeks are left, the deadline week, or that trades are closed', () => {
    expect(tradeDeadlineAdviceText({ state: 'weeks', deadlineWeek: 11, currentWeek: 8, weeksLeft: 3 })).toBe('Trade deadline after Week 11, 3 weeks left.')
    expect(tradeDeadlineAdviceText({ state: 'weeks', deadlineWeek: 11, currentWeek: 11, weeksLeft: 0 })).toBe('Trade deadline: this is the last week (Week 11).')
    expect(tradeDeadlineAdviceText({ state: 'closed', by: 'week', deadlineWeek: 11, closesAtIso: null })).toMatch(/deadline has passed/)
    expect(tradeDeadlineAdviceText({ state: 'scheduled', deadlineWeek: 12, closesAtIso: null })).toBe('Trade deadline: Week 12.')
  })

  it('says nothing when there is no deadline or it cannot be read', async () => {
    expect(tradeDeadlineAdviceText({ state: 'none' })).toBeNull()
    expect(await tradeDeadlineAdviceLine('L1', async () => { throw new Error('db down') })).toBeNull()
    expect(await tradeDeadlineAdviceLine('L1', async () => ({ state: 'weeks', deadlineWeek: 10, currentWeek: 9, weeksLeft: 1 }))).toBe('Trade deadline after Week 10, 1 week left.')
  })

  it('the trade verdict prints it', () => {
    const scenario = {
      kind: 'trade', status: 'ready', give: [{ name: 'A', playerId: 'p1' }], get: [{ name: 'B', playerId: 'p2' }], partnerTeamName: 'Team 2',
      value: { grade: 'B', given: 10, received: 11, coveragePct: 100 }, lineup: null, lineupUnavailable: 'x',
      recommendation: { action: 'accept', explanation: 'ok' }, playoffOdds: { available: false, reason: 'n/a' },
      tradeDeadline: 'Trade deadline after Week 11, 3 weeks left.',
    }
    expect(renderDecisionScenario(scenario as never)).toContain('Trade deadline after Week 11, 3 weeks left.')
  })
})
