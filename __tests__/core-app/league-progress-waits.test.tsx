import React from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueProgressProvider, useLeagueResults } from '@/components/core-app/LeagueProgress'
import { resetScreenLoads, screenRequest, trackScreen } from '@/lib/core-app/screenLoads'

/*
 * The league list mounts with the shell, seconds before the page's cards are done. On production (2026-12-25) its six
 * progress requests ran through the whole render of a large account's home, 3-6 s each, and slowed every card.
 */
const asked: string[][] = []
beforeEach(() => {
  asked.length = 0
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(new URL(url, 'https://example.test').searchParams.getAll('league'))
    return { ok: true, json: async () => ({ userId: 'me', results: {} }) }
  }))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); resetScreenLoads() })

const ids = Array.from({ length: 20 }, (_, i) => `L${i}`)
function List() {
  useLeagueResults(ids)
  return null
}
const mount = () => render(<LeagueProgressProvider userId="me"><List /></LeagueProgressProvider>)
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const open = (url = '/core') => trackScreen(screenRequest(url, { headers: { rsc: '1' } }))

describe('league progress waits for the page', () => {
  it('asks for nothing while the page is still arriving, then for every league', async () => {
    const ready = vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive')
    mount()
    await pass(30_000)
    expect(asked).toEqual([])
    ready.mockReturnValue('complete')
    window.dispatchEvent(new Event('load'))
    await pass(3_000)
    expect(asked).toEqual([ids.slice(0, 16), ids.slice(16)])
  })

  it('waits for a screen reached inside the app, and lets one opened between two batches go first', async () => {
    const home = open()
    mount()
    await pass(20_000)
    expect(asked).toEqual([])
    let tab!: ReturnType<typeof open>
    vi.mocked(fetch).mockImplementationOnce(async (url) => {
      asked.push(new URL(String(url), 'https://example.test').searchParams.getAll('league'))
      tab = open('/core/my-team')
      return { ok: true, json: async () => ({ userId: 'me', results: {} }) } as Response
    })
    home(null)
    await pass(10_000)
    expect(asked).toHaveLength(1)
    tab(null)
    await pass(100)
    expect(asked).toHaveLength(2)
  })

  it('a list that is gone before the page finished asks for nothing', async () => {
    const home = open()
    const view = mount()
    await pass(100)
    view.unmount()
    home(null)
    await pass(5_000)
    expect(asked).toEqual([])
  })
})
