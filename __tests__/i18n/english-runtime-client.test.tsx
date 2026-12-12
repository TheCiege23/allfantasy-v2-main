/**
 * The browser half of lib/i18n/englishRuntime.ts: before the full dictionary chunk arrives, the provider
 * reads the strings the server wrote into the page (`self.__AF_EN__`). A key outside that seed renders as
 * nothing (never as the raw key) and fills in by itself once the chunk arrives.
 */
import React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { LanguageProviderClient, useLanguage } from '@/components/i18n/LanguageProviderClient'
import { __resetEnglishForTests, englishLoaded, loadEnglish } from '@/lib/i18n/englishRuntime'
import { translationsEn } from '@/lib/i18n/translations-en'

const SEEDED = 'settings.nav.leagues'
const LATER = 'settings.hub.desc.leagues'

function Show({ k }: { k: string }) {
  const { t } = useLanguage()
  return <p data-testid={k}>{t(k)}</p>
}

const missed = () =>
  (globalThis as unknown as { __afEnglishRuntime__: { missed: Set<string> } }).__afEnglishRuntime__.missed

afterEach(async () => {
  cleanup()
  delete window.__AF_EN__
  await loadEnglish()
})

describe('before the full English dictionary loads', () => {
  it('shows the strings the server wrote, then fills in the rest when the chunk arrives', async () => {
    __resetEnglishForTests()
    expect(englishLoaded()).toBe(false)
    window.__AF_EN__ = { [SEEDED]: translationsEn[SEEDED] }

    render(
      <LanguageProviderClient>
        <Show k={SEEDED} />
        <Show k={LATER} />
      </LanguageProviderClient>,
    )

    // Hydration-time render: the seeded string is there at once, with no dictionary loaded.
    expect(screen.getByTestId(SEEDED).textContent).toBe(translationsEn[SEEDED])
    // The provider loads the dictionary; the unseeded string fills in when it lands.
    await waitFor(() => expect(screen.getByTestId(LATER).textContent).toBe(translationsEn[LATER]))
    expect(englishLoaded()).toBe(true)
  })

  it('waits for an idle moment to load the dictionary when the seed covers the page', async () => {
    __resetEnglishForTests()
    window.__AF_EN__ = { [SEEDED]: translationsEn[SEEDED] }
    render(
      <LanguageProviderClient>
        <Show k={SEEDED} />
      </LanguageProviderClient>,
    )
    expect(screen.getByTestId(SEEDED).textContent).toBe(translationsEn[SEEDED])
    // Not during mount: nothing was missing, so the load is left for later.
    await new Promise((r) => setTimeout(r, 50))
    expect(englishLoaded()).toBe(false)
    // …but it does come, so text rendered later has it.
    await waitFor(() => expect(englishLoaded()).toBe(true), { timeout: 4000 })
  })

  it('a key missing after mount starts the load at once, without waiting for idle', async () => {
    __resetEnglishForTests()
    window.__AF_EN__ = { [SEEDED]: translationsEn[SEEDED] }
    const { rerender } = render(
      <LanguageProviderClient>
        <Show k={SEEDED} />
      </LanguageProviderClient>,
    )
    rerender(
      <LanguageProviderClient>
        <Show k={SEEDED} />
        <Show k={LATER} />
      </LanguageProviderClient>,
    )
    // jsdom has no requestIdleCallback, so the idle path is a 1.5 s timer: well past this deadline.
    await waitFor(() => expect(screen.getByTestId(LATER).textContent).toBe(translationsEn[LATER]), { timeout: 1000 })
  })

  it('a key outside the seed renders as nothing, never as the raw key, and is recorded', () => {
    __resetEnglishForTests()
    render(
      <LanguageProviderClient>
        <Show k={SEEDED} />
      </LanguageProviderClient>,
    )
    expect(screen.getByTestId(SEEDED).textContent).toBe('')
    expect(missed().has(SEEDED)).toBe(true)
  })

  it('a seeded key with no English renders as itself, as the server did', () => {
    __resetEnglishForTests()
    window.__AF_EN__ = { 'Plain words, not a key': 'Plain words, not a key' }
    render(
      <LanguageProviderClient>
        <Show k="Plain words, not a key" />
      </LanguageProviderClient>,
    )
    expect(screen.getByTestId('Plain words, not a key').textContent).toBe('Plain words, not a key')
  })
})
