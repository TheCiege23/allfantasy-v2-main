// @vitest-environment jsdom
/**
 * 🛑 WHOSE PICK IT IS TRAVELS WITH THE PICK (2026-12-24). The Trade Center listed each team's picks and then sent the
 * grade only a year and a round, so a manager offering their own 2028 2nd was told "ownership still needs to be verified",
 * and a next-draft pick could not be priced by where its team is projected to finish.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import React from 'react'

const rosterData = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('@/components/core-app/screens/useLeagueRosters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/core-app/screens/useLeagueRosters')>()
  return { ...actual, useLeagueRosters: () => ({ data: rosterData.current, state: 'idle' }) }
})

import { TradeAssetPicker } from '@/components/core-app/screens/TradeAssetPicker'
import { TradeCenter } from '@/components/core-app/screens/TradeCenter'
import { readPickPreviewValue } from '@/lib/trade-value-console/pickPreview'

const player = (id: string, name: string, position: string, value: number) => ({
  id, name, position, team: 'X', value, imageUrl: null, byeWeek: null, injuryStatus: null, stock: null, stockDelta: null,
})
const pick = (over: Record<string, unknown> = {}) => ({
  pickId: '2028:2:t-r1', season: 2028, round: 2, label: '2028 Round 2', itemType: 'future_pick', value: 1356,
  proposable: false, fromTeam: null, originalRosterId: 't-r1', ...over,
})
const roster = (rosterId: string, ownerName: string, players: unknown[], picks: unknown[] = []) => ({
  rosterId, platformUserId: `u-${rosterId}`, players, picks, teamExternalId: `t-${rosterId}`,
  ownerName, avatarUrl: null, wins: 0, losses: 0, ties: 0, faabRemaining: null,
})

const fetchMock = vi.fn()
const sent = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/trade-value/analyze'))
  .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as { sideGive: unknown[]; sideGet: unknown[] })

beforeEach(() => {
  window.localStorage.clear()
  rosterData.current = {
    rosters: [roster('r1', 'You', [player('p1', 'Kenneth Walker', 'RB', 5000)], [pick()]), roster('r2', 'Matt Jones', [player('p9', 'Trey McBride', 'TE', 4500)])],
    viewerRosterId: 'r1', viewerTeamRosterId: 'r1',
    pickPreviewBook: { leagueId: 'own-pick', values: { '2028:2': 1356 } },
  }
  Object.defineProperty(window, 'matchMedia', {
    configurable: true, writable: true,
    value: (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }),
  })
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({}) }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('the Trade Center', () => {
  it('sends the original team with a pick from the list, beside its year and round', async () => {
    const { container } = render(<TradeCenter league={{ id: 'own-pick', name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    fireEvent.click(screen.getByText('Search your players, picks or FAAB'))
    fireEvent.click(screen.getByRole('button', { name: 'Pick' }))
    fireEvent.click(screen.getAllByRole('button').find((b) => /2028 Round 2/.test(b.textContent ?? ''))!)
    fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('.af-tc-partner-chip')].find((b) => b.textContent === 'Matt Jones')!)
    fireEvent.click(screen.getByLabelText('Add Trey McBride'))
    await act(async () => { fireEvent.click(container.querySelector<HTMLButtonElement>('.af-tc-stepbar-primary')!) })
    expect(sent().length).toBeGreaterThan(0)
    expect(sent().at(-1)!.sideGive).toEqual([expect.objectContaining({ kind: 'pick', year: 2028, round: 2, originalRosterId: 't-r1' })])
  })

  it('a pick traded in keeps the team it came from, not the team holding it', () => {
    const onPick = vi.fn()
    const ui = render(<TradeAssetPicker onClose={() => {}} onPick={onPick} rosterKnown
      rosterPicks={[pick({ pickId: '2028:2:t-r9', originalRosterId: 't-r9', fromTeam: 'Team Nine' }) as never]} />)
    fireEvent.click(ui.getByRole('button', { name: 'Pick' }))
    fireEvent.click(ui.getAllByRole('button').find((b) => /2028/.test(b.textContent ?? ''))!)
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ round: 2, year: 2028, originalRosterId: 't-r9' }))
  })

  it('a pick with no team on record is sent without one: nothing is guessed', () => {
    const onPick = vi.fn()
    const ui = render(<TradeAssetPicker onClose={() => {}} onPick={onPick} rosterKnown rosterPicks={[pick({ originalRosterId: undefined }) as never]} />)
    fireEvent.click(ui.getByRole('button', { name: 'Pick' }))
    fireEvent.click(ui.getAllByRole('button').find((b) => /2028/.test(b.textContent ?? ''))!)
    expect(onPick.mock.calls[0]![0]).not.toHaveProperty('originalRosterId')
  })
})

describe('the price beside a pick', () => {
  // Next draft: this team is projected last, that one first. The round as a whole: 1,750.
  const book = { leagueId: 'L1', values: { '2027:2': 1750, '2027:2:t-r1': 1980, '2027:2:t-r2': 1560, '2028:2': 1356 } }
  const read = (year: number, originalRosterId?: string) => readPickPreviewValue({ leagueId: 'L1', book, year, round: 2, originalRosterId })

  it('is that team\'s own where the draft order is projected, and the round\'s everywhere else', () => {
    expect([read(2027, 't-r1'), read(2027, 't-r2')]).toEqual([1980, 1560])
    expect(read(2027)).toBe(1750)
    expect(read(2027, 'a team the book does not know')).toBe(1750)
    expect(read(2028, 't-r1')).toBe(1356)
  })

  it('a team\'s pick the grade refuses to price stays unpriced: the round\'s price is not lent to it', () => {
    const refused = { leagueId: 'L1', values: { '2027:2': 1750, '2027:2:t-r1': null } }
    expect(readPickPreviewValue({ leagueId: 'L1', book: refused, year: 2027, round: 2, originalRosterId: 't-r1' })).toBeNull()
  })
})
