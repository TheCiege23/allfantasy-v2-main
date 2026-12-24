/**
 * Who is on a connected Yahoo basketball, baseball or hockey roster.
 *
 * The import writes `rolling_insights:<our number>` for every player it identified, and leaves Yahoo's key on the rest.
 * Every reader of a roster answers "who is this" through the functions below. The database double honours the
 * query's `where`, so a read that forgot the sport or asked for the wrong spelling finds nobody.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, string | null>
const identity = (over: Row): Row => ({
  sport: 'NHL', canonicalName: 'A PLAYER', position: null, currentTeam: null, rollingInsightsId: null, sleeperId: null, cfbdId: null,
  espnId: null, fantraxId: null, mflId: null, fleaflickerId: null, ...over,
})
const h = vi.hoisted(() => ({ identities: [] as Array<Record<string, string | null>>, facts: [] as Array<Record<string, unknown>>, reads: 0, fail: false }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    playerIdentityMap: {
      findMany: vi.fn(async ({ where }: { where: Record<string, any> }) => {
        h.reads++
        if (h.fail) throw new Error('db down')
        return h.identities.filter((row) => Object.entries(where).every(([key, want]) =>
          Array.isArray(want?.in) ? want.in.includes(row[key]) : typeof want === 'object' ? row[key] !== want.not : row[key] === want))
      }),
    },
    sportsPlayer: {
      findMany: vi.fn(async ({ where }: { where: Record<string, any> }) => {
        const wanted: string[] = (where.OR ?? []).flatMap((c: any) => (c.source === 'rolling_insights' ? c.externalId.in : []))
        return wanted.map((externalId) => ({ externalId, source: 'rolling_insights', imageUrl: `https://img.test/${externalId}.png`, sleeperId: null, team: null }))
      }),
    },
    transactionFact: { findMany: vi.fn(async () => h.facts) },
    playerProviderIdentity: { findMany: vi.fn(async () => []) },
  },
}))
vi.mock('@/lib/player-identity/playerIdReviewQueue', () => ({ queueUnmatchedPlayerIds: vi.fn(async () => undefined) }))

import { readDeclaredRollingInsightsPlayers } from '@/lib/player-identity/declaredRollingInsightsPlayers'
import { resolveProviderRosterPlayers } from '@/lib/player-identity/resolveProviderRosterPlayers'
import { isRegistryMatch, resolveRosterPlayerIdentities } from '@/lib/player-identity/resolveRosterPlayerIdentities'
import { resolvePlayers } from '@/lib/shared-services/player-identity/PlayerIdentityResolver'
import { connectedRosterPlayers } from '@/lib/core-app/connectedRoster'
import { readCompletedYahooTrade } from '@/lib/integrity/completedYahooTrades'

const HUGHES = 'rolling_insights:2349'
const AHO = 'rolling_insights:2088'
const UNKNOWN = '465.p.77'

beforeEach(() => {
  h.reads = 0
  h.fail = false
  h.facts = []
  h.identities = [
    identity({ canonicalName: 'Jack Hughes', position: 'C', currentTeam: 'NEW JERSEY DEVILS', rollingInsightsId: '2349' }),
    identity({ canonicalName: 'Sebastian Aho', position: 'C', currentTeam: 'CAROLINA HURRICANES', rollingInsightsId: '2088' }),
    // Rolling Insights numbers each sport separately: basketball's 2349 is somebody else.
    identity({ sport: 'NBA', canonicalName: 'Wrong Sport', position: 'PG', currentTeam: 'BOSTON CELTICS', rollingInsightsId: '2349' }),
  ]
})

describe('readDeclaredRollingInsightsPlayers', () => {
  it('keys each record by the id the roster uses, in the league’s sport', async () => {
    const found = await readDeclaredRollingInsightsPlayers('NHL', [HUGHES, UNKNOWN, '2088'])
    expect([...found].map(([id, p]) => [id, p.canonicalName, p.rollingInsightsId])).toEqual([[HUGHES, 'Jack Hughes', '2349']])
  })

  it('reads nothing for a roster with no such id, and names nobody by a number two records share', async () => {
    expect((await readDeclaredRollingInsightsPlayers('NHL', [UNKNOWN, '2349', null])).size).toBe(0)
    expect(h.reads).toBe(0)
    h.identities.push(identity({ canonicalName: 'Another Jack Hughes', rollingInsightsId: '2349' }))
    expect([...(await readDeclaredRollingInsightsPlayers('NHL', [HUGHES, AHO])).keys()]).toEqual([AHO])
  })
})

describe('the shared roster readers', () => {
  it('resolveProviderRosterPlayers returns him under the roster’s own spelling', async () => {
    const found = await resolveProviderRosterPlayers('yahoo', [HUGHES, UNKNOWN, '2088'], 'NHL')
    expect([...found.keys()]).toEqual([HUGHES])
    expect(found.get(HUGHES)).toMatchObject({ name: 'Jack Hughes', position: 'C', team: 'NEW JERSEY DEVILS', rollingInsightsId: '2349' })
  })

  it('resolveRosterPlayerIdentities matches our record, and gives anyone else only the name Yahoo sent', async () => {
    const labels = { [UNKNOWN]: { name: 'Nobody Filed', position: 'G', team: 'NJ' }, [HUGHES]: { name: 'J. Hughes', position: 'LW', team: 'NJ' } }
    const found = await resolveRosterPlayerIdentities('yahoo', 'NHL', [HUGHES, UNKNOWN], labels)
    expect(found.get(HUGHES)).toMatchObject({ name: 'Jack Hughes', position: 'C', rollingInsightsId: '2349' })
    expect(isRegistryMatch(found.get(HUGHES))).toBe(true)
    // A name and nothing more: no record of ours was matched, so nothing may price him.
    expect(found.get(UNKNOWN)).toMatchObject({ name: 'Nobody Filed', position: null, team: null })
    expect(isRegistryMatch(found.get(UNKNOWN))).toBe(false)
  })

  it('still names a roster when our records cannot be read', async () => {
    h.fail = true
    const found = await resolveRosterPlayerIdentities('yahoo', 'NHL', [HUGHES], { [HUGHES]: { name: 'Jack Hughes', position: 'C', team: 'NJ' } })
    expect(found.get(HUGHES)?.name).toBe('Jack Hughes')
  })

  it('resolvePlayers settles him by id, so a namesake cannot make him ambiguous', async () => {
    h.identities.push(identity({ canonicalName: 'Jack Hughes', position: 'C', currentTeam: 'LOS ANGELES KINGS', rollingInsightsId: '4215' }))
    const [hit] = await resolvePlayers([{ provider: 'yahoo', sourceId: HUGHES, name: 'Jack Hughes', sport: 'NHL' } as never])
    expect(JSON.stringify(hit)).toContain('NEW JERSEY DEVILS')
    expect(JSON.stringify(hit)).not.toContain('LOS ANGELES KINGS')
  })

  it('resolvePlayers asks nothing by number when no sport says whose number it is', async () => {
    const [hit] = await resolvePlayers([{ provider: 'yahoo', sourceId: HUGHES } as never])
    expect(JSON.stringify(hit)).not.toContain('NEW JERSEY DEVILS')
    expect(h.reads).toBe(0)
  })

  it('a connected roster shows his photo and club badge', async () => {
    const [hughes, unknown] = await connectedRosterPlayers('yahoo', 'NHL', [HUGHES, UNKNOWN])
    expect(hughes).toMatchObject({ id: HUGHES, name: 'Jack Hughes', position: 'C', rollingInsightsId: '2349', imageUrl: 'https://img.test/2349.png' })
    expect(hughes!.logoUrl).toBeTruthy()
    expect(unknown).toMatchObject({ id: UNKNOWN, imageUrl: null })
  })
})

describe('a completed Yahoo trade', () => {
  const HIS_KEY = '465.p.8888'
  /** The ledger keeps Yahoo's keys: converting them would save every old trade a second time. */
  const fact = (playerId: string, rosterId: string, direction: string, name: string, team: string) => ({
    playerId, rosterId, createdAt: new Date('2026-12-01T10:00:00Z'),
    payload: { status: 'successful', direction, teamKeys: ['t1', 't2'], playerMetadata: { name, position: 'C', team } },
  })
  beforeEach(() => {
    h.facts = [
      fact(HIS_KEY, 't1', 'drop', 'Jack Hughes', 'NJ'), fact(HIS_KEY, 't2', 'add', 'Jack Hughes', 'NJ'),
      fact(UNKNOWN, 't2', 'drop', 'Nobody Filed', 'NJ'), fact(UNKNOWN, 't1', 'add', 'Nobody Filed', 'NJ'),
    ]
  })
  const ids = async (sport?: string) => {
    const trade = await readCompletedYahooTrade('L', 'tx', sport)
    return { assets: trade!.assets.map((row) => row.asset.playerId).sort(), named: [...trade!.playerMetadata].map(([id, p]) => `${id} ${p.name}`).sort() }
  }

  it('names its players by the ids the league’s rosters use, so the trade board knows them', async () => {
    expect(await ids('NHL')).toEqual({
      assets: [UNKNOWN, HUGHES],
      named: [`${UNKNOWN} Nobody Filed`, `${HUGHES} Jack Hughes`],
    })
  })

  it('is left as recorded in football, without a sport, and when our records cannot be read', async () => {
    const recorded = { assets: [UNKNOWN, HIS_KEY], named: [`${UNKNOWN} Nobody Filed`, `${HIS_KEY} Jack Hughes`] }
    expect(await ids('NFL')).toEqual(recorded)
    expect(await ids()).toEqual(recorded)
    h.fail = true
    expect(await ids('NHL')).toEqual(recorded)
  })
})
