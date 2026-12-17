/**
 * Guilly attention signals (Guilly audit, 2026-12-15: Survivor had ten, Guilly had none). The wording half, then the
 * reader: whose team, which leagues, and what a chopped team or an imported league must never be told.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  leagues: vi.fn(),
  season: vi.fn(),
  chopped: vi.fn(),
  viewer: vi.fn(),
  week: vi.fn(),
  config: vi.fn(),
  watch: vi.fn(),
  auction: vi.fn(),
  commissioners: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: { league: { findMany: h.leagues }, redraftSeason: { findFirst: h.season }, guillotineRosterState: { findFirst: h.chopped } },
}))
vi.mock('@/lib/guillotine/guillotineCurrentWeek', () => ({ findViewerRosterId: h.viewer, resolveGuillotineLiveWeek: h.week }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig: h.config }))
vi.mock('@/lib/guillotine/chopWatchLoad', () => ({ loadChopWatch: h.watch }))
vi.mock('@/lib/guillotine/chopAuctionRun', () => ({ loadLatestChopAuction: h.auction }))
vi.mock('@/lib/guillotine/commissionerTiebreakStore', () => ({ commissionerUserIds: h.commissioners }))

import { deriveGuillotineSignals, type GuillotineSignalInputs } from '@/lib/decision-os/guillotineSignals'
import { loadGuillotineFormatSignals } from '@/lib/guillotine/guillotineFormatSignals'
import { COMMISSIONER_TIEBREAKS_KEY, tiebreakKey } from '@/lib/guillotine/commissionerTiebreak'
import { CHOP_AUCTION_KEY } from '@/lib/guillotine/chopAuction'

const NOW = new Date('2026-12-16T18:00:00.000Z')
const inHours = (n: number) => new Date(NOW.getTime() + n * 3_600_000)
const derive = (over: Partial<GuillotineSignalInputs>) =>
  deriveGuillotineSignals({ leagueId: 'L', now: NOW, chopLine: null, bestBall: false, wipeout: false, tiebreak: null, auction: null, ...over })

describe('the chop line', () => {
  it('says a team in the chop zone would go, and sends a lineup manager to the lineup', () => {
    const [s] = derive({ chopLine: { week: 9, tier: 'chop_zone', pointsFromChopZone: 0 } })
    expect(s).toMatchObject({ id: 'guillotine_chop_zone:L:9', severity: 'high', source: 'guillotine', title: "You're in the chop zone" })
    expect(s!.explanation).toBe('If week 9 ended now, your team would be chopped.')
    expect(s!.recommendedAction).toContain('Check your lineup')
  })
  it('🛑 never tells a best ball team to check a lineup', () => {
    expect(derive({ bestBall: true, chopLine: { week: 9, tier: 'chop_zone', pointsFromChopZone: 0 } })[0]!.recommendedAction).toBeNull()
  })
  it('a team close to the line hears how close, at a lower severity', () => {
    const [s] = derive({ chopLine: { week: 9, tier: 'danger', pointsFromChopZone: 4.25 } })
    expect(s).toMatchObject({ severity: 'medium', title: "You're 4.3 points from the chop line" })
  })
  it('a safe team hears nothing', () => {
    expect(derive({ chopLine: { week: 9, tier: 'safe', pointsFromChopZone: 40 } })).toEqual([])
  })
  it('🛑 a Wipeout team is never told it would leave the league', () => {
    const [s] = derive({ wipeout: true, chopLine: { week: 9, tier: 'chop_zone', pointsFromChopZone: 0 } })
    expect(s!.explanation).toContain('It would stay in the league')
    expect(`${s!.title} ${s!.explanation}`).not.toMatch(/chopped/)
  })
})

describe('the tied chop and the auction', () => {
  it('a tied chop counts down, and turns urgent in its last three hours', () => {
    expect(derive({ tiebreak: { week: 9, deadline: inHours(5) } })[0]).toMatchObject({ severity: 'medium', title: "Week 9's chop is tied: 5 h to decide" })
    expect(derive({ tiebreak: { week: 9, deadline: inHours(2) } })[0]!.severity).toBe('high')
    expect(derive({ tiebreak: { week: 9, deadline: inHours(-1) } })).toEqual([])
  })
  it('an auction says how many players are left, and nothing once none are', () => {
    const live = { week: 9, status: 'live' as const, startsAt: NOW.toISOString(), left: 4, total: 12 }
    expect(derive({ auction: live })[0]).toMatchObject({ id: 'guillotine_chop_auction:L:9', severity: 'high', title: 'Chop auction is live: 4 of 12 players left' })
    expect(derive({ auction: { ...live, status: 'scheduled', startsAt: inHours(1).toISOString() } })[0]!.title).toBe('Chop auction starts in 1 h')
    expect(derive({ auction: { ...live, left: 0 } })).toEqual([])
  })
  it('Spanish leagues read Spanish, with the same ids and severities', () => {
    const input = {
      chopLine: { week: 9, tier: 'chop_zone' as const, pointsFromChopZone: 0 },
      tiebreak: { week: 9, deadline: inHours(5) },
      auction: { week: 9, status: 'live' as const, startsAt: NOW.toISOString(), left: 4, total: 12 },
    }
    const en = derive(input)
    const es = derive({ ...input, language: 'es' })
    expect(es.map((s) => [s.id, s.severity])).toEqual(en.map((s) => [s.id, s.severity]))
    expect(es.map((s) => s.title)).toEqual(['Estás en zona de corte', 'Empate en la eliminación de la semana 9: quedan 5 h', 'Subasta en vivo: quedan 4 de 12 jugadores'])
    expect(es.map((s) => `${s.title} ${s.explanation} ${s.recommendedAction}`).join(' ')).not.toMatch(/chop|your/i)
  })
})

describe('reading it for one manager', () => {
  const league = (over: Record<string, unknown> = {}) => ({
    id: 'L', userId: 'owner', language: 'en', settings: {}, platform: 'manual', leagueType: 'guillotine', leagueVariant: null, guillotineMode: true, ...over,
  })
  const load = (over: { userId?: string; chopLine?: boolean } = {}) => loadGuillotineFormatSignals({ userId: 'u1', leagueIds: ['L'], now: NOW, ...over })
  const tied = { [COMMISSIONER_TIEBREAKS_KEY]: { [tiebreakKey(2026, 9)]: { tiedRosterIds: ['r1', 'r2'], needed: 1, requestedAt: inHours(-2).toISOString(), notifiedAt: inHours(-2).toISOString() } } }
  const lot = (status: string) => ({ playerId: status, playerName: 'P', position: 'RB', team: 'KC', status, opensAt: null, endsAt: null, closedAt: null, bids: [], winner: null, note: null })

  beforeEach(() => {
    for (const f of Object.values(h)) f.mockReset()
    h.leagues.mockResolvedValue([league()])
    h.season.mockResolvedValue({ season: 2026 })
    h.chopped.mockResolvedValue(null)
    h.viewer.mockResolvedValue('r1')
    h.week.mockResolvedValue(9)
    h.config.mockResolvedValue({})
    h.watch.mockResolvedValue({ week: 9, dangerTiers: [{ rosterId: 'r1', tier: 'chop_zone', pointsFromChopZone: 0 }] })
    h.auction.mockResolvedValue(null)
    h.commissioners.mockResolvedValue(['owner'])
  })

  it('🛑 reports the manager’s own team from the live chop line', async () => {
    expect((await load()).map((s) => s.id)).toEqual(['guillotine_chop_zone:L:9'])
    expect(h.watch).toHaveBeenCalledWith('L', 9)
  })
  it('🛑 says nothing when there is no live line: last week’s totals are not this week’s danger', async () => {
    h.watch.mockResolvedValue(null)
    expect(await load()).toEqual([])
  })
  it('🛑 a chopped team gets no chop line and no auction', async () => {
    h.chopped.mockResolvedValue({ rosterId: 'r1' })
    h.leagues.mockResolvedValue([league({ settings: { [CHOP_AUCTION_KEY]: { enabled: true } } })])
    expect(await load()).toEqual([])
    expect(h.auction).not.toHaveBeenCalled()
  })
  it('🛑 an imported Guilly league is left to its own platform', async () => {
    h.leagues.mockResolvedValue([league({ platform: 'sleeper' })])
    expect(await load()).toEqual([])
    expect(h.viewer).not.toHaveBeenCalled()
  })
  it('a screen that already shows the chop line does not score the league for it', async () => {
    expect(await load({ chopLine: false })).toEqual([])
    expect(h.watch).not.toHaveBeenCalled()
  })
  it('a tied chop reaches the commissioner, and only the commissioner', async () => {
    h.leagues.mockResolvedValue([league({ settings: tied })])
    expect((await load({ userId: 'owner', chopLine: false })).map((s) => s.type)).toEqual(['guillotine_tiebreak_due'])
    expect(await load({ chopLine: false })).toEqual([])
  })
  it('reads no season in a league that never held a tie', async () => {
    await load()
    expect(h.season).not.toHaveBeenCalled()
  })
  it('counts the auction’s players still to go', async () => {
    h.leagues.mockResolvedValue([league({ settings: { [CHOP_AUCTION_KEY]: { enabled: true } } })])
    h.auction.mockResolvedValue({ id: 'a', state: { v: 1, week: 9, status: 'live', startsAt: inHours(-1).toISOString(), current: 1, lots: [lot('sold'), lot('open'), lot('upcoming'), lot('unsold')] } })
    expect((await load({ chopLine: false })).map((s) => s.title)).toEqual(['Chop auction is live: 2 of 4 players left'])
  })
  it('one league that cannot be read hides no other, and a failed league read is silence', async () => {
    h.leagues.mockResolvedValue([league({ id: 'BAD' }), league()])
    h.viewer.mockImplementation(async (id: string) => { if (id === 'BAD') throw new Error('down'); return 'r1' })
    expect((await load()).map((s) => s.leagueId)).toEqual(['L'])
    h.leagues.mockRejectedValue(new Error('db down'))
    expect(await load()).toEqual([])
  })
})
