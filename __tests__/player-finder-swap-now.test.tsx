import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LeagueCalls } from '@/components/core-app/player-finder/LeagueCalls'
import { SwapNow } from '@/components/core-app/player-finder/SwapNow'
import { LanguageProviderClient } from '@/components/i18n/LanguageProviderClient'
import type { LeagueCall } from '@/lib/core-app/leagueCall'
import { swapNowMessages } from '@/lib/core-app/messages/swapNow'
import type { LineupRefusalCode } from '@/lib/chimmy/actions/types'

/* "Swap now": two taps, only the second writes, and only where AllFantasy sets the lineup. */

const CARD = {
  actionId: 'a1',
  kind: 'lineup',
  token: 'signed-token',
  title: 'Lineup change — Week 4',
  league: { id: 'N1', name: 'My AF League', sport: 'NFL' },
  week: 4,
  season: 2026,
  expiresAt: '2026-10-25T16:30:00.000Z',
  lineup: { moveIn: [{ name: 'Tucker Kraft', position: 'TE', team: 'GB', slot: 'TE' }], moveOut: [{ name: 'Dalton Kincaid', position: 'TE', team: 'BUF' }] },
  warnings: ['Tucker Kraft is listed Questionable.'],
}
const CAUTIONS = [{ kind: 'injury', name: 'Tucker Kraft', status: 'Questionable' }]

const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body })

/** Answers the two requests in order: the card, then each confirm. */
function server(proposal: unknown, ...confirms: unknown[]) {
  const mock = vi.fn(async (url: string) => {
    // The language provider may save the reader's language too; that is not one of ours.
    if (!/lineup-swap|actions\/confirm/.test(String(url))) return reply({})
    const next = url.includes('lineup-swap') ? proposal : confirms.shift()
    if (next instanceof Error) throw next
    return next && typeof next === 'object' && 'json' in next ? next : reply(next)
  })
  vi.stubGlobal('fetch', mock)
  return mock
}
const sent = (mock: ReturnType<typeof vi.fn>, i: number) => {
  const [url, init] = mock.mock.calls[i] as unknown as [string, { body: string }]
  return { url, body: JSON.parse(init.body) }
}

const props = { leagueId: 'N1', rosterId: 'r1', startId: 'kraft', benchId: 'kincaid' }
const openCard = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Swap now' }))
  return screen.findByRole('group', { name: 'Confirm your week 4 swap' })
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe('SwapNow', () => {
  it('shows exactly who moves and writes nothing until Confirm, which sends only the signed token', async () => {
    const onSaved = vi.fn()
    const mock = server({ ok: true, card: CARD, cautions: CAUTIONS }, { ok: true, status: 'executed', message: 'Done.' })
    render(<SwapNow {...props} onSaved={onSaved} />)

    const card = await openCard()
    expect(within(card).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'StartTucker KraftTE · GBTE',
      'BenchDalton KincaidTE · BUF',
      'Tucker Kraft is listed as Questionable.',
    ])
    expect(card).toHaveFocus()
    expect(mock).toHaveBeenCalledTimes(1)
    expect(sent(mock, 0)).toEqual({ url: '/api/core/players/lineup-swap', body: props })
    expect(onSaved).not.toHaveBeenCalled()

    await act(async () => void fireEvent.click(within(card).getByRole('button', { name: 'Confirm swap' })))
    expect(onSaved).toHaveBeenCalledWith('Saved. Tucker Kraft starts over Dalton Kincaid in week 4.')
    expect(sent(mock, 1)).toEqual({ url: '/api/chimmy/actions/confirm', body: { token: 'signed-token' } })
  })

  // Focus used to follow in a later step: the card was on screen with focus still at the top of the page, and the
  // test above failed whenever a busy machine looked in between (2026-12-24).
  it('has focus from the moment the card is on the page', async () => {
    server({ ok: true, card: CARD, cautions: [] })
    render(<SwapNow {...props} onSaved={vi.fn()} />)
    const focusedAsItAppeared: boolean[] = []
    const watch = new MutationObserver(() => {
      const card = document.querySelector('.af-swapnow-card')
      if (card && focusedAsItAppeared.length === 0) focusedAsItAppeared.push(document.activeElement === card)
    })
    watch.observe(document.body, { childList: true, subtree: true })
    await openCard()
    watch.disconnect()
    expect(focusedAsItAppeared).toEqual([true])
  })

  it('Cancel drops the card, sends nothing more, and puts focus back on the button', async () => {
    const mock = server({ ok: true, card: CARD, cautions: [] })
    render(<SwapNow {...props} onSaved={vi.fn()} />)
    fireEvent.click(within(await openCard()).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Swap now' })).toHaveFocus()
    expect(mock).toHaveBeenCalledTimes(1)
  })

  it('a lost reply keeps the card: it may have saved, so it never says nothing changed', async () => {
    const onSaved = vi.fn()
    const mock = server({ ok: true, card: CARD, cautions: [] }, new Error('offline'), { ok: true, status: 'already_executed', message: 'Done.' })
    render(<SwapNow {...props} onSaved={onSaved} />)
    const card = await openCard()
    fireEvent.click(within(card).getByRole('button', { name: 'Confirm swap' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('No answer yet.')
    expect(card).not.toHaveTextContent(/nothing (was )?change/i)
    expect(within(card).queryByRole('button', { name: 'Cancel' })).toBeNull()

    await act(async () => void fireEvent.click(within(card).getByRole('button', { name: 'Confirm swap' })))
    expect(sent(mock, 2).body).toEqual({ token: 'signed-token' })
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('words a refusal for the reader, and offers a retry only when trying again could help', async () => {
    server({ ok: false, code: 'started', players: ['Dalton Kincaid'] })
    const { unmount } = render(<SwapNow {...props} onSaved={vi.fn()} onStale={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Swap now' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too late for this one: the game has started for Dalton Kincaid.')
    expect(screen.queryByRole('button')).toBeNull()
    unmount()

    server({ ok: false, code: 'unavailable' })
    render(<SwapNow {...props} onSaved={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Swap now' }))
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('a lineup that changed since the page loaded offers a refresh, on either tap', async () => {
    const onStale = vi.fn()
    server({ ok: true, card: CARD, cautions: [] }, { ok: false, status: 'refused', code: 'changed', message: 'Your lineup changed after Chimmy made this card.' })
    render(<SwapNow {...props} onSaved={vi.fn()} onStale={onStale} />)
    fireEvent.click(within(await openCard()).getByRole('button', { name: 'Confirm swap' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Your lineup changed since this swap was worked out, so nothing was saved.')
    // Chimmy's own sentence never reaches this card.
    expect(alert).not.toHaveTextContent('Chimmy')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(onStale).toHaveBeenCalledTimes(1)
  })

  it('says so when signed out, tapping too fast, or holding an expired card', async () => {
    for (const [proposal, confirms, text] of [
      [reply({ ok: false, error: 'UNAUTHENTICATED' }, 401), [], 'Sign in again'],
      [reply({ error: 'rate' }, 429), [], 'Wait a minute'],
      [{ ok: true, card: CARD, cautions: [] }, [{ ok: false, status: 'expired', message: 'x' }], 'That swap waited too long'],
    ] as const) {
      server(proposal, ...confirms)
      const { unmount } = render(<SwapNow {...props} onSaved={vi.fn()} />)
      if (confirms.length) fireEvent.click(within(await openCard()).getByRole('button', { name: 'Confirm swap' }))
      else fireEvent.click(screen.getByRole('button', { name: 'Swap now' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(text)
      unmount()
    }
  })

  it('reads in Spanish from first tap to saved', async () => {
    window.localStorage.setItem('af_lang', 'es')
    const onSaved = vi.fn()
    server({ ok: true, card: CARD, cautions: CAUTIONS }, { ok: true, status: 'executed', message: 'Done — started Tucker Kraft.' })
    render(
      <LanguageProviderClient>
        <SwapNow {...props} onSaved={onSaved} />
      </LanguageProviderClient>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Cambiar ahora' }))
    const card = await screen.findByRole('group', { name: 'Confirma tu cambio de la semana 4' })
    expect(card).not.toHaveTextContent(/Questionable|Start|Bench|Confirm swap/)
    await act(async () => void fireEvent.click(within(card).getByRole('button', { name: 'Confirmar cambio' })))
    expect(onSaved).toHaveBeenCalledWith('Guardado. Tucker Kraft es titular en lugar de Dalton Kincaid en la semana 4.')
  })

  it('has its own words, in both languages, for every way the server can refuse', () => {
    const codes: Record<LineupRefusalCode, true> = {
      unavailable: true, not_member: true, imported: true, no_team: true, not_on_roster: true, not_switched: true, eliminated: true, best_ball: true,
      locked: true, started: true, needs_save: true, already_set: true, no_fit: true, changed: true, week_moved: true, not_saved: true,
    }
    for (const code of Object.keys(codes) as LineupRefusalCode[]) {
      const en = swapNowMessages.en.refusal(code, 'A, B')
      const es = swapNowMessages.es.refusal(code, 'A, B')
      expect(en.length).toBeGreaterThan(20)
      expect(es).not.toBe(en)
      expect(`${en} ${es}`).not.toMatch(/Chimmy|the user/)
    }
    // A code this page is too old to know still gets a sentence.
    expect(swapNowMessages.en.refusal('new_rule' as LineupRefusalCode, '')).toBe(swapNowMessages.en.refusal('unavailable', ''))
  })
})

describe('LeagueCalls', () => {
  const swap = { startId: 'kraft', startName: 'Tucker Kraft', benchId: 'kincaid', benchName: 'Dalton Kincaid' }
  const sit = { kind: 'sit', tone: 'bad', headline: 'Sit him — start Tucker Kraft', why: 'He is ruled out.', swap } as const
  const NATIVE: LeagueCall = { leagueId: 'N1', leagueName: 'My AF League', platform: 'manual', swapRosterId: 'r1', ...sit }
  const ESPN: LeagueCall = { leagueId: 'E1', leagueName: 'The League', platform: 'espn', swapRosterId: null, ...sit }
  const row = (name: string) => screen.getAllByRole('listitem').find((li) => li.textContent?.includes(name))!

  it('offers Swap now only where AllFantasy sets the lineup, and the note says which is which', () => {
    const { rerender } = render(<LeagueCalls calls={[NATIVE, ESPN]} playerName="Dalton Kincaid" />)
    expect(within(row('My AF League')).getByRole('button', { name: 'Swap now' })).toBeInTheDocument()
    expect(within(row('The League')).queryByRole('button', { name: 'Swap now' })).toBeNull()
    expect(screen.getByText(/“Swap now” sets a lineup that runs on AllFantasy/)).toBeInTheDocument()

    rerender(<LeagueCalls calls={[ESPN]} playerName="Dalton Kincaid" />)
    expect(screen.queryByText(/Swap now/)).toBeNull()
  })

  it('no button on a questionable hold: the advice there is to keep him in', () => {
    render(<LeagueCalls calls={[{ ...NATIVE, kind: 'hold', tone: 'warn', headline: 'Keep him in — have Tucker Kraft ready' }]} playerName="Dalton Kincaid" />)
    expect(screen.queryByRole('button', { name: 'Swap now' })).toBeNull()
  })

  it('after a save: says so, takes the button away, re-reads the page, and keeps the note when the call changes', async () => {
    server({ ok: true, card: CARD, cautions: [] }, { ok: true, status: 'executed', message: 'Done.' })
    const onLineupChanged = vi.fn()
    const view = (call: LeagueCall) => <LeagueCalls calls={[call]} playerName="Dalton Kincaid" onLineupChanged={onLineupChanged} />
    const { rerender } = render(view(NATIVE))
    fireEvent.click(within(await openCard()).getByRole('button', { name: 'Confirm swap' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Saved. Tucker Kraft starts over Dalton Kincaid in week 4.')
    expect(screen.getByRole('status')).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Swap now' })).toBeNull()
    expect(onLineupChanged).toHaveBeenCalledTimes(1)

    rerender(view({ ...NATIVE, kind: 'hold', tone: 'none', headline: 'Bench is right', why: 'He is ruled out.', swap: null }))
    expect(screen.getByRole('status')).toHaveTextContent('Saved.')

    // A different swap later is a new decision, so its button comes back.
    rerender(view({ ...NATIVE, swap: { ...swap, startId: 'other', startName: 'Someone Else' } }))
    expect(screen.getByRole('button', { name: 'Swap now' })).toBeInTheDocument()
  })
})
