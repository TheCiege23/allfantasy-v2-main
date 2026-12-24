// @vitest-environment node
/**
 * The Sync screen of a league pasted from Yahoo.
 *
 * A pasted league shows the day its pages were read, and nothing reads it since until somebody in it connects
 * Yahoo. The screen used to describe it with the states every other league has: "Never synced", then "Yahoo no
 * longer has this league" once a sync had tried, with a Sync button that could only fail.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const h = vi.hoisted(() => ({
  states: {} as Record<string, Record<string, unknown> | null>,
  readers: vi.fn(),
  paused: new Set<string>(),
  league: {} as Record<string, unknown>,
  syncButton: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    leagueSyncState: { findUnique: async ({ where }: { where: { runKey: string } }) => h.states[where.runKey] ?? null },
    roster: { findFirst: async () => null },
    weeklyMatchup: { findFirst: async () => null },
    matchupFact: { findMany: async () => [] },
    syncJobRun: { findFirst: async () => null },
  },
}))
vi.mock('@/lib/core-app/syncPreferences', () => ({ getPausedSyncKeys: async () => h.paused }))
vi.mock('@/lib/core-app/pastedYahooReaders', () => ({ yahooReadersOf: h.readers }))
vi.mock('@/components/core-app/SyncNowButton', () => ({
  default: (props: Record<string, unknown>) => {
    h.syncButton(props)
    return <button>Sync this league</button>
  },
}))
vi.mock('@/components/core-app/SyncPauseButton', () => ({ default: () => <button>Pause</button> }))
vi.mock('@/components/core-app/RemoveLeagueButton', () => ({ default: () => <button>Remove from My Leagues</button> }))

import { getLeagueSync } from '@/lib/core-app/leagueSync'
import type { LeagueContext } from '@/lib/core-app/leagueContext'
import { LeagueSync } from '@/components/core-app/screens/LeagueSync'
import { LEAGUE_GONE_ERROR_PREFIX } from '@/lib/import-os/collector/leagueGone'
import { ANOTHER_YAHOO_LEAGUE } from '@/lib/league-import/yahoo/pastedYahooLeague'

const NOW = new Date()
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000)
const PASTED_AT = daysAgo(3)
const RUN = 'yahoo:nfl.l.424242:2026'
const CONNECT = '/api/auth/yahoo?returnTo=%2Fcore%2Fsync%3Fleague%3Dl1'
const PASTE_AGAIN = '/import?provider=yahoo&amp;yahooLeague=424242'

async function load() {
  const data = await getLeagueSync('l1', 'u1', NOW, {
    leagueId: 'l1',
    userId: 'u1',
    league: async () => h.league,
    claimedTeam: async () => ({ id: 'team-1' }),
    claimedTeams: async () => [],
  } as unknown as LeagueContext)
  if (!data.available) throw new Error(data.reason)
  return data
}
async function show(yahooReturn?: { connected: boolean; error: string | null }) {
  const data = await load()
  return { data, html: renderToStaticMarkup(<LeagueSync data={data} manageHref="/import" yahooReturn={yahooReturn} />) }
}
const failed = (lastError: string, syncStatus = 'failed') => ({
  syncStatus, lastError, lastAttemptedSyncAt: daysAgo(0), lastSuccessfulSyncAt: null, consecutiveFailures: syncStatus === 'skipped' ? 0 : 4,
})

beforeEach(() => {
  vi.clearAllMocks()
  h.states = {}
  h.paused = new Set()
  h.readers.mockResolvedValue([])
  h.league = {
    id: 'l1', name: 'Sunday Funday', platform: 'yahoo', platformLeagueId: 'nfl.l.424242', season: 2026, sport: 'NFL', userId: 'u1',
    createdAt: daysAgo(9), lastSyncedAt: PASTED_AT,
    settings: { yahoo_settings: { source: 'yahoo_paste_snapshot', snapshot_updated_at: PASTED_AT.toISOString() } },
  }
})

describe('nobody in the league has connected Yahoo', () => {
  it('says what it is, how old it is, and offers the two things that change it', async () => {
    const { data, html } = await show()
    expect(data).toMatchObject({
      status: 'pasted', syncKey: null, pasted: { yahooLeagueId: '424242', pastedAt: PASTED_AT.toISOString(), canSync: false, problem: null },
    })
    expect(h.readers).toHaveBeenCalledWith({ platformLeagueId: 'nfl.l.424242', season: 2026, sport: 'NFL' })
    expect(html).toContain('Pasted copy')
    expect(html).toContain('This is a pasted copy')
    expect(html).toContain('when they were pasted 3d ago')
    expect(html).toContain(`href="${CONNECT}"`)
    expect(html).toContain(`href="${PASTE_AGAIN}"`)
    expect(html).toContain('>Pasted</span>')
  })

  it('does not say the league is connected to Yahoo, or read from it', async () => {
    const { html } = await show()
    expect(html).toContain('Added ')
    expect(html).not.toMatch(/Connected |reads from Yahoo/)
    h.league = { ...h.league, settings: { yahoo_settings: { scoring_type: 'head' } } }
    const live = (await show()).html
    expect(live).toContain('Connected ')
    expect(live).toContain('What AllFantasy reads from Yahoo for this league')
  })

  it('offers no sync that could only fail, and does not claim nothing is connected', async () => {
    const { html } = await show()
    expect(html).not.toContain('Sync this league')
    expect(html).not.toContain('no supported external connection')
    expect(html).not.toContain('Never synced')
  })

  it('says why a Yahoo sign-in did not connect, without repeating free text from the address', async () => {
    const { html } = await show({ connected: false, error: 'invalid_state' })
    expect(html).toContain('That Yahoo sign-in expired before it finished')
    const odd = await show({ connected: false, error: 'Call 555-0100 to unlock your account' })
    expect(odd.html).not.toContain('555-0100')
    expect(odd.html).toContain('role="alert"')
  })
})

describe('somebody in the league has connected Yahoo', () => {
  beforeEach(() => {
    h.readers.mockResolvedValue(['u2'])
  })

  it('offers the sync that brings it up to date', async () => {
    const { data, html } = await show()
    expect(data).toMatchObject({ syncKey: 'yahoo:nfl.l.424242', status: 'pasted', pasted: { canSync: true, problem: null } })
    expect(html).toContain('Ready to update itself')
    expect(html).toContain('Sync this league')
    expect(h.syncButton).toHaveBeenLastCalledWith(expect.objectContaining({ onlyKey: 'yahoo:nfl.l.424242', autoStart: false }))
  })

  it('starts that sync for the person who has just come back from connecting', async () => {
    await show({ connected: true, error: null })
    expect(h.syncButton).toHaveBeenLastCalledWith(expect.objectContaining({ autoStart: true }))
  })

  it('leaves a paused league paused', async () => {
    h.paused = new Set(['yahoo:nfl.l.424242'])
    const { data, html } = await show({ connected: true, error: null })
    expect(data.status).toBe('paused')
    expect(html).not.toContain('Sync this league')
    expect(html).not.toContain('league-sync-pasted')
  })
})

describe('Yahoo has answered, and it is still a paste', () => {
  beforeEach(() => {
    h.readers.mockResolvedValue(['u1'])
  })

  it('a different league under that number: says so, and does not say Yahoo lost it', async () => {
    h.states[RUN] = failed(`${LEAGUE_GONE_ERROR_PREFIX}Yahoo league 424242 ${ANOTHER_YAHOO_LEAGUE}`, 'skipped')
    const { data, html } = await show()
    expect(data.pasted?.problem).toBe('other-league')
    expect(html).toContain('Yahoo has a different league under number 424242')
    expect(html).toContain('nothing was changed')
    expect(html).toContain('href="/import?provider=yahoo"')
    expect(html).toContain('Remove from My Leagues')
    expect(html).not.toContain('no longer has this league')
    expect(html).not.toContain(`href="${CONNECT}"`)
  })

  it('no such league for that account: connect the right one', async () => {
    h.states[`${RUN}:active`] = failed(`${LEAGUE_GONE_ERROR_PREFIX}Yahoo league not found`, 'skipped')
    const { data, html } = await show()
    expect(data.pasted?.problem).toBe('not-found')
    expect(html).toContain('Yahoo couldn’t find league 424242')
    expect(html).toContain(`href="${CONNECT}"`)
    expect(html).not.toContain('no longer has this league')
  })

  it('any other refusal shows Yahoo’s reason once, not a count of failed runs', async () => {
    h.states[RUN] = failed('Yahoo says you are not in this league.')
    const { data, html } = await show()
    expect(data.pasted?.problem).toBe('refused')
    expect(html.split('Yahoo says you are not in this league.')).toHaveLength(2)
    expect(html).not.toMatch(/failed runs/i)
    expect(html).toContain(`href="${CONNECT}"`)
  })
})

describe('a Yahoo league that is not a paste', () => {
  it('keeps the ordinary screen, and nobody is looked up for it', async () => {
    h.league = { ...h.league, settings: { yahoo_settings: { scoring_type: 'head' } }, lastSyncedAt: daysAgo(0) }
    const { data, html } = await show({ connected: true, error: null })
    expect(data).toMatchObject({ pasted: null, status: 'ok', syncKey: 'yahoo:nfl.l.424242' })
    expect(h.readers).not.toHaveBeenCalled()
    expect(html).not.toContain('league-sync-pasted')
    expect(h.syncButton).toHaveBeenLastCalledWith(expect.objectContaining({ autoStart: false }))
  })

  it('counts as live once Yahoo has been read, even before its settings are replaced', async () => {
    h.league = { ...h.league, lastSyncedAt: daysAgo(0) }
    expect((await load()).pasted).toBeNull()
  })
})
