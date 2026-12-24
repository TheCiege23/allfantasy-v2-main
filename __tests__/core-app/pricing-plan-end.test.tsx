/**
 * What /pricing says about the end of the viewer's plan. It said "Renews <date>" for every active plan:
 * one already cancelled, a reward and a free grant included. Runs the real page over made-up rows.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], failBilling: false }))
const access = vi.hoisted(() => ({ value: null as unknown }))

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/pricing',
  redirect: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1', email: 'm@example.com' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/dev-admin/access', () => ({ isSubscriptionEntitlementBypassUserId: () => false }))
vi.mock('@/lib/ai-access/AIAccessResolver', () => ({ aiAccessResolver: { resolveForUser: async () => access.value } }))
vi.mock('@/lib/tokens/readWeeklyTokenSpend', () => ({ readWeeklyTokenSpend: async () => null }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    userSubscription: {
      findMany: async () => {
        if (db.failBilling) throw new Error('read failed')
        return db.rows
      },
    },
  },
}))
vi.mock('@/lib/monetization/checkout-client', () => ({ resolveCheckoutUrl: vi.fn() }))
vi.mock('@/hooks/usePostPurchaseSync', () => ({
  usePostPurchaseSync: () => ({ state: { phase: 'idle', message: '' }, isSyncing: false, retrySync: vi.fn() }),
}))
vi.mock('@/lib/geo/useGeoRestriction', () => ({
  useGeoRestriction: () => ({ isPaidBlocked: false, loading: false, stateName: null, stateCode: null }),
}))
vi.mock('@/components/tokens/TokenBalanceWidget', () => ({ TokenBalanceWidget: () => null }))

import PricingPage from '@/app/pricing/page'

const NOW = new Date('2026-12-24T12:00:00.000Z')
const JAN = new Date('2027-01-15T12:00:00.000Z')
const row = (over: Record<string, unknown> = {}) => ({
  sku: 'af_pro_monthly',
  status: 'active',
  source: 'stripe',
  stripeCustomerId: 'cus_1',
  currentPeriodEnd: JAN,
  gracePeriodEnd: null,
  expiresAt: null,
  cancelAtPeriodEnd: null,
  plan: { code: 'af_pro' },
  ...over,
})

async function strip(rows: Record<string, unknown>[], snapshot: { plans?: string[]; currentPeriodEnd?: string | null } = {}) {
  db.rows = rows
  access.value = {
    hasPlan: true,
    tokenBalance: 40,
    subscription: { plans: snapshot.plans ?? ['pro'], currentPeriodEnd: snapshot.currentPeriodEnd ?? JAN.toISOString() },
  }
  render(await PricingPage({}))
  return screen.getByTestId('pricing-account').querySelector('.af-pr-account-detail')?.textContent ?? ''
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  db.failBilling = false
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the end of the plan on /pricing', () => {
  it('says "Renews" only when the store said so', async () => {
    expect(await strip([row({ cancelAtPeriodEnd: false })])).toBe('Renews Jan 15, 2027 · 40 tokens left')
  })

  it.each([
    ['set to stop at the end of the period', { cancelAtPeriodEnd: true }],
    ['cancelled and running out its paid time', { status: 'canceled' }],
    ['a reward, which never bills', { source: 'referral_reward', stripeCustomerId: null }],
  ])('says it ends when the plan is %s', async (_name, over) => {
    expect(await strip([row(over)])).toBe('Ends Jan 15, 2027, won’t renew · 40 tokens left')
  })

  it('claims neither when the store has not told us', async () => {
    expect(await strip([row()])).toBe('Current period ends Jan 15, 2027 · 40 tokens left')
  })

  it('claims neither for a granted plan or when the billing read failed', async () => {
    expect(await strip([])).toBe('Current period ends Jan 15, 2027 · 40 tokens left')
    cleanup()
    db.failBilling = true
    expect(await strip([row({ cancelAtPeriodEnd: true })])).toBe('Current period ends Jan 15, 2027 · 40 tokens left')
  })

  it('gives no date while a payment is failing', async () => {
    const grace = row({ status: 'past_due', gracePeriodEnd: new Date('2026-12-28T12:00:00.000Z'), cancelAtPeriodEnd: false })
    expect(await strip([grace])).toBe('40 tokens left')
  })

  it('speaks for the plan it names, not for another one the viewer holds', async () => {
    const commissioner = row({ sku: 'af_commissioner_yearly', plan: { code: 'af_commissioner' }, currentPeriodEnd: new Date('2027-09-01T12:00:00.000Z'), cancelAtPeriodEnd: false })
    const later = { plans: ['pro', 'commissioner'], currentPeriodEnd: '2027-09-01T12:00:00.000Z' }
    expect(await strip([commissioner, row({ cancelAtPeriodEnd: true })], later)).toBe('Ends Jan 15, 2027, won’t renew · 40 tokens left')
    cleanup()
    // Pro was granted: it has no row, and the only date we hold is Commissioner's.
    expect(await strip([commissioner], later)).toBe('40 tokens left')
  })

  it('follows the subscription that goes on when one plan is held twice', async () => {
    const yearly = row({ sku: 'af_pro_yearly', currentPeriodEnd: new Date('2027-12-01T12:00:00.000Z'), cancelAtPeriodEnd: true })
    expect(await strip([yearly, row({ cancelAtPeriodEnd: false })])).toBe('Renews Jan 15, 2027 · 40 tokens left')
  })
})
