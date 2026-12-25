/** My Team in a Campus to Canton league: who is ready to promote, what each person can do about it, and the words. */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const lang = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: lang.language }) }))

import { C2CPromotionPanel, type C2CPromotionData, type C2CPromotionRow } from '@/components/merged-devy-c2c/C2CPromotionPanel'

const row = (over: Partial<C2CPromotionRow> = {}): C2CPromotionRow => ({
  rightsId: 'r1', teamName: 'Ann Arbor', mine: true, blocked: null,
  college: { name: 'Sam Rivers Jr.', position: 'F', school: 'Duke' },
  pro: { id: 'ri-501', name: 'Sam Rivers', position: 'SF', team: 'DAL' }, ...over,
})
const answers = (...eligible: C2CPromotionRow[]): C2CPromotionData => ({ sport: 'NBA', commissioner: false, eligible })

let data: C2CPromotionData
let post: { status: number; body: object }
const calls: Array<{ method: string; url: string; body: any }> = []
beforeEach(() => {
  lang.language = 'en'
  data = answers(row())
  post = { status: 200, body: { ok: true } }
  calls.length = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : null })
    if (method !== 'GET') return Response.json(post.body, { status: post.status })
    if (url.includes('?search=')) return Response.json({ players: [{ id: 'ri-777', name: 'Samuel Rivers', position: 'PG', team: 'NYK' }] })
    return Response.json(data)
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const show = async (onPromoted = vi.fn()) => {
  render(<C2CPromotionPanel leagueId="L" onPromoted={onPromoted} />)
  await screen.findByText(data.eligible[0]!.college!.name)
  return onPromoted
}

describe('a manager', () => {
  it('sees the matched pro player and one button, and is never asked for an id', async () => {
    await show()
    expect(screen.getByText('NBA player: Sam Rivers · SF · DAL')).toBeTruthy()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Promote'])
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('promotes the stored match, is told, and My Team reloads', async () => {
    const onPromoted = await show()
    data = answers()
    fireEvent.click(screen.getByRole('button', { name: 'Promote Sam Rivers Jr.' }))
    expect(await screen.findByText('Sam Rivers is on the pro roster.')).toBeTruthy()
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ rightsId: 'r1', promotedProPlayerId: 'ri-501' })
    await waitFor(() => expect(onPromoted).toHaveBeenCalledOnce())
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a refusal says why in plain words, and he stays on the list', async () => {
    const onPromoted = await show()
    post = { status: 400, body: { code: 'full', error: 'Roster full; create space before promoting' } }
    fireEvent.click(screen.getByRole('button', { name: /Promote/ }))
    expect(await screen.findByText('The pro roster is full. Drop or trade a player to make room.')).toBeTruthy()
    await waitFor(() => expect((screen.getByRole('button', { name: /Promote/ }) as HTMLButtonElement).disabled).toBe(false))
    expect(onPromoted).not.toHaveBeenCalled()
  })

  it.each([
    ['a player nobody has matched', row({ pro: null }), 'Not matched to an NBA player yet. You can promote him once he is.'],
    ['a full roster', row({ blocked: 'full' }), 'The pro roster is full. Drop or trade a player to make room.'],
    ['the yearly limit', row({ blocked: 'limit' }), 'This team has used its promotions for this year.'],
  ])('%s: says so, with no button that could only fail', async (_why, r, text) => {
    data = answers(r)
    await show()
    expect(screen.getByText(text)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})

it('nobody waiting: nothing on the screen', async () => {
  data = answers()
  const { container } = render(<C2CPromotionPanel leagueId="L" />)
  await waitFor(() => expect(calls).toHaveLength(1))
  await Promise.resolve()
  expect(container.innerHTML).toBe('')
})

it('a list that did not load can be asked for again', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, { status: 500 }))
  render(<C2CPromotionPanel leagueId="L" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Sam Rivers Jr.')).toBeTruthy()
})

describe('the commissioner', () => {
  it('finds another player by name, and the choice is saved for the manager', async () => {
    data = { ...answers(row({ mine: false, pro: null })), commissioner: true }
    await show()
    expect(screen.getByText('Other teams (commissioner)')).toBeTruthy()
    expect(screen.getByText('F · Duke · Ann Arbor')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Choose player' }))
    fireEvent.change(screen.getByRole('searchbox', { name: /Which NBA player is Sam Rivers Jr\.\?/ }), { target: { value: 'riv' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Samuel Rivers · PG · NYK' }))
    expect(await screen.findByText('Matched to Samuel Rivers.')).toBeTruthy()
    expect(calls.find((c) => c.url.includes('?search='))!.url).toContain('?search=riv')
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ rightsId: 'r1', proPlayerId: 'ri-777' })
    await waitFor(() => expect(screen.queryByRole('searchbox')).toBeNull())
  })
})

it('reads in Spanish', async () => {
  lang.language = 'es'
  data = answers(row(), row({ rightsId: 'r2', pro: null, college: { name: 'Omar Vance', position: 'G', school: 'UConn' } }))
  await show()
  const panel = within(screen.getByTestId('c2c-promotion-panel'))
  expect(panel.getByText('Listos para ascender')).toBeTruthy()
  expect(panel.getByText('Jugador de la NBA: Sam Rivers · SF · DAL')).toBeTruthy()
  expect(panel.getByRole('button', { name: 'Ascender a Sam Rivers Jr.' }).textContent).toBe('Ascender')
  expect(panel.getByText(/Aún no está vinculado/)).toBeTruthy()
})
