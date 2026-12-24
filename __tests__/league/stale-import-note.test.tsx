// @vitest-environment jsdom
/**
 * An imported league whose host stopped answering says so, with the day (2026-12-23). Fantrax had refused every read
 * since December 15 and the league page still said only "Synced from Fantrax"; the app's one hint was an undated chip
 * inside a closed "League details" section.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { staleImport, staleImportNote } from '@/lib/league/staleImport'

const h = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }),
  usePathname: () => '/league/imp1',
  useSearchParams: () => new URLSearchParams(),
}))

import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'
import CoreLeagueContextBar from '@/components/core-app/CoreLeagueContextBar'

const NOW = new Date('2026-12-23T21:00:00Z')
const DEC_15 = '2026-12-15T17:09:00Z'
const HOUR = 60 * 60 * 1000
const ago = (ms: number) => new Date(NOW.getTime() - ms)

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })))
  HTMLDialogElement.prototype.showModal ??= function () {}
  HTMLDialogElement.prototype.close ??= function () {}
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  h.language = 'en'
})

describe('staleImport', () => {
  it('names the host and the day once the last sync is over a day old', () => {
    expect(staleImport({ platform: 'fantrax', lastSyncedAt: DEC_15 }, NOW)).toEqual({ host: 'Fantrax', day: 'Dec 15' })
    expect(staleImport({ platform: 'sleeper', lastSyncedAt: new Date('2026-11-13T04:40:10Z') }, NOW)).toEqual({ host: 'Sleeper', day: 'Nov 12' })
  })

  it('stays quiet up to a day, for a league hosted here, and for one never synced', () => {
    expect(staleImport({ platform: 'fantrax', lastSyncedAt: ago(24 * HOUR) }, NOW)).toBeNull()
    expect(staleImport({ platform: 'fantrax', lastSyncedAt: ago(24 * HOUR + 1) }, NOW)).not.toBeNull()
    for (const platform of ['allfantasy', 'manual', 'native', '', null]) {
      expect(staleImport({ platform, lastSyncedAt: DEC_15 }, NOW)).toBeNull()
    }
    expect(staleImport({ platform: 'fantrax', lastSyncedAt: null }, NOW)).toBeNull()
    expect(staleImport({ platform: 'fantrax', lastSyncedAt: 'not a date' }, NOW)).toBeNull()
  })

  it('adds the year when the last sync was in another one', () => {
    expect(staleImport({ platform: 'espn', lastSyncedAt: '2025-12-30T18:00:00Z' }, NOW)?.day).toBe('Dec 30, 2025')
  })

  it('reads in Spanish', () => {
    const stale = staleImport({ platform: 'fantrax', lastSyncedAt: DEC_15 }, NOW, 'es')!
    expect(stale.day).toBe('15 dic')
    expect(staleImportNote(stale, 'es')).toBe('Sin actualizar desde el 15 dic. Las plantillas, los puntos y la clasificación pueden haber cambiado en Fantrax.')
  })
})

const NOTE = 'Not updated since Dec 15. Rosters, scores and standings may have changed on Fantrax.'

describe('the league page header', () => {
  const page = (native: boolean, lastSyncedAt: string | Date | null) => {
    const league = {
      id: 'imp1', name: 'Road To Glory', platform: native ? 'allfantasy' : 'fantrax', sport: 'NCAAF', season: 2026, teamCount: 140,
      format: 'dynasty', scoring: 'College', currentWeek: 12, lifecycleState: 'in_season',
    } as unknown as React.ComponentProps<typeof NativeLeagueWorkspace>['league']
    render(
      <NativeLeagueWorkspace native={native} league={league} leagues={[league]} tabs={[{ id: 'native_home', label: 'League home' }]} activeTab="native_home"
        isCommissioner lastSyncedAt={lastSyncedAt} onSelectTab={() => {}} onOpenSettings={() => {}} leftPanel={null} rightPanel={null}>
        <div>screen</div>
      </NativeLeagueWorkspace>,
    )
  }

  it('says the day and what may have changed', () => {
    page(false, DEC_15)
    expect(screen.getByTestId('synced-league-chip').textContent).toBe('Synced from Fantrax · Dec 15')
    expect(screen.getByTestId('stale-import-note').textContent).toBe(NOTE)
  })

  it('reads in Spanish, chip included', () => {
    h.language = 'es'
    page(false, DEC_15)
    expect(screen.getByTestId('synced-league-chip').textContent).toBe('Sincronizada desde Fantrax · 15 dic')
    expect(screen.getByTestId('stale-import-note').textContent).toMatch(/^Sin actualizar desde el 15 dic\./)
  })

  it('is unchanged for a league read an hour ago, and for one hosted here', () => {
    page(false, ago(HOUR))
    expect(screen.getByTestId('synced-league-chip').textContent).toBe('Synced from Fantrax')
    expect(screen.queryByTestId('stale-import-note')).toBeNull()
    cleanup()
    page(true, DEC_15)
    expect(screen.queryByTestId('stale-import-note')).toBeNull()
  })
})

describe('the app’s league bar', () => {
  const bar = (platform: string, lastSyncedAt: string | Date | null) => render(
    <CoreLeagueContextBar leagueId="L1" leagueName="Road To Glory" platform={platform} syncLabel="8d ago" syncStale
      lastSyncedAt={lastSyncedAt} gameDayActive surface="matchup" />,
  )

  it('shows the note outside the closed "League details", on a game day too', () => {
    bar('fantrax', DEC_15)
    const note = screen.getByTestId('stale-import-note')
    expect(note.textContent).toBe(NOTE)
    expect(note.closest('details')).toBeNull()
  })

  it('shows nothing for a fresh league or one hosted here', () => {
    bar('fantrax', ago(HOUR))
    bar('allfantasy', DEC_15)
    expect(screen.queryByTestId('stale-import-note')).toBeNull()
  })
})

/** A header that is never handed the date shows nothing and looks healthy, so the two callers are pinned. */
describe('both screens pass the last sync', () => {
  const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8')
  it('league page and app', () => {
    expect(read('app/league/[leagueId]/LeagueShell.tsx')).toMatch(/^\s*lastSyncedAt=\{league\.lastSyncedAt\}/m)
    expect(read('app/core/(shell)/[[...screen]]/page.tsx')).toMatch(/^\s*lastSyncedAt=\{selectedLeagueRow\?\.lastSyncedAt \?\? null\}/m)
  })
})
