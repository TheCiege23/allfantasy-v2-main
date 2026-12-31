// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PartnerProgramTermsBody from '@/components/legal/documents/PartnerProgramTermsBody'
import { EarningsCalculator } from '@/components/partner-codes/EarningsCalculator'
import { PartnerCodeDashboard } from '@/components/partner-codes/PartnerCodeDashboard'
import type { PartnerDashboard } from '@/lib/partner-codes/dashboard'
import { DEFAULT_PARTNER_SETTINGS as S } from '@/lib/partner-codes/settings'

/**
 * The Partner Terms are a promise in plain text, so nothing else notices when a program number moves
 * and the page does not. These read the page the way a commissioner does.
 */

vi.mock('@/components/core-app/screens/LandingStoreBadges', () => ({ LandingStoreBadges: () => null }))

afterEach(cleanup)

const settings: PartnerDashboard['settings'] = {
  discountPercent: S.discountPercent,
  discountMonths: S.discountMonths,
  commissionPercent: S.commissionPercent,
  cashThresholdPaidSubs: S.cashThresholdPaidSubs,
  freeSupremePaidSubs: S.freeSupremePaidSubs,
  freeCommissionerActiveUsers: S.freeCommissionerActiveUsers,
  freeSupremeActiveUsers: S.freeSupremeActiveUsers,
  rewardHoldDays: S.rewardHoldDays,
  minPayoutCents: S.minPayoutCents,
}

const code = (over: Partial<NonNullable<PartnerDashboard['code']>> = {}): PartnerDashboard => ({
  settings,
  code: {
    code: 'TheCiege', status: 'active', isDemo: false, shareLook: 'midnight', shareLogo: 'initials', logoStatus: 'none',
    logoUrl: null, logoReviewNote: null, joinPath: '/with/TheCiege', paidSubs: 0, activeUsers: 0, pendingPaid: 0,
    freePlan: 'none', cashOn: false, cashUnlockedAt: null, metersUpdatedAt: null, signups: 0, mix: [],
    earnings: { thisMonthCents: 0, lifetimeCents: 0, paidOutCents: 0, pendingCents: 0 }, payouts: [],
    taxFormStatus: 'missing', payoutSetup: 'none', ...over,
  },
})

describe('the Partner Terms say what the program does', () => {
  const text = () => render(<PartnerProgramTermsBody />).container.textContent!.replace(/\s+/g, ' ')

  it('cash starts with the first person who pays, from their first payment', () => {
    expect(S.cashThresholdPaidSubs).toBe(1)
    const t = text()
    expect(t).toContain('With the first person who joins with your code and pays for a subscription, starting with their first payment.')
    expect(t).not.toMatch(/Once you have \d+ paid subscribers, you earn commission/)
  })

  it('states the minimum payout, both places it appears, and no other amount', () => {
    const dollars = Array.from(text().matchAll(/under \$(\d+)/g), (m) => Number(m[1]) * 100)
    expect(dollars).toEqual([S.minPayoutCents, S.minPayoutCents])
  })

  it('states the rate, the clearing time and both free-plan bars', () => {
    const t = text()
    expect(t).toContain(`${S.commissionPercent}% of what each of your subscribers pays us`)
    expect(t).toContain(`once it is ${S.paymentClearDays} days old`)
    expect(t).toContain(`${S.freeCommissionerActiveUsers} active users: AF Commissioner, free.`)
    expect(t).toContain(`${S.freeSupremeActiveUsers} active users, or ${S.freeSupremePaidSubs} paid subscribers: AF Supreme, free.`)
  })
})

describe('a new database starts with the same numbers as the code', () => {
  it('schema defaults match', () => {
    const schema = readFileSync(join(process.cwd(), 'prisma/schema.prisma'), 'utf8')
    const model = schema.slice(schema.indexOf('model PartnerProgramSettings {'))
    const def = (field: string) => Number(model.match(new RegExp(`${field}\\s+Int\\s+@default\\((\\d+)\\)`))![1])
    expect(def('cashThresholdPaidSubs')).toBe(S.cashThresholdPaidSubs)
    expect(def('minPayoutCents')).toBe(S.minPayoutCents)
  })
})

describe("the commissioner's page", () => {
  it('a new code: cash starts with the first paid subscriber, and that reward is listed first', () => {
    render(<PartnerCodeDashboard initial={code()} demo={false} />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Earn 10% cash from your first paid subscriber')
    const rewards = screen.getByRole('heading', { name: 'Rewards you unlock' }).closest('section')!
    expect(rewards.querySelectorAll('li')[0].textContent).toContain('10% cash every month')
    expect(document.body.textContent).toContain('Balances under $10.00 roll over.')
  })

  it('the day the first person pays: cash is on, and it never says "0 paid subscribers"', () => {
    render(<PartnerCodeDashboard initial={code({ cashOn: true, pendingPaid: 1, earnings: { thisMonthCents: 131, lifetimeCents: 131, paidOutCents: 0, pendingCents: 131 } })} demo={false} />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("You've earned $1.31 this month")
    expect(document.body.textContent).toContain('10% of what your 1 paid subscriber pays, after fees.')
    expect(document.body.textContent).not.toMatch(/\b0 paid subscribers/)
    expect(document.body.textContent).toContain('They count here once it is 30 days old (1 waiting).')
  })

  it('making a code says the same thing', () => {
    render(<PartnerCodeDashboard initial={{ settings, code: null }} demo={false} />)
    expect(document.body.textContent).toContain('You earn 10% cash from your first paid subscriber')
  })
})

describe('the public calculator', () => {
  it('has no "more to go" once one person pays', () => {
    render(<EarningsCalculator settings={S} prices={{}} />)
    expect(document.body.textContent).not.toMatch(/more paid subscribers? to start cash/)
  })
})
