// @vitest-environment node
/**
 * Ambush schedule picker (preview → finalize) and Use item (serum / bomb) run in every supported
 * sport: NFL, NBA, NHL, MLB, NCAAF, NCAAB, Soccer. Prisma and the schedule feeds are mocked; the
 * services under test are the real ones.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  z: {} as any, team: {} as any, opponent: 'Zombie', record: {} as any, co: null as any,
  players: [] as any[], starts: new Map<string, Date>(), logs: new Map<string, any>(), matches: [] as any[],
  audit: [] as any[], auditLog: [] as any[], chat: [] as any[], ambushActions: new Map<string, any>(),
  score: vi.fn(), kickoff: vi.fn(), tx: null as any,
}))
vi.mock('@/lib/redraft/lineupLock', () => ({
  buildWeekKickoffMap: vi.fn(async (_db: unknown, args: unknown) => { h.kickoff(args); return { byTeam: h.starts, firstKickoff: null, warnings: [] } }),
  lockTeamLookupKeys: (_: string, team: string) => [team],
}))
vi.mock('@/lib/zombie/zombieWeekGameStart', () => ({
  trustedZombieWeekStart: vi.fn(async (sport, season, week) => {
    h.kickoff({ sport, season, week })
    return [...h.starts.values()].sort((a, b) => a.getTime() - b.getTime())[0] ?? null
  }),
}))
vi.mock('@/lib/redraft/lineupLockCurrentTeam', () => ({ resolveCurrentLockTeams: vi.fn(async () => new Map()) }))
vi.mock('@/lib/redraft/weekLineupSlots', () => ({ loadWeekLineups: vi.fn(async () => new Map()), weekSlotType: (p: any) => p.slotType }))
vi.mock('@/lib/redraft/scoringEngine', () => ({ updateMatchupScores: h.score }))
vi.mock('@/lib/prisma', () => {
  const db: any = {
    $queryRaw: vi.fn(async () => []),
    zombieLeague: { findUnique: vi.fn(async () => h.z), findUniqueOrThrow: vi.fn(async () => h.z) },
    zombieWeeklyResolution: { findUnique: vi.fn(async () => null) },
    zombieLeagueConfig: { findUnique: vi.fn(async () => null) },
    whispererRecord: {
      findUnique: vi.fn(async () => h.record),
      updateMany: vi.fn(async () => { if (h.record.ambushesRemaining <= 0) return { count: 0 }; h.record.ambushesRemaining--; h.record.ambushesUsed++; return { count: 1 } }),
    },
    zombieCoWhisperer: {
      findUnique: vi.fn(async () => h.co),
      updateMany: vi.fn(async () => { h.co.ambushesRemaining--; h.co.ambushesUsed++; return { count: 1 } }),
    },
    redraftSeason: { findFirst: vi.fn(async () => ({ id: 'season' })) },
    redraftRoster: {
      findFirst: vi.fn(async () => ({ id: 'RR' })), findUnique: vi.fn(async () => ({ ownerId: 'other' })),
      findMany: vi.fn(async (a: any) => a.where.id.in.map((id: string) => ({ id, teamName: `Team ${id}`, ownerId: null }))),
    },
    redraftRosterPlayer: { findMany: vi.fn(async (a: any) => h.players.filter(p => a.where.rosterId?.in ? a.where.rosterId.in.includes(p.rosterId) : p.rosterId === a.where.rosterId)) },
    redraftMatchup: {
      findFirst: vi.fn(async () => ({ id: 'M', homeRosterId: 'RR', awayRosterId: 'OTHER', status: 'active' })),
      findMany: vi.fn(async (a: any) => a.where.seasonId ? structuredClone(h.matches) : h.matches.filter(m => m.awayRosterId).map(m => ({ id: m.id }))),
      update: vi.fn(async (a: any) => { const row = h.matches.find(m => m.id === a.where.id); Object.assign(row, a.data); return row }),
    },
    roster: { findFirst: vi.fn(async (a: any) => ({ id: a.where.OR ? 'opponent' : 'R' })), findMany: vi.fn(async () => []) },
    zombieLeagueTeam: {
      findUnique: vi.fn(async (a: any) => a.where.leagueId_rosterId?.rosterId === 'opponent' ? { status: h.opponent } : h.team),
      updateMany: vi.fn(async () => ({ count: 1 })), findMany: vi.fn(async () => []),
    },
    zombieTeamItem: { updateMany: vi.fn(async (a: any) => {
      const held = h.team.items.filter((i: any) => a.where.id.in.includes(i.id) && !i.isUsed && !i.isExpired)
      held.forEach((i: any) => Object.assign(i, a.data)); return { count: held.length }
    }) },
    zombieChimmyAction: {
      create: vi.fn(async (a: any) => { const row = { id: `log-${h.logs.size}`, ...a.data, resolvedAt: null }; h.logs.set(row.id, row); return { ...row } }),
      upsert: vi.fn(async (a: any) => { if (!h.logs.has(a.where.id)) h.logs.set(a.where.id, { ...a.create, resolvedAt: null }); return { ...h.logs.get(a.where.id) } }),
      findUniqueOrThrow: vi.fn(async (a: any) => ({ ...h.logs.get(a.where.id) })),
      update: vi.fn(async (a: any) => { Object.assign(h.logs.get(a.where.id), a.data); return { ...h.logs.get(a.where.id) } }),
    },
    zombieAmbushAction: { findUnique: vi.fn(async (a: any) => h.ambushActions.get(a.where.id) ?? null), create: vi.fn(async (a: any) => { h.ambushActions.set(a.data.id, a.data); return a.data }) },
    zombieAuditLog: { create: vi.fn(async (a: any) => { h.auditLog.push(a.data); return a.data }) },
    zombieAuditEntry: { create: vi.fn(async (a: any) => { h.audit.push(a.data); return a.data }) },
    league: { findUniqueOrThrow: vi.fn(async () => ({ userId: 'owner' })) },
    leagueChatMessage: { create: vi.fn(async (a: any) => { h.chat.push(a.data); return a.data }) },
    $transaction: vi.fn(async (run: any) => {
      const snap = structuredClone({ items: h.team.items, matches: h.matches, record: h.record })
      try { return await run(db) } catch (e) { h.team.items = snap.items; h.matches = snap.matches; Object.assign(h.record, snap.record); throw e }
    }),
  }
  h.tx = db
  return { prisma: db }
})

import { ZOMBIE_POLICY_SPORTS, normalizeZombieSport, weaponScaleForSport, zombiePeriodLabel } from '@/lib/zombie/zombieItemPolicy'
import { processBetaItemUse, usesBeta2025Items } from '@/lib/zombie/beta2025ItemService'
import { previewBetaAmbush, executeBetaAmbush } from '@/lib/zombie/beta2025Ambush'
import { betaItemBonus, weaponForBaseScore } from '@/lib/zombie/beta2025Items'
import { formatAmbushAnnouncement } from '@/lib/zombie/ambushSchedule'
import { getZombieSeasonSchedule } from '@/lib/zombie/zombieSeasonSchedule'
import { weaponBandText } from '@/app/zombie/components/chimmy/BetaItemControls'

const SPORTS = [...ZOMBIE_POLICY_SPORTS]
const future = () => new Date(Date.now() + 3_600_000)
const past = () => new Date(Date.now() - 3_600_000)
const item = (id: string, itemType = 'serum') => ({ id, teamStatusId: 'T', itemType, isUsed: false, isExpired: false, activationState: 'ready' })
const REQUEST = (n: number) => `req-${String(n).padStart(16, '0')}`

function league(sport: string, extra: Record<string, unknown> = {}) {
  return { id: 'z', leagueId: 'L', universeId: null, sport, season: 2026, status: 'active', currentWeek: 4, experienceMode: 'enhanced',
    hordeTakeoverWeek: null, correctionHoldFromWeek: null, ...extra }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.logs.clear(); h.ambushActions.clear(); h.audit = []; h.auditLog = []; h.chat = []; h.opponent = 'Zombie'; h.co = null
})

describe('policy covers all 7 sports', () => {
  it.each(SPORTS)('%s uses the 2025 item engine and Ambush remap', sport => {
    expect(normalizeZombieSport(sport)).toBe(sport)
    expect(usesBeta2025Items({ sport })).toBe(true)
    expect(usesBeta2025Items({ sport: sport.toLowerCase() })).toBe(true)
  })
  it('maps stored aliases and rejects unknown sports', () => {
    expect(normalizeZombieSport('NCAAFB')).toBe('NCAAF')
    expect(normalizeZombieSport('ncaab')).toBe('NCAAB')
    expect(normalizeZombieSport('CRICKET')).toBeNull()
    expect(usesBeta2025Items({ sport: 'CRICKET' })).toBe(false)
  })
  it.each(SPORTS)('%s weapon bands scale to the sport and bonuses stay +4…+35', sport => {
    const scale = weaponScaleForSport(sport)
    expect(scale).toBeGreaterThan(0)
    if (sport === 'NFL') expect(scale).toBe(1)
    expect(weaponForBaseScore(100 * scale, scale)).toBe('weapon_knife')
    expect(weaponForBaseScore(120 * scale, scale)).toBe('weapon_bomb')
    expect(weaponForBaseScore(100 * scale - 1, scale)).toBeNull()
    expect(weaponBandText(scale)).toMatch(/^Knife .+ · Axe .+ · Bow .+ · Gun .+ · Bomb .+\+$/)
  })
  it('NFL defaults are unchanged', () => {
    expect(weaponForBaseScore(104.99)).toBe('weapon_knife')
    expect(weaponForBaseScore(119.99)).toBe('weapon_gun')
    expect(weaponBandText()).toBe('Knife 100+ · Axe 105+ · Bow 110+ · Gun 115+ · Bomb 120+')
  })
  it.each(SPORTS)('%s season length (no playoffs) and period label', sport => {
    const schedule = getZombieSeasonSchedule(sport)
    const expected: Record<string, number> = { NFL: 18, NBA: 25, NHL: 28, MLB: 27, NCAAF: 15, NCAAB: 18, SOCCER: 38 }
    expect(schedule.totalWeeks).toBe(expected[sport])
    expect(schedule.hasPlayoffs).toBe(false)
    expect(zombiePeriodLabel(sport)).toBe(sport === 'SOCCER' ? 'Matchweek' : 'Week')
  })
  it.each(SPORTS)('%s: only the top two ordinary weapons count', sport => {
    void sport
    const items = [item('k', 'weapon_knife'), item('a', 'weapon_axe'), item('g', 'weapon_gun')]
    const bonus = betaItemBonus('R', 'Survivor', items, 4)
    expect(bonus.weaponIds.sort()).toEqual(['a', 'g'])
    expect(bonus.weaponBonus).toBe(16)
  })
})

describe('Ambush finalize in every sport', () => {
  function setup(sport: string) {
    h.z = league(sport)
    h.team = { id: 'W', status: 'Whisperer', isWhisperer: true, items: [] }
    h.record = { id: 'rec', userId: 'u', wasDefeated: false, ambushesRemaining: 2, ambushesUsed: 0 }
    // Five teams: two head-to-head matchups plus a bye (odd team count).
    h.matches = [
      { id: 'M1', homeRosterId: 'A', awayRosterId: 'B', status: 'scheduled', homeScore: 0, awayScore: 0, lineupSnapshots: null },
      { id: 'M2', homeRosterId: 'C', awayRosterId: 'D', status: 'scheduled', homeScore: 0, awayScore: 0, lineupSnapshots: null },
      { id: 'M3', homeRosterId: 'E', awayRosterId: null, status: 'scheduled', homeScore: 0, awayScore: 0, lineupSnapshots: null },
    ]
    h.players = ['A', 'B', 'C', 'D', 'E'].map(r => ({ playerId: `p${r}`, rosterId: r, team: `CLUB_${r}`, slotType: 'STARTER' }))
    h.starts = new Map(['A', 'B', 'C', 'D', 'E'].map(r => [`CLUB_${r}`, future()]))
  }

  it.each(SPORTS)('%s: preview → Finalize schedule rewrites matchups, spends one ambush, logs and announces', async sport => {
    setup(sport)
    const preview = await previewBetaAmbush('L', 'u')
    expect(preview).toMatchObject({ week: 4, sport, periodLabel: zombiePeriodLabel(sport), remaining: 2 })
    expect(preview.matches.map(m => m.id)).toEqual(['M1', 'M2'])
    expect(preview.byes).toEqual([{ rosterId: 'E', name: 'Team E' }])
    expect(preview.matches.every(m => !m.locked)).toBe(true)
    expect(h.kickoff).toHaveBeenCalledWith(expect.objectContaining({ sport, week: 4 }))

    const result = await executeBetaAmbush({ leagueId: 'L', userId: 'u', week: 4, requestId: REQUEST(1), previewHash: preview.previewHash,
      pairs: [{ homeRosterId: 'A', awayRosterId: 'C' }, { homeRosterId: 'B', awayRosterId: 'D' }] })
    expect(result).toMatchObject({ week: 4, repeated: false, scoreRefreshPending: false })
    expect(h.matches.map(m => [m.homeRosterId, m.awayRosterId])).toEqual([['A', 'C'], ['B', 'D'], ['E', null]])
    expect(h.record).toMatchObject({ ambushesRemaining: 1, ambushesUsed: 1 })
    expect(h.auditLog).toEqual([expect.objectContaining({ eventType: 'ambush_use', metadata: expect.objectContaining({ sport, week: 4 }) })])
    expect(h.audit).toEqual([expect.objectContaining({ category: 'ambush_use', action: 'AMBUSH_SCHEDULE_REWRITE', actorUserId: 'u' })])
    expect(h.chat).toHaveLength(1)
    expect(h.chat[0].message.startsWith(`🧟 AMBUSH! The Whisperer has rewritten ${zombiePeriodLabel(sport)} 4 matchups`)).toBe(true)
    expect(h.score).toHaveBeenCalled()

    // Same request id is idempotent: nothing else is spent.
    const again = await executeBetaAmbush({ leagueId: 'L', userId: 'u', week: 4, requestId: REQUEST(1), previewHash: preview.previewHash,
      pairs: [{ homeRosterId: 'A', awayRosterId: 'C' }, { homeRosterId: 'B', awayRosterId: 'D' }] })
    expect(again.repeated).toBe(true)
    expect(h.record.ambushesRemaining).toBe(1)
  })

  it.each(SPORTS)('%s: rejects a changed locked matchup and spends nothing', async sport => {
    setup(sport)
    h.starts.set('CLUB_A', past())
    const preview = await previewBetaAmbush('L', 'u')
    expect(preview.matches.find(m => m.id === 'M1')?.locked).toBe(true)
    await expect(executeBetaAmbush({ leagueId: 'L', userId: 'u', week: 4, requestId: REQUEST(2), previewHash: preview.previewHash,
      pairs: [{ homeRosterId: 'A', awayRosterId: 'C' }, { homeRosterId: 'B', awayRosterId: 'D' }] })).rejects.toThrow('locked')
    expect(h.record.ambushesRemaining).toBe(2)
    expect(h.chat).toHaveLength(0)
  })

  it.each(SPORTS)('%s: the bye team cannot be paired in (every head-to-head team exactly once)', async sport => {
    setup(sport)
    const preview = await previewBetaAmbush('L', 'u')
    await expect(executeBetaAmbush({ leagueId: 'L', userId: 'u', week: 4, requestId: REQUEST(3), previewHash: preview.previewHash,
      pairs: [{ homeRosterId: 'A', awayRosterId: 'E' }, { homeRosterId: 'B', awayRosterId: 'D' }] })).rejects.toThrow('exactly once')
    expect(h.record.ambushesRemaining).toBe(2)
  })

  it.each(SPORTS)('%s: only the Whisperer may ambush; Horde takeover closes it', async sport => {
    setup(sport)
    h.team = { ...h.team, status: 'Survivor', isWhisperer: false }
    await expect(previewBetaAmbush('L', 'u')).rejects.toThrow('Whisperer')
    setup(sport); h.z.hordeTakeoverWeek = 3
    await expect(previewBetaAmbush('L', 'u')).rejects.toThrow('Horde')
  })

  it('NFL locks an unknown starter and daily sports lock when the verified period slate is unavailable', async () => {
    setup('NFL'); h.starts.delete('CLUB_A')
    expect((await previewBetaAmbush('L', 'u')).matches.find(m => m.id === 'M1')?.locked).toBe(true)
    setup('NBA'); h.starts.delete('CLUB_A')
    expect((await previewBetaAmbush('L', 'u')).matches.find(m => m.id === 'M1')?.locked).toBe(false)
    setup('NBA'); h.starts = new Map()
    expect((await previewBetaAmbush('L', 'u')).matches.every(m => m.locked)).toBe(true)
  })

  it('debits a co-Whisperer without changing the primary balance', async () => {
    setup('NBA')
    h.co = { id: 'co', userId: 'co-manager', wasDefeated: false, ambushesRemaining: 3, ambushesUsed: 0 }
    const preview = await previewBetaAmbush('L', 'co-manager')
    await executeBetaAmbush({ leagueId: 'L', userId: 'co-manager', week: 4, requestId: REQUEST(5), previewHash: preview.previewHash,
      pairs: [{ homeRosterId: 'A', awayRosterId: 'C' }, { homeRosterId: 'B', awayRosterId: 'D' }] })
    expect(h.co).toMatchObject({ ambushesRemaining: 2, ambushesUsed: 1 })
    expect(h.record).toMatchObject({ ambushesRemaining: 2, ambushesUsed: 0 })
    expect(h.audit[0]).toMatchObject({ isPublic: false, isVisibleToAffectedUser: false })
  })

  it('announces the period and team names without a secret role badge', () => {
    const labels = new Map([['A', { name: 'Ants', role: 'Whisperer' }], ['B', { name: 'Bees', role: null }]])
    expect(formatAmbushAnnouncement(7, [{ homeRosterId: 'A', awayRosterId: 'B' }], labels as any, 'Matchweek')).toContain('Matchweek 7 matchups\n• Ants vs Bees')
    expect(formatAmbushAnnouncement(7, [{ homeRosterId: 'A', awayRosterId: 'B' }], labels as any)).toContain('Week 7')
  })
})

describe('Use item in every sport', () => {
  function setup(sport: string) {
    h.z = league(sport)
    h.team = { id: 'T', status: 'Survivor', fantasyTeamName: 'Brains FC', items: [item('s1'), item('s2'), item('s3'), item('b1', 'weapon_bomb')] }
    h.players = [{ playerId: 'early', rosterId: 'RR', team: 'EARLY', slotType: 'STARTER' }, { playerId: 'late', rosterId: 'RR', team: 'LATE', slotType: 'STARTER' }]
    h.starts = new Map([['EARLY', past()], ['LATE', future()]])
    h.matches = [{ id: 'M', homeRosterId: 'RR', awayRosterId: 'OTHER' }]
  }

  it.each(SPORTS)('%s: serums apply +10 each vs a Zombie, are audited, and refresh scores', async sport => {
    setup(sport)
    const result = await processBetaItemUse('L', 'u', '@Chimmy use 2 serums', 4, 'serum', REQUEST(10))
    expect(result.isValid).toBe(true)
    expect(result.effect).toMatchObject({ bonus: 20 })
    expect(h.team.items.filter((i: any) => i.usedEffect === 'beta2025_serum_10')).toHaveLength(2)
    expect(h.audit).toEqual([expect.objectContaining({ category: 'item_use', action: 'ITEM_USE_SERUM', actorUserId: 'u', week: 4,
      newState: expect.objectContaining({ bonus: 20, sport }) })])
    expect(h.score).toHaveBeenCalledWith('M')
  })

  it.each(SPORTS)('%s: bomb gives +35 once', async sport => {
    setup(sport)
    expect((await processBetaItemUse('L', 'u', '@Chimmy use bomb', 4, 'bomb')).isValid).toBe(true)
    expect(h.audit[0]).toMatchObject({ action: 'ITEM_USE_BOMB' })
    h.team.items.push(item('b2', 'weapon_bomb'))
    expect((await processBetaItemUse('L', 'u', '@Chimmy use bomb', 4, 'bomb')).isValid).toBe(false)
  })

  it.each(SPORTS)('%s: locked after the last starter begins; nothing spent', async sport => {
    setup(sport); h.starts.set('LATE', past())
    const result = await processBetaItemUse('L', 'u', 'use serum', 4, 'serum')
    expect(result.isValid).toBe(false)
    expect(result.privateResponse).toContain('locked')
    expect(h.team.items.every((i: any) => !i.isUsed)).toBe(true)
    expect(h.audit).toHaveLength(0)
  })

  it.each(SPORTS)('%s: no use after Horde victory, by Zombies, against non-Zombies, or beyond what is held', async sport => {
    setup(sport); h.z.hordeTakeoverWeek = 3
    expect((await processBetaItemUse('L', 'u', 'use serum', 4, 'serum')).privateResponse).toContain('Horde')
    setup(sport); h.team.status = 'Zombie'
    expect((await processBetaItemUse('L', 'u', 'use serum', 4, 'serum')).isValid).toBe(false)
    setup(sport); h.opponent = 'Survivor'
    expect((await processBetaItemUse('L', 'u', 'use serum', 4, 'serum')).isValid).toBe(false)
    setup(sport)
    expect((await processBetaItemUse('L', 'u', 'use 4 serums', 4, 'serum')).isValid).toBe(false)
    expect(h.team.items.every((i: any) => !i.isUsed)).toBe(true)
  })
})
