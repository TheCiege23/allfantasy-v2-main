/** The old downsizing tool's address says where teams are removed, and offers nothing that writes. */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const lang = vi.hoisted(() => ({ current: 'en' }))
vi.mock('next/navigation', () => ({ useParams: () => ({ leagueId: 'L 1' }) }))
vi.mock('@/components/i18n/useMessages', async () => {
  const { messagesFor } = await import('@/lib/i18n/messages')
  return { useMessages: (set: Parameters<typeof messagesFor>[0]) => messagesFor(set, lang.current as never) }
})

import RemoveTeamsGuidePage from '@/app/league/[leagueId]/downsize/page'

const calls: Array<{ url: string; method: string }> = []
function answer(...replies: Array<{ ok: boolean; body?: unknown }>) {
  calls.length = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET' })
    const reply = replies[Math.min(calls.length, replies.length) - 1]!
    return { ok: reply.ok, status: reply.ok ? 200 : 500, json: async () => reply.body }
  }))
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); lang.current = 'en' })

describe('/league/[leagueId]/downsize', () => {
  it('🛑 sends a hosted league to League settings and never posts', async () => {
    answer({ ok: true, body: { hosted: true, dynasty: true, platform: null } })
    render(<RemoveTeamsGuidePage />)
    const link = await screen.findByTestId('remove-teams-open-settings')
    expect(link.getAttribute('href')).toBe('/league/L%201?view=settings&settingsPanel=general')
    // The names it gives are the names on that screen.
    const { translationsEn } = await import('@/lib/i18n/translations-en')
    expect(screen.getByTestId('remove-teams-guide').textContent).toContain(`${translationsEn['lsHub.tab.general']} › ${translationsEn['lsHub.gen.teamCount']}`)
    expect(screen.queryAllByRole('button')).toEqual([])
    expect(calls).toEqual([{ url: '/api/leagues/L%201/downsize', method: 'GET' }])
  })

  it('gives a redraft league the rule it has, not the dynasty one', async () => {
    answer({ ok: true, body: { hosted: true, dynasty: false, platform: null } })
    render(<RemoveTeamsGuidePage />)
    await screen.findByTestId('remove-teams-open-settings')
    expect(screen.getByTestId('remove-teams-guide').textContent).toContain('before drafting: only empty seats can be removed')
    expect(screen.getByTestId('remove-teams-guide').textContent).not.toMatch(/dispersal|rookie/)
  })

  it('names the site that runs an imported league', async () => {
    answer({ ok: true, body: { hosted: false, dynasty: true, platform: 'Sleeper' } })
    render(<RemoveTeamsGuidePage />)
    await screen.findByText('This league runs on Sleeper. Remove the teams there, and AllFantasy picks up the change.')
    expect(screen.queryByTestId('remove-teams-open-settings')).toBeNull()
  })

  it('says so when it cannot load, and tries again', async () => {
    answer({ ok: false }, { ok: true, body: { hosted: true, dynasty: true, platform: null } })
    render(<RemoveTeamsGuidePage />)
    expect((await screen.findByRole('alert')).textContent).toBe('We could not open this league. Try again.')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.getByTestId('remove-teams-open-settings')).toBeTruthy())
  })

  it('reads in Spanish', async () => {
    lang.current = 'es'
    answer({ ok: true, body: { hosted: true, dynasty: true, platform: null } })
    render(<RemoveTeamsGuidePage />)
    expect((await screen.findByTestId('remove-teams-open-settings')).textContent).toBe('Abrir configuración de la liga')
    expect(screen.getByRole('heading').textContent).toBe('Quitar equipos')
  })
})
