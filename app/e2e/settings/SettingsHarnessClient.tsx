'use client'

import { useCallback, useEffect, useState } from 'react'
import { SettingsChrome, isSettingsTabId, type SettingsTabId } from '@/app/settings/components/SettingsChrome'
import {
  ProfileSettingsSection,
  PreferencesSettingsSection,
  SecuritySettingsSection,
  NotificationsSettingsSection,
  ConnectedAccountsSettingsSection,
  AccountSettingsSection,
  BillingSettingsSection,
  LegalSettingsSection,
} from '@/app/settings/components/sections'
import type { SettingsProfile } from '@/app/settings/components/sections'
import type { ProfileUpdatePayload } from '@/lib/user-settings/types'

type State = 'one' | 'many' | 'clear'

/*
 * The hub reads the plan from /api/subscription/entitlements through useEntitlements. This answers
 * that call from the scenario, answers the handful of reads the tab screens make on mount from the
 * fixtures below, and refuses every other /api/ call — so nothing reaches a database and no write
 * leaves the page.
 */
type HarnessWrite = (pathname: string, method: string, body: BodyInit | null | undefined) => Response | undefined
type HarnessWindow = Window & { __afSettingsHarness?: State; __afSettingsHarnessWrite?: HarnessWrite }

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

/** One subscription row as the entitlements API describes it (lib/subscription/billingSummary.ts). */
const line = (over: Record<string, unknown>) => ({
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

const ENTITLEMENTS: Record<State, unknown> = {
  one: {
    entitlement: { plans: ['supreme'], status: 'active', currentPeriodEnd: '2027-01-15T00:00:00Z', gracePeriodEnd: null },
    isAdminBypassAccount: false,
    heldSkus: ['af_supreme_yearly'],
    billing: { lines: [line({ sku: 'af_supreme_yearly', planFamily: 'af_supreme', interval: 'year' })], hasStripeCustomer: true },
  },
  /*
   * A payment that failed and ran out of grace days, exactly as the resolver reports it: the plan
   * grants nothing, so `plans` is EMPTY — only the billing line still names it. (This fixture used to
   * say plans: ['pro'], a shape the server never sends, which hid the "AF Free" a real subscriber saw.)
   */
  many: {
    entitlement: { plans: [], status: 'past_due', currentPeriodEnd: '2027-01-02T00:00:00Z', gracePeriodEnd: '2026-12-20T00:00:00Z' },
    isAdminBypassAccount: false,
    heldSkus: [],
    billing: {
      lines: [line({ state: 'past_due', periodEnd: '2027-01-02T00:00:00Z', graceEnd: '2026-12-20T00:00:00Z' })],
      hasStripeCustomer: true,
    },
  },
  clear: {
    entitlement: { plans: [], status: 'none', currentPeriodEnd: null, gracePeriodEnd: null },
    isAdminBypassAccount: false,
    heldSkus: [],
    billing: { lines: [], hasStripeCustomer: false },
  },
}

/**
 * Billing states the three profiles do not cover: `/e2e/settings?tab=billing&plan=<name>`.
 * `error` answers the entitlements call with a 500.
 */
const PLAN_SCENARIOS: Record<string, unknown> = {
  // Payment failed, grace days still running: access continues.
  grace: {
    entitlement: { plans: ['pro'], status: 'grace', currentPeriodEnd: '2026-12-18T00:00:00Z', gracePeriodEnd: '2026-12-28T00:00:00Z' },
    heldSkus: ['af_pro_monthly'],
    billing: { lines: [line({ state: 'grace', periodEnd: '2026-12-18T00:00:00Z', graceEnd: '2026-12-28T00:00:00Z' })], hasStripeCustomer: true },
  },
  // Cancelled in Google Play, paid period still running.
  ending: {
    entitlement: { plans: ['commissioner'], status: 'active', currentPeriodEnd: '2027-02-01T00:00:00Z', gracePeriodEnd: null },
    heldSkus: ['af_commissioner_yearly'],
    billing: {
      lines: [line({ sku: 'af_commissioner_yearly', planFamily: 'af_commissioner', interval: 'year', store: 'google_play', periodEnd: '2027-02-01T00:00:00Z', renews: false })],
      hasStripeCustomer: false,
    },
  },
  // An admin grant: a plan with no subscription row and no card.
  granted: {
    entitlement: { plans: ['pro'], status: 'active', currentPeriodEnd: '2027-03-01T00:00:00Z', gracePeriodEnd: null },
    heldSkus: [],
    billing: { lines: [], hasStripeCustomer: false },
  },
  // A referral reward week beside nothing else.
  reward: {
    entitlement: { plans: ['pro'], status: 'active', currentPeriodEnd: '2026-12-30T00:00:00Z', gracePeriodEnd: null },
    heldSkus: ['af_pro_monthly'],
    billing: { lines: [line({ store: 'reward', periodEnd: '2026-12-30T00:00:00Z', renews: false })], hasStripeCustomer: false },
  },
  // Two plans at once, one on a card and one through the App Store.
  combo: {
    entitlement: { plans: ['pro', 'commissioner'], status: 'active', currentPeriodEnd: '2027-06-01T00:00:00Z', gracePeriodEnd: null },
    heldSkus: ['af_pro_monthly', 'af_commissioner_yearly'],
    billing: {
      lines: [
        line({}),
        line({ sku: 'af_commissioner_yearly', planFamily: 'af_commissioner', interval: 'year', store: 'apple', periodEnd: '2027-06-01T00:00:00Z' }),
      ],
      hasStripeCustomer: true,
    },
  },
  // A plan that ended a while ago.
  expired: {
    entitlement: { plans: [], status: 'expired', currentPeriodEnd: '2026-09-04T00:00:00Z', gracePeriodEnd: null },
    heldSkus: [],
    billing: { lines: [], hasStripeCustomer: true },
  },
  // The dev-admin bypass.
  admin: {
    entitlement: { plans: ['supreme'], status: 'active', currentPeriodEnd: null, gracePeriodEnd: null },
    isAdminBypassAccount: true,
    heldSkus: [],
    billing: { lines: [], hasStripeCustomer: false },
  },
  // An answer from before `billing` existed: the tab must fall back, not break.
  legacy: {
    entitlement: { plans: ['pro'], status: 'active', currentPeriodEnd: '2027-01-15T00:00:00Z', gracePeriodEnd: null },
    isAdminBypassAccount: false,
  },
}

/** Sign-in providers per scenario: `one` has Google linked beside a password, `clear` has none linked. */
const PROVIDERS: Record<State, unknown> = {
  one: {
    providers: [
      { id: 'google', name: 'Google', configured: true, linked: true, disconnectable: true },
      { id: 'apple', name: 'Apple', configured: true, linked: false },
      { id: 'facebook', name: 'Facebook', configured: false, linked: false },
    ],
  },
  many: {
    providers: [
      { id: 'google', name: 'Google', configured: true, linked: false },
      { id: 'apple', name: 'Apple', configured: true, linked: false },
    ],
  },
  clear: {
    providers: [
      { id: 'google', name: 'Google', configured: true, linked: false },
      { id: 'apple', name: 'Apple', configured: true, linked: false },
    ],
  },
}

/** Saved fantasy-platform credentials, as GET /api/league/auth lists them (never the credential itself). */
const LEAGUE_AUTH: Record<State, unknown> = {
  one: { auths: [{ platform: 'espn', hasEspnCookies: true, updatedAt: '2026-11-02T00:00:00Z' }] },
  // A Yahoo connect that started and never finished: the row with no token is "action needed".
  many: { auths: [{ platform: 'yahoo', hasOauthToken: false, updatedAt: '2026-10-20T00:00:00Z' }] },
  clear: { auths: [] },
}

const PASSKEYS = [
  { id: 'pk-phone', label: 'iPhone', createdAt: '2026-09-14T00:00:00Z', lastUsedAt: '2026-12-20T00:00:00Z' },
  { id: 'pk-laptop', label: 'MacBook', createdAt: '2026-10-02T00:00:00Z', lastUsedAt: null },
]

/** GET reads a tab makes on mount. Anything not listed (and every write) gets the 503 below. */
function readFixture(pathname: string, state: State): unknown | undefined {
  if (pathname === '/api/subscription/entitlements') {
    const plan = new URLSearchParams(window.location.search).get('plan')
    if (plan === 'error') return undefined // falls through to the 503 below
    return (plan && PLAN_SCENARIOS[plan]) || ENTITLEMENTS[state]
  }
  if (pathname === '/api/user/connected-accounts') {
    // `?conn=error`: the provider list cannot be read (the panel must say so, not draw an empty list).
    if (new URLSearchParams(window.location.search).get('conn') === 'error') return undefined
    return PROVIDERS[state]
  }
  if (pathname === '/api/league/auth') return LEAGUE_AUTH[state]
  if (pathname === '/api/user/passkeys') {
    // `?passkeys=error`: the list cannot be read (the card must say so, not claim there are none).
    if (new URLSearchParams(window.location.search).get('passkeys') === 'error') return undefined
    return { passkeys: state === 'one' ? PASSKEYS : [] }
  }
  if (pathname === '/api/tokens/balance') return { balance: state === 'clear' ? 5 : 240, isAdminBypassAccount: false }
  return undefined
}

function installFetch(state: State) {
  if (typeof window === 'undefined') return
  const w = window as HarnessWindow
  if (w.__afSettingsHarness) {
    w.__afSettingsHarness = state
    return
  }
  w.__afSettingsHarness = state
  const real = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(raw, window.location.origin)
    if (url.origin === window.location.origin && url.pathname.startsWith('/api/')) {
      const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase()
      const written = w.__afSettingsHarnessWrite?.(url.pathname, method, init?.body)
      if (written) return Promise.resolve(written)
      const fixture = method === 'GET' ? readFixture(url.pathname, w.__afSettingsHarness ?? 'one') : undefined
      if (fixture !== undefined) return Promise.resolve(json(fixture))
      return Promise.resolve(new Response('{"error":"harness: no API"}', { status: 503, headers: { 'Content-Type': 'application/json' } }))
    }
    return real(input, init)
  }
}

const BASE = {
  userId: 'e2e-user',
  username: 'TheCiege26',
  email: 'owner@example.test',
  displayName: 'TheCiege26',
  profileImageUrl: null as string | null,
  avatarPreset: 'crown' as string | null,
  preferredLanguage: 'en',
  timezone: 'America/New_York',
  themePreference: 'dark',
  phone: '+15555550100',
  phoneVerifiedAt: '2026-08-01T00:00:00Z',
  emailVerifiedAt: '2026-08-01T00:00:00Z',
  hasPassword: true,
  profileComplete: false,
  bio: null as string | null,
  preferredSports: ['NFL', 'NBA', 'NHL', 'MLB'],
  notificationPreferences: { globalEnabled: true } as Record<string, unknown> | null,
  sleeperUserId: 's1' as string | null,
  sleeperUsername: 'theciege' as string | null,
  discordUserId: '80351110224678912' as string | null,
  discordUsername: 'theciege' as string | null,
  spotifyConnectedAt: '2026-09-01T00:00:00Z' as string | null,
  spotifyDisplayName: 'TheCiege' as string | null,
  xpLevel: 14,
  rankTier: 'All-Pro',
}

const PROFILES: Record<State, typeof BASE> = {
  one: BASE,
  many: {
    ...BASE,
    emailVerifiedAt: null as unknown as string,
    notificationPreferences: { globalEnabled: false },
    bio: null,
    spotifyConnectedAt: null,
    spotifyDisplayName: null,
  },
  clear: {
    ...BASE,
    bio: 'Dynasty lifer. Trades on Tuesdays.',
    phone: null as unknown as string,
    phoneVerifiedAt: null as unknown as string,
    hasPassword: false,
    preferredSports: [],
    discordUserId: null,
    discordUsername: null,
    spotifyConnectedAt: null,
    spotifyDisplayName: null,
    sleeperUserId: null,
    sleeperUsername: null,
  },
}

/**
 * `tab` opens that tab directly (`/e2e/settings?tab=billing`), so a screenshot or a test can land on
 * one screen. The tab screens are the real sections; a save updates the fixture in memory and nothing
 * else, and the tabs that are mostly their own data loads keep a one-line placeholder.
 */
export default function SettingsHarnessClient({ state, tab: initialTab }: { state: State; tab?: string }) {
  installFetch(state)
  const [tab, setTab] = useState<SettingsTabId | null>(isSettingsTabId(initialTab) ? initialTab : null)
  const [fixture, setFixture] = useState(PROFILES[state])
  const [saving, setSaving] = useState(false)
  const profile = fixture as unknown as SettingsProfile

  const onSave = useCallback(async (payload: ProfileUpdatePayload) => {
    setSaving(true)
    await new Promise((resolve) => setTimeout(resolve, 350))
    setFixture((prev) => {
      const { avatarUrl, ...rest } = payload
      const next = { ...prev, ...(rest as Partial<typeof BASE>) }
      if (avatarUrl === null) next.profileImageUrl = null
      return next
    })
    setSaving(false)
    return true
  }, [])
  const noop = useCallback(() => {}, [])

  /*
   * The two profile-picture writes, answered from memory so the whole flow can be driven: an upload
   * becomes the fixture's picture (a file whose name starts with `fail` is refused, to show the
   * error path), and "Remove photo" clears it. Still nothing leaves the page.
   */
  useEffect(() => {
    const w = window as HarnessWindow
    w.__afSettingsHarnessWrite = (pathname, method, body) => {
      if (pathname === '/api/user/profile/avatar' && method === 'POST') {
        const file = body instanceof FormData ? body.get('file') : null
        if (!(file instanceof File) || file.name.startsWith('fail')) return undefined
        const url = URL.createObjectURL(file)
        setFixture((prev) => ({ ...prev, profileImageUrl: url, avatarPreset: null }))
        return json({ url })
      }
      if (pathname === '/api/user/profile' && method === 'PATCH' && typeof body === 'string' && body.includes('"avatarUrl":null')) {
        setFixture((prev) => ({ ...prev, profileImageUrl: null }))
        return json({ ok: true })
      }
      /*
       * Security. `WrongPass1` is the wrong current password and `000000` the wrong text code; after
       * a password change the server reports it could not end the other sessions when the page was
       * opened with `?sessions=stuck`.
       */
      const sent = (typeof body === 'string' ? JSON.parse(body) : {}) as Record<string, string>
      const refuse = (error: string, status = 400) =>
        new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json' } })
      if (pathname === '/api/user/password/change') {
        if (sent.currentPassword === 'WrongPass1') return refuse('WRONG_PASSWORD')
        const stuck = new URLSearchParams(window.location.search).get('sessions') === 'stuck'
        return json({ ok: true, otherSessionsSignedOut: !stuck })
      }
      if (pathname === '/api/user/contact/email') {
        if (sent.currentPassword === 'WrongPass1') return refuse('WRONG_PASSWORD')
        setFixture((prev) => ({ ...prev, email: sent.email ?? prev.email, emailVerifiedAt: null as unknown as string }))
        return json({ ok: true, verificationEmailSent: true })
      }
      if (pathname === '/api/auth/verify-email/send') return json({ ok: true })
      if (pathname === '/api/verify/phone/start') return json({ ok: true })
      if (pathname === '/api/verify/phone/check') {
        if (sent.code === '000000') return refuse('INVALID_CODE')
        setFixture((prev) => ({ ...prev, phone: sent.phone ?? prev.phone, phoneVerifiedAt: '2026-12-23T00:00:00Z' }))
        return json({ ok: true })
      }
      if (pathname.startsWith('/api/user/passkeys/') && method === 'DELETE') {
        const at = PASSKEYS.findIndex((p) => p.id === pathname.split('/').pop())
        if (at >= 0) PASSKEYS.splice(at, 1)
        return json({ ok: true })
      }
      // Connected Accounts: disconnects succeed and the fixture forgets the link.
      if (pathname === '/api/auth/discord/disconnect' && method === 'POST') {
        setFixture((prev) => ({ ...prev, discordUserId: null, discordUsername: null }))
        return json({ ok: true })
      }
      if (pathname === '/api/auth/spotify/disconnect' && method === 'POST') {
        setFixture((prev) => ({ ...prev, spotifyConnectedAt: null, spotifyDisplayName: null }))
        return json({ ok: true })
      }
      if (pathname.startsWith('/api/user/connected-accounts/') && method === 'DELETE') {
        const id = pathname.split('/').pop()
        const before = (PROVIDERS[w.__afSettingsHarness ?? 'one'] as { providers: Array<Record<string, unknown>> }).providers
        return json({ ok: true, providers: before.map((p) => (p.id === id ? { ...p, linked: false } : p)) })
      }
      return undefined
    }
    return () => {
      delete w.__afSettingsHarnessWrite
    }
  }, [])

  return (
    <SettingsChrome activeTab={tab} onTabChange={setTab} onShowHub={() => setTab(null)} profile={profile}>
      {tab === 'profile' ? (
        <ProfileSettingsSection profile={profile} saving={saving} onSave={onSave} onRefetch={noop} />
      ) : tab === 'preferences' ? (
        <PreferencesSettingsSection profile={profile} saving={saving} onSave={onSave} />
      ) : tab === 'security' ? (
        <SecuritySettingsSection profile={profile} onRefetch={noop} />
      ) : tab === 'notifications' ? (
        <NotificationsSettingsSection profile={profile} onRefetch={noop} />
      ) : tab === 'connected' ? (
        <ConnectedAccountsSettingsSection profile={profile} onRefetchProfile={noop} />
      ) : tab === 'billing' ? (
        <BillingSettingsSection />
      ) : tab === 'legal' ? (
        <LegalSettingsSection profile={profile} />
      ) : tab === 'account' ? (
        <AccountSettingsSection accountCreatedAt="2025-09-04T00:00:00Z" planLabel={null} />
      ) : tab ? (
        <p style={{ padding: 16 }}>Harness: the {tab} section renders here.</p>
      ) : null}
    </SettingsChrome>
  )
}
