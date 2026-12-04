/**
 * Guilly elimination periods of three and four weeks (owner, 2026-12-02: "C. yes"): creation stores them, the
 * rules page offers and explains them, and the league rules say how long a period is.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { createCanonicalLeagueInTransaction } from '@/lib/league-creation/canonical/createCanonicalLeagueInTransaction'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'
import { periodHelp } from '@/components/league-settings/home/GuillotineRulesPage'
import { guillotineRuleRows } from '@/components/guillotine/guillotineHomeModel'

type Obj = Record<string, any>
function buildTx() {
  let n = 0
  const ok = (id: string) => vi.fn().mockResolvedValue({ id })
  return {
    userProfile: { findUnique: vi.fn().mockResolvedValue({ displayName: 'C', xpLevel: 1, legacyCareerLevel: null }) },
    appUser: { findUnique: vi.fn().mockResolvedValue({ username: 'c', email: 'c@test.local' }) },
    league: { findFirst: vi.fn().mockResolvedValue(null), create: ok('league-1'), update: ok('league-1') },
    leagueSettings: { create: ok('ls') }, leagueWaiverSettings: { create: ok('lws') }, scoringSettingsSnapshot: { create: ok('ss') },
    guillotineLeagueConfig: { upsert: ok('g') }, idpLeagueConfig: { upsert: ok('i') }, dynastyLeagueConfig: { upsert: ok('d') },
    devyLeagueConfig: { upsert: ok('dv') }, c2CLeagueConfig: { upsert: ok('c') }, redraftLeagueExtendedSettings: { create: ok('e') },
    redraftLeagueDraftProfile: { create: ok('dp') }, redraftLeagueHomepageState: { create: ok('h') }, redraftLeagueSportIntegration: { create: ok('si') },
    redraftLeagueChatRoom: { create: ok('chat') },
    roster: { create: vi.fn().mockImplementation(async (args?: Obj) => ({ id: `roster-${++n}`, platformUserId: args?.data?.platformUserId ?? `p-${n}` })) },
    leagueTeam: { create: vi.fn().mockImplementation(async () => ({ id: `team-${++n}` })) },
    redraftLeagueMember: { create: ok('m') }, leagueEntrySlot: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    draftSession: { create: ok('ds') }, leagueInvite: { create: vi.fn().mockResolvedValue({ id: 'inv', token: 'T' }) }, findLeagueListing: { upsert: ok('fl') },
  }
}

describe('three- and four-week periods', () => {
  it.each([3, 4])('🛑 creation stores a %i-week period', async (weeks) => {
    const tx = buildTx()
    const body = { concept: 'guillotine', sport: 'MLB', teamCount: 6, draftType: 'snake', scoringPreset: 'mlb_points', leagueName: 'G', language: 'en', tradeReviewMode: 'commissioner', conceptSetup: { guillotinePeriodWeeks: weeks } } as any
    await createCanonicalLeagueInTransaction(tx as any, 'u1', body, runPresetEngine({ ...body, commissionerId: 'u1' }))
    expect(tx.league.create.mock.calls[0][0].data.settings.guillotine_period_weeks).toBe(weeks)
  })

  it('the rules page explains a three-week period by its chop weeks', () => {
    expect(periodHelp(3, 1)).toBe("Each period is three weeks: every week's score is added and the lowest total is chopped at the end of the last week (weeks 3, 6, 9…).")
    expect(periodHelp(4, 2)).toContain('(weeks 5, 9, 13…)')
  })

  it('the Chop page names the period length', () => {
    const rows = guillotineRuleRows({ eliminationStartWeek: 1, eliminationEndWeek: 26, teamsPerChop: 1, dangerMarginPoints: 10, periodWeeks: 4 })
    expect(rows.some((r) => r.label === 'Chopped each four-week period')).toBe(true)
  })
})
