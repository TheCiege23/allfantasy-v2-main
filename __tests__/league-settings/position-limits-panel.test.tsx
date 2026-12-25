import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const lang = vi.hoisted(() => ({ value: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: lang.value, t: (k: string) => k }),
  useLanguage: () => ({ language: lang.value, t: (k: string) => k }),
}))

import { PositionLimitsPanel } from '@/components/league-settings/PositionLimitsPanel'
import type { PositionLimitsView } from '@/lib/league/positionLimitsView'

/** The Position limits card (components/league-settings/PositionLimitsPanel.tsx): what a commissioner and a member get. */
const VIEW: Extract<PositionLimitsView, { applies: true }> = {
  applies: true, sport: 'NFL', canEdit: true, limits: { QB: 3 }, spots: 15, drafts: 'all', over: [],
  choices: [{ position: 'QB', starters: 1 }, { position: 'RB', starters: 2 }, { position: 'K', starters: 1 }],
}
let view: PositionLimitsView
let refuse: string | null
const sent: Array<{ url: string; body: unknown }> = []

beforeEach(() => {
  lang.value = 'en'
  view = { ...VIEW }
  refuse = null
  sent.length = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { limits: Record<string, number> }
      sent.push({ url, body })
      if (refuse) return new Response(JSON.stringify({ error: refuse }), { status: 400 })
      view = { ...(view as typeof VIEW), limits: body.limits }
      return new Response(JSON.stringify({ ok: true }))
    }
    return new Response(JSON.stringify(view))
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const select = (position: string) => screen.getByTestId(`position-limit-${position}`) as HTMLSelectElement
const open = async () => {
  render(<PositionLimitsPanel leagueId="lg 1" />)
  return screen.findByTestId('position-limits')
}

describe('the Position limits card', () => {
  it('shows each position’s limit, and offers only numbers that can work', async () => {
    await open()
    expect(select('QB').value).toBe('3')
    expect(select('RB').value).toBe('')
    expect(select('RB').options[0]!.text).toBe('No limit')
    // Two running backs start, so the menu goes from 2 to every spot on the roster.
    expect([...select('RB').options].slice(1).map((o) => Number(o.value))).toEqual(Array.from({ length: 14 }, (_, i) => i + 2))
    expect((screen.getByTestId('position-limits-save') as HTMLButtonElement).disabled).toBe(true)
  })

  it('says which drafts the limits reach', async () => {
    await open()
    expect(screen.getByTestId('position-limits').textContent).toContain('trades and the draft.')
    cleanup()
    view = { ...VIEW, drafts: 'none' }
    await open()
    expect(screen.getByTestId('position-limits').textContent).toContain('This league’s drafts have no limit.')
  })

  it('saves what was picked, and sends a position back to no limit by leaving it out', async () => {
    await open()
    fireEvent.change(select('QB'), { target: { value: '' } })
    fireEvent.change(select('K'), { target: { value: '1' } })
    fireEvent.click(screen.getByTestId('position-limits-save'))
    expect((await screen.findByRole('status')).textContent).toBe('Position limits saved.')
    expect(sent).toEqual([{ url: '/api/leagues/lg%201/position-limits', body: { limits: { K: 1 } } }])
    expect(select('QB').value).toBe('')
    expect((screen.getByTestId('position-limits-save') as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps the choice on screen when the server refuses it, and says why in the reader’s language', async () => {
    lang.value = 'es'
    refuse = 'With these position limits a team could not fill every starting spot (FLEX). Raise the limit for a position that starts there.'
    await open()
    expect(screen.getByText('Límites por posición')).toBeTruthy()
    fireEvent.change(select('RB'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('position-limits-save'))
    expect((await screen.findByRole('alert')).textContent).toContain('no podría cubrir todos los puestos titulares (FLEX)')
    expect(select('RB').value).toBe('2')
  })

  it('names the teams already over, who keep their players', async () => {
    view = { ...VIEW, over: [{ team: 'Night Owls', position: 'QB', count: 4, limit: 3 }, { team: null, position: 'QB', count: 5, limit: 3 }] }
    await open()
    const note = screen.getByTestId('position-limits-over').textContent
    expect(note).toContain('Night Owls: 4 at QB (limit 3)')
    expect(note).toContain('A team: 5 at QB (limit 3)')
    expect(note).toContain('These teams keep their players.')
  })

  it('a member reads the limits and cannot change them; with none set, or in an imported league, there is no card', async () => {
    view = { ...VIEW, canEdit: false }
    await open()
    expect(screen.getByTestId('position-limit-QB').textContent).toBe('3')
    expect(screen.getByTestId('position-limit-RB').textContent).toBe('No limit')
    expect(screen.queryByTestId('position-limits-save')).toBeNull()
    for (const hidden of [{ ...VIEW, canEdit: false, limits: {} }, { applies: false } as const]) {
      cleanup()
      view = hidden
      render(<PositionLimitsPanel leagueId="lg 1" />)
      await waitFor(() => expect(fetch).toHaveBeenCalled())
      await Promise.resolve()
      expect(screen.queryByTestId('position-limits')).toBeNull()
    }
  })
})
