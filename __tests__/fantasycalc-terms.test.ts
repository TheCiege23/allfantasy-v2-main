/**
 * FantasyCalc's Terms of Use, as far as code can break them: one address, called from one place, shared
 * by everyone who asks at once. The three-hour limit itself is proven where it is enforced
 * (`fantasycalc-chart-synced-at`, `fantasycalc-warm`, `fantasycalc-profile-capture`).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

describe('FantasyCalc is called at one address, from one file', () => {
  it('lib/fantasycalc-fetch.ts holds one address, and it is GET /values/current', () => {
    const src = read('lib/fantasycalc-fetch.ts')
    const addresses = [...src.matchAll(/['"`]https:\/\/(api\.fantasycalc\.com[^'"`]*)/g)].map((m) => m[1])
    expect(addresses).toEqual(['api.fantasycalc.com/values/current'])
    expect(src).not.toMatch(/method:/)
  })

  /*
   * Every other file is watched by the repo's own guard, which refuses a changed file that names a
   * provider host. This pins that FantasyCalc is on its list and that the fetch file is its one exception.
   */
  it('the DB-first guard refuses the address anywhere else', () => {
    const guard = read('scripts/check-db-first-api-boundary.mjs')
    // The live entry, at the start of its line: a comment naming the host does not count.
    expect(guard).toMatch(/^\s*\/\(\^\|\\\.\)api\\\.fantasycalc\\\.com\$\/i,/m)
    expect(guard.match(/^\s*\/\^lib\\\/fantasycalc[^\n]*$/gm)).toHaveLength(1)
    // The three that used to call it themselves now read the shared saved copy.
    for (const file of ['lib/player-values/ingestPlayerValues.ts', 'lib/admin-dashboard/SystemHealthResolver.ts', 'lib/replay-framework/ingest/ingestSleeperTradesForLeague.ts']) {
      expect(read(file), file).not.toMatch(/api\.fantasycalc\.com/)
    }
  })
})

describe('people asking at the same moment share one request', () => {
  const SETTINGS = { isDynasty: true, numQbs: 1, numTeams: 12, ppr: 1 } as const
  const board = [{ player: { name: 'Some Receiver', position: 'WR', sleeperId: '1' }, value: 3000 }]

  beforeEach(() => { vi.resetModules() })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  it('five at once make one call; another league shape makes its own; a repeat within three hours makes none', async () => {
    const fetchMock = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5))
      return new Response(JSON.stringify(board), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const { fetchFantasyCalcValues } = await import('@/lib/fantasycalc-fetch')
    const all = await Promise.all(Array.from({ length: 5 }, () => fetchFantasyCalcValues(SETTINGS)))
    expect(all.every((b) => b.length === 1)).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await fetchFantasyCalcValues({ ...SETTINGS, numTeams: 10 })
    expect(fetchMock).toHaveBeenCalledTimes(2)

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 2.9 * 3_600_000)
    await fetchFantasyCalcValues(SETTINGS)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    vi.setSystemTime(Date.now() + 0.2 * 3_600_000)
    await fetchFantasyCalcValues(SETTINGS)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('a failed request is not remembered: the next person may try again', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('no', { status: 503 }))
      .mockResolvedValue(new Response(JSON.stringify(board), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const { fetchFantasyCalcValues } = await import('@/lib/fantasycalc-fetch')
    await expect(Promise.all([fetchFantasyCalcValues(SETTINGS), fetchFantasyCalcValues(SETTINGS)])).rejects.toThrow('503')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(await fetchFantasyCalcValues(SETTINGS)).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
