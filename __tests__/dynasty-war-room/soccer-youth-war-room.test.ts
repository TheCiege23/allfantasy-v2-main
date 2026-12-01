/**
 * @vitest-environment node
 *
 * SOCCER DYNASTY WAR ROOM (owner, 2026-11-30, dynasty list item 5): free academy youth (Premier League 2) listed after
 * the ADP pool, never ranked or advised — the NHL prospect treatment (`nhl-prospect-free-agents.test.ts`), for soccer.
 * Chimmy's "who can I pick up" answer counts them the same way. Drives the real context builder, pool module and
 * engines; only the database and unrelated readers are stubbed.
 */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SOCCER_YOUTH_CACHE_KEY, type SoccerYouthRow } from '@/lib/player-identity/soccerYouthProspects'

const YOUTH: SoccerYouthRow[] = [
  ['11', 'Ethan Nwaneri', '2007-03-21', 'Arsenal', 'Midfielder', 900],
  ['12', 'Kid Keeper', '2006-01-01', 'Everton', 'Goalkeeper', 300],
  ['13', 'Drafted Already', '2006-01-01', 'Fulham', 'Defender', 200],
]

const db = vi.hoisted(() => ({
  league: null as unknown,
  rosters: [] as unknown[],
  adpRows: [] as unknown[],
  youthPool: null as unknown,
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => db.league) },
    roster: { findMany: vi.fn(async () => db.rosters) },
    leagueTeam: { findMany: vi.fn(async () => []) },
    sportsPlayer: { findMany: vi.fn(async () => []) },
    rookieDraftWindow: { findMany: vi.fn(async () => []) },
    futureDraftPick: { findMany: vi.fn(async () => []) },
    draftFact: { groupBy: vi.fn(async () => []) },
    allFantasyAdpSnapshot: { findMany: vi.fn(async () => db.adpRows) },
    sportsDataCache: {
      findUnique: vi.fn(async ({ where }: { where: { cacheKey: string } }) =>
        where.cacheKey === SOCCER_YOUTH_CACHE_KEY && db.youthPool ? { data: db.youthPool, expiresAt: new Date('2099-01-01') } : null),
    },
    playerIdentityMap: { findMany: vi.fn(async () => []) },
  },
}))
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: vi.fn(async () => ({ isMember: true, isCommissioner: false })) }))
vi.mock('@/lib/league/getEffectiveLeagueRosterTemplate', () => ({
  getEffectiveLeagueRosterTemplate: vi.fn(async () => ({
    template: {
      slots: [
        { slotName: 'MID', allowedPositions: ['MID'], starterCount: 2, benchCount: 0, reserveCount: 0, taxiCount: 0, isFlexibleSlot: false },
        { slotName: 'BN', allowedPositions: [], starterCount: 0, benchCount: 6, reserveCount: 0, taxiCount: 0, isFlexibleSlot: false },
      ],
    },
  })),
}))
vi.mock('@/lib/redraft-war-room/redraftInjuryNews', () => ({
  fetchRedraftInjuryNews: vi.fn(async () => ({ injuryByName: new Map(), newsCount: 0, injuriesAsOf: null })),
  injuryNameKey: (n: string) => String(n ?? '').trim().toLowerCase(),
}))
vi.mock('@/lib/dynasty-core/DynastySettingsService', () => ({ getEffectiveDynastySettings: vi.fn(async () => null) }))

import { buildDynastyWarRoomContext } from '@/lib/dynasty-war-room/dynastyWarRoomContext'
import { fetchDynastySoccerYouthFreeAgents } from '@/lib/dynasty-war-room/dynastyFreeAgentPool'
import { buildDynastyWaiverRecommendations } from '@/lib/dynasty-war-room/dynastyWaiverEngine'
import { buildDynastyWarRoomPrompt } from '@/lib/dynasty-war-room/dynastyWarRoomPrompt'
import { buildOtherSportAvailableContext } from '@/lib/chimmy/tools/availablePlayersOtherSports'

const adpRow = (name: string, pos: string, adp: number) => ({
  playerKey: `${name.toLowerCase()}|${pos.toLowerCase()}`, playerName: name, scoringFormat: 'points', averageOverallPick: adp, sampleSize: 10, contextHash: 'ctx', draftMode: 'snake',
})
const leagueRow = (over: Record<string, unknown> = {}) => ({ sport: 'SOCCER', season: 2026, isDynasty: true, leagueType: 'dynasty', leagueVariant: null, platform: 'native', settings: {}, ...over })
const pool = { league: 702, season: 2024, at: 'x', pagesDone: 1, totalPages: 1, complete: true, rows: YOUTH }

async function build() {
  const res = await buildDynastyWarRoomContext({ leagueId: 'L1', userId: 'af-user' })
  if (!res.ok) throw new Error(`build failed: ${res.status} ${res.error}`)
  return res.context
}

beforeEach(() => {
  db.youthPool = pool
  db.adpRows = [adpRow('Real Mid', 'MID', 10)]
  db.league = leagueRow()
  db.rosters = [{ id: 'r1', platformUserId: 'af-user', playerData: { lineup_sections: { starters: [{ id: 'p1', name: 'Rostered Mid', position: 'MID' }], taxi: [{ id: 'apifootball:13', name: 'Drafted Already', position: 'DEF' }] } }, faabRemaining: null }]
})

describe('SOCCER dynasty: the War Room lists free academy youth after the ADP pool', () => {
  it('free youth only, after the real free agents, with no value, ADP or age', async () => {
    const ctx = await build()
    expect(ctx.freeAgents.map((p) => p.playerId)).toEqual(['real mid|mid', 'apifootball:11', 'apifootball:12'])
    expect(ctx.freeAgents.find((p) => p.playerId === 'apifootball:11')).toMatchObject({ team: 'Arsenal', position: 'MID', dynastyValue: null, adp: null, age: null, hasNoValueSignal: true })
    expect(ctx.nhlProspectFreeAgents).toEqual({ total: 2, listed: 2 })
  })

  it('the waiver engine never ranks them; the prompt gets a soccer count, no names', async () => {
    const ctx = await build()
    const w = buildDynastyWaiverRecommendations(ctx, 'r1')
    expect(w.recommendedAdds.map((a) => a.playerId)).toEqual(['real mid|mid'])
    expect(w.unrankedProspects?.map((p) => p.playerId)).toEqual(['apifootball:11', 'apifootball:12'])
    const prompt = buildDynastyWarRoomPrompt({ context: ctx, waivers: w })
    expect(prompt).toContain("ACADEMY PROSPECTS: 2 academy (U21) prospects from England's Premier League 2")
    expect(prompt).not.toContain('NHL PROSPECTS')
    expect(prompt).not.toContain('Ethan Nwaneri')
  })

  it('a soccer redraft league, or an unreadable pool, gets none', async () => {
    const fakeDb = { sportsDataCache: { findUnique: vi.fn(async () => ({ data: pool, expiresAt: new Date('2099-01-01') })) } }
    expect(await fetchDynastySoccerYouthFreeAgents(fakeDb as never, { league: { sport: 'SOCCER', isDynasty: false, leagueType: 'redraft' }, rosteredIds: new Set() })).toBeNull()
    expect(fakeDb.sportsDataCache.findUnique).not.toHaveBeenCalled()
    db.youthPool = null
    const ctx = await build()
    expect(ctx.freeAgents.map((p) => p.playerId)).toEqual(['real mid|mid'])
  })

  it('fetchDynastySoccerYouthFreeAgents: null outside soccer dynasty, capped list with the true total', async () => {
    const fakeDb = { sportsDataCache: { findUnique: vi.fn(async () => ({ data: pool, expiresAt: new Date('2099-01-01') })) } }
    expect(await fetchDynastySoccerYouthFreeAgents(fakeDb as never, { league: { sport: 'NHL', isDynasty: true }, rosteredIds: new Set() })).toBeNull()
    const capped = await fetchDynastySoccerYouthFreeAgents(fakeDb as never, { league: { sport: 'SOCCER', isDynasty: true }, rosteredIds: new Set(), limit: 1 })
    expect(capped?.meta).toEqual({ total: 3, listed: 1 })
  })

  it('the panel uses soccer copy for a soccer league', () => {
    const panel = readFileSync('app/league/[leagueId]/tabs/dynasty/DynastyProspectFreeAgents.tsx', 'utf8')
    expect(panel).toMatch(/soccer \? 'dynastyWarRoom\.prospects\.titleSoccer'/)
    expect(readFileSync('app/league/[leagueId]/tabs/dynasty/DynastyWarRoomPanel.tsx', 'utf8')).toMatch(/<DynastyProspectFreeAgents [^>]*sport=\{context\.sport\}/)
  })
})

describe("Chimmy's who-can-I-pick-up answer", () => {
  const deps = { pool: async () => [], baseline: async () => new Map() as never, youthCount: async () => 7, prospectCount: async () => 3 }

  it('a soccer dynasty league is told the youth exist, unranked; redraft and NHL are not told about soccer youth', async () => {
    const soccer = await buildOtherSportAvailableContext({ leagueName: 'Prem', sport: 'SOCCER', leagueId: 'L', rostered: new Set(['x']), dynasty: true }, deps as never)
    expect(soccer).toContain("Also free in this dynasty league: 7 academy (U21) prospects from England's Premier League 2")
    const redraft = await buildOtherSportAvailableContext({ leagueName: 'Prem', sport: 'SOCCER', leagueId: 'L', rostered: new Set(['x']), dynasty: false }, deps as never)
    expect(redraft).not.toContain('academy')
    const nhl = await buildOtherSportAvailableContext({ leagueName: 'Hockey', sport: 'NHL', leagueId: 'L', rostered: new Set(['x']), dynasty: true }, deps as never)
    expect(nhl).toContain('3 NHL prospects from Fantrax')
    expect(nhl).not.toContain('academy')
  })
})
