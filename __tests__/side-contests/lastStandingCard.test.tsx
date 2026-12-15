/**
 * Last team standing on the native standings screen's side contests card: what a member reads, what a
 * commissioner switches, and that the weekly contests beside it are left as they were. English and
 * Spanish, through the real catalog.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const lang = vi.hoisted(() => ({ language: 'en' as 'es' | 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations: dict } = await import('@/lib/i18n/translations')
  const { interpolateTemplate } = await import('@/lib/i18n/interpolate')
  const t = (k: string) => dict[lang.language]?.[k] ?? dict.en[k] ?? k
  return {
    useOptionalLanguage: () => ({ language: lang.language, t, tInterpolate: (k: string, v: Record<string, string | number> = {}) => interpolateTemplate(t(k), v) }),
  }
})

import { SideContestsCard } from '@/components/league/native/screens/SideContestsCard'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); lang.language = 'en' })

const ON = { high_score: { enabled: true, prizeCents: 2000 }, closest_loss: { enabled: true, prizeCents: 1000 } }
const OFF = { high_score: { enabled: false, prizeCents: 0 }, closest_loss: { enabled: false, prizeCents: 0 } }
const GAME = {
  alive: [{ rosterId: 'C', teamName: 'Cats' }, { rosterId: 'D', teamName: 'Dogs' }],
  out: [
    { week: 1, rosterId: 'B', teamName: 'Bees', points: 99 },
    { week: 3, rosterId: 'A', teamName: 'Aces', points: 90.5 },
  ],
  skipped: [{ week: 2, reason: 'tie' }, { week: 4, reason: 'unscored' }],
}
const view = (over: Record<string, unknown> = {}) => ({
  native: true,
  canEdit: false,
  config: OFF,
  season: 2026,
  weeks: [],
  totals: [],
  lastStanding: { enabled: true, game: GAME },
  ...over,
})
const WEEK = { week: 2, contests: { high_score: [{ rosterId: 'A', value: 130, prizeCents: 2000, teamName: 'Aces' }] } }

function stub(initial: Record<string, unknown>) {
  let current = initial
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const sent = JSON.parse(String(init.body)) as { last_standing: { enabled: boolean } }
      current = { ...current, lastStanding: { enabled: sent.last_standing.enabled, game: null } }
      return { ok: true, json: async () => ({}) }
    }
    return { ok: true, json: async () => current }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('last team standing on the side contests card', () => {
  it('shows a member who is still in, and week by week who went out', async () => {
    stub(view())
    render(<SideContestsCard leagueId="L" />)
    const block = await screen.findByTestId('side-contest-last-standing')
    expect(block.querySelector('.nls-label')!.textContent).toBe('Last team standing')
    expect(screen.getByTestId('side-contest-last-standing-answer').textContent).toBe('Still in (2): Cats, Dogs')
    expect(screen.getByText('Who went out')).toBeTruthy()
    expect([...block.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Week 1: Bees went out with 99.00',
      'Week 2: Nobody went out: a tie for the lowest score',
      'Week 3: Aces went out with 90.50',
      'Week 4: Nobody went out: a team still in had no score',
    ])
    // A member cannot change it.
    expect(screen.queryByText('Edit')).toBeNull()
  })

  it('on its own it does not promise weekly winners', async () => {
    stub(view())
    render(<SideContestsCard leagueId="L" />)
    await screen.findByTestId('side-contest-last-standing')
    expect(screen.queryByText('Winners appear here once the first week is final.')).toBeNull()
    expect(screen.queryByTestId('side-contest-high_score')).toBeNull()
  })

  it('names the winner once one team is left', async () => {
    stub(view({ lastStanding: { enabled: true, game: { ...GAME, alive: [{ rosterId: 'D', teamName: 'Dogs' }] } } }))
    render(<SideContestsCard leagueId="L" />)
    expect((await screen.findByTestId('side-contest-last-standing-answer')).textContent).toBe('Dogs is the last team standing.')
  })

  it('before the first week is final it says when it starts, with no list', async () => {
    stub(view({ lastStanding: { enabled: true, game: null } }))
    render(<SideContestsCard leagueId="L" />)
    const block = await screen.findByTestId('side-contest-last-standing')
    expect(block.textContent).toBe('Last team standingStarts once the first week is final.')
    expect(screen.queryByText('Who went out')).toBeNull()
  })

  it('sits under the weekly winners when both are on', async () => {
    stub(view({ config: ON, weeks: [WEEK] }))
    render(<SideContestsCard leagueId="L" />)
    const high = await screen.findByTestId('side-contest-high_score')
    const block = screen.getByTestId('side-contest-last-standing')
    expect(high.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('off: the card is the weekly contests alone, and hidden from a member when nothing is on', async () => {
    stub(view({ config: ON, weeks: [WEEK], lastStanding: { enabled: false, game: null } }))
    const { unmount } = render(<SideContestsCard leagueId="L" />)
    await screen.findByTestId('side-contest-high_score')
    expect(screen.queryByTestId('side-contest-last-standing')).toBeNull()
    unmount()

    const fetchMock = stub(view({ lastStanding: { enabled: false, game: null } }))
    const { container } = render(<SideContestsCard leagueId="L" />)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await Promise.resolve()
    expect(container.querySelector('[data-testid="side-contests"]')).toBeNull()
  })

  it('a response from before the field existed still draws the weekly contests', async () => {
    const old = view({ config: ON, weeks: [WEEK] }) as Record<string, unknown>
    delete old.lastStanding
    stub(old)
    render(<SideContestsCard leagueId="L" />)
    await screen.findByTestId('side-contest-high_score')
    expect(screen.queryByTestId('side-contest-last-standing')).toBeNull()
  })

  it('lets the commissioner switch it on, with no prize field, and saves it with the weekly contests', async () => {
    const fetchMock = stub(view({ canEdit: true, lastStanding: { enabled: false, game: null } }))
    render(<SideContestsCard leagueId="L" />)
    fireEvent.click(await screen.findByText('Set up'))
    const toggle = screen.getByTestId('side-contest-toggle-last_standing') as HTMLInputElement
    expect(toggle.checked).toBe(false)
    expect(screen.getByText('Each week the lowest scorer still in goes out. The last team left wins.')).toBeTruthy()
    expect(screen.queryByText(/Last team standing has no weekly prize/)).toBeNull()
    fireEvent.click(toggle)
    expect(screen.getByText(/Last team standing has no weekly prize/)).toBeTruthy()
    expect(screen.queryByTestId('side-contest-prize-last_standing')).toBeNull()
    fireEvent.click(screen.getByText('Save'))
    await screen.findByText('Saved.')
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(JSON.parse(String(put[1]!.body))).toEqual({
      high_score: { enabled: false, prize: '' },
      closest_loss: { enabled: false, prize: '' },
      last_standing: { enabled: true },
    })
    // Saved and on, with no week final yet.
    expect((await screen.findByTestId('side-contest-last-standing')).textContent).toContain('Starts once the first week is final.')
  })

  it('🛑 is not offered in a league with its own eliminations: no switch in the form, the weekly ones stay', async () => {
    stub(view({ canEdit: true, lastStanding: { enabled: false, available: false, game: null } }))
    render(<SideContestsCard leagueId="L" />)
    fireEvent.click(await screen.findByText('Set up'))
    expect(screen.getByTestId('side-contest-toggle-high_score')).toBeTruthy()
    expect(screen.queryByTestId('side-contest-toggle-last_standing')).toBeNull()
    expect(screen.queryByText('Last team standing')).toBeNull()
  })

  it('opens the form with the switch as it is saved', async () => {
    stub(view({ canEdit: true }))
    render(<SideContestsCard leagueId="L" />)
    fireEvent.click(await screen.findByText('Edit'))
    expect((screen.getByTestId('side-contest-toggle-last_standing') as HTMLInputElement).checked).toBe(true)
  })

  it('reads in Spanish', async () => {
    lang.language = 'es'
    stub(view())
    render(<SideContestsCard leagueId="L" />)
    const block = await screen.findByTestId('side-contest-last-standing')
    expect(block.querySelector('.nls-label')!.textContent).toBe('Último equipo en pie')
    expect(screen.getByTestId('side-contest-last-standing-answer').textContent).toBe('Siguen dentro (2): Cats, Dogs')
    expect([...block.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Semana 1: Bees quedó fuera con 99.00',
      'Semana 2: Nadie quedó fuera: empate en la puntuación más baja',
      'Semana 3: Aces quedó fuera con 90.50',
      'Semana 4: Nadie quedó fuera: un equipo que sigue dentro no tuvo puntuación',
    ])
  })
})
