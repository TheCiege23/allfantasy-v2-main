/** The "What runs itself" section both commissioner screens draw (components/league-settings/hub/RunsItself.tsx). */
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => ({
  ...(await original<typeof import('@/components/i18n/LanguageProviderClient')>()),
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => undefined }),
}))
vi.mock('@/components/league/AutomaticChangesLog', () => ({ AutomaticChangesLog: () => <div data-testid="changes-log" /> }))

import { previewRunsItself } from '@/app/e2e/league-settings-hub/runsItselfFixture'
import { RunsItselfChores, RunsItselfDone, useRunsItself } from '@/components/league-settings/hub/RunsItself'
import type { Chore, RunsItselfView } from '@/lib/commissioner-hub/runsItself'

const READ = '/api/leagues/L1/runs-itself'
type Call = { url: string; method: string; body: unknown }
let calls: Call[]
let view: RunsItselfView
/** What a save answers; the next read then shows it. */
let save: (c: Call) => { status: number; body?: unknown }

beforeEach(() => {
  h.language = 'en'
  calls = []
  view = previewRunsItself({ host: null })
  save = () => ({ status: 200 })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined }
    calls.push(call)
    if (call.url === READ) return new Response(JSON.stringify(view), { status: 200 })
    const r = save(call)
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status })
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function Section({ onOptions, onChanged }: { onOptions?: (c: Chore) => boolean; onChanged?: () => void }) {
  const run = useRunsItself('L1', true)
  return (
    <>
      <RunsItselfDone leagueId="L1" run={run} />
      <RunsItselfChores run={run} onOptions={onOptions} onChanged={onChanged} />
    </>
  )
}
const saves = () => calls.filter((c) => c.url !== READ)
const sw = (name: string) => screen.getByRole('switch', { name }) as HTMLButtonElement
const setState = (key: string, state: Chore['state']) => {
  view = { ...view, chores: view.chores.map((c) => (c.key === key ? { ...c, state } : c)) }
}

describe('what AllFantasy did', () => {
  it('four lines, then the rest on request, each with its day', async () => {
    render(<Section />)
    const done = await screen.findByTestId('runs-itself-done')
    expect(view.done.length).toBeGreaterThan(4)
    expect(within(done).getAllByRole('listitem')).toHaveLength(4)
    expect(done.querySelector('time')?.textContent).toMatch(/^\w{3}, Dec \d+$/)
    fireEvent.click(within(done).getByRole('button', { name: `Show ${view.done.length - 4} more` }))
    expect(within(done).getAllByRole('listitem')).toHaveLength(view.done.length)
  })

  it('a quiet week says so; an imported league has no lineup changes of ours to undo', async () => {
    view = { ...previewRunsItself({ host: 'Sleeper' }), done: [] }
    render(<Section />)
    expect(await screen.findByText('Nothing this week. What AllFantasy does for you shows up here.')).toBeTruthy()
    expect(screen.queryByTestId('changes-log')).toBeNull()
  })

  it('a read that fails offers another go', async () => {
    const ok = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    render(<Section />)
    const retry = (await screen.findAllByRole('button', { name: 'Try again' }))[0]
    vi.stubGlobal('fetch', ok)
    fireEvent.click(retry)
    expect(await screen.findByTestId('runs-itself-done')).toBeTruthy()
  })
})

describe('a switch', () => {
  it('sends its own request, moves at once, and the page is read again', async () => {
    const onChanged = vi.fn()
    render(<Section onChanged={onChanged} />)
    await screen.findByTestId('runs-itself-chores')
    save = () => { setState('chimmy_speaks_up', 'off'); return { status: 200 } }
    expect(sw('Chimmy speaks up in league chat').getAttribute('aria-checked')).toBe('true')
    fireEvent.click(sw('Chimmy speaks up in league chat'))
    expect(sw('Chimmy speaks up in league chat').getAttribute('aria-checked')).toBe('false')
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    expect(saves()).toEqual([{ url: '/api/league/settings', method: 'PATCH', body: { leagueId: 'kn-2026', settingsMerge: { chimmySpeaksUp: false } } }])
    expect(sw('Chimmy speaks up in league chat').getAttribute('aria-checked')).toBe('false')
  })

  it('goes back and says why, on its own row, when the save is refused', async () => {
    const onChanged = vi.fn()
    render(<Section onChanged={onChanged} />)
    await screen.findByTestId('runs-itself-chores')
    save = () => ({ status: 403, body: { error: 'Only the head commissioner can change this.' } })
    fireEvent.click(sw('Chimmy speaks up in league chat'))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Only the head commissioner can change this.')
    expect(screen.getByTestId('chore-chimmy_speaks_up').contains(alert)).toBe(true)
    await waitFor(() => expect(sw('Chimmy speaks up in league chat').getAttribute('aria-checked')).toBe('true'))
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('one save at a time: the others wait, because a message switch sends every message setting back', async () => {
    let answer: (r: Response) => void = () => undefined
    const read = globalThis.fetch
    render(<Section />)
    await screen.findByTestId('runs-itself-chores')
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      init?.method && init.method !== 'GET' ? new Promise<Response>((r) => { answer = r }) : read(input, init)))
    fireEvent.click(sw('Chimmy speaks up in league chat'))
    expect(screen.getAllByRole('switch').every((b) => (b as HTMLButtonElement).disabled)).toBe(true)
    await act(async () => answer(new Response('{}', { status: 200 })))
    await waitFor(() => expect(screen.getAllByRole('switch').some((b) => (b as HTMLButtonElement).disabled)).toBe(false))
  })

  it('"More choices" stays here when this screen has them, and is a link when it does not', async () => {
    const onOptions = vi.fn((c: Chore) => c.key === 'auto_subs')
    render(<Section onOptions={onOptions} />)
    await screen.findByTestId('runs-itself-chores')
    expect(fireEvent.click(screen.getByRole('link', { name: 'Auto-subs: More choices' }))).toBe(false)
    const away = screen.getByRole('link', { name: 'Watch for tanking: More choices' })
    expect(away.getAttribute('href')).toBe('/league/kn-2026/commissioner/integrity')
    fireEvent.click(away)
    expect(onOptions).toHaveBeenCalledTimes(2)
  })
})

describe('the one button', () => {
  it('names what it turns on, and sends one request for each', async () => {
    render(<Section />)
    const button = await screen.findByTestId('runs-itself-recommended')
    const n = view.recommended.length
    expect(n).toBeGreaterThan(1)
    expect(button.textContent).toBe(`Turn on ${n} more we recommend`)
    expect(button.parentElement?.textContent).toContain('Watch for tanking')
    save = () => { view = { ...view, recommended: [] }; return { status: 200 } }
    fireEvent.click(button)
    await waitFor(() => expect(screen.queryByTestId('runs-itself-recommended')).toBeNull())
    expect(saves()).toHaveLength(n)
  })

  it('says how many of them saved when one did not', async () => {
    render(<Section />)
    const n = view.recommended.length
    save = (c) => ({ status: c.url.endsWith('/integrity') ? 500 : 200 })
    fireEvent.click(await screen.findByTestId('runs-itself-recommended'))
    expect((await screen.findByRole('alert')).textContent).toBe(`${n - 1} of ${n} turned on. Try again for the rest.`)
  })
})

describe('without AF Commissioner', () => {
  it('the paid chores are one line with one link, never switches that refuse', async () => {
    view = previewRunsItself({ host: null, plan: false })
    render(<Section />)
    const locked = await screen.findByTestId('runs-itself-locked')
    const paid = view.chores.filter((c) => c.state === 'needs_plan')
    expect(paid.length).toBeGreaterThan(2)
    expect(locked.textContent).toContain(`${paid.length} more with AF Commissioner`)
    expect(within(locked).queryByRole('switch')).toBeNull()
    for (const c of paid) expect(screen.queryByTestId(`chore-${c.key}`)).toBeNull()
    expect(screen.getAllByRole('link', { name: 'See AF Commissioner' })).toHaveLength(1)
  })
})

it('reads in Spanish', async () => {
  h.language = 'es'
  render(<Section />)
  await screen.findByTestId('runs-itself-chores')
  expect(screen.getByText('Siempre activo')).toBeTruthy()
  expect(sw('Vigilar el tanking')).toBeTruthy()
  expect(screen.getByTestId('runs-itself-recommended').textContent).toMatch(/^Activar \d más que recomendamos$/)
})
