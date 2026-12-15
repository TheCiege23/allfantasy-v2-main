// @vitest-environment jsdom
/**
 * Record Book › League Docs and Lore (components/league-settings/hub/LeagueDocs.tsx): every member
 * reads; a commissioner also writes, edits and deletes in the same card.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))

import { LeagueDocs } from '@/components/league-settings/hub/LeagueDocs'
import type { LeagueDoc, LeagueDocsView } from '@/lib/league-docs/leagueDocs'

const AT = '2026-09-02T15:00:00.000Z'
const BYLAWS: LeagueDoc = { id: 'd1', kind: 'doc', title: 'League bylaws', body: 'Dues are $50.\nNo tanking.', createdAt: AT, updatedAt: AT }
const LORE: LeagueDoc = { id: 'd2', kind: 'lore', title: 'The 2025 punishment', body: 'Last place sat the SAT.', createdAt: AT, updatedAt: AT }
const view = (over: Partial<LeagueDocsView> = {}): LeagueDocsView => ({ docs: [BYLAWS, LORE], canEdit: false, remaining: 28, ...over })

type Call = { url: string; method: string; body: unknown }
let calls: Call[] = []
let answer: (call: Call) => { status: number; body: unknown }

beforeEach(() => {
  calls = []
  answer = () => ({ status: 200, body: view() })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call: Call = { url: String(url), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined }
      calls.push(call)
      const a = answer(call)
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  h.language = 'en'
})

describe('reading', () => {
  it('loads the league’s docs from its own endpoint and groups them as Docs and Lore', async () => {
    render(<LeagueDocs leagueId="lg 1" />)
    expect(screen.getByLabelText('Loading the league’s docs')).toBeTruthy()
    const docs = await screen.findByRole('region', { name: 'Docs' })
    expect(calls[0]).toMatchObject({ url: '/api/leagues/lg%201/docs', method: 'GET' })
    expect(within(docs).getByText('League bylaws')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Lore' })).getByText('The 2025 punishment')).toBeTruthy()
  })

  it('🛑 draws a doc as text, never as HTML: pasted markup shows as the characters typed', async () => {
    const hostile = { ...BYLAWS, body: '<img src=x onerror="window.__pwned=1"><b>bold</b>' }
    render(<LeagueDocs leagueId="lg" preload={view({ docs: [hostile] })} />)
    const body = screen.getByText(hostile.body)
    expect(body.querySelector('img')).toBeNull()
    expect(body.querySelector('b')).toBeNull()
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
  })

  it('a member sees no way to write, edit or delete', () => {
    render(<LeagueDocs leagueId="lg" preload={view()} />)
    expect(screen.queryByRole('button', { name: 'Write a doc' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Edit / })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Delete / })).toBeNull()
  })

  it('says so when there is nothing yet, differently for a member and for a commissioner', () => {
    const { unmount } = render(<LeagueDocs leagueId="lg" preload={view({ docs: [] })} />)
    expect(screen.getByText('Your commissioner has not written any docs yet.')).toBeTruthy()
    unmount()
    render(<LeagueDocs leagueId="lg" preload={view({ docs: [], canEdit: true })} />)
    expect(screen.getByTestId('hub-league-docs-empty').textContent).toContain('Write the league’s rules once')
    expect(screen.getByRole('button', { name: 'Write a doc' })).toBeTruthy()
  })

  it('says so and retries when the docs cannot be loaded', async () => {
    answer = () => ({ status: 500, body: { error: 'boom' } })
    render(<LeagueDocs leagueId="lg" />)
    expect((await screen.findByRole('alert')).textContent).toBe('The league’s docs could not be loaded.')
    answer = () => ({ status: 200, body: view() })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('League bylaws')).toBeTruthy()
  })

  it('in Spanish', () => {
    h.language = 'es'
    render(<LeagueDocs leagueId="lg" preload={view({ canEdit: true })} />)
    expect(screen.getByRole('region', { name: 'Documentos' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Historias' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Escribir un documento' })).toBeTruthy()
  })
})

describe('a commissioner', () => {
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

  it('🛑 writes a doc: the words typed are what is sent, and the new doc appears', async () => {
    const made: LeagueDoc = { id: 'd3', kind: 'lore', title: 'Draft day', body: 'Always at Sal’s.', createdAt: AT, updatedAt: AT }
    answer = (c) => (c.method === 'POST' ? { status: 201, body: { doc: made } } : { status: 200, body: view() })
    render(<LeagueDocs leagueId="lg-9" preload={view({ canEdit: true })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Write a doc' }))
    expect(document.activeElement).toBe(screen.getByLabelText('Title'))
    type('Title', 'Draft day')
    type('Type', 'lore')
    type('Text', 'Always at Sal’s.')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved.'))
    expect(calls).toEqual([{ url: '/api/leagues/lg-9/docs', method: 'POST', body: { kind: 'lore', title: 'Draft day', body: 'Always at Sal’s.' } }])
    expect(within(screen.getByRole('region', { name: 'Lore' })).getByText('Draft day')).toBeTruthy()
    expect(screen.queryByRole('form')).toBeNull()
  })

  it('is told what is wrong before anything is sent', () => {
    render(<LeagueDocs leagueId="lg" preload={view({ canEdit: true })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Write a doc' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert').textContent).toBe('Give the doc a title.')
    type('Title', 'T')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert').textContent).toBe('Write something before saving.')
    expect(calls).toHaveLength(0)
  })

  it('🛑 keeps what was typed when the save fails', async () => {
    answer = (c) => (c.method === 'POST' ? { status: 500, body: { error: 'boom' } } : { status: 200, body: view() })
    render(<LeagueDocs leagueId="lg" preload={view({ canEdit: true })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Write a doc' }))
    type('Title', 'Payouts')
    type('Text', 'Winner takes 70%.')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('That did not save.'))
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Payouts')
    expect((screen.getByLabelText('Text') as HTMLTextAreaElement).value).toBe('Winner takes 70%.')
  })

  it('edits a doc in place, starting from its current words', async () => {
    const saved = { ...BYLAWS, body: 'Dues are $60.' }
    answer = (c) => (c.method === 'PATCH' ? { status: 200, body: { doc: saved } } : { status: 200, body: view() })
    render(<LeagueDocs leagueId="lg" preload={view({ canEdit: true })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit League bylaws' }))
    expect((screen.getByLabelText('Text') as HTMLTextAreaElement).value).toBe('Dues are $50.\nNo tanking.')
    type('Text', 'Dues are $60.')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByText('Dues are $60.')).toBeTruthy())
    expect(calls[0]).toEqual({ url: '/api/leagues/lg/docs', method: 'PATCH', body: { id: 'd1', kind: 'doc', title: 'League bylaws', body: 'Dues are $60.' } })
  })

  it('🛑 deletes only after a second, named confirmation; Cancel deletes nothing', async () => {
    answer = (c) => (c.method === 'DELETE' ? { status: 200, body: { ok: true } } : { status: 200, body: view() })
    render(<LeagueDocs leagueId="lg" preload={view({ canEdit: true })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete The 2025 punishment' }))
    expect(calls).toHaveLength(0)
    const ask = screen.getByRole('group', { name: 'Delete “The 2025 punishment”? This cannot be undone.' })
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }))
    expect(calls).toHaveLength(0)
    expect(screen.getByText('The 2025 punishment')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Delete The 2025 punishment' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete it' }))
    await waitFor(() => expect(screen.queryByText('The 2025 punishment')).toBeNull())
    expect(calls).toEqual([{ url: '/api/leagues/lg/docs?id=d2', method: 'DELETE', body: undefined }])
    expect(screen.getByText('League bylaws')).toBeTruthy()
  })

  it('cannot write another once the league is at its limit', () => {
    render(<LeagueDocs leagueId="lg" preload={view({ canEdit: true, remaining: 0 })} />)
    expect(screen.queryByRole('button', { name: 'Write a doc' })).toBeNull()
    expect(screen.getByText('This league has its 30 docs. Delete one to write another.')).toBeTruthy()
  })
})
