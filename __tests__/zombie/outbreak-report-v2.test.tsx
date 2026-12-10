// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

/** Outbreak Report v2: auto post + pin, unpin last week, free-league money stripping, universe summary. */
const overrides = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>())
const calls = vi.hoisted(() => [] as Array<{ key: string; args: unknown }>)
const notify = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('@/lib/prisma', () => {
  const model = (name: string) => new Proxy({}, {
    get: (_t, method: string) => async (args: unknown) => {
      const key = `${name}.${method}`
      calls.push({ key, args })
      const o = overrides.get(key)
      if (o) return o(args)
      if (method === 'findMany') return []
      if (method === 'count') return 0
      if (method.startsWith('update') || method.startsWith('create') || method === 'upsert' || method.startsWith('delete')) return { id: 'row', count: 1 }
      return null
    },
  })
  const prisma = new Proxy({}, { get: (_t, prop: string) => prop === '$transaction'
    ? async (work: (tx: unknown) => Promise<unknown>) => work(prisma)
    : model(prop) })
  return { prisma }
})
vi.mock('@/lib/zombie/commissionerNotificationService', () => ({ notifyCommissioner: notify, notifyZombiePlayer: vi.fn() }))
vi.mock('@/lib/zombie/animationEngine', () => ({ queueAnimation: vi.fn(async () => undefined) }))

import { buildWeeklyUpdate, freeLeagueReport, postWeeklyUpdate, readItemEvents } from '@/lib/zombie/weeklyUpdateEngine'
import { outbreakHeroArt, readOutbreakReport, stripMoneyLines, survivorShare, type OutbreakReport } from '@/lib/zombie/outbreakReport'
import { ZombieOutbreakReportCard } from '@/components/zombie/ZombieOutbreakReportCard'

const SPORTS = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'] as const
const teams = [
  { rosterId: 'r1', status: 'Survivor', fantasyTeamName: 'Brains Trust', wins: 3, losses: 0, pointsFor: 400 },
  { rosterId: 'r2', status: 'Zombie', fantasyTeamName: 'Rot Squad', weekBecameZombie: 2, wins: 1, losses: 2, pointsFor: 300 },
  { rosterId: 'r3', status: 'Survivor', fantasyTeamName: 'Last Stand', wins: 2, losses: 1, pointsFor: 350 },
]
const zombie = (over: Record<string, unknown> = {}) => ({
  id: 'z1', leagueId: 'L1', universeId: null, name: 'Alpha League', sport: 'NFL', season: 2026, isPaid: false,
  weeklyUpdateAutoPost: true, weeklyUpdateApproval: false, updateIncludeMoney: true, updateIncludeInventory: true,
  updateIncludeDanger: true, hordeTakeoverWeek: null, whispererIsPublic: true, experienceMode: 'enhanced',
  level: { tierLabel: 'Alpha' }, teams, coWhisperers: [], whispererRecord: null, ...over,
})
const created = (key: string) => calls.filter(c => c.key === key).map(c => {
  const a = c.args as { data?: Record<string, unknown>; create?: Record<string, unknown> }
  return a.create ?? a.data
})

beforeEach(() => {
  overrides.clear(); calls.length = 0; notify.mockClear()
  overrides.set('zombieLeague.findUnique', async () => zombie())
  overrides.set('league.findUnique', async () => ({ userId: 'owner' }))
  overrides.set('zombieWeeklyResolution.findUnique', async () => ({
    status: 'complete',
    itemEvents: { policy: 'beta_2025', complete: true,
      awards: [{ rosterId: 'r1', itemType: 'serum', reason: 'weekly_high_score' }, { rosterId: 'r3', itemType: 'weapon_axe', reason: 'score_band' }],
      transfers: [{ itemId: 'i9', fromRosterId: 'r2', toRosterId: 'r1' }] },
  }))
})

describe('Outbreak Report details', () => {
  it('computes top scorer + serum, weapons, steals and horde status from the settlement receipt', async () => {
    const d = await buildWeeklyUpdate('L1', 3)
    expect(d.report).toMatchObject({
      week: 3, leagueName: 'Alpha League', tier: 'Alpha', sport: 'NFL',
      topScorer: { name: 'Brains Trust', serum: true },
      weapons: [expect.stringContaining('Last Stand earned')], steals: ['Brains Trust took an item from Rot Squad'],
      horde: { status: 'contained', takeoverWeek: null },
    })
    expect(d.report?.nextWeek).toContain('Week 4')
  })

  it.each(SPORTS)('%s leagues get the same report shape', async sport => {
    overrides.set('zombieLeague.findUnique', async () => zombie({ sport }))
    const d = await buildWeeklyUpdate('L1', 5)
    expect(d.report?.sport).toBe(sport)
    expect(readOutbreakReport({ zombieWeeklyUpdate: true, outbreakReport: d.report }, 'host_announcement')).not.toBeNull()
  })

  it('after horde takeover the next-week preview says no serums', async () => {
    overrides.set('zombieLeague.findUnique', async () => zombie({ hordeTakeoverWeek: 6 }))
    const d = await buildWeeklyUpdate('L1', 7)
    expect(d.report?.horde).toEqual({ status: 'takeover', takeoverWeek: 6 })
    expect(d.report?.nextWeek).toMatch(/no serums/i)
  })

  it('reads a missing or malformed receipt as empty', () => {
    expect(readItemEvents(null)).toEqual({ awards: [], transfers: [] })
    expect(readItemEvents({ awards: [{ nope: 1 }], transfers: 'x' })).toEqual({ awards: [], transfers: [] })
  })
})

describe('postWeeklyUpdate', () => {
  it('posts the card, pins it and unpins every earlier Outbreak Report in the same transaction', async () => {
    const d = await buildWeeklyUpdate('L1', 3)
    calls.length = 0
    await postWeeklyUpdate('L1', 3, d)
    const del = calls.find(c => c.key === 'leagueChatMessage.deleteMany')?.args as { where: Record<string, unknown> }
    expect(del.where).toMatchObject({ leagueId: 'L1', type: 'pin', id: { startsWith: 'outbreak-report-pin:', not: 'outbreak-report-pin:row' } })
    const msgs = created('leagueChatMessage.upsert')
    expect(msgs[0]).toMatchObject({ type: 'host_announcement', metadata: { zombieWeeklyUpdate: true, outbreakReport: { week: 3 } } })
    expect(msgs[1]).toMatchObject({ id: 'outbreak-report-pin:row', type: 'pin' })
    const delIdx = calls.findIndex(c => c.key === 'leagueChatMessage.deleteMany')
    const pinIdx = calls.findIndex(c => c.key === 'leagueChatMessage.upsert' && (c.args as { create: { type: string } }).create.type === 'pin')
    expect(delIdx).toBeLessThan(pinIdx)
  })

  it('never double-posts a week', async () => {
    overrides.set('zombieAnnouncement.findUnique', async () => ({ id: 'a', isPosted: true }))
    await postWeeklyUpdate('L1', 3, await buildWeeklyUpdate('L1', 3))
    expect(created('leagueChatMessage.upsert')).toEqual([])
  })

  it('free league: no prize, no money words in body or card', async () => {
    const d = await buildWeeklyUpdate('L1', 3)
    d.sectionMoney = '💰 THIRD-PARTY WEEKLY PRIZE\nAlex — $50.00'
    d.report = { ...d.report!, prize: 'Alex won $50', extras: ['Money left in the pot 💰: $1,000', 'Horde holds'] }
    calls.length = 0
    await postWeeklyUpdate('L1', 3, d)
    const msg = created('leagueChatMessage.upsert')[0] as { message: string; metadata: { outbreakReport: OutbreakReport } }
    expect(msg.message).not.toMatch(/\$|PRIZE|pot/i)
    expect(msg.metadata.outbreakReport.prize).toBeUndefined()
    expect(msg.metadata.outbreakReport.extras).toEqual(['Horde holds'])
  })

  it('paid league keeps its prize line', async () => {
    overrides.set('zombieLeague.findUnique', async () => zombie({ isPaid: true }))
    const d = await buildWeeklyUpdate('L1', 3)
    d.report = { ...d.report!, prize: 'Alex won $50' }
    calls.length = 0
    await postWeeklyUpdate('L1', 3, d)
    const msg = created('leagueChatMessage.upsert')[0] as { metadata: { outbreakReport: OutbreakReport } }
    expect(msg.metadata.outbreakReport.prize).toBe('Alex won $50')
  })

  it('auto-post off and approval off: keeps a draft and tells the commissioner (no silent skip)', async () => {
    overrides.set('zombieLeague.findUnique', async () => zombie({ weeklyUpdateAutoPost: false }))
    await postWeeklyUpdate('L1', 3, await buildWeeklyUpdate('L1', 3))
    expect(created('zombieAnnouncement.upsert')).toEqual([expect.objectContaining({ isPosted: false, week: 3 })])
    expect(notify).toHaveBeenCalledOnce()
    expect(created('leagueChatMessage.upsert')).toEqual([])
  })

  it('posts one universe summary per universe/week', async () => {
    overrides.set('zombieLeague.findUnique', async () => zombie({ universeId: 'U1' }))
    overrides.set('zombieLeague.findMany', async () => [
      { id: 'z1', name: 'Alpha League', season: 2026, status: 'active', hordeTakeoverWeek: null, level: { tierLabel: 'Alpha' }, teams },
      { id: 'z2', name: 'Beta League 1', season: 2026, status: 'active', hordeTakeoverWeek: 5, level: { tierLabel: 'Beta' }, teams: [{ status: 'Zombie' }] },
    ])
    await postWeeklyUpdate('L1', 6, await buildWeeklyUpdate('L1', 6))
    const ups = calls.filter(c => c.key === 'zombieAnnouncement.upsert').map(c => c.args as { where: { idempotencyKey: string }; create: { type: string; content: string } })
    const uni = ups.find(u => u.create.type === 'universe_weekly_summary')!
    expect(uni.where.idempotencyKey).toBe('zombie-universe-weekly:U1:2026:6')
    expect(uni.create.content).toContain('2 Survivors vs 2 Zombies across 2 leagues')
    expect(uni.create.content).toContain('Beta League 1: 0 Survivors / 1 Zombies · Outbreak complete')
    expect(uni.create.content).not.toMatch(/\$/)
  })
})

describe('Outbreak Report card', () => {
  const base: OutbreakReport = { week: 4, survivors: 6, zombies: 3, whisperers: 1, infections: ['A turned by B'], revivals: [], items: [], combat: [], danger: ['C vs D — Zombie threat'], roster: [], extras: [],
    topScorer: { name: 'Brains Trust', points: 151.2, serum: true }, weapons: ['X earned 🪓 Axe'], steals: ['Y took an item from Z'], ambush: 'The Whisperer struck from the shadows this week.',
    horde: { status: 'spreading', takeoverWeek: null }, nextWeek: '1 Survivor on the Chompin’ Block in Week 5.' }
  it('renders bar, top scorer, weapons, steals, ambush and next week with v2 art', () => {
    const html = renderToStaticMarkup(<ZombieOutbreakReportCard report={base} />)
    for (const id of ['outbreak-counter-bar', 'outbreak-top-scorer', 'outbreak-horde-status', 'outbreak-next-week', 'outbreak-hero-art']) expect(html).toContain(id)
    expect(html).toContain('/zombie/art/v2/event_infection-768.webp')
    expect(html).toContain('Survivors 60%')
    expect(html).toContain('Items stolen')
    expect(html).not.toContain('outbreak-prize')
  })
  it('helpers', () => {
    expect(survivorShare({ survivors: 0, zombies: 0, whisperers: 0 })).toBe(0)
    expect(outbreakHeroArt({ ...base, horde: { status: 'takeover', takeoverWeek: 4 } })).toBe('horde_victory')
    expect(stripMoneyLines(['Winnings: $3', 'Survivors 4', 'Payout pending'])).toEqual(['Survivors 4'])
    expect(freeLeagueReport({ ...base, prize: 'x', extras: ['$5 pot'] })).toMatchObject({ prize: undefined, extras: [] })
  })
})
