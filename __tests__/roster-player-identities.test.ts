// @vitest-environment node
/**
 * `resolveRosterPlayerIdentities` — the one place that knows which id space a roster is written in.
 *
 * The bug this module exists for was invisible to every check in the repo: no throw, no failed
 * sync, no red test. A Fantrax roster was looked up in the Sleeper id space, matched nothing, and
 * Chimmy reported the roster as unreadable while `/core` rendered it with names. So the assertions
 * here are about WHICH TABLE IS ASKED, not only about what comes back — a test that mocked the
 * answer and checked the answer would have passed throughout.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  identityMap: vi.fn(),
  sleeper: vi.fn(),
  crosswalk: vi.fn(),
  providerNames: vi.fn(),
  native: vi.fn(),
  queue: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: { playerIdentityMap: { findMany: mocks.identityMap } },
}))
vi.mock('@/lib/player-identity/resolveSleeperRosterPlayers', () => ({
  resolveSleeperRosterPlayers: mocks.sleeper,
}))
vi.mock('@/lib/core-app/rosterIdCrosswalk', () => ({ crosswalkToSleeperIds: mocks.crosswalk }))
vi.mock('@/lib/core-app/providerIdentityNames', () => ({
  lookupProviderIdentityNames: mocks.providerNames,
}))
vi.mock('@/lib/player-identity/resolveNativeRosterPlayers', () => ({
  resolveNativeRosterPlayers: mocks.native,
}))
vi.mock('@/lib/player-identity/playerIdReviewQueue', () => ({
  queueUnmatchedPlayerIds: mocks.queue,
}))

import {
  normalizeIdentitySport,
  resolveRosterPlayerIdentities, tidyRegistryName } from '@/lib/player-identity/resolveRosterPlayerIdentities'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.identityMap.mockResolvedValue([])
  mocks.sleeper.mockResolvedValue(new Map())
  mocks.crosswalk.mockResolvedValue(new Map())
  mocks.providerNames.mockResolvedValue(new Map())
  mocks.native.mockResolvedValue(new Map())
  mocks.queue.mockResolvedValue({ queued: 0, skipped: 0, ok: true })
})

/** Production 2026-11-20: the draft archive and matchup page showed "Jaxon Smith-njigba" and "James Cook Iii". */
describe('tidyRegistryName', () => {
  it('capitalises after a hyphen and upper-cases a trailing generational numeral', () => {
    expect(tidyRegistryName('Jaxon Smith-njigba')).toBe('Jaxon Smith-Njigba')
    expect(tidyRegistryName('James Cook Iii')).toBe('James Cook III')
    expect(tidyRegistryName('Marvin Harrison Ii')).toBe('Marvin Harrison II')
  })

  it('leaves a name that is already right alone, and guesses nothing', () => {
    for (const name of ['Josh Allen', "Ja'Marr Chase", 'Amon-Ra St. Brown', 'Kenneth Walker III', 'Viliami Fehoko Jr.', 'Ivy Vi']) {
      expect(tidyRegistryName(name)).toBe(name)
    }
    expect(tidyRegistryName('  ')).toBeNull()
    expect(tidyRegistryName(null)).toBeNull()
  })
})

describe('normalizeIdentitySport', () => {
  it('folds every spelling of college football onto NCAAF', () => {
    for (const spelling of ['cfb', 'CFB', 'ncaafb', 'college', 'NCAAF']) {
      expect(normalizeIdentitySport(spelling)).toBe('NCAAF')
    }
  })

  it('defaults to NFL only when nothing was given', () => {
    expect(normalizeIdentitySport(null)).toBe('NFL')
    expect(normalizeIdentitySport('  ')).toBe('NFL')
    expect(normalizeIdentitySport('nba')).toBe('NBA')
  })
})

describe('Fantrax rosters', () => {
  it('🛑 reads the Fantrax column, and never the Sleeper path', async () => {
    mocks.identityMap.mockResolvedValue([
      {
        fantraxId: '06k5m',
        canonicalName: 'Arch Manning',
        position: 'QB',
        currentTeam: 'Texas',
        rollingInsightsId: 'ri-1',
        cfbdId: null,
      },
    ])

    const out = await resolveRosterPlayerIdentities('fantrax', 'cfb', ['06k5m'])

    expect(mocks.identityMap.mock.calls[0][0].where).toEqual({
      sport: 'NCAAF',
      fantraxId: { in: ['06k5m'] },
    })
    /*
     * The control for the actual regression. The Sleeper crosswalk cannot serve a college league
     * at all — 0 of 73,883 NCAAF `SportsPlayer` rows carry a `sleeperId` — so reaching for it here
     * is not a slower route to the same answer, it is the wrong answer.
     */
    expect(mocks.sleeper).not.toHaveBeenCalled()
    expect(mocks.crosswalk).not.toHaveBeenCalled()
    expect(out.get('06k5m')).toMatchObject({
      name: 'Arch Manning',
      position: 'QB',
      team: 'Texas',
      rollingInsightsId: 'ri-1',
    })
  })

  it('🛑 refuses an id held by more than one identity row', async () => {
    mocks.identityMap.mockResolvedValue([
      { fantraxId: 'dupe', canonicalName: 'Ryan Davis', rollingInsightsId: 'ri-a' },
      { fantraxId: 'dupe', canonicalName: 'Ryan Davis', rollingInsightsId: 'ri-b' },
      { fantraxId: 'clean', canonicalName: 'Jeremiah Smith', rollingInsightsId: 'ri-c' },
    ])

    const out = await resolveRosterPlayerIdentities('fantrax', 'NCAAF', ['dupe', 'clean'])

    // `fantraxId` is not unique, and two rows means two people until proven otherwise. A gap here
    // costs a blank slot; a guess costs another athlete's projection on someone's roster.
    expect(out.has('dupe')).toBe(false)
    expect(out.get('clean')?.name).toBe('Jeremiah Smith')
  })

  it('leaves an unmatched id absent rather than naming it after itself', async () => {
    const out = await resolveRosterPlayerIdentities('fantrax', 'NCAAF', ['05jxr'])
    expect(out.has('05jxr')).toBe(false)
  })

  it('survives a registry read failure with an empty map', async () => {
    mocks.identityMap.mockRejectedValue(new Error('registry down'))
    await expect(resolveRosterPlayerIdentities('fantrax', 'NCAAF', ['06k5m'])).resolves.toEqual(
      new Map(),
    )
  })
})

describe('Sleeper-keyed rosters', () => {
  it('looks ids up directly, with no crosswalk', async () => {
    mocks.sleeper.mockResolvedValue(
      new Map([
        ['4034', { name: 'Christian McCaffrey', position: 'RB', team: 'SF', imageUrl: 'u' }],
      ]),
    )

    const out = await resolveRosterPlayerIdentities('sleeper', 'NFL', ['4034'])

    expect(mocks.crosswalk).not.toHaveBeenCalled()
    expect(mocks.sleeper).toHaveBeenCalledWith(['4034'], 'NFL')
    expect(out.get('4034')).toMatchObject({ name: 'Christian McCaffrey', imageUrl: 'u' })
  })

  it('does not ask the provider-name fallback for a platform that has no separate id space', async () => {
    const out = await resolveRosterPlayerIdentities('sleeper', 'NFL', ['9999'])
    expect(mocks.providerNames).not.toHaveBeenCalled()
    expect(out.has('9999')).toBe(false)
  })
})

describe('Crosswalked platforms', () => {
  it('translates the roster id before looking it up, and reports under the ROSTER id', async () => {
    mocks.crosswalk.mockResolvedValue(new Map([['3139477', '4034']]))
    mocks.sleeper.mockResolvedValue(
      new Map([['4034', { name: 'Christian McCaffrey', position: 'RB', team: 'SF', imageUrl: null }]]),
    )

    const out = await resolveRosterPlayerIdentities('espn', 'NFL', ['3139477'])

    expect(mocks.sleeper).toHaveBeenCalledWith(['4034'], 'NFL')
    // Keyed by what the roster actually holds — a caller cannot look up an id it never had.
    expect(out.get('3139477')?.name).toBe('Christian McCaffrey')
    expect(out.has('4034')).toBe(false)
  })

  it('names an unbridged id from the provider’s own record, with position and team left null', async () => {
    mocks.providerNames.mockResolvedValue(new Map([['15847', { name: 'Zac Alcorn' }]]))

    const out = await resolveRosterPlayerIdentities('espn', 'NFL', ['15847'])

    expect(mocks.providerNames).toHaveBeenCalledWith('espn', 'NFL', ['15847'])
    /*
     * Those rows carry no position and no team (0 of 1,257 sampled). Inferring either from the name
     * is the fabrication this whole module exists to avoid — naming him is a fact the row supports,
     * pricing him is not.
     */
    expect(out.get('15847')).toMatchObject({ name: 'Zac Alcorn', position: null, team: null })
  })

  it('asks the name fallback only for what is still missing', async () => {
    mocks.crosswalk.mockResolvedValue(new Map([['a', '4034']]))
    mocks.sleeper.mockResolvedValue(
      new Map([['4034', { name: 'Resolved', position: 'RB', team: 'SF', imageUrl: null }]]),
    )

    await resolveRosterPlayerIdentities('espn', 'NFL', ['a', 'b'])

    expect(mocks.providerNames).toHaveBeenCalledWith('espn', 'NFL', ['b'])
  })

  it('skips the name fallback entirely when every id resolved', async () => {
    mocks.crosswalk.mockResolvedValue(new Map([['a', '4034']]))
    mocks.sleeper.mockResolvedValue(
      new Map([['4034', { name: 'Resolved', position: 'RB', team: 'SF', imageUrl: null }]]),
    )

    await resolveRosterPlayerIdentities('espn', 'NFL', ['a'])

    expect(mocks.providerNames).not.toHaveBeenCalled()
  })
})

/**
 * Production 2026-12-12 (scripts/report-player-id-match-rate.ts): this resolver matched 0 of 2,210
 * rostered slots in native leagues (`platform: 'manual'`), while the trade screen named 99.5% of them
 * through `resolveNativeRosterPlayers`. Chimmy's roster reader uses this resolver, so it saw every native
 * roster as anonymous ids.
 */
describe('Native AF leagues', () => {
  it('🛑 sends a native roster to the native resolver, never the crosswalk or the name fallback', async () => {
    mocks.native.mockResolvedValue(new Map([
      ['114', { name: 'Nikola Jokic', position: 'C', team: 'DEN', imageUrl: 'https://img/114.png', sport: 'NBA', sleeperId: null, rollingInsightsId: '114' }],
    ]))

    const out = await resolveRosterPlayerIdentities('manual', 'NBA', ['114', '999'])

    expect(mocks.native).toHaveBeenCalledWith(['114', '999'], 'NBA')
    expect(mocks.crosswalk).not.toHaveBeenCalled()
    expect(mocks.providerNames).not.toHaveBeenCalled()
    expect(out.get('114')).toEqual({
      name: 'Nikola Jokic', position: 'C', team: 'DEN', imageUrl: 'https://img/114.png',
      sleeperId: null, rollingInsightsId: '114', cfbdId: null,
    })
    expect(out.has('999')).toBe(false)
  })

  it('accepts the platform in any case and keeps the Sleeper id a native NFL roster links to', async () => {
    mocks.native.mockResolvedValue(new Map([
      ['4046', { name: 'Patrick Mahomes', position: 'QB', team: 'KC', imageUrl: null, sport: 'NFL', sleeperId: '4046' }],
    ]))

    const out = await resolveRosterPlayerIdentities(' Manual ', 'nfl', ['4046'])

    expect(mocks.native).toHaveBeenCalledWith(['4046'], 'NFL')
    expect(mocks.sleeper).not.toHaveBeenCalled()
    expect(out.get('4046')).toMatchObject({ name: 'Patrick Mahomes', sleeperId: '4046', rollingInsightsId: null })
  })

  it('survives a native resolver failure with an empty map', async () => {
    mocks.native.mockRejectedValue(new Error('db down'))
    await expect(resolveRosterPlayerIdentities('manual', 'NBA', ['114'])).resolves.toEqual(new Map())
  })
})

/** Build plan Phase 1: unmatched players go to a review queue. Only misses are queued; a match never is. */
describe('review queue', () => {
  it('queues ids with no player record and name-only ids, never a full match', async () => {
    mocks.crosswalk.mockResolvedValue(new Map([['e1', '4046']]))
    mocks.sleeper.mockResolvedValue(new Map([['4046', { name: 'Patrick Mahomes', position: 'QB', team: 'KC' }]]))
    mocks.providerNames.mockResolvedValue(new Map([['-16026', { name: 'Ravens D/ST' }]]))

    await resolveRosterPlayerIdentities('espn', 'NFL', ['e1', '-16026', 'e9'])

    expect(mocks.queue).toHaveBeenCalledTimes(1)
    expect(mocks.queue).toHaveBeenCalledWith('espn', 'NFL', [
      { id: '-16026', name: 'Ravens D/ST' },
      { id: 'e9', name: null },
    ])
  })

  it('queues nothing when every id matched', async () => {
    mocks.sleeper.mockResolvedValue(new Map([['4046', { name: 'Patrick Mahomes', position: 'QB', team: 'KC' }]]))
    await resolveRosterPlayerIdentities('sleeper', 'NFL', ['4046'])
    expect(mocks.queue).not.toHaveBeenCalled()
  })

  it('queues native misses under the native platform', async () => {
    await resolveRosterPlayerIdentities('manual', 'NFL', ['CIN'])
    expect(mocks.queue).toHaveBeenCalledWith('manual', 'NFL', [{ id: 'CIN', name: null }])
  })

  it('still returns the roster when the queue write fails', async () => {
    mocks.queue.mockRejectedValue(new Error('db down'))
    mocks.sleeper.mockResolvedValue(new Map([['4046', { name: 'Patrick Mahomes', position: 'QB', team: 'KC' }]]))
    const out = await resolveRosterPlayerIdentities('sleeper', 'NFL', ['4046', '999'])
    expect(out.get('4046')?.name).toBe('Patrick Mahomes')
  })
})

describe('input hygiene', () => {
  it('touches nothing for an empty roster', async () => {
    await resolveRosterPlayerIdentities('fantrax', 'NCAAF', [])
    await resolveRosterPlayerIdentities('espn', 'NFL', ['', '  ', null, undefined])
    expect(mocks.identityMap).not.toHaveBeenCalled()
    expect(mocks.crosswalk).not.toHaveBeenCalled()
    expect(mocks.sleeper).not.toHaveBeenCalled()
  })

  it('de-duplicates ids before querying', async () => {
    await resolveRosterPlayerIdentities('fantrax', 'NCAAF', ['x', 'x', ' x '])
    expect(mocks.identityMap.mock.calls[0][0].where.fantraxId.in).toEqual(['x'])
  })
})

/**
 * Production 2026-12-12: every platform's team defences, a pre-2026-11-26 pasted Yahoo league and
 * Fleaflicker players named only by the roster's labels all came back unmatched. A defence's shared
 * id is its team code — the `SportsPlayer` row Sleeper leagues already resolve.
 */
describe('NFL ids named by the id itself or by the roster labels', () => {
  const sleeperRow = (sleeperId: string, name: string, position: string, team: string) =>
    [sleeperId, { sleeperId, name, position, team, imageUrl: null }] as const

  it('maps ESPN, native and pasted Yahoo defences onto the team code', async () => {
    const rows = [sleeperRow('BAL', 'Baltimore Ravens', 'DEF', 'BAL'), sleeperRow('CIN', 'Cincinnati Bengals', 'DEF', 'CIN'),
      sleeperRow('ARI', 'Arizona Cardinals', 'DEF', 'ARI'), sleeperRow('SEA', 'Seattle Seahawks', 'DEF', 'SEA')]
    mocks.sleeper.mockImplementation(async (ids: string[]) => new Map(rows.filter(([id]) => ids.includes(id))))
    mocks.providerNames.mockResolvedValue(new Map([['-16033', { name: 'Ravens D/ST' }]]))
    const espn = await resolveRosterPlayerIdentities('espn', 'NFL', ['-16033'])
    expect(espn.get('-16033')).toMatchObject({ name: 'Baltimore Ravens', position: 'DEF', team: 'BAL', sleeperId: 'BAL' })

    const native = await resolveRosterPlayerIdentities('manual', 'NFL', ['CIN', 'nfl:def:ARI'])
    expect(native.get('CIN')?.sleeperId).toBe('CIN')
    expect(native.get('nfl:def:ARI')?.sleeperId).toBe('ARI')

    const yahoo = await resolveRosterPlayerIdentities('yahoo', 'NFL', ['yahoo-paste:seahawks|DEF|SEA'])
    expect(yahoo.get('yahoo-paste:seahawks|DEF|SEA')?.sleeperId).toBe('SEA')
    await new Promise((r) => setTimeout(r, 0))
    expect(mocks.queue).not.toHaveBeenCalled()
  })

  it('names a pasted Yahoo player by name, club and position', async () => {
    mocks.identityMap.mockResolvedValue([
      { canonicalName: "Ja'Marr Chase", currentTeam: 'CIN', position: 'WR', sleeperId: '7564' },
    ])
    mocks.sleeper.mockResolvedValue(new Map([sleeperRow('7564', "Ja'Marr Chase", 'WR', 'CIN')]))
    const id = "yahoo-paste:ja'marr chase|WR|CIN"
    const out = await resolveRosterPlayerIdentities('yahoo', 'NFL', [id])
    expect(out.get(id)).toMatchObject({ name: "Ja'Marr Chase", team: 'CIN', sleeperId: '7564' })
  })

  it('refuses a pasted name whose club does not match the registry', async () => {
    mocks.identityMap.mockResolvedValue([
      { canonicalName: "Ja'Marr Chase", currentTeam: 'CIN', position: 'WR', sleeperId: '7564' },
    ])
    const id = "yahoo-paste:ja'marr chase|WR|DAL"
    const out = await resolveRosterPlayerIdentities('yahoo', 'NFL', [id])
    expect(out.get(id)).toBeUndefined()
    expect(mocks.sleeper).not.toHaveBeenCalled()
  })

  it('names a Fleaflicker defence only from labels that agree', async () => {
    mocks.sleeper.mockResolvedValue(new Map([sleeperRow('MIN', 'Minnesota Vikings', 'DEF', 'MIN')]))
    const labels = { '2345': { name: 'Minnesota Vikings', team: 'Vikings', position: 'D/ST' } }
    const out = await resolveRosterPlayerIdentities('fleaflicker', 'NFL', ['2345'], labels)
    expect(out.get('2345')?.sleeperId).toBe('MIN')

    mocks.sleeper.mockClear()
    const none = await resolveRosterPlayerIdentities('fleaflicker', 'NFL', ['2345'])
    expect(none.get('2345')).toBeUndefined()
    const contradicted = await resolveRosterPlayerIdentities('fleaflicker', 'NFL', ['2345'],
      { '2345': { name: 'Minnesota Vikings', team: 'Bears', position: 'D/ST' } })
    expect(contradicted.get('2345')).toBeUndefined()
    expect(mocks.sleeper).not.toHaveBeenCalled()
  })

  it('names a labelled Fleaflicker player with a real club, not the old short-name label', async () => {
    mocks.identityMap.mockResolvedValue([
      { canonicalName: 'Tyler Bass', currentTeam: 'BUF', position: 'K', sleeperId: '6650' },
    ])
    mocks.sleeper.mockResolvedValue(new Map([sleeperRow('6650', 'Tyler Bass', 'K', 'BUF')]))
    const good = await resolveRosterPlayerIdentities('fleaflicker', 'NFL', ['15626'],
      { '15626': { name: 'Tyler Bass', team: 'BUF', position: 'K' } })
    expect(good.get('15626')?.sleeperId).toBe('6650')
    const old = await resolveRosterPlayerIdentities('fleaflicker', 'NFL', ['15626'],
      { '15626': { name: 'Tyler Bass', team: 'T. Bass', position: 'K' } })
    expect(old.get('15626')).toBeUndefined()
  })

  it('leaves other sports alone', async () => {
    const nba = await resolveRosterPlayerIdentities('manual', 'NBA', ['CIN'])
    expect(nba.get('CIN')).toBeUndefined()
    expect(mocks.sleeper).not.toHaveBeenCalled()
  })
})

describe('review queue names a miss from the roster labels', () => {
  it('queues an unmatched Fantrax id with the name the roster recorded', async () => {
    await resolveRosterPlayerIdentities('fantrax', 'NBA', ['07ap6'], { '07ap6': { name: 'Some Rookie', position: 'G', team: 'BOS' } })
    await vi.waitFor(() => expect(mocks.queue).toHaveBeenCalled())
    expect(mocks.queue).toHaveBeenCalledWith('fantrax', 'NBA', [{ id: '07ap6', name: 'Some Rookie' }])
  })
})
