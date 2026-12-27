// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { missingMessages } from '@/lib/i18n/messages'

const h = vi.hoisted(() => ({ language: 'es' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  const { translations } = await import('@/lib/i18n/translations')
  const value = () => {
    const t = (key: string) => translations[h.language][key] ?? key
    return {
      ...actual.defaultLanguageValue,
      language: h.language,
      t,
      tInterpolate: (key: string, vars: Record<string, string | number>) =>
        t(key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name] ?? '')),
    }
  }
  return { ...actual, useLanguage: value, useOptionalLanguage: value }
})
vi.mock('@/app/settings/components/sections/ImportedLeaguesPanel', () => ({ ImportedLeaguesPanel: () => null }))
vi.mock('@/lib/legacy-import-settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/legacy-import-settings')>()),
  refreshLegacyImportStatus: async () => ({ sleeperUsername: null, providers: {} }),
}))

import { ReferralSection } from '@/components/settings/ReferralSection'
import { referralSectionMessages } from '@/components/settings/referralSectionMessages'
import { LegacyImportSettingsSection } from '@/app/settings/components/sections/LegacyImportSettingsSection'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const machineZone = process.env.TZ
const link = { code: 'GUAP42', link: 'https://allfantasy.ai/r/GUAP42' }

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  if (machineZone === undefined) delete process.env.TZ
  else process.env.TZ = machineZone
})

describe('Settings › Referrals', () => {
  it('has every message in Spanish', () => {
    expect(missingMessages(referralSectionMessages as never, 'es')).toEqual([])
  })

  it('offline, says so and recovers with one tap instead of a page reload', async () => {
    let online = false
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (!online) throw new TypeError('Failed to fetch')
      return url.includes('/link') ? json(link) : json({})
    }))
    render(<ReferralSection />)
    const retry = await screen.findByTestId('referral-load-retry')
    online = true
    fireEvent.click(retry)
    expect(await screen.findByDisplayValue('GUAP42')).toBeTruthy()
    expect(screen.queryByTestId('referral-load-retry')).toBeNull()
  })

  it.each([
    ['Already claimed', /ya se canjeó/],
    ['Too many claims; try again shortly', /en unos minutos/],
    ['Reward state could not be refreshed', /No se pudo canjear/],
  ])('explains a refused claim (%s) in Spanish', async (error, text) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/redeem')) return json({ error }, 400)
      if (url.includes('/rewards')) return json({ rewards: [{ id: 'r1', label: 'XP', status: 'claimable' }] })
      return url.includes('/link') ? json(link) : json({})
    }))
    render(<ReferralSection />)
    fireEvent.click(await screen.findByTestId('referral-redeem-r1'))
    const alert = await screen.findByTestId('referral-redeem-error')
    expect(alert.textContent).toMatch(text)
    expect(alert.textContent).not.toContain(error)
  })
})

describe('Settings › Imports “last updated”', () => {
  it.each([
    ['en', /1\/5\/27/, /9:30/],
    ['es', /0?5\/0?1\/2027/, /9:30.a\.\s?m\./],
  ] as const)('is this device’s own time, written in %s', async (language, date, time) => {
    h.language = language
    process.env.TZ = 'Europe/Madrid'
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-05T08:30:00Z') })
    render(<LegacyImportSettingsSection />)
    const line = await screen.findByTestId('legacy-last-updated')
    expect(line.textContent).toMatch(date)
    expect(line.textContent).toMatch(time)
  })
})
