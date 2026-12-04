/**
 * The redraft demo (owner, 2026-11-28: "add the new redraft screens to the demo"). Its screens are the real league
 * screens; their API calls are answered in the browser from sample data. These pin the safety rules: only on a demo
 * page, never a write, and everything else passes through untouched.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DEMO_REDRAFT_LEAGUE_ID, DEMO_WRITE_MESSAGE } from '@/lib/demo-league/redraft/redraftDemoData'
import { parseRedraftDemoScreen, REDRAFT_DEMO_SCREENS } from '@/lib/demo-league/redraft/redraftDemoScreens'
import { demoRailItems } from '@/lib/demo-league/demoRail'

const realFetch = vi.fn(async () => new Response('{"real":true}', { status: 200 }))

beforeAll(async () => {
  window.fetch = realFetch as unknown as typeof fetch
  const { installRedraftDemoFetch } = await import('@/components/demo-league/redraft/redraftDemoFetch')
  installRedraftDemoFetch({ auction: false })
})
afterEach(() => {
  realFetch.mockClear()
  window.history.pushState({}, '', '/')
})

describe('the demo answers its own screens', () => {
  it('on a demo page, a screen’s read gets sample data and never reaches the network', async () => {
    window.history.pushState({}, '', '/demo/redraft/players')
    const res = await fetch(`/api/waiver-wire/leagues/${DEMO_REDRAFT_LEAGUE_ID}/players?limit=200`)
    const body = (await res.json()) as { players: Array<{ name: string }> }
    expect(body.players.length).toBeGreaterThan(5)
    expect(realFetch).not.toHaveBeenCalled()
  })
  it('a write is refused with a plain message, and nothing is sent', async () => {
    window.history.pushState({}, '', '/demo/redraft/trades')
    const res = await fetch(`/api/leagues/${DEMO_REDRAFT_LEAGUE_ID}/trades/tr1/accept`, { method: 'POST' })
    expect(res.status).toBe(403)
    expect(((await res.json()) as { error: string }).error).toBe(DEMO_WRITE_MESSAGE)
    expect(realFetch).not.toHaveBeenCalled()
  })
  it('an API the demo does not know gets an empty 404, never the real API', async () => {
    window.history.pushState({}, '', '/demo/redraft/league')
    const res = await fetch('/api/something/else')
    expect(res.status).toBe(404)
    expect(realFetch).not.toHaveBeenCalled()
  })
  it('the draft room’s sample settings stay in the draft room', async () => {
    window.history.pushState({}, '', '/demo/redraft/draft-day')
    const body = (await (await fetch(`/api/league/settings?leagueId=${DEMO_REDRAFT_LEAGUE_ID}`)).json()) as { scoringConfig?: unknown }
    expect(body.scoringConfig).toBeTruthy()
  })
})

describe('outside the demo nothing changes', () => {
  it('passes every call to the real fetch', async () => {
    window.history.pushState({}, '', '/league/abc')
    const res = await fetch('/api/league/roster?leagueId=abc')
    expect(((await res.json()) as { real: boolean }).real).toBe(true)
    expect(realFetch).toHaveBeenCalledTimes(1)
  })
})

describe('no database anywhere in the redraft demo', () => {
  it('the page, the sample data and the fetch stub import nothing that reads Postgres or a session', async () => {
    const { readFileSync } = await import('node:fs')
    for (const f of [
      'app/demo/redraft/[[...screen]]/page.tsx',
      'lib/demo-league/redraft/redraftDemoData.ts',
      'lib/demo-league/redraft/redraftDemoScreens.ts',
      'components/demo-league/redraft/redraftDemoFetch.ts',
      'components/demo-league/redraft/RedraftDemoClient.tsx',
    ]) {
      const src = readFileSync(f, 'utf8')
      expect(src, f).not.toMatch(/@\/lib\/prisma|@prisma\/client|getServerSession|server-only/)
    }
  })
})

describe('the draft room sample is baseball in the demo, football on the e2e page', () => {
  it('MLB players, MLB roster slots and team names in the demo; NFL by default', async () => {
    const { fixtureApiResponses, slotOrderFor } = await import('@/app/e2e/draft-room-fixture/fixtures')
    const mlb = fixtureApiResponses(Date.now(), { sport: 'MLB' })
    const pool = mlb.league['draft/pool'] as { sport: string; entries: Array<{ position: string }> }
    expect(pool.sport).toBe('MLB')
    expect(pool.entries.every((p) => ['C', '1B', '2B', '3B', 'SS', 'OF', 'SP', 'RP'].includes(p.position))).toBe(true)
    expect((mlb.league['roster-config'] as { orderedSlotLabels: string[] }).orderedSlotLabels).toContain('SP')
    expect(slotOrderFor('MLB').map((e) => e.displayName)).toContain('Diamond Kings')
    const nfl = fixtureApiResponses(Date.now())
    expect((nfl.league['draft/pool'] as { sport: string }).sport).toBe('NFL')
    expect(slotOrderFor().map((e) => e.displayName)[0]).toBe('Mesa')
  })
  it('the demo asks for the baseball sample', async () => {
    const { readFileSync } = await import('node:fs')
    expect(readFileSync('components/demo-league/redraft/redraftDemoFetch.ts', 'utf8')).toContain("sport: 'MLB' })")
    const client = readFileSync('components/demo-league/redraft/RedraftDemoClient.tsx', 'utf8')
    expect(client).toContain('sport="MLB"')
    expect(client).toContain("buildFixtureSnapshot(Date.now(), { auction, sport: 'MLB' })")
  })
})

describe('menu', () => {
  it('the demo rail lists the redraft league, and every screen has a page', () => {
    expect(demoRailItems().some((r) => r.href === '/demo/redraft' && r.theme === 'redraft')).toBe(true)
    expect(REDRAFT_DEMO_SCREENS.map((s) => s.id)).toEqual(['draft-day', 'draft-room', 'league', 'players', 'trades', 'news', 'dues'])
    expect(parseRedraftDemoScreen(undefined)).toBe('draft-day')
    expect(parseRedraftDemoScreen('nope')).toBeNull()
  })
})
