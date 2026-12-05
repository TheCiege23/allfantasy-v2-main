import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueHealthCard } from '@/components/league-settings/hub/LeagueHealthCard'

/**
 * Two additions to the league-health meter (2026-12-02):
 *   - between seasons, an AllFantasy league can ask "back next season?" in league chat and see the count here;
 *   - an imported league can be refreshed from its host, and the meter re-reads the new sync.
 */
type Call = { url: string; method: string; body: unknown }
let calls: Call[]
let summary: Record<string, unknown>
let postReply: { ok: boolean; body: unknown }

beforeEach(() => {
  calls = []
  postReply = { ok: true, body: {} }
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    calls.push({ url: String(input), method, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (method === 'POST') return { ok: postReply.ok, status: postReply.ok ? 200 : 400, json: async () => postReply.body }
    return { ok: true, status: 200, json: async () => summary }
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const offseason = (returnPoll: unknown) => ({
  source: { kind: 'native' }, format: 'redraft', phase: 'not_in_season', openTeams: 0, managers: [], managersRead: false, returnPoll,
  score: { available: false, reason: 'The league is between seasons.' },
})

describe('back next season?', () => {
  it('asks once, and shows the count the poll comes back with', async () => {
    summary = offseason(null)
    postReply = { ok: true, body: { ok: true, started: true, poll: { open: true, closesAt: '2026-12-16T00:00:00Z', back: 0, maybe: 0, out: 0, waiting: 11, messageId: 'm1' } } }
    const onOpenTab = vi.fn()
    render(<LeagueHealthCard leagueId="L1" onOpenTab={onOpenTab} />)
    fireEvent.click(await screen.findByTestId('hub-health-return-ask'))
    await waitFor(() => expect(screen.getByTestId('hub-health-return-tally').textContent).toBe('0 back · 0 not sure · 0 out · 11 have not answered'))
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: '/api/commissioner/leagues/L1/health-summary', body: { returnPoll: 'start' } })
    fireEvent.click(screen.getByTestId('hub-health-return-open'))
    expect(onOpenTab).toHaveBeenCalledWith('league_chat')
  })

  it('an open poll shows its tally on load; a closed one offers to ask again', async () => {
    summary = offseason({ open: false, closesAt: '2026-11-01T00:00:00Z', back: 8, maybe: 1, out: 2, waiting: 1, messageId: 'm1' })
    render(<LeagueHealthCard leagueId="L1" />)
    await waitFor(() => expect(screen.getByTestId('hub-health-return-tally').textContent).toBe('8 back · 1 not sure · 2 out · 1 has not answered · poll closed'))
    expect(screen.getByTestId('hub-health-return-ask').textContent).toBe('Ask again')
  })

  it('a refusal is shown, not swallowed', async () => {
    summary = offseason(null)
    postReply = { ok: false, body: { error: 'The poll did not post. Try again.' } }
    render(<LeagueHealthCard leagueId="L1" />)
    fireEvent.click(await screen.findByTestId('hub-health-return-ask'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The poll did not post. Try again.'))
  })

  it('an imported league is not offered the poll: its chat is on the host', async () => {
    summary = { ...offseason(null), source: { kind: 'imported', platform: 'sleeper', syncedAt: null } }
    render(<LeagueHealthCard leagueId="L1" imported />)
    await screen.findByTestId('hub-health-offseason')
    expect(screen.queryByTestId('hub-health-return-poll')).toBeNull()
  })

  it('before its first season: ready for the draft, not "next season", and no one to ask back', async () => {
    summary = { ...offseason(null), firstSeason: true, openTeams: 2 }
    render(<LeagueHealthCard leagueId="L1" />)
    const note = await screen.findByTestId('hub-health-offseason')
    expect(note.textContent).toContain('Get the league ready for the draft')
    expect(screen.getByTestId('hub-health-open-teams').textContent).toContain('Fill them before the draft')
    expect(document.body.textContent).not.toMatch(/next season/i)
    expect(screen.queryByTestId('hub-health-return-poll')).toBeNull()
  })
})

describe('refresh from the host', () => {
  const imported = {
    source: { kind: 'imported', platform: 'sleeper', syncedAt: new Date(Date.now() - 3 * 86_400_000).toISOString() },
    score: { available: true, score: 70, status: 'healthy', summary: '', confidencePct: 80, activeManagers: 10, totalManagers: 12, sub: { activity: 70, participation: null, fairness: 70, sustainability: 70 }, history: [] },
    managers: [], managersRead: true,
  }

  it('re-syncs the league, then reads the meter again', async () => {
    summary = imported
    render(<LeagueHealthCard leagueId="L1" imported resync={{ provider: 'sleeper', sourceId: '118' }} />)
    const button = await screen.findByTestId('hub-health-refresh')
    expect(button.textContent).toBe('Refresh from Sleeper')
    const before = calls.filter((c) => c.url.endsWith('/health-summary') && c.method === 'GET').length
    fireEvent.click(button)
    await waitFor(() => expect(screen.getByTestId('hub-health-refresh-note').textContent).toBe('Refreshed. The score is read from the new sync.'))
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: '/api/leagues/import/resync', body: { provider: 'sleeper', sourceId: '118' } })
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/health-summary') && c.method === 'GET').length).toBe(before + 1))
  })

  it('no button without the host details, and none for an AllFantasy league', async () => {
    summary = imported
    const { unmount } = render(<LeagueHealthCard leagueId="L1" imported />)
    await screen.findByTestId('hub-health-source')
    expect(screen.queryByTestId('hub-health-refresh')).toBeNull()
    unmount()
    summary = { ...imported, source: { kind: 'native' } }
    render(<LeagueHealthCard leagueId="L1" resync={{ provider: 'sleeper', sourceId: '118' }} />)
    await screen.findByTestId('hub-health-source')
    expect(screen.queryByTestId('hub-health-refresh')).toBeNull()
  })
})
