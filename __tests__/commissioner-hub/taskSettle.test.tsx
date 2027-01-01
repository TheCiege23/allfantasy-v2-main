/** Done / Hide on a to-do card, and the check of one league as its commissioner opens the screen (TaskSettle.tsx). */
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

import { QueueRefresh, TaskSettle, useFreshQueue } from '@/components/core-app/commissioner/TaskSettle'

const URL_L1 = '/api/core/commissioner-queue?league=L1'
type Row = { id: string; status: string; updatedAt: string }
let row: Row | null
let changed: boolean
let refuse: boolean
let patches: Array<Record<string, unknown>>
let reads: number

beforeEach(() => {
  window.sessionStorage.clear()
  refresh.mockReset()
  row = { id: 'w1', status: 'waiting_on_manager', updatedAt: '2026-12-30T10:00:00.000Z' }
  changed = false
  refuse = false
  patches = []
  reads = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe(URL_L1)
    if (init?.method !== 'PATCH') {
      reads++
      return new Response(JSON.stringify({ changed, tasks: row ? [row] : [] }))
    }
    const body = JSON.parse(String(init.body)) as { expectedStatus: string; expectedUpdatedAt: string; status: string }
    patches.push(body)
    // The server's own rule: a save must name the row exactly as it is now.
    if (refuse || body.expectedStatus !== row?.status || body.expectedUpdatedAt !== row.updatedAt) return new Response('{}', { status: 409 })
    row = { ...row, status: body.status, updatedAt: new Date(Date.parse(row.updatedAt) + 1000).toISOString() }
    return new Response('{}')
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const button = (as: 'done' | 'hide') => render(<TaskSettle leagueId="L1" settle={{ id: 'w1', as }} title="Lineup could not score" className="b" />)

describe('taking a card off the list', () => {
  it('Hide archives the row as it stands now, says so in place, and Undo puts back what it was', async () => {
    button('hide')
    fireEvent.click(screen.getByRole('button', { name: 'Hide: Lineup could not score' }))
    expect(await screen.findByText('Hidden.')).toBeTruthy()
    expect(row?.status).toBe('archived')
    fireEvent.click(screen.getByRole('button', { name: 'Undo: Lineup could not score' }))
    await screen.findByRole('button', { name: 'Hide: Lineup could not score' })
    expect(row?.status).toBe('waiting_on_manager')
    expect(patches).toHaveLength(2)
  })

  it('a job the commissioner wrote is Done, not hidden', async () => {
    button('done')
    fireEvent.click(screen.getByRole('button', { name: 'Done: Lineup could not score' }))
    expect(await screen.findByText('Done.')).toBeTruthy()
    expect(row?.status).toBe('completed')
  })

  it.each([['refused', () => { refuse = true }], ['gone', () => { row = null }]])('%s: says it did not save, and the button stays', async (_name, set) => {
    set()
    button('hide')
    fireEvent.click(screen.getByRole('button', { name: 'Hide: Lineup could not score' }))
    expect((await screen.findByRole('alert')).textContent).toBe('That did not save. Try again.')
    expect(screen.getByRole('button', { name: 'Hide: Lineup could not score' })).toBeTruthy()
  })
})

describe('checking the league as the screen opens', () => {
  const Probe = ({ id, onChanged }: { id: string | null; onChanged: () => void }) => {
    useFreshQueue(id, onChanged)
    return null
  }

  it('reads the list again only when the check changed something, and checks at most once in ten minutes', async () => {
    const onChanged = vi.fn()
    changed = true
    const first = render(<Probe id="L1" onChanged={onChanged} />)
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    first.unmount()
    render(<Probe id="L1" onChanged={onChanged} />)
    await act(async () => { await Promise.resolve() })
    expect(reads).toBe(1)
  })

  it('nothing changed: the page is left alone', async () => {
    const onChanged = vi.fn()
    render(<Probe id="L1" onChanged={onChanged} />)
    await waitFor(() => expect(reads).toBe(1))
    await act(async () => { await new Promise((r) => setTimeout(r, 10)) })
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('someone who is not a commissioner here starts no check', async () => {
    render(<Probe id={null} onChanged={vi.fn()} />)
    await act(async () => { await Promise.resolve() })
    expect(reads).toBe(0)
  })

  it('on /core, a job added in "Your week" draws the list again, for this league only', async () => {
    render(<QueueRefresh leagueId="L1" />)
    await waitFor(() => expect(reads).toBe(1))
    window.dispatchEvent(new CustomEvent('af-commissioner-queue-refresh', { detail: { leagueId: 'L2' } }))
    expect(refresh).not.toHaveBeenCalled()
    window.dispatchEvent(new CustomEvent('af-commissioner-queue-refresh', { detail: { leagueId: 'L1' } }))
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})
