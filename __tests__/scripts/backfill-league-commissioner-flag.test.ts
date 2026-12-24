// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/sleeper-client', () => ({ getLeagueUsers: vi.fn() }))

import { planCommissionerFlagBackfill, type FlagRow } from '@/scripts/backfill-league-commissioner-flag'

const row = (id: string, over: Partial<FlagRow> = {}): FlagRow => ({
  id, userId: 'u1', platformLeagueId: id, isCommissioner: false, ownerTeams: [], ...over,
})
const team = (isCommissioner: boolean, role = 'member') => ({ isCommissioner, role })

describe('planCommissionerFlagBackfill', () => {
  it('marks only a league whose owner holds a commissioner’s team', () => {
    const plan = planCommissionerFlagBackfill([
      row('commissioner', { ownerTeams: [team(true, 'commissioner')] }),
      row('member', { ownerTeams: [team(false)] }),
      row('one-of-two', { ownerTeams: [team(false), team(true)] }),
    ])
    expect(plan.fromTeam.map((r) => r.id)).toEqual(['commissioner', 'one-of-two'])
    expect(plan.notCommissioner).toBe(1)
  })

  it('does not guess when the owner holds no team, or only a viewer’s seat: Sleeper has to say', () => {
    const plan = planCommissionerFlagBackfill([row('no-team'), row('viewer', { ownerTeams: [team(true, 'viewer')] })])
    expect(plan.fromTeam).toEqual([])
    expect(plan.askSleeper.map((r) => r.id)).toEqual(['no-team', 'viewer'])
  })

  it('skips a league already marked, so a second run finds nothing to do', () => {
    const plan = planCommissionerFlagBackfill([row('done', { isCommissioner: true, ownerTeams: [team(true)] })])
    expect(plan).toEqual({ fromTeam: [], askSleeper: [], notCommissioner: 0, alreadySet: 1 })
  })
})
