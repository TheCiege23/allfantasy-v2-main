// @vitest-environment node
/**
 * /e2e/draft-room-fixture renders the real live draft room from SAMPLE data with no database.
 * It must never serve in production, and its fixture must describe a coherent room.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/security/requestNonce', () => ({ getRequestNonce: async () => 'test-nonce' }))
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: '127.0.0.1:3314' }) }))
// The room itself is a 5,000-line client tree; this test is about the page, not the room.
vi.mock('@/app/e2e/draft-room-fixture/DraftRoomFixtureHarnessClient', () => ({ default: () => null }))

import DraftRoomFixturePage from '@/app/e2e/draft-room-fixture/page'
import {
  FIXTURE_LEAGUE_ID,
  FIXTURE_SPORTS,
  buildFixtureSnapshot,
  fixtureApiResponses,
  fixturePoolEntries,
} from '@/app/e2e/draft-room-fixture/fixtures'

afterEach(() => vi.unstubAllEnvs())

type El = { type: unknown; props: Record<string, unknown> }
const childrenOf = (el: unknown) => (el as El).props.children as El[]

describe('/e2e/draft-room-fixture', () => {
  it('404s in a production build (its own guard, beside app/e2e/layout.tsx)', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    await expect(DraftRoomFixturePage()).rejects.toThrow()
  })

  it('in development, emits the nonce-carrying fetch stub BEFORE the room', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const [script, room] = childrenOf(await DraftRoomFixturePage())
    expect(script.type).toBe('script')
    expect(script.props.nonce).toBe('test-nonce')
    const code = (script.props.dangerouslySetInnerHTML as { __html: string }).__html
    expect(code).toContain(`/api/leagues/${FIXTURE_LEAGUE_ID}/`)
    // Unknown same-origin API calls are refused rather than passed to a route that reads the DB.
    expect(code).toContain('status: 404')
    const snap = room.props.initialSnapshot as ReturnType<typeof buildFixtureSnapshot>
    expect(snap.leagueId).toBe(FIXTURE_LEAGUE_ID)
  })

  it('puts the viewer on the clock at 2.04, after 13 made picks, with snake order respected', () => {
    const snap = buildFixtureSnapshot(Date.UTC(2026, 8, 1))
    expect(snap.picks).toHaveLength(13)
    expect(snap.currentPick?.pickLabel).toBe('2.04')
    expect(snap.currentPick?.rosterId).toBe(snap.currentUserRosterId)
    // Round 2 runs backwards: 2.01 belongs to the team that picked 1.10.
    const p = (label: string) => snap.picks.find((x) => x.pickLabel === label)!
    expect(p('2.01').rosterId).toBe(p('1.10').rosterId)
    // Nobody drafted is still in the pool.
    const drafted = new Set(snap.picks.map((x) => x.playerName))
    expect(fixturePoolEntries().some((e) => drafted.has(e.name))).toBe(false)
  })

  it('?clock=long seeds a 4-hour pick clock (the long-clock extras render); the default stays 90s', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const roomFor = async (searchParams?: Record<string, string>) =>
      childrenOf(await DraftRoomFixturePage(searchParams ? { searchParams: Promise.resolve(searchParams) } : undefined))[1]
        .props.initialSnapshot as ReturnType<typeof buildFixtureSnapshot>
    const long = await roomFor({ clock: 'long' })
    expect(long.timerSeconds).toBe(4 * 3600)
    expect(long.timer?.remainingSeconds).toBe(3 * 3600 + 5 * 60)
    expect((await roomFor()).timerSeconds).toBe(90)
  })

  it.each(FIXTURE_SPORTS)('%s uses its dynasty roster in startup and rookie fixtures', (sport) => {
    const now = Date.UTC(2026, 8, 1)
    const startup = fixtureApiResponses(now, { sport, dynastyPhase: 'startup' })
    const rookie = fixtureApiResponses(now, { sport, dynastyPhase: 'rookie', linear: true })
    const roster = startup.league['roster-config'] as { taxiSlots: number; orderedSlotLabels: string[] }
    const rookiePool = rookie.league['draft/pool'] as { entries: { isRookie?: boolean }[] }

    expect(startup.snapshot.draftModeLabel).toBe('startup')
    expect(roster.taxiSlots).toBe(4)
    expect(startup.snapshot.rounds).toBe(roster.orderedSlotLabels.length)
    expect(startup.snapshot.currentPick?.rosterId).toBe(startup.snapshot.currentUserRosterId)
    expect(rookie.snapshot).toMatchObject({ draftType: 'linear', draftModeLabel: 'rookie', rounds: 4 })
    expect(rookie.league['roster-config']).toEqual(roster)
    expect(rookiePool.entries.length).toBeGreaterThan(0)
    expect(rookiePool.entries.every((entry) => entry.isRookie === true)).toBe(true)
  })

  it('passes the explicit dynasty phase to the live room harness', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const searchParams = Promise.resolve({ sport: 'nhl', leagueType: 'dynasty', phase: 'rookie' })
    const [, room] = childrenOf(await DraftRoomFixturePage({ searchParams }))
    expect(room.props).toMatchObject({ sport: 'NHL', dynastyPhase: 'rookie' })
  })

  it('keeps the fixture’s draft event streams off the network', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const [script] = childrenOf(await DraftRoomFixturePage())
    const code = (script.props.dangerouslySetInnerHTML as { __html: string }).__html
    const nativeOpen = vi.fn()
    class NativeEventSource extends EventTarget {
      static readonly CLOSED = 2
      constructor(input: string) {
        super()
        nativeOpen(input)
      }
    }
    const location = new URL('http://localhost/e2e/draft-room-fixture')
    const window = { fetch: vi.fn(), EventSource: NativeEventSource }
    new Function('window', 'location', code)(window, location)

    const draftEvents = new window.EventSource('/api/draft/intel/stream')
    expect(nativeOpen).not.toHaveBeenCalled()
    expect(draftEvents).toHaveProperty('readyState', NativeEventSource.CLOSED)
    expect(draftEvents).toHaveProperty('close', expect.any(Function))
    new window.EventSource('https://example.test/events')
    expect(nativeOpen).toHaveBeenCalledWith('https://example.test/events')
  })


  it('keeps sample draft actions from sending analytics beacons', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const [script] = childrenOf(await DraftRoomFixturePage())
    const code = (script.props.dangerouslySetInnerHTML as { __html: string }).__html
    const nativeBeacon = vi.fn((_input: string) => true)
    const window = { fetch: vi.fn(), navigator: { sendBeacon: nativeBeacon } }
    const location = new URL('http://localhost/e2e/draft-room-fixture')
    new Function('window', 'location', code)(window, location)

    expect(window.navigator.sendBeacon('/api/analytics/beacon')).toBe(true)
    expect(nativeBeacon).not.toHaveBeenCalled()
  })

  it('answers the session endpoint with the same snapshot it seeds', () => {
    const fx = fixtureApiResponses(Date.UTC(2026, 8, 1))
    expect((fx.league['draft/session'] as { session: unknown }).session).toEqual(fx.snapshot)
  })
})
