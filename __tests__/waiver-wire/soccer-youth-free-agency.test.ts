/**
 * Soccer academy youth in free agency (owner, 2026-11-30, dynasty list item 4). The NHL Fantrax-prospect rule, for
 * SOCCER dynasty leagues and `apifootball:<id>` youth from the stored Premier League 2 pool: listed after real players,
 * addable and claimable, refused everywhere else, and awarded under the pro id once the linker has matched him.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import {
  assertSoccerYouthFreeAgencyAdd,
  linkedRosteredYouthIds,
  loadSoccerYouthFreeAgents,
  offersSoccerYouthFreeAgency,
  resolveSoccerYouthClaimAward,
  soccerYouthRosterMeta,
  SOCCER_YOUTH_AWARD_NOT_IN_LEAGUE_MESSAGE,
  SOCCER_YOUTH_AWARD_NOT_ON_LIST_MESSAGE,
  SOCCER_YOUTH_AWARD_UNREADABLE_MESSAGE,
  SOCCER_YOUTH_LIST_UNREADABLE_MESSAGE,
  SOCCER_YOUTH_NOT_IN_LEAGUE_MESSAGE,
  SOCCER_YOUTH_NOT_ON_LIST_MESSAGE,
} from '@/lib/waiver-wire/soccerYouthFreeAgency'
import { prospectCopyKeys } from '@/lib/waiver-wire/prospectFreeAgentDisplay'
import { SOCCER_YOUTH_CACHE_KEY, type SoccerYouthRow } from '@/lib/player-identity/soccerYouthProspects'
import { SOCCER_YOUTH_LINKS_CACHE_KEY } from '@/lib/redraft/rosterGameLogIdBridge'

const rows: SoccerYouthRow[] = [
  ['11', 'Ethan Nwaneri', '2007-03-21', 'Arsenal', 'Midfielder', 900],
  ['12', 'Kid Keeper', '2006-01-01', 'Everton', 'Goalkeeper', 300],
  ['13', 'Leo Forward', '2005-05-05', 'Leeds United', 'Forward', 100],
]
const DYNASTY = { sport: 'SOCCER', isDynasty: true, leagueType: 'dynasty' }

function fakeDb(opts: { links?: Record<string, string>; pool?: unknown; poolThrows?: boolean; identities?: Array<{ id: string; rollingInsightsId: string | null; sleeperId: string | null }>; poolRows?: Array<{ id: string }> } = {}) {
  const pool = opts.pool === undefined ? { league: 702, season: 2024, at: 'x', pagesDone: 1, totalPages: 1, complete: true, rows } : opts.pool
  return {
    sportsDataCache: {
      findUnique: vi.fn(async ({ where }: { where: { cacheKey: string } }) => {
        if (where.cacheKey === SOCCER_YOUTH_CACHE_KEY) {
          if (opts.poolThrows) throw new Error('db down')
          return pool ? { data: pool, expiresAt: new Date('2099-01-01') } : null
        }
        if (where.cacheKey === SOCCER_YOUTH_LINKS_CACHE_KEY) return { data: { links: opts.links ?? {} } }
        return null
      }),
    },
    playerIdentityMap: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => (opts.identities ?? []).filter((r) => where.id.in.includes(r.id))),
    },
    sportsPlayer: { findMany: vi.fn(async () => opts.poolRows ?? []) },
  }
}

describe('where and who', () => {
  it('only SOCCER leagues in the dynasty family', () => {
    expect(offersSoccerYouthFreeAgency(DYNASTY)).toBe(true)
    expect(offersSoccerYouthFreeAgency({ sport: 'soccer', leagueType: 'devy' })).toBe(true)
    expect(offersSoccerYouthFreeAgency({ sport: 'SOCCER', isDynasty: false, leagueType: 'redraft' })).toBe(false)
    expect(offersSoccerYouthFreeAgency({ sport: 'NHL', isDynasty: true })).toBe(false)
    expect(offersSoccerYouthFreeAgency(null)).toBe(false)
  })

  it('lists free youth only: not rostered, not a pool name; search and cap; total counts every free one', async () => {
    const db = fakeDb()
    const all = await loadSoccerYouthFreeAgents(db as never, { rosteredIds: new Set(['apifootball:12']), poolNames: new Set(['leo forward']) })
    expect(all.prospects.map((p) => p.playerId)).toEqual(['apifootball:11'])
    expect(all.total).toBe(1)
    const searched = await loadSoccerYouthFreeAgents(db as never, { rosteredIds: new Set(), query: 'keep', limit: 5 })
    expect(searched.prospects.map((p) => p.name)).toEqual(['Kid Keeper'])
    expect((await loadSoccerYouthFreeAgents(db as never, { rosteredIds: new Set(), limit: 1 })).total).toBe(3)
  })

  it('a roster row gets the youth name, position and academy club, not the bare id', async () => {
    expect(await soccerYouthRosterMeta(fakeDb() as never, 'apifootball:13')).toEqual({ playerName: 'Leo Forward', position: 'FWD', team: 'Leeds United' })
    expect(await soccerYouthRosterMeta(fakeDb() as never, 'apifootball:99')).toBeNull()
    expect(await soccerYouthRosterMeta(fakeDb() as never, '1440')).toBeNull()
  })
})

describe('the add / claim gate', () => {
  it('a youth id: refused outside soccer dynasty, off the list, or when the list cannot be read; allowed on it', async () => {
    await expect(assertSoccerYouthFreeAgencyAdd(fakeDb() as never, { sport: 'SOCCER', leagueType: 'redraft' }, 'apifootball:11', [])).rejects.toThrow(SOCCER_YOUTH_NOT_IN_LEAGUE_MESSAGE)
    await expect(assertSoccerYouthFreeAgencyAdd(fakeDb() as never, DYNASTY, 'apifootball:99', [])).rejects.toThrow(SOCCER_YOUTH_NOT_ON_LIST_MESSAGE)
    await expect(assertSoccerYouthFreeAgencyAdd(fakeDb({ poolThrows: true }) as never, DYNASTY, 'apifootball:11', [])).rejects.toThrow(SOCCER_YOUTH_LIST_UNREADABLE_MESSAGE)
    await expect(assertSoccerYouthFreeAgencyAdd(fakeDb() as never, DYNASTY, 'apifootball:11', [])).resolves.toBeUndefined()
  })

  it('a pro add is refused when a rostered youth has been linked to him; any other id is untouched', async () => {
    const db = fakeDb({ links: { '11': 'p-nwaneri' }, identities: [{ id: 'p-nwaneri', rollingInsightsId: '4100', sleeperId: null }] })
    const rosters = [{ players: ['apifootball:11'] }]
    expect([...(await linkedRosteredYouthIds(db as never, ['apifootball:11']))].sort()).toEqual(['4100', 'p-nwaneri'])
    await expect(assertSoccerYouthFreeAgencyAdd(db as never, DYNASTY, '4100', rosters)).rejects.toThrow('already on another roster')
    await expect(assertSoccerYouthFreeAgencyAdd(db as never, DYNASTY, '4200', rosters)).resolves.toBeUndefined()
    await expect(assertSoccerYouthFreeAgencyAdd(db as never, { sport: 'NFL' }, '4100', rosters)).resolves.toBeUndefined()
  })
})

describe('award time', () => {
  const run = (db: ReturnType<typeof fakeDb>, league: object | null, rostered: Array<[string, string]> = []) =>
    resolveSoccerYouthClaimAward(db as never, league as never, 'apifootball:11', 'R1', new Map(rostered))

  it('still a free youth → awarded as claimed', async () => {
    expect(await run(fakeDb(), DYNASTY)).toEqual({ kind: 'award', playerId: 'apifootball:11', aliases: ['apifootball:11'] })
  })

  it('linked since → awarded under his pro id, with every id he is known by', async () => {
    const db = fakeDb({ links: { '11': 'p-nwaneri' }, identities: [{ id: 'p-nwaneri', rollingInsightsId: '4100', sleeperId: null }], poolRows: [{ id: 'sp-ri' }, { id: 'sp-af' }] })
    expect(await run(db, DYNASTY)).toEqual({ kind: 'award', playerId: '4100', aliases: ['4100', 'p-nwaneri', 'sp-ri', 'sp-af', 'apifootball:11'], claimedPlayerId: 'apifootball:11' })
    // The pool rows are asked by source, never a bare id across sources.
    expect(db.sportsPlayer.findMany.mock.calls[0][0].where.OR).toEqual([
      { source: 'rolling_insights', externalId: { in: ['4100'] } },
      { source: 'api_football', externalId: { in: ['11'] } },
    ])
  })

  it('linked and the pro is already on a roster → fails as a taken player', async () => {
    const db = fakeDb({ links: { '11': 'p-nwaneri' }, identities: [{ id: 'p-nwaneri', rollingInsightsId: '4100', sleeperId: null }] })
    expect(await run(db, DYNASTY, [['4100', 'R2']])).toMatchObject({ kind: 'fail', message: 'Player no longer available (awarded to another team in this run).' })
  })

  it('refusals: not soccer dynasty, off the list, league unreadable', async () => {
    expect(await run(fakeDb(), { sport: 'SOCCER', leagueType: 'redraft' })).toMatchObject({ kind: 'fail', message: SOCCER_YOUTH_AWARD_NOT_IN_LEAGUE_MESSAGE })
    expect(await run(fakeDb({ pool: { ...{ league: 702, season: 2024, at: 'x', pagesDone: 1, totalPages: 1, complete: true }, rows: rows.slice(1) } }), DYNASTY)).toMatchObject({ kind: 'fail', message: SOCCER_YOUTH_AWARD_NOT_ON_LIST_MESSAGE })
    expect(await run(fakeDb(), null)).toMatchObject({ kind: 'fail', message: SOCCER_YOUTH_AWARD_UNREADABLE_MESSAGE })
  })
})

describe('wiring', () => {
  it('soccer screens use soccer copy; NHL keeps its own', () => {
    expect(prospectCopyKeys('SOCCER')).toEqual({ sortNote: 'waiverWire.prospects.sortNoteSoccer', tooltip: 'draftRoom.pool.prospectTooltipSoccer' })
    expect(prospectCopyKeys('NHL')).toEqual({ sortNote: 'waiverWire.prospects.sortNote', tooltip: 'draftRoom.pool.prospectTooltip' })
  })

  it('the list route, the add gate, the claim processor and the roster row all reach the soccer rule', () => {
    const route = readFileSync('app/api/waiver-wire/leagues/[leagueId]/players/route.ts', 'utf8')
    expect(route).toMatch(/if \(offersSoccerYouthFreeAgency\(league\)\) \{[\s\S]{0,400}loadSoccerYouthFreeAgents\([\s\S]{0,300}linkedRosteredYouthIds\(/)
    expect(route).toMatch(/const prospectFeed = prospectFeedFor\(league\)/)
    expect(readFileSync('lib/waiver-wire/transaction-eligibility.ts', 'utf8')).toMatch(/await assertSoccerYouthFreeAgencyAdd\(/)
    expect(readFileSync('lib/waiver-wire/process-engine.ts', 'utf8')).toMatch(/isSoccerYouthFreeAgentId\(addId\)\) \{[\s\S]{0,200}resolveSoccerYouthClaimAward\)/)
    expect(readFileSync('lib/league-runtime/redraftRosterMoveSync.ts', 'utf8')).toMatch(/sport\.toUpperCase\(\) === 'SOCCER' && isSoccerYouthFreeAgentId\(playerId\)\) \{\s*const meta = await soccerYouthRosterMeta\(/)
    for (const f of ['components/waiver-wire/WaiverPlayerRow.tsx', 'components/league/native/screens/NativeWaiversScreen.tsx']) {
      expect(readFileSync(f, 'utf8')).toMatch(/prospectCopyKeys\([^)]*\)\.tooltip/)
    }
  })
})
