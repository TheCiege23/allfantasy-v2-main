/**
 * Soccer "Called up!" (owner, 2026-11-30). A soccer youth is drafted as `apifootball:<id>`. Once he is in our SOCCER pool,
 * the scheduled linker records `apiFootballId → PlayerIdentityMap.id` in one cache row; the scoring bridge reads that map,
 * so he starts scoring; and the lineup flag reads the same bridge, so "Called up!" and his first points arrive together.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { planSoccerYouthLinks, linkSoccerYouthIdentities, type SoccerIdentity } from '@/lib/player-identity/linkSoccerYouthIdentities'
import { bridgeRosterIdsToGameLogIds, SOCCER_YOUTH_LINKS_CACHE_KEY } from '@/lib/redraft/rosterGameLogIdBridge'
import { loadCalledUpProspectIds } from '@/lib/devy/prospectCallUps'
import { SOCCER_YOUTH_CACHE_KEY, type SoccerYouthRow } from '@/lib/player-identity/soccerYouthProspects'

const NOW = new Date('2026-11-30T12:00:00Z')
const youth = (id: string, name: string, born: string): SoccerYouthRow => [id, name, born, 'Arsenal', 'Midfielder', 500]
const person = (id: string, name: string, dob: string | null = null): SoccerIdentity => ({ id, normalizedName: name.toLowerCase(), canonicalName: name, dob })

describe('which youth link to which pro identity', () => {
  it('links a unique name; refuses ambiguity on either side, a different birth date, the too-old, and a claimed identity', () => {
    const rows = [
      youth('11', 'Ethan Nwaneri', '2007-03-21'),
      youth('12', 'Jack Smith', '2006-01-01'), // two pros share the name
      youth('13', 'Sam Twin', '2006-01-01'),
      youth('14', 'Sam Twin', '2006-05-01'), // two youth share the name
      youth('15', 'Leo Dob', '2006-01-01'), // pro has a different birth date
      youth('16', 'Max Match', '2005-02-02'), // pro has the same birth date
      youth('17', 'Old Hand', '1999-01-01'),
      youth('18', 'No Pro', '2006-01-01'),
      youth('19', 'Kai Claimed', '2006-01-01'), // identity already linked to another youth
      youth('20', 'Already Done', '2006-01-01'),
    ]
    const identities = [
      person('p-nwaneri', 'Ethan Nwaneri'),
      person('p-smith-a', 'Jack Smith'),
      person('p-smith-b', 'Jack Smith'),
      person('p-twin', 'Sam Twin'),
      person('p-dob', 'Leo Dob', '2004-09-09'),
      person('p-match', 'Max Match', '2005-02-02'),
      person('p-old', 'Old Hand'),
      person('p-claimed', 'Kai Claimed'),
      person('p-done', 'Already Done'),
    ]
    const { links, counts } = planSoccerYouthLinks(rows, identities, NOW, { '99': 'p-claimed', '20': 'p-done' })
    expect(links).toEqual([
      { identityId: 'p-nwaneri', apiFootballId: '11' },
      { identityId: 'p-match', apiFootballId: '16' },
    ])
    expect(counts).toMatchObject({ eligible: 9, linked: 2, ambiguousName: 3, dobMismatch: 1, noIdentity: 1, identityTaken: 1, alreadyLinked: 1 })
  })

  it('the runner merges into the stored map and never drops an existing link', async () => {
    const store = new Map<string, unknown>([
      [SOCCER_YOUTH_CACHE_KEY, { league: 702, season: 2024, at: 'x', pagesDone: 1, totalPages: 1, complete: true, rows: [youth('11', 'Ethan Nwaneri', '2007-03-21')] }],
      [SOCCER_YOUTH_LINKS_CACHE_KEY, { links: { '5': 'p-earlier' } }],
    ])
    const db = {
      sportsDataCache: {
        findUnique: vi.fn(async ({ where }: { where: { cacheKey: string } }) => (store.has(where.cacheKey) ? { data: store.get(where.cacheKey) } : null)),
        upsert: vi.fn(async ({ where, update }: { where: { cacheKey: string }; update: { data: unknown } }) => { store.set(where.cacheKey, update.data) }),
      },
      playerIdentityMap: { findMany: vi.fn(async () => [person('p-nwaneri', 'Ethan Nwaneri')]) },
    }
    expect(await linkSoccerYouthIdentities(db as never, { now: NOW, dryRun: true })).toMatchObject({ linked: 1, written: 0 })
    expect(db.sportsDataCache.upsert).not.toHaveBeenCalled()
    expect(await linkSoccerYouthIdentities(db as never, { now: NOW })).toMatchObject({ linked: 1, written: 1, totalLinks: 2 })
    expect((store.get(SOCCER_YOUTH_LINKS_CACHE_KEY) as { links: unknown }).links).toEqual({ '5': 'p-earlier', '11': 'p-nwaneri' })
    expect(await linkSoccerYouthIdentities(db as never, { now: NOW })).toMatchObject({ linked: 0, alreadyLinked: 1, written: 0 })
  })

  it('🛑 never writes PlayerIdentityMap.apiSportsId (soccer RI ids 1–4876 overlap API-Football ids)', () => {
    const src = readFileSync('lib/player-identity/linkSoccerYouthIdentities.ts', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(src).not.toMatch(/apiSportsId/)
    expect(src).not.toMatch(/updateMany/)
  })
})

describe('the scoring bridge reads the link map', () => {
  const identityDb = (opts: { links?: Record<string, string>; identities?: Array<{ id: string; sport: string }>; withCache?: boolean }) => ({
    ...(opts.withCache === false
      ? {}
      : { sportsDataCache: { findUnique: vi.fn(async ({ where }: { where: { cacheKey: string } }) => (where.cacheKey === SOCCER_YOUTH_LINKS_CACHE_KEY ? { data: { links: opts.links ?? {} } } : null)) } }),
    playerIdentityMap: {
      findMany: vi.fn(async ({ where }: { where: { sport: { in: string[] }; id?: { in: string[] } } }) =>
        (opts.identities ?? [])
          .filter((r) => where.sport.in.includes(r.sport) && (where.id ? where.id.in.includes(r.id) : false))
          .map((r) => ({ id: r.id, rollingInsightsId: null, sleeperId: null }))),
    },
  })

  it('maps a linked youth to his identity id, the id SOCCER game logs are keyed by', async () => {
    const db = identityDb({ links: { '11': 'p-nwaneri' }, identities: [{ id: 'p-nwaneri', sport: 'SOCCER' }] })
    const bridge = await bridgeRosterIdsToGameLogIds(db as never, ['SOCCER'], ['apifootball:11', 'apifootball:12'])
    expect(bridge.rosterIdFor('p-nwaneri')).toBe('apifootball:11')
    expect(bridge.bridgedByApiFootball).toBe(1)
  })

  it('CONTROL: no link, a link to another sport, or a db without the cache bridges nothing', async () => {
    expect((await bridgeRosterIdsToGameLogIds(identityDb({}) as never, ['SOCCER'], ['apifootball:11'])).bridgedByApiFootball).toBe(0)
    const otherSport = identityDb({ links: { '11': 'p-x' }, identities: [{ id: 'p-x', sport: 'NBA' }] })
    expect((await bridgeRosterIdsToGameLogIds(otherSport as never, ['SOCCER'], ['apifootball:11'])).bridgedByApiFootball).toBe(0)
    const noCache = identityDb({ links: { '11': 'p-nwaneri' }, identities: [{ id: 'p-nwaneri', sport: 'SOCCER' }], withCache: false })
    expect((await bridgeRosterIdsToGameLogIds(noCache as never, ['SOCCER'], ['apifootball:11'])).bridgedByApiFootball).toBe(0)
  })

  it('refuses an identity another roster id already reaches — one man never scores twice', async () => {
    const db = identityDb({ links: { '11': 'p-nwaneri' }, identities: [{ id: 'p-nwaneri', sport: 'SOCCER' }] })
    const bridge = await bridgeRosterIdsToGameLogIds(db as never, ['SOCCER'], ['p-nwaneri', 'apifootball:11'])
    expect(bridge.rosterIdFor('p-nwaneri')).toBe('p-nwaneri')
    expect(bridge.apiFootballRefused).toEqual(['apifootball:11'])
  })
})

describe('"Called up!" for soccer', () => {
  it('flags a linked youth on a SOCCER roster, not an unlinked one, and not a Fantrax id', async () => {
    const db = {
      sportsDataCache: { findUnique: vi.fn(async () => ({ data: { links: { '11': 'p-nwaneri' } } })) },
      playerIdentityMap: { findMany: vi.fn(async ({ where }: { where: { id?: { in: string[] } } }) => (where.id?.in.includes('p-nwaneri') ? [{ id: 'p-nwaneri', rollingInsightsId: null, sleeperId: null }] : [])) },
    }
    expect(await loadCalledUpProspectIds(db as never, 'SOCCER', ['apifootball:11', 'apifootball:12', 'fantrax:abc', '1440'])).toEqual(['apifootball:11'])
  })

  it('🛑 an MLB/NHL Fantrax prospect is called up only once linked — against the REAL bridge, which maps every id to itself', async () => {
    const db = {
      playerIdentityMap: {
        findMany: vi.fn(async ({ where }: { where: { fantraxId?: { in: string[] } } }) =>
          where.fantraxId?.in.includes('aaa') ? [{ id: 'p-linked', rollingInsightsId: '777', sleeperId: null, fantraxId: 'aaa' }] : []),
      },
    }
    expect(await loadCalledUpProspectIds(db as never, 'MLB', ['fantrax:aaa', 'fantrax:bbb'])).toEqual(['fantrax:aaa'])
    expect(await loadCalledUpProspectIds(db as never, 'NHL', ['fantrax:bbb'])).toEqual([])
  })

  it('the intel tick runs the linker after the youth ingest', () => {
    const src = readFileSync('app/api/cron/import-players/route.ts', 'utf8')
    expect(src.indexOf("jobName: 'soccer-youth-links'")).toBeGreaterThan(src.indexOf("jobName: 'soccer-youth-prospects'"))
    expect(src).toMatch(/jobName: 'soccer-youth-links'[\s\S]{0,200}linkSoccerYouthIdentities\(prisma as never\)/)
  })
})
