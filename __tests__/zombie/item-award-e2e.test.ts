// @vitest-environment node
/**
 * End-to-end (in-memory Prisma double, real services): a settled week awards and loots items →
 * one-time notices are written for the winner and the loser → the item is in inventory → the
 * manager uses it next week → the effect is applied → the use is audited. Notices show once.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ s: {} as any, score: vi.fn() }))
vi.mock('@/lib/redraft/lineupLock', () => ({
  buildWeekKickoffMap: vi.fn(async () => ({ byTeam: new Map([['LATE', new Date(Date.now() + 3_600_000)]]), firstKickoff: null, warnings: [] })),
  lockTeamLookupKeys: (_: string, team: string) => [team],
}))
vi.mock('@/lib/redraft/lineupLockCurrentTeam', () => ({ resolveCurrentLockTeams: vi.fn(async () => new Map()) }))
vi.mock('@/lib/redraft/weekLineupSlots', () => ({ loadWeekLineups: vi.fn(async () => new Map()), weekSlotType: (p: any) => p.slotType }))
vi.mock('@/lib/redraft/scoringEngine', () => ({ updateMatchupScores: h.score }))
vi.mock('@/lib/prisma', () => {
  const teamById = (id: string) => h.s.teams.find((t: any) => t.id === id)
  const withItems = (t: any) => t && ({ ...t, items: h.s.items.filter((i: any) => i.teamStatusId === t.id) })
  const db: any = {
    $queryRaw: vi.fn(async () => []),
    zombieLeague: { findUnique: vi.fn(async () => h.s.z) },
    zombieWeeklyResolution: {
      findUnique: vi.fn(async (a: any) => a.where.zombieLeagueId_week.week === 4 ? h.s.resolution : null),
      update: vi.fn(async (a: any) => Object.assign(h.s.resolution, a.data)),
    },
    zombieLeagueTeam: {
      findMany: vi.fn(async () => h.s.teams.map((t: any) => ({ rosterId: t.rosterId, fantasyTeamName: t.fantasyTeamName, displayName: null }))),
      findUnique: vi.fn(async (a: any) => {
        if (a.where.id) return withItems(teamById(a.where.id))
        const rid = a.where.leagueId_rosterId.rosterId
        return withItems(h.s.teams.find((t: any) => t.rosterId === (rid === 'opponent' ? 'b' : 'a')))
      }),
      updateMany: vi.fn(async (a: any) => { const t = h.s.teams.find((x: any) => x.id === a.where.id && x.status === a.where.status); if (!t) return { count: 0 }; Object.assign(t, a.data); return { count: 1 } }),
    },
    zombieTeamItem: {
      updateMany: vi.fn(async (a: any) => {
        const ids = a.where.id.in ?? [a.where.id]
        const rows = h.s.items.filter((i: any) => ids.includes(i.id) && (!a.where.teamStatusId || i.teamStatusId === a.where.teamStatusId) && !i.isUsed && !i.isExpired)
        rows.forEach((i: any) => Object.assign(i, a.data)); return { count: rows.length }
      }),
      upsert: vi.fn(async (a: any) => { const old = h.s.items.find((i: any) => i.awardKey === a.where.awardKey); if (old) return old; const row = { id: `award-${h.s.items.length}`, isUsed: false, isExpired: false, activationState: 'ready', ...a.create }; h.s.items.push(row); return row }),
    },
    zombieItemNotice: {
      createMany: vi.fn(async (a: any) => { const have = new Set(h.s.notices.map((n: any) => n.noticeKey)); const fresh = a.data.filter((n: any) => !have.has(n.noticeKey)).map((n: any, i: number) => ({ id: `n${h.s.notices.length + i}`, seenAt: null, ...n })); h.s.notices.push(...fresh); return { count: fresh.length } }),
      findMany: vi.fn(async (a: any) => h.s.notices.filter((n: any) => n.leagueId === a.where.leagueId && n.userId === a.where.userId && n.seenAt === null)),
      updateMany: vi.fn(async (a: any) => { const rows = h.s.notices.filter((n: any) => a.where.id.in.includes(n.id) && n.userId === a.where.userId && n.seenAt === null); rows.forEach((n: any) => { n.seenAt = a.data.seenAt }); return { count: rows.length } }),
    },
    zombieAuditLog: { create: vi.fn(async () => ({})) },
    zombieAuditEntry: { create: vi.fn(async (a: any) => { h.s.audit.push(a.data); return a.data }) },
    zombieEventAnimation: { create: vi.fn(async (a: any) => a.data) },
    roster: {
      findUnique: vi.fn(async () => ({ platformUserId: null })),
      findFirst: vi.fn(async (a: any) => ({ id: a.where.OR ? 'opponent' : 'R' })),
    },
    redraftSeason: { findFirst: vi.fn(async () => ({ id: 'season' })) },
    redraftRoster: { findFirst: vi.fn(async () => ({ id: 'RR' })), findUnique: vi.fn(async () => ({ ownerId: 'ub' })) },
    redraftRosterPlayer: { findMany: vi.fn(async () => [{ playerId: 'p', rosterId: 'RR', team: 'LATE', slotType: 'STARTER' }]) },
    redraftMatchup: {
      findFirst: vi.fn(async () => ({ id: 'M5', homeRosterId: 'RR', awayRosterId: 'OTHER', status: 'active' })),
      findMany: vi.fn(async () => [{ id: 'M5' }]),
    },
    zombieChimmyAction: {
      create: vi.fn(async (a: any) => { const row = { id: `log-${h.s.logs.size}`, ...a.data, resolvedAt: null }; h.s.logs.set(row.id, row); return { ...row } }),
      upsert: vi.fn(async (a: any) => { if (!h.s.logs.has(a.where.id)) h.s.logs.set(a.where.id, { ...a.create, resolvedAt: null }); return { ...h.s.logs.get(a.where.id) } }),
      findUniqueOrThrow: vi.fn(async (a: any) => ({ ...h.s.logs.get(a.where.id) })),
      update: vi.fn(async (a: any) => { Object.assign(h.s.logs.get(a.where.id), a.data); return { ...h.s.logs.get(a.where.id) } }),
    },
    $transaction: vi.fn(async (run: any) => run(db)),
  }
  return { prisma: db }
})

import { settleBetaItems } from '@/lib/zombie/beta2025ItemSettlement'
import { processBetaItemUse } from '@/lib/zombie/beta2025ItemService'
import { itemNoticeCopy, listUnseenItemNotices, markItemNoticesSeen } from '@/lib/zombie/itemNotices'

const item = (id: string, type: string) => ({ id, itemType: type, itemLabel: type, teamStatusId: 'B', userId: 'ub', isUsed: false, isExpired: false, activationState: 'ready', activatesAtWeek: null, usedAtWeek: null, usedEffect: null, acquiredAtWeek: 2, awardKey: null })

beforeEach(() => {
  const teams = [
    { id: 'A', rosterId: 'a', status: 'Survivor', fantasyTeamName: 'Alpha', weekBecameZombie: null, killedAtWeek: null },
    { id: 'B', rosterId: 'b', status: 'Zombie', fantasyTeamName: 'Bravo', weekBecameZombie: 2, killedAtWeek: 2 },
  ]
  const items = [item('gun', 'weapon_gun')]
  h.s = {
    z: { id: 'z', leagueId: 'L', universeId: null, sport: 'NFL', season: 2026, status: 'active', currentWeek: 4, experienceMode: 'enhanced', hordeTakeoverWeek: null, correctionHoldFromWeek: null },
    teams: structuredClone(teams), items: structuredClone(items), notices: [], audit: [], logs: new Map(),
    resolution: { itemEvents: null, settlementSnapshot: { version: 1, itemsPolicy: 'beta_2025', itemWeaponsEnabled: true, capturedAt: '',
      owners: [{ rosterId: 'a', userId: 'ua' }, { rosterId: 'b', userId: 'ub' }], teams, items, coWhisperers: [], whisperer: null,
      config: { serumAwardHighScore: true, serumAwardOnBashMaul: true },
      rules: { bashingThreshold: 60, maulingThreshold: 60, weaponAxeMargin: 20, weaponShieldThreshold: 100, weaponAmbushThreshold: 120 },
      winnings: { policy: 'beta_2025', openingByRoster: { a: 5, b: 20 } },
      itemMatchups: [{ matchupId: 'M', homeRosterId: 'a', awayRosterId: 'b', homeScore: 110, awayScore: 100, homeBaseScore: 110, awayBaseScore: 100, homeWeaponBonus: 0, awayWeaponBonus: 0 }] } },
  }
})

describe('item award → notice → inventory → use → effect → audit', () => {
  it('runs end to end and every notice shows once', async () => {
    // 1) Week 4 settles: Alpha wins the high score (serum) and a Bow, and loots Bravo's gun; Bravo's 100 earns a Knife.
    await settleBetaItems('z', 4)
    const alphaItems = h.s.items.filter((i: any) => i.teamStatusId === 'A')
    expect(alphaItems.map((i: any) => i.itemType).sort()).toEqual(['serum', 'weapon_bow', 'weapon_gun'])

    // 2) Notices: Alpha sees its awards and the loot; Bravo sees the lost gun.
    const forAlpha = await listUnseenItemNotices('L', 'ua')
    expect(forAlpha.map((n: any) => n.kind).sort()).toEqual(['award', 'award', 'taken'])
    const taken = forAlpha.find((n: any) => n.kind === 'taken')
    expect(itemNoticeCopy(taken).title).toBe('You took a Gun!')
    const forBravo = await listUnseenItemNotices('L', 'ub')
    expect(forBravo.map((n: any) => n.kind).sort()).toEqual(['award', 'lost'])
    expect(itemNoticeCopy(forBravo.find((n: any) => n.kind === 'lost')).title).toBe('Alpha took your Gun')

    // A retried settlement writes nothing new.
    await settleBetaItems('z', 4)
    expect(h.s.notices).toHaveLength(5)

    // 3) Seen once: marking them seen empties the feed; another user's ids are ignored.
    expect(await markItemNoticesSeen('L', 'ub', forAlpha.map((n: any) => n.id))).toBe(0)
    expect(await markItemNoticesSeen('L', 'ua', forAlpha.map((n: any) => n.id))).toBe(3)
    expect(await listUnseenItemNotices('L', 'ua')).toEqual([])

    // 4) Week 5: Alpha uses the awarded serum against the Zombie → +10, spent, audited.
    h.s.z.currentWeek = 5
    const result = await processBetaItemUse('L', 'ua', '@Chimmy use serum', 5, 'serum', 'req-0000000000000001')
    expect(result.isValid).toBe(true)
    expect(result.effect).toMatchObject({ policy: 'beta_2025', bonus: 10 })
    const serum = h.s.items.find((i: any) => i.teamStatusId === 'A' && i.itemType === 'serum')
    expect(serum).toMatchObject({ isUsed: true, usedAtWeek: 5, usedEffect: 'beta2025_serum_10' })
    expect(h.s.audit).toEqual([expect.objectContaining({ category: 'item_use', action: 'ITEM_USE_SERUM', actorUserId: 'ua', week: 5 })])
    expect(h.score).toHaveBeenCalledWith('M5')
  })
})
