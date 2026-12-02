/**
 * Paid Guilly options follow the LEAGUE OWNER's AF Commissioner plan (owner, 2026-12-02: "D. yes"). They checked
 * whoever made the change, so a paying owner's co-commissioner was locked out of the owner's own league, and a
 * co-commissioner with a plan could set paid rules in a league whose owner had none. Survivor Guilly already
 * checked the owner; now both do.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const m = vi.hoisted(() => ({ league: vi.fn(), access: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findUnique: m.league } } }))
vi.mock('@/lib/subscription/FeatureGateService', () => ({ FeatureGateService: class { evaluateUserFeatureAccess = m.access } }))

import { leagueHasPaidGuillotineRules } from '@/lib/guillotine/guillotinePaidAccess'

const PLANS: Record<string, boolean> = { 'paying-owner': true, 'free-owner': false, 'paying-cocommish': true, 'free-cocommish': false }

beforeEach(() => {
  m.league.mockReset()
  m.access.mockReset()
  m.access.mockImplementation(async (userId: string) => ({ allowed: PLANS[userId] === true }))
})

describe('paid Guilly options: the league owner\'s plan', () => {
  it('🛑 a paying owner unlocks them for the whole commissioner team', async () => {
    m.league.mockResolvedValue({ userId: 'paying-owner' })
    expect(await leagueHasPaidGuillotineRules('L')).toBe(true)
    expect(m.access).toHaveBeenCalledWith('paying-owner', 'commissioner_automation')
  })

  it('🛑 an owner with no plan keeps them locked, whoever is editing', async () => {
    m.league.mockResolvedValue({ userId: 'free-owner' })
    expect(await leagueHasPaidGuillotineRules('L')).toBe(false)
    expect(m.access).toHaveBeenCalledWith('free-owner', 'commissioner_automation')
  })

  it('no league, or no owner: locked, never an exception', async () => {
    m.league.mockResolvedValue(null)
    expect(await leagueHasPaidGuillotineRules('L')).toBe(false)
    m.league.mockRejectedValue(new Error('db down'))
    expect(await leagueHasPaidGuillotineRules('L')).toBe(false)
  })
})
