import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

/*
 * The Fantrax browser connector is paused. These run the REAL popup against the REAL route: the popup reaches Fantrax
 * only through chrome.runtime.sendMessage, so "that was never called" means "Fantrax was never contacted".
 */
const h = vi.hoisted(() => ({
  pause: { on: true },
  auth: vi.fn(),
  context: vi.fn(),
  scores: vi.fn(),
  txContext: vi.fn(),
  transactions: vi.fn(),
  teamContext: vi.fn(),
  teams: vi.fn(),
}))
vi.mock('@/lib/import-os/collector/fantraxBrowserPause', async (original) => {
  const real = await original<typeof import('@/lib/import-os/collector/fantraxBrowserPause')>()
  return { ...real, get FANTRAX_BROWSER_CONNECTOR_PAUSED() { return h.pause.on && real.FANTRAX_BROWSER_CONNECTOR_PAUSED } }
})
vi.mock('@/lib/auth-guard', () => ({ requireAgeConfirmedUser: h.auth }))
vi.mock('@/lib/http/served-origin', () => ({ getServedOrigin: () => 'https://www.allfantasy.ai' }))
vi.mock('@/lib/import-os/collector/fantraxBrowserContext', () => ({ fantraxBrowserContext: h.context }))
vi.mock('@/lib/import-os/collector/fantraxBrowserActuals', () => ({ importFantraxBrowserActuals: h.scores }))
vi.mock('@/lib/import-os/collector/fantraxTransactionSync', () => ({ fantraxTransactionContext: h.txContext, importFantraxTransactionExports: h.transactions }))
vi.mock('@/lib/import-os/collector/fantraxTeamLogoSync', () => ({ fantraxTeamLogoContext: h.teamContext, importFantraxTeamLogos: h.teams }))

import { GET, POST } from '../app/api/leagues/import/fantrax-browser/route'
import { FANTRAX_BROWSER_CONNECTOR_PAUSED_MESSAGE as MESSAGE } from '@/lib/import-os/collector/fantraxBrowserPause'

const ORIGIN = 'https://www.allfantasy.ai'
const ROUTE = `${ORIGIN}/api/leagues/import/fantrax-browser`
const LEAGUE = 'ff59b139-03a8-47c6-82c0-59d6580670b4'
const KIND: Record<string, string> = { context: '', txContext: '&kind=transactions', teamContext: '&kind=teams' }
const post = (body: unknown) => POST(new NextRequest(ROUTE, { method: 'POST', headers: { origin: ORIGIN }, body: JSON.stringify(body) }))

beforeEach(() => {
  vi.clearAllMocks()
  h.pause.on = true
  h.auth.mockResolvedValue({ ok: true, userId: 'owner' })
  h.context.mockResolvedValue({ leagueId: LEAGUE, leagueName: 'L', season: 2026, periods: [{ period: 4, downloads: [{ url: 'u', name: 'T', sourceTeamId: 't' }] }] })
  h.txContext.mockResolvedValue({ leagueName: 'L', downloads: [{ view: 'TRADE', url: 'u' }] })
  h.teamContext.mockResolvedValue({ leagueName: 'L', requestUrl: 'u', refUrl: 'r' })
})

/** Opens the popup, presses the buttons in turn, and returns what it said and every request it made for Fantrax. */
async function press(...buttons: string[]) {
  document.body.innerHTML =
    `<input id="league" value="${LEAGUE}"><select id="weeks"><option value="latest"></option></select><p id="status"></p>` +
    ['load', 'preview', 'apply', 'transactions', 'logos'].map((id) => `<button id="${id}"></button>`).join('')
  const toFantrax = vi.fn(async () => ({ ok: false, error: 'stop here' }))
  vi.stubGlobal('chrome', {
    tabs: {
      query: async () => [{ id: 1 }],
      // bridge.js: the popup's message becomes one same-origin request.
      sendMessage: async (_tab: number, m: { action: string; leagueId: string }) => {
        const res = await GET(new NextRequest(`${ROUTE}?leagueId=${m.leagueId}${KIND[m.action]}`))
        return { ok: res.ok, data: await res.json() }
      },
    },
    runtime: { sendMessage: toFantrax },
  })
  vi.resetModules()
  // @ts-expect-error -- the extension is plain JavaScript
  await import('../tools/fantrax-browser-connector/popup.js')
  for (const id of buttons) {
    const button = document.getElementById(id) as HTMLButtonElement & { onclick: () => Promise<void> }
    if (!button.disabled) await button.onclick()
  }
  vi.unstubAllGlobals()
  return { said: document.getElementById('status')!.textContent, toFantrax }
}

describe('the Fantrax browser connector is paused', () => {
  it.each([['scores', ['load', 'preview']], ['trades, claims and drops', ['transactions']], ['team logos', ['logos']]])(
    'an installed copy never contacts Fantrax for %s, and says why',
    async (_what, buttons) => {
      const paused = await press(...buttons)
      expect(paused.toFantrax).not.toHaveBeenCalled()
      expect(paused.said).toBe(MESSAGE)

      // The same presses do reach for Fantrax without the pause, so the line above means something.
      h.pause.on = false
      expect((await press(...buttons)).toFantrax).toHaveBeenCalled()
    },
  )

  it('hands out no download address and saves nothing, even for a popup that was already open', async () => {
    for (const kind of Object.values(KIND)) {
      const res = await GET(new NextRequest(`${ROUTE}?leagueId=${LEAGUE}${kind}`))
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ error: MESSAGE, code: 'CONNECTOR_PAUSED' })
    }
    const bodies = [
      { leagueId: LEAGUE, season: 2026, exports: [{ period: 4, sourceTeamId: 't', csv: 'c' }], apply: true },
      { kind: 'transactions', leagueId: LEAGUE, trades: 'c' },
      { kind: 'teams', leagueId: LEAGUE, teams: [{ id: 't', name: 'T', logoUrl: 'x' }] },
    ]
    for (const body of bodies) expect((await post(body)).status).toBe(503)
    for (const f of [h.context, h.txContext, h.teamContext, h.scores, h.transactions, h.teams]) expect(f).not.toHaveBeenCalled()
  })

  it('still asks a signed-out visitor to sign in first', async () => {
    h.auth.mockResolvedValue({ ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })
    expect((await GET(new NextRequest(`${ROUTE}?leagueId=${LEAGUE}`))).status).toBe(401)
    expect((await post({})).status).toBe(401)
  })
})
