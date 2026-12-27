/** Draft settings → Draft order → "Set by hand" (2026-12-27): the screen part. The rules are in __tests__/draft-order. */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'

vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations: dict } = await import('@/lib/i18n/translations')
  const t = (k: string) => dict.en[k] ?? k
  return { useLanguage: () => ({ language: 'en', t, setLanguage: () => {} }), useOptionalLanguage: () => ({ language: 'en', t }) }
})

import { DraftSettingsCommissionerPanel } from '@/components/league-settings/DraftSettingsCommissionerPanel'
import { translations } from '@/lib/i18n/translations'

const team = (position: number, id: string, name: string) => ({ position, teamId: id, teamName: name, ownerName: `${name} owner`, avatarUrl: null, isEmpty: false })
const open = (position: number) => ({ position, teamId: null, teamName: null, ownerName: null, avatarUrl: null, isEmpty: true })
const BASE = {
  isCommissioner: true,
  config: { draft_type: 'snake', rounds: 15, timer_seconds: 90 },
  draftStatus: 'pre_draft',
  teams: [team(1, 't1', 'Aces'), team(2, 't2', 'Bees'), team(3, 't3', 'Cats')],
  computedRounds: { rounds: 15, rosterSpots: 15, countsTaxiAndDevy: false },
}
let sent: unknown[] = []
let reply: { status: number; body: unknown } = { status: 200, body: {} }

function show(settings: Record<string, unknown> = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const u = String(url)
    const answer = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body })
    if (u.endsWith('/draft/order') && init?.method === 'PATCH') { sent.push(JSON.parse(init.body!)); return answer(reply.body, reply.status) }
    if (u.includes('rookie-draft-order')) return answer({}, 400)
    if (u.includes('/draft/settings')) return answer({ ...BASE, ...settings })
    return answer({})
  }))
  return render(<DraftSettingsCommissionerPanel leagueId="l1" />)
}
const names = (el: HTMLElement) => [...el.querySelectorAll('[data-team-id]')].map((li) => (li as HTMLElement).dataset.teamId)
async function openEditor(settings?: Record<string, unknown>) {
  const r = show(settings)
  fireEvent.click(await r.findByTestId('draft-order-by-hand'))
  return { r, editor: await r.findByTestId('draft-order-editor') }
}

beforeEach(() => { sent = []; reply = { status: 200, body: { ok: true, changed: true, chatPosted: true } } })
afterEach(() => { vi.unstubAllGlobals(); cleanup() })

describe('setting the draft order by hand', () => {
  it('moves a team by its place number, and the others make room', async () => {
    const { r, editor } = await openEditor()
    expect(names(editor)).toEqual(['t1', 't2', 't3'])
    fireEvent.change(within(editor).getByLabelText('Place for Cats'), { target: { value: '0' } })
    expect(names(editor)).toEqual(['t3', 't1', 't2'])
    expect(within(editor).getByRole('status').textContent).toBe('Cats is now 1 of 3.')
    // The keyboard stays on the team that moved.
    expect(document.activeElement).toBe(within(editor).getByLabelText('Place for Cats'))
    expect(r.queryByTestId('draft-order-actions')).toBeNull()
  })

  it('moves a team with the arrows; the first cannot go up and the last cannot go down', async () => {
    const { editor } = await openEditor()
    const button = (name: string) => within(editor).getByRole('button', { name }) as HTMLButtonElement
    expect(button('Move Aces up').disabled).toBe(true)
    expect(button('Move Cats down').disabled).toBe(true)
    fireEvent.click(button('Move Aces down'))
    expect(names(editor)).toEqual(['t2', 't1', 't3'])
    fireEvent.click(button('Move Aces down'))
    expect(names(editor)).toEqual(['t2', 't3', 't1'])
    // At the end its own arrow is off, so the keyboard goes to its place number.
    expect(document.activeElement).toBe(within(editor).getByLabelText('Place for Aces'))
  })

  it('Save is off until something moved, sends every team once, and the list shows the new order', async () => {
    const { r, editor } = await openEditor()
    const save = within(editor).getByRole('button', { name: 'Save order' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.click(within(editor).getByRole('button', { name: 'Move Bees up' }))
    fireEvent.click(save)
    await r.findByText('Draft order saved and posted in league chat.')
    expect(sent).toEqual([{ teamIds: ['t2', 't1', 't3'] }])
    expect(r.queryByTestId('draft-order-editor')).toBeNull()
    const text = r.container.textContent!
    expect(text.indexOf('Bees')).toBeLessThan(text.indexOf('Aces'))
  })

  it('only the order can be saved while it is being set, and the settings bar is back afterwards', async () => {
    const { r, editor } = await openEditor()
    // The bar pinned to the bottom of the screen is the order's own.
    const pinned = () => r.getAllByTestId('settings-save-row').filter((el) => el.dataset.idle !== 'true')
    expect(pinned()).toHaveLength(1)
    expect(editor.contains(pinned()[0]!)).toBe(true)
    expect(within(pinned()[0]!).getByRole('button', { name: 'Save order' })).toBeTruthy()
    // A card that hides what runs over it (anything but `clip`) would hold the bar at the end of the list.
    expect(editor.closest('section')!.className).not.toMatch(/overflow-(hidden|auto|scroll)/)
    expect(r.queryByRole('button', { name: 'Save Draft Settings' })).toBeNull()
    r.getByText('Save or cancel the draft order first. Then you can save these settings.')
    fireEvent.click(within(editor).getByRole('button', { name: 'Cancel' }))
    expect(pinned()).toHaveLength(1)
    expect(within(pinned()[0]!).getByRole('button', { name: 'Save Draft Settings' })).toBeTruthy()
    expect(r.queryByText(/Save or cancel the draft order first/)).toBeNull()
  })

  it('moving a team back where it was leaves nothing to save', async () => {
    const { editor } = await openEditor()
    fireEvent.click(within(editor).getByRole('button', { name: 'Move Bees up' }))
    fireEvent.click(within(editor).getByRole('button', { name: 'Move Bees down' }))
    expect((within(editor).getByRole('button', { name: 'Save order' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('Cancel sends nothing and puts the old order back', async () => {
    const { r, editor } = await openEditor()
    fireEvent.click(within(editor).getByRole('button', { name: 'Move Cats up' }))
    fireEvent.click(within(editor).getByRole('button', { name: 'Cancel' }))
    expect(r.queryByTestId('draft-order-editor')).toBeNull()
    expect(sent).toEqual([])
    fireEvent.click(r.getByTestId('draft-order-by-hand'))
    expect(names(await r.findByTestId('draft-order-editor'))).toEqual(['t1', 't2', 't3'])
  })

  it('a refusal shows its reason and keeps the order being made', async () => {
    reply = { status: 409, body: { error: 'The draft has already started; its order can no longer change.' } }
    const { r, editor } = await openEditor()
    fireEvent.click(within(editor).getByRole('button', { name: 'Move Cats up' }))
    fireEvent.click(within(editor).getByRole('button', { name: 'Save order' }))
    expect((await within(editor).findByRole('alert')).textContent).toMatch(/already started/)
    expect(names(r.getByTestId('draft-order-editor'))).toEqual(['t1', 't3', 't2'])
  })

  it('says so when the order saved but league chat did not take the post', async () => {
    reply = { status: 200, body: { ok: true, changed: true, chatPosted: false } }
    const { r, editor } = await openEditor()
    fireEvent.click(within(editor).getByRole('button', { name: 'Move Cats up' }))
    fireEvent.click(within(editor).getByRole('button', { name: 'Save order' }))
    await r.findByText('Draft order saved. The league chat post did not go through.')
  })

  it('an open seat keeps its number and cannot be moved', async () => {
    const { editor } = await openEditor({ teams: [team(1, 't1', 'Aces'), open(2), team(3, 't3', 'Cats')] })
    const place = within(editor).getByLabelText('Place for Cats') as HTMLSelectElement
    expect([...place.options].map((o) => o.textContent)).toEqual(['1', '3'])
    fireEvent.click(within(editor).getByRole('button', { name: 'Move Cats up' }))
    expect([...editor.querySelectorAll('ol > li')].map((li) => (li as HTMLElement).dataset.teamId ?? 'open')).toEqual(['t3', 'open', 't1'])
    fireEvent.click(within(editor).getByRole('button', { name: 'Save order' }))
    await waitFor(() => expect(sent).toEqual([{ teamIds: ['t3', 't1'] }]))
  })
})

describe('when the order cannot change', () => {
  it.each([
    ['the draft has started', { draftStatus: 'in_progress' }, "The draft has started, so its order can't change."],
    ['the draft runs on Sleeper', { draftRunsOnSleeper: true }, 'This draft runs on Sleeper. Change the order there and it updates here.'],
    ['the order is locked', { draftOrderLocked: true }, translations.en['lsEd.dr.v2.orderLocked']!],
  ])('%s: the buttons are off and the screen says why', async (_why, settings, reason) => {
    const r = show(settings)
    expect((await r.findByTestId('draft-order-fixed')).textContent).toBe(reason)
    expect((r.getByTestId('draft-order-by-hand') as HTMLButtonElement).disabled).toBe(true)
    expect((r.getByRole('button', { name: /Randomize/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('a manager who is not the commissioner has no button', async () => {
    const r = show({ isCommissioner: false })
    await r.findByText('Aces')
    expect(r.queryByTestId('draft-order-by-hand')).toBeNull()
  })
})

it('every new line exists in Spanish, and none says "AI"', () => {
  const keys = Object.keys(translations.en).filter((k) => k.startsWith('lsEd.dr.hand.'))
  expect(keys.length).toBeGreaterThanOrEqual(12)
  for (const k of keys) {
    expect(translations.es[k], k).toBeTruthy()
    expect(translations.es[k], k).not.toBe(translations.en[k])
    expect(`${translations.en[k]} ${translations.es[k]}`).not.toMatch(/\bAI\b|\bIA\b/)
  }
})
