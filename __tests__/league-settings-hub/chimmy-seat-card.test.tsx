/**
 * Step 4c: the Chimmy Intelligence card under Commissioner Tools › Member Settings. Pins what it shows and sends.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: 'en' }) }))

import { ChimmySeatCard } from '@/components/league-settings/hub/ChimmySeatCard'

const PERSONALITIES = [{ id: 'BALANCED', label: 'Balanced' }, { id: 'ZERO_RB', label: 'Zero RB' }]
const RUNNING = { personality: 'ZERO_RB', label: 'Zero RB', summary: 'Waits on running backs.', trades: 'answer', waivers: true, lineups: true }

function stub(chimmy: typeof RUNNING | null, opts: { entitled?: boolean; native?: boolean; formerManager?: boolean; postStatus?: number; postBody?: unknown } = {}) {
  const posts: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'POST') {
      posts.push(JSON.parse(init.body ?? '{}'))
      return { ok: (opts.postStatus ?? 200) < 400, status: opts.postStatus ?? 200, json: async () => opts.postBody ?? {} }
    }
    return { ok: true, status: 200, json: async () => ({
      native: opts.native ?? true, autopilotEntitled: opts.entitled ?? true, chimmyPersonalities: PERSONALITIES,
      teams: [{ rosterId: 'r1', emptySeat: true, formerManager: opts.formerManager, chimmy }],
    }) }
  }))
  return posts
}

afterEach(() => { vi.unstubAllGlobals(); cleanup() })

describe('ChimmySeatCard', () => {
  it('off: Random is the default personality, and handing the team over sends win_now with it', async () => {
    const posts = stub(null)
    const r = render(<ChimmySeatCard leagueId="L" rosterId="r1" teamName="Team 4" />)
    const select = (await r.findByTestId('cmt-chimmy-personality')) as HTMLSelectElement
    expect(select.value).toBe('random')
    expect(select.options[0]!.textContent).toBe('🎲 Random')
    fireEvent.click(r.getByTestId('cmt-chimmy-on'))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ rosterId: 'r1', autopilot: 'win_now', personality: 'random' })
  })

  it('off: a chosen personality is sent instead', async () => {
    const posts = stub(null)
    const r = render(<ChimmySeatCard leagueId="L" rosterId="r1" teamName="Team 4" />)
    fireEvent.change(await r.findByTestId('cmt-chimmy-personality'), { target: { value: 'ZERO_RB' } })
    fireEvent.click(r.getByTestId('cmt-chimmy-on'))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ personality: 'ZERO_RB' })
  })

  it('off: offers the former manager’s history only for a team somebody left, and never as the default', async () => {
    stub(null)
    const open = render(<ChimmySeatCard leagueId="L" rosterId="r1" teamName="Team 4" />)
    expect([...((await open.findByTestId('cmt-chimmy-personality')) as HTMLSelectElement).options].map((o) => o.value)).toEqual(['random', 'BALANCED', 'ZERO_RB'])
    cleanup()

    const posts = stub(null, { formerManager: true })
    const left = render(<ChimmySeatCard leagueId="L" rosterId="r1" teamName="Team 4" />)
    const select = (await left.findByTestId('cmt-chimmy-personality')) as HTMLSelectElement
    expect(select.value).toBe('random')
    fireEvent.change(select, { target: { value: 'former_manager_history' } })
    fireEvent.click(left.getByTestId('cmt-chimmy-on'))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ rosterId: 'r1', autopilot: 'win_now', personality: 'former_manager_history' })
  })

  it('on: personality, trades, roster moves and lineups each send their own change; the switch takes Chimmy off', async () => {
    const posts = stub(RUNNING)
    const r = render(<ChimmySeatCard leagueId="L" rosterId="r1" teamName="Team 4" />)
    const personality = (await r.findByTestId('cmt-chimmy-personality')) as HTMLSelectElement
    expect(personality.value).toBe('ZERO_RB')
    expect(r.getByText('Waits on running backs.')).toBeTruthy()
    fireEvent.change(personality, { target: { value: 'random' } })
    await waitFor(() => expect(posts).toHaveLength(1))
    fireEvent.change(r.getByTestId('cmt-chimmy-trades'), { target: { value: 'answer_and_send' } })
    await waitFor(() => expect(posts).toHaveLength(2))
    fireEvent.click(r.getByTestId('cmt-chimmy-waivers'))
    await waitFor(() => expect(posts).toHaveLength(3))
    fireEvent.click(r.getByTestId('cmt-chimmy-lineups'))
    await waitFor(() => expect(posts).toHaveLength(4))
    fireEvent.click(r.getByTestId('cmt-chimmy-switch'))
    await waitFor(() => expect(posts).toHaveLength(5))
    expect(posts).toEqual([
      { rosterId: 'r1', personality: 'random' },
      { rosterId: 'r1', trades: 'answer_and_send' },
      { rosterId: 'r1', actions: { waivers: false } },
      { rosterId: 'r1', actions: { lineups: false } },
      { rosterId: 'r1', autopilot: null },
    ])
  })

  it('a refusal (e.g. over the free limit) shows the server’s reason', async () => {
    stub(null, { entitled: false, postStatus: 402, postBody: { error: 'Chimmy runs 1 team for free. AF Pro or AF Supreme lets it run up to 4.' } })
    const r = render(<ChimmySeatCard leagueId="L" rosterId="r1" teamName="Team 4" />)
    fireEvent.click(await r.findByTestId('cmt-chimmy-on'))
    await r.findByText('Chimmy runs 1 team for free. AF Pro or AF Supreme lets it run up to 4.')
  })

  it('a league AllFantasy does not run shows nothing', async () => {
    stub(null, { native: false })
    const r = render(<ChimmySeatCard leagueId="L" rosterId="r1" teamName="Team 4" />)
    await waitFor(() => expect((globalThis.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(1))
    expect(r.queryByTestId('cmt-chimmy')).toBeNull()
  })
})
