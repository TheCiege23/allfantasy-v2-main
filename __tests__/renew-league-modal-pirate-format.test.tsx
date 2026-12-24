import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

/*
 * A Pirate League renews as the format it is (lib/leagues/renewalPolicy.ts, pirateRenewalLock). The renew screen
 * used to offer it Redraft / Keeper / Dynasty, and choosing one broke the league. It now names the format and
 * offers no other, the way Classic Best Ball already does.
 */

vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => actual.defaultLanguageValue }
})
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))

import { RenewLeagueModal } from '@/components/league-settings/RenewLeagueModal'

const base = {
  currentSeason: 2026,
  nextSeason: 2027,
  leagueType: 'redraft',
  members: [],
  orphanMembers: [],
  renewalCompleted: false,
  draftTeams: [{ rosterId: 'R-a', displayName: 'Alpha' }, { rosterId: 'R-b', displayName: 'Bravo' }],
  defaultDraftOrder: 'standings',
}

const fetchMock = vi.fn()
function serve(payload: Record<string, unknown>) {
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
    init?.method === 'POST'
      ? { ok: true, json: async () => ({ ok: true, nextSeason: 2027, orphanCount: 0, dispersalDraftEligible: false, listedInFinder: false, draft: null }) }
      : { ok: true, json: async () => ({ ...base, ...payload }) },
  )
}
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const next = () => fireEvent.click(screen.getAllByRole('button').find((b) => b.className.includes('ml-auto'))!)
async function open() {
  render(<RenewLeagueModal leagueId="L1" isOpen onClose={() => {}} />)
  await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull())
}
function postedBody() {
  const call = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
  return JSON.parse(String((call![1] as RequestInit).body))
}
const typeChoices = () => screen.queryAllByRole('radio').filter((r) => (r as HTMLInputElement).name === 'leagueType')

describe('RenewLeagueModal for a Pirate League', () => {
  it('Pirate Keeper: names the format, offers no other, and renews as a keeper league', async () => {
    // The route reports a Pirate Keeper league as `keeper`.
    serve({ leagueType: 'keeper', pirateFormatLabel: 'Pirate Keeper' })
    await open()
    const note = screen.getByTestId('renew-pirate-format-note')
    expect(note.textContent).toContain('Pirate Keeper')
    expect(note.textContent).toContain('Rosters stay with their teams until keepers are locked')
    expect(screen.queryByText(/Dynasty \/ C2C \/ Devy/)).toBeNull()

    next()
    expect(typeChoices()).toHaveLength(0)

    next()
    expect(screen.getByText('Pirate Keeper')).toBeTruthy()
    // A keeper renewal has no draft-order picker: that draft is made after keepers lock.
    expect(screen.queryByTestId('renew-draft-order')).toBeNull()
    fireEvent.click(screen.getByText(/confirm|renew/i, { selector: 'button.ml-auto' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => (i as RequestInit | undefined)?.method === 'POST')).toBe(true))
    expect(postedBody().leagueType).toBeUndefined()
    expect(postedBody().draftOrder).toBeUndefined()
  })

  it('Pirate Redraft: names the format, offers no other, and still asks for next season’s draft order', async () => {
    // The route reports a Pirate Redraft league as `pirate`.
    serve({ leagueType: 'pirate', pirateFormatLabel: 'Pirate Redraft' })
    await open()
    const note = screen.getByTestId('renew-pirate-format-note')
    expect(note.textContent).toContain('Pirate Redraft')
    expect(note.textContent).toContain('Teams draft new rosters for the next season')

    next()
    expect(typeChoices()).toHaveLength(0)

    next()
    expect(screen.getByText('Pirate Redraft')).toBeTruthy()
    expect(screen.getByTestId('renew-draft-order')).toBeTruthy()
    fireEvent.click(screen.getByText(/confirm|renew/i, { selector: 'button.ml-auto' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => (i as RequestInit | undefined)?.method === 'POST')).toBe(true))
    expect(postedBody().leagueType).toBeUndefined()
    expect(postedBody()).toMatchObject({ draftOrder: 'standings', expectedSeason: 2026 })
  })

  it('Pirate Best Ball: says Pirate Best Ball, not plain Best Ball', async () => {
    serve({ leagueType: 'pirate', keepBestBallFormat: true, pirateFormatLabel: 'Pirate Best Ball' })
    await open()
    expect(screen.getByTestId('renew-pirate-format-note').textContent).toContain('Pirate Best Ball')
    next()
    expect(typeChoices()).toHaveLength(0)
    next()
    expect(screen.getByText('Pirate Best Ball')).toBeTruthy()
  })

  it('[control] a redraft league still gets the three formats to choose from', async () => {
    serve({ leagueType: 'redraft' })
    await open()
    expect(screen.queryByTestId('renew-pirate-format-note')).toBeNull()
    expect(screen.getByText(/Dynasty \/ C2C \/ Devy/)).toBeTruthy()
    next()
    expect(typeChoices().map((r) => (r as HTMLInputElement).value)).toEqual(['redraft', 'keeper', 'dynasty'])
  })
})
