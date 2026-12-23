// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

/*
 * Settings › Billing draws from two sources: the entitlement snapshot (what unlocks features) and
 * the per-subscription lines (what the account actually holds). These are the states where reading
 * only the snapshot told a subscriber something false.
 */

const params = vi.hoisted(() => ({ value: new URLSearchParams('tab=billing') }))
const ents = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))

vi.mock('next/navigation', () => ({ useSearchParams: () => params.value }))
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ents.value }))
vi.mock('@/components/tokens/TokenBalanceWidget', () => ({ TokenBalanceWidget: () => null }))
vi.mock('@/lib/monetization/apple-iap-client', () => ({ isAppleApp: () => false, manageAppleSubscriptions: vi.fn() }))
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => actual.defaultLanguageValue }
})

import { BillingSettingsSection } from '@/app/settings/components/sections/BillingSettingsSection'
import { billingScreenMessages, profileScreenMessages } from '@/app/settings/components/sections/settingsScreensMessages'
import { summarizePlans } from '@/app/settings/components/planSummary'
import { tokenBalanceMessages } from '@/components/tokens/tokenBalanceMessages'
import { missingMessages } from '@/lib/i18n/messages'

const line = (over: Record<string, unknown> = {}) => ({
  sku: 'af_pro_monthly',
  planFamily: 'af_pro',
  interval: 'month',
  store: 'stripe',
  state: 'active',
  periodEnd: '2027-01-15T00:00:00Z',
  graceEnd: null,
  renews: null,
  ...over,
})

const base = {
  loading: false,
  error: null,
  hasAnyPaid: false,
  hasSupreme: false,
  hasCommissioner: false,
  hasPro: false,
  hasWarRoom: false,
  isAdminBypassAccount: false,
  heldSkus: [],
  refresh: vi.fn(),
  canUse: () => false,
}
const PRO = { ...base, hasAnyPaid: true, hasPro: true }
const snapshot = (over: Record<string, unknown>) => ({ plans: [], status: 'none', currentPeriodEnd: null, gracePeriodEnd: null, ...over })

function show(value: Record<string, unknown>, query = 'tab=billing') {
  ents.value = value
  params.value = new URLSearchParams(query)
  return render(<BillingSettingsSection />)
}
const text = (id: string) => screen.getByTestId(id).textContent ?? ''

afterEach(() => cleanup())

describe('Settings › Billing', () => {
  it('names the plan whose payment failed and offers the way to fix it — never "AF Free"', () => {
    // Exactly what the server sends once the grace days run out: no plans, status past_due.
    show({
      ...base,
      snapshot: snapshot({ status: 'past_due', currentPeriodEnd: '2027-01-02T00:00:00Z' }),
      billing: { lines: [line({ state: 'past_due' })], hasStripeCustomer: true },
    })
    expect(text('settings-billing-plan-name')).toBe('AF Pro')
    expect(text('settings-billing-status')).toBe('Payment failed')
    expect(text('settings-billing-past-due')).toMatch(/AF Pro is paused/)
    const manage = screen.getByTestId('settings-billing-manage')
    expect(manage.textContent).toMatch(/Update payment method/)
    expect(manage.getAttribute('href')).toBe('/api/subscription/billing-portal')
    expect(screen.getByTestId('settings-billing-section').textContent).not.toMatch(/AF Free/)
  })

  it('says when a plan renews, once the store has said that it does', () => {
    show({
      ...PRO,
      snapshot: snapshot({ plans: ['pro'], status: 'active', currentPeriodEnd: '2027-01-15T00:00:00Z' }),
      billing: { lines: [line({ renews: true })], hasStripeCustomer: true },
    })
    expect(text('settings-billing-lines')).toMatch(/Renews Jan 15, 2027/)
    expect(text('settings-billing-lines')).not.toMatch(/Current period ends/)
  })

  it('says when the paid period ends, and never claims a renewal it cannot know', () => {
    show({
      ...PRO,
      snapshot: snapshot({ plans: ['pro'], status: 'active', currentPeriodEnd: '2027-01-15T00:00:00Z' }),
      billing: { lines: [line()], hasStripeCustomer: true },
    })
    expect(text('settings-billing-lines')).toMatch(/Current period ends Jan 15, 2027/)
    expect(screen.getByTestId('settings-billing-section').textContent).not.toMatch(/renews/i)
    expect(text('settings-billing-status')).toBe('Active')
  })

  it('says a cancelled plan will not renew', () => {
    show({
      ...base,
      hasAnyPaid: true,
      hasCommissioner: true,
      snapshot: snapshot({ plans: ['commissioner'], status: 'active', currentPeriodEnd: '2027-02-01T00:00:00Z' }),
      billing: {
        lines: [line({ sku: 'af_commissioner_yearly', planFamily: 'af_commissioner', interval: 'year', store: 'google_play', periodEnd: '2027-02-01T00:00:00Z', renews: false })],
        hasStripeCustomer: false,
      },
    })
    expect(text('settings-billing-lines')).toMatch(/AF Commissioner · Yearly/)
    expect(text('settings-billing-lines')).toMatch(/Ends Feb 1, 2027 · won’t renew/)
    expect(text('settings-billing-manage-hint')).toMatch(/Google Play/)
  })

  it('offers no "Manage billing" for a plan with no card behind it, and says why', () => {
    // A grant: a live plan, no subscription row, no Stripe customer. Manage used to loop to /pricing and back.
    show({
      ...PRO,
      snapshot: snapshot({ plans: ['pro'], status: 'active', currentPeriodEnd: '2027-03-01T00:00:00Z' }),
      billing: { lines: [], hasStripeCustomer: false },
    })
    expect(screen.queryByTestId('settings-billing-manage')).toBeNull()
    expect(text('settings-billing-lines')).toMatch(/Included with your account/)
    expect(text('settings-billing-lines')).toMatch(/Access through Mar 1, 2027/)
    expect(text('settings-billing-manage-hint')).toMatch(/no card on file/)
  })

  it('explains a portal redirect that found no billing account', () => {
    show({ ...base, snapshot: snapshot({}), billing: { lines: [], hasStripeCustomer: false } }, 'tab=billing&billing=no_billing_account')
    expect(text('settings-billing-no-account')).toMatch(/nothing to manage yet/)
  })

  it('shows grace as a payment issue with the date access runs to', () => {
    show({
      ...PRO,
      snapshot: snapshot({ plans: ['pro'], status: 'grace', currentPeriodEnd: '2026-12-18T00:00:00Z', gracePeriodEnd: '2026-12-28T00:00:00Z' }),
      billing: { lines: [line({ state: 'grace', periodEnd: '2026-12-18T00:00:00Z', graceEnd: '2026-12-28T00:00:00Z' })], hasStripeCustomer: true },
    })
    expect(text('settings-billing-status')).toBe('Payment issue')
    expect(text('settings-billing-grace')).toMatch(/keep access until Dec 28, 2026/)
    // One date for the access that is left — not the period end beside it.
    expect(screen.getByTestId('settings-billing-section').textContent).not.toMatch(/Dec 18/)
    expect(screen.getByTestId('settings-billing-manage').textContent).toMatch(/Update payment method/)
  })

  it('says a plan ended, in the past tense, for a lapsed subscriber', () => {
    show({ ...base, snapshot: snapshot({ status: 'expired', currentPeriodEnd: '2026-09-04T00:00:00Z' }), billing: { lines: [], hasStripeCustomer: true } })
    expect(text('settings-billing-plan-name')).toBe('AF Free')
    expect(text('settings-billing-status')).toBe('Ended')
    expect(text('settings-billing-plan')).toMatch(/Your last plan ended Sep 4, 2026/)
    expect(text('settings-billing-plan')).not.toMatch(/Access until|Access through/)
  })

  it('names AF Enterprise instead of leaving the plan blank', () => {
    show({ ...base, hasAnyPaid: true, snapshot: snapshot({ plans: ['enterprise'], status: 'active' }), billing: { lines: [], hasStripeCustomer: false } })
    expect(text('settings-billing-plan-name')).toBe('AF Enterprise')
  })

  it('lists what the plan includes, and makes no claim about monthly credits', () => {
    show({ ...PRO, snapshot: snapshot({ plans: ['pro'], status: 'active' }), billing: { lines: [line()], hasStripeCustomer: true } })
    expect(text('settings-billing-includes')).toMatch(/Chimmy answers a day/)
    expect(screen.getByTestId('settings-billing-section').textContent).not.toMatch(/monthly Chimmy credits/i)
  })

  it('does not call a failed lookup a free plan, and offers a retry', () => {
    const refresh = vi.fn()
    show({ ...base, error: 'Failed to load entitlements', snapshot: null, billing: null, refresh })
    expect(text('settings-billing-unverified')).toBe('Unable to verify')
    expect(screen.queryByTestId('settings-billing-plan-name')).toBeNull()
    // The raw error string is not what a person reads.
    expect(text('settings-billing-error')).not.toMatch(/Failed to load entitlements/)
    fireEvent.click(screen.getByTestId('settings-billing-retry'))
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('keeps the tab on screen while a refresh is in flight', () => {
    const settled = { ...PRO, snapshot: snapshot({ plans: ['pro'], status: 'active' }), billing: { lines: [line()], hasStripeCustomer: true } }
    const view = show(settled)
    expect(text('settings-billing-plan-name')).toBe('AF Pro')
    // What the hook reports during every focus refetch: loading, error cleared.
    ents.value = { ...settled, loading: true }
    view.rerender(<BillingSettingsSection />)
    expect(screen.queryByTestId('settings-billing-loading')).toBeNull()
    expect(text('settings-billing-plan-name')).toBe('AF Pro')
  })

  it('still shows the skeleton on the first load', () => {
    show({ ...base, loading: true, snapshot: null })
    expect(screen.getByTestId('settings-billing-loading')).toBeTruthy()
  })
})

describe('summarizePlans', () => {
  it('lets Supreme stand for the plans it carries', () => {
    expect(summarizePlans({ hasAnyPaid: true, hasSupreme: true, hasCommissioner: true, hasPro: true, hasWarRoom: true }).liveNames).toEqual(['AF Supreme'])
  })
  it('labels a paused plan rather than "Free"', () => {
    const plans = summarizePlans({ hasAnyPaid: false, billing: { lines: [line({ state: 'past_due' })] as never, hasStripeCustomer: true } })
    expect(plans.topName).toBe('AF Pro')
    expect(plans.liveNames).toEqual([])
  })
  it('is null on the free plan', () => {
    expect(summarizePlans({ hasAnyPaid: false, billing: { lines: [], hasStripeCustomer: false } }).topName).toBeNull()
  })
})

describe('Settings screen copy', () => {
  it('has every string in Spanish too', () => {
    expect(missingMessages(billingScreenMessages, 'es')).toEqual([])
    expect(missingMessages(profileScreenMessages, 'es')).toEqual([])
    expect(missingMessages(tokenBalanceMessages, 'es')).toEqual([])
  })
})
