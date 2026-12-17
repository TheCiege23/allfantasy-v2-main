// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  integrityFlags: [] as Array<Record<string, unknown>>,
  integrityWhere: null as unknown,
  threshold: null as number | null,
  wire: [] as unknown[],
  claims: [] as unknown[],
  scores: [] as unknown[],
  scoreWhere: null as Record<string, unknown> | null,
  z: null as Record<string, unknown> | null,
  roster: null as Record<string, unknown> | null,
  rosters: [] as Array<Record<string, unknown>>,
  teams: [] as Array<Record<string, unknown>>,
  zteams: [] as Array<{ rosterId: string; status: string }>,
  mine: null as Record<string, unknown> | null,
  results: null as unknown,
  viewer: { canSee: true, identity: { rosterIds: new Set<string>(), userIds: new Set<string>() } },
  itemLock: null as Date | null,
  itemLockFails: false,
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    integrityFlag: { findMany: vi.fn(async (a: { where: unknown }) => { db.integrityWhere = a.where; return db.integrityFlags }) },
    waiverTransaction: { findMany: vi.fn(async () => db.wire) },
    redraftWaiverClaim: { findMany: vi.fn(async () => db.claims) },
    leaguePlayerWeeklyScore: { findMany: vi.fn(async (a: { where: Record<string, unknown> }) => { db.scoreWhere = a.where; return db.scores }) },
    redraftRosterPlayer: { findMany: vi.fn(async () => [{ playerId: 'star', playerName: 'Star Back' }]) },
    roster: { findMany: vi.fn(async () => db.rosters), findFirst: vi.fn(async () => db.roster) },
    leagueTeam: { findMany: vi.fn(async () => db.teams) },
    zombieLeague: { findUnique: vi.fn(async () => db.z) },
    zombieLeagueTeam: { findMany: vi.fn(async () => db.zteams), findUnique: vi.fn(async () => db.mine) },
    zombieLeagueConfig: { findUnique: vi.fn(async () => null) },
  },
}))
vi.mock('@/lib/zombie/ZombieLeagueConfig', () => ({ getZombieLeagueConfig: vi.fn(async () => ({ dangerousDropThreshold: db.threshold })) }))
vi.mock('@/lib/zombie/ZombieInfectionEngine', () => ({ loadNativeWeekResults: vi.fn(async () => db.results) }))
vi.mock('@/lib/zombie/whispererViewer', () => ({ resolveWhispererViewer: vi.fn(async () => db.viewer) }))
vi.mock('@/lib/zombie/zombieRules', () => ({ getZombieRulesForSport: vi.fn(async () => ({ reviveThreshold: 3 })) }))
vi.mock('@/lib/zombie/beta2025ItemService', () => ({
  lastStarterDeadline: vi.fn(async () => { if (db.itemLockFails) throw new Error('no schedule'); return db.itemLock }),
}))
vi.mock('@/lib/zombie/zombieWeekGameStart', () => ({ trustedZombieWeekStart: vi.fn(async () => null) }))

import { evaluateCollusionFlags } from '@/lib/zombie/ZombieCollusionFlagService'
import { evaluateDangerousDrops, pickBigDrops } from '@/lib/zombie/ZombieValuableDropGuard'
import { describeZombieWeek, loadZombieWeekFacts, type ZombieWeekFactsInput } from '@/lib/zombie/ai/zombieWeekFacts'
import { pickChompinBlock } from '@/lib/zombie/zombieHomeSummary'
import { pickWhispererReveal, whispererMethod } from '@/lib/zombie/whispererReveal'
import { buildZombieWeeklyChecklist } from '@/lib/commissioner/zombieWeeklyChecklist'

const NOW = new Date('2026-12-13T12:00:00Z')
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000)
const item = (id: string, itemType: string) => ({ id, teamStatusId: 't', itemType, isUsed: false, isExpired: false })

describe('review flags are real', () => {
  it('reads the open flags of this league, with team names', async () => {
    db.integrityFlags = [{ affectedRosterIds: ['x1', 'x2'], affectedTeamNames: ['Brigade', 'Busters'], flagType: 'collusion', severity: 'medium', summary: 'Three one-way trades.' }]
    expect(await evaluateCollusionFlags('L1')).toEqual([expect.objectContaining({ teamNameA: 'Brigade', teamNameB: 'Busters', summary: 'Three one-way trades.' })])
    expect(db.integrityWhere).toEqual({ leagueId: 'L1', flagType: 'collusion', status: 'open' })
  })

  it('judges a drop on the league average, needs two scored weeks, and counts a repeat once', () => {
    const drops = [
      { rosterId: 'r1', playerId: 'star', at: day(-3) }, { rosterId: 'r1', playerId: 'star', at: day(-1) },
      { rosterId: 'r1', playerId: 'bench', at: day(-1) }, { rosterId: 'r2', playerId: 'once', at: day(-1) }, { rosterId: 'r2', playerId: 'unscored', at: day(-1) },
    ]
    const points = [
      { playerId: 'star', points: 20 }, { playerId: 'star', points: 15.5 }, { playerId: 'bench', points: 3 }, { playerId: 'bench', points: 4 }, { playerId: 'once', points: 40 },
    ]
    expect(pickBigDrops(drops, points, 15)).toEqual([{ rosterId: 'r1', playerId: 'star', at: day(-1), estimatedValue: 17.8 }])
    // Exactly on the line counts.
    expect(pickBigDrops(drops, points, 17.75)).toHaveLength(1)
    expect(pickBigDrops(drops, points, 17.76)).toHaveLength(0)
  })

  it('is off until the commissioner sets a line, and reads only weeks already played', async () => {
    db.z = { season: 2026, currentWeek: 9 }
    db.rosters = [{ id: 'r1', redraftRosterId: 'season-r1' }]
    db.wire = []
    db.claims = [{ rosterId: 'season-r1', dropPlayerId: 'star', processedAt: day(-2) }]
    db.scores = [{ playerId: 'star', points: 20 }, { playerId: 'star', points: 22 }]
    db.threshold = null
    expect(await evaluateDangerousDrops('L1', NOW)).toEqual([])
    db.threshold = 0
    expect(await evaluateDangerousDrops('L1', NOW)).toEqual([])
    db.threshold = 15
    // The season roster id is turned into the league roster the rest of Zombie names.
    expect(await evaluateDangerousDrops('L1', NOW)).toEqual([expect.objectContaining({ rosterId: 'r1', playerName: 'Star Back', estimatedValue: 21 })])
    expect(db.scoreWhere).toMatchObject({ seasonYear: 2026, week: { lt: 9 }, source: 'allfantasy' })
  })

  it('shows on the weekly list as a heads-up beside the normal week', () => {
    const base = { leagueId: 'L1', week: 6, paused: false, hold: null, correctionFromWeek: null, whispererReviewNeeded: false }
    const items = buildZombieWeeklyChecklist({ ...base, bigDrops: [{ team: 'Brigade', player: 'Star Back', average: 21 }] })
    expect(items.map((i) => [i.id, i.status])).toEqual([['zombie_ok', 'done'], ['zombie_big_drops', 'heads_up']])
    expect(items[1].detail.en).toBe('Brigade dropped Star Back (21 points a week). Nothing was reversed.')
    expect(items[1].detail.es).toContain('Star Back')
    const many = buildZombieWeeklyChecklist({ ...base, bigDrops: Array.from({ length: 5 }, (_, i) => ({ team: `T${i}`, player: `P${i}`, average: 20 })) })
    expect(many[1].detail.en).toContain('and 2 more')
  })
})

describe("On the Chompin' Block", () => {
  const game = (homeRosterId: string, homeScore: number, awayRosterId: string, awayScore: number) => ({ matchupId: homeRosterId, homeRosterId, awayRosterId, homeScore, awayScore, final: false })
  it('lists the three lowest teams still alive, and nobody before a point is scored', () => {
    const week = [game('a', 90, 'b', 70), game('c', 60, 'z', 10), game('d', 80, 'e', 65)]
    expect(pickChompinBlock(week, ['a', 'b', 'c', 'd', 'e'])).toEqual(['c', 'e', 'b'])
    expect(pickChompinBlock([game('a', 0, 'b', 0)], ['a', 'b'])).toEqual([])
    expect(pickChompinBlock(null, ['a'])).toEqual([])
  })
})

describe('the week in facts', () => {
  const base: ZombieWeekFactsInput = {
    week: 9, now: NOW, myStatus: 'Survivor', matchup: { opponentRosterId: 'r2', myScore: 0, opponentScore: 0, final: false },
    opponentName: 'Busters', opponentStatus: 'Zombie', whispererHidden: false, lossToZombieInfects: true, lossToWhispererInfects: true,
    enhanced: true, readyItems: [item('s1', 'serum'), item('s2', 'serum'), item('k', 'weapon_knife')], reviveSerums: 3, ambushesLeft: 0, itemLock: day(1), firstGame: day(0.5),
  }
  const text = (over: Partial<ZombieWeekFactsInput> = {}) => describeZombieWeek({ ...base, ...over }).join('\n')

  it('says who they play, what a loss does, and that serums work in this matchup', () => {
    const t = text()
    expect(t).toContain('the user plays Busters, shown as a zombie')
    expect(t).toContain('if the user loses to Busters they become a Zombie')
    expect(t).toContain('can be used in this matchup')
    expect(t).toContain('🔪 Knife +4')
    expect(t).toContain(day(1).toISOString())
  })

  it('says serums cannot be used against anyone but a Zombie', () => {
    expect(text({ opponentStatus: 'Survivor' })).toContain('cannot be used in this matchup')
  })

  it('a secret Whisperer: the same caution for every Survivor opponent, and no role named', () => {
    const t = text({ opponentStatus: 'Survivor', whispererHidden: true })
    expect(t).toContain('no Survivor opponent is proven safe')
    expect(t).not.toContain('infects no one')
    expect(text({ opponentStatus: 'Survivor' })).toContain('infects no one')
  })

  it('an unknown or past lock time is said, not estimated', () => {
    expect(text({ itemLock: null })).toContain('unknown right now')
    expect(text({ itemLock: day(-1) })).toContain('already passed')
  })

  it('a Zombie hears how many serums are left to come back, not how to score with them', () => {
    const t = text({ myStatus: 'Zombie', opponentStatus: 'Survivor' })
    expect(t).toContain('2 of the 3')
    expect(t).toContain('1 short')
    expect(t).toContain('Busters turns')
    expect(t).not.toContain('Weapons ready')
  })

  it('only the Whisperer hears about ambushes, and Simple Zombie has neither weapons nor ambushes', () => {
    expect(text()).not.toContain('Ambush')
    expect(text({ myStatus: 'Whisperer', opponentStatus: 'Survivor', ambushesLeft: 2 })).toContain('Ambushes left this season: 2')
    const simple = text({ myStatus: 'Whisperer', enhanced: false })
    expect(simple).not.toMatch(/Ambush|Knife/)
  })

  it('no matchup: never names an opponent', () => {
    const t = text({ matchup: null, opponentName: null, opponentStatus: null })
    expect(t).toContain('Do not name an opponent')
    expect(t).not.toContain('Busters')
  })
})

describe('loadZombieWeekFacts', () => {
  beforeEach(() => {
    db.z = { sport: 'NFL', season: 2026, status: 'active', currentWeek: 9, experienceMode: 'enhanced', hordeTakeoverWeek: null, whispererRecord: { userId: 'u2', ambushesRemaining: 2 }, coWhisperers: [] }
    db.roster = { id: 'r1', redraftRosterId: 'season-r1' }
    // Deliberately in a different order from the teams: names must come from the link, not the position.
    db.rosters = [{ id: 'r1', platformUserId: 'u1', playerData: null, redraftRoster: null }, { id: 'r2', platformUserId: 'u2', playerData: null, redraftRoster: null }]
    db.teams = [
      { id: 't2', teamName: 'Busters', ownerName: null, externalId: 'x2', platformUserId: 'u2', claimedByUserId: 'u2' },
      { id: 't1', teamName: 'Brigade', ownerName: null, externalId: 'x1', platformUserId: 'u1', claimedByUserId: 'u1' },
    ]
    db.zteams = [{ rosterId: 'r1', status: 'Survivor' }, { rosterId: 'r2', status: 'Whisperer' }]
    db.mine = { status: 'Survivor', items: [item('s1', 'serum')] }
    db.results = [{ matchupId: 'm', homeRosterId: 'r2', awayRosterId: 'r1', homeScore: 0, awayScore: 0, final: false }]
    db.viewer = { canSee: false, identity: { rosterIds: new Set(['r2']), userIds: new Set(['u2']) } }
    db.itemLock = day(1)
    db.itemLockFails = false
  })

  it('a member facing the secret Whisperer is told only what every screen shows', async () => {
    const t = (await loadZombieWeekFacts('L1', 'u1', NOW)).join('\n')
    expect(t).toContain('plays Busters, shown as a survivor')
    expect(t).not.toMatch(/whisperer\b.*Busters|loses to Busters/i)
    expect(t).toContain('no Survivor opponent is proven safe')
  })

  it('an open league names the role and the risk', async () => {
    db.viewer = { ...db.viewer, canSee: true }
    const t = (await loadZombieWeekFacts('L1', 'u1', NOW)).join('\n')
    expect(t).toContain('shown as a whisperer')
    expect(t).toContain('loses to Busters they become a Zombie')
  })

  it('an unreadable lock time is unknown, and the rest still answers', async () => {
    db.itemLockFails = true
    const t = (await loadZombieWeekFacts('L1', 'u1', NOW)).join('\n')
    expect(t).toContain('unknown right now')
    expect(t).toContain('Busters')
  })

  it('says nothing before the season, and that the rules ended after a takeover', async () => {
    db.z = { ...db.z!, status: 'setup' }
    expect(await loadZombieWeekFacts('L1', 'u1', NOW)).toEqual([])
    db.z = { ...db.z!, status: 'active', hordeTakeoverWeek: 8 }
    expect((await loadZombieWeekFacts('L1', 'u1', NOW)).join()).toContain('The Horde has taken over')
  })
})

describe('the Whisperer reveal', () => {
  const record = { userId: 'u2', displayName: 'raw name', selectionMode: 'offer_random', selectedAt: day(-2), isPubliclyRevealed: true, wasDefeated: false }
  const pick = (over: Partial<typeof record> = {}, whispererIsPublic: boolean | null = true) =>
    pickWhispererReveal({ whispererIsPublic, records: [{ ...record, ...over }], nameOf: (id) => (id === 'u2' ? 'Busters' : null), now: NOW })

  it('names the team and how it was picked, once per draw', () => {
    expect(pick()).toMatchObject({ names: ['Busters'], selectionMode: 'offer_random' })
    expect(pick()!.key).not.toBe(pick({ selectedAt: day(-1) })!.key)
    expect(whispererMethod('offer_random')).toContain('one at a time')
    expect(whispererMethod('offer_random', true)).toContain('sorteo')
  })

  it('never opens in a secret league, for an unrevealed record, a replaced Whisperer or an old draw', () => {
    expect(pick({}, false)).toBeNull()
    expect(pick({}, null)).toBeNull()
    expect(pick({ isPubliclyRevealed: false })).toBeNull()
    expect(pick({ wasDefeated: true })).toBeNull()
    expect(pick({ selectedAt: day(-15) })).toBeNull()
    expect(pickWhispererReveal({ whispererIsPublic: true, records: [], nameOf: () => null, now: NOW })).toBeNull()
  })
})
