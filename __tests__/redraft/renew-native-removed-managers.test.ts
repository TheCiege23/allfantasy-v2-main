/**
 * NBA's own renewal path (`renewNativeRedraft`) frees a removed manager's team, but used to leave them in the league:
 * the `RedraftLeagueMember` row and `Roster.managerUserId` were never touched, and either one alone passes the member
 * check (lib/league-access.ts). Best ball season-end audit 2026-12-04, finding 9.
 *
 * Runs the real renewal against an in-memory database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isLeagueMember, makeMemoryDb } from '../helpers/memoryDb'

const h = vi.hoisted(() => ({ db: null as any, archive: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: new Proxy({}, { get: (_t, prop) => h.db[prop as string] }) }))
vi.mock('@/lib/redraft/offseason/RedraftOffseasonService', () => ({ enterRedraftOffseason: h.archive }))

import { renewNativeRedraft } from '@/lib/redraft/offseason/renewNativeRedraft'

function nbaLeagueAfterSeason() {
  return {
    league: [{ id: 'L1', userId: 'commish', platform: 'allfantasy', sport: 'NBA', name: 'Hoops', season: 2026,
      lifecycleState: 'completed', status: 'complete', settings: {}, lifecycleMetadata: {}, waiverBudget: 100 }],
    roster: [
      { id: 'R-a', leagueId: 'L1', platformUserId: 'commish', managerUserId: null, faabRemaining: 40, playerData: {} },
      { id: 'R-b', leagueId: 'L1', platformUserId: 'user-b', managerUserId: 'user-b', faabRemaining: 10, playerData: {} },
      { id: 'R-c', leagueId: 'L1', platformUserId: 'user-c', managerUserId: null, faabRemaining: 70, playerData: {} },
    ],
    leagueTeam: [
      { id: 'T-a', leagueId: 'L1', externalId: 'R-a', platformUserId: 'commish', claimedByUserId: 'commish', isCommissioner: true, isOrphan: false, ownerName: 'Commish', teamName: 'A' },
      { id: 'T-b', leagueId: 'L1', externalId: 'R-b', platformUserId: 'user-b', claimedByUserId: 'user-b', isCommissioner: false, isOrphan: false, ownerName: 'Bea', teamName: 'B' },
      { id: 'T-c', leagueId: 'L1', externalId: 'R-c', platformUserId: 'user-c', claimedByUserId: 'user-c', isCommissioner: false, isOrphan: false, ownerName: 'Cal', teamName: 'C' },
    ],
    redraftLeagueMember: [
      { leagueId: 'L1', userId: 'commish', teamNumber: 1 },
      { leagueId: 'L1', userId: 'user-b', teamNumber: 2 },
      { leagueId: 'L1', userId: 'user-c', teamNumber: 3 },
    ],
    redraftSeason: [{ id: 'S2026', leagueId: 'L1', sport: 'NBA', season: 2026, status: 'complete', totalWeeks: 20, playoffStartWeek: 18, medianGame: false, createdAt: 1 }],
    leagueSeason: [{ id: 'snap', leagueId: 'L1', season: 2026, status: 'complete' }],
    draftSession: [{ id: 'D2026', leagueId: 'L1', status: 'completed', draftType: 'snake', rounds: 13, timerSeconds: 90 }],
  }
}

const renew = (removeMemberIds?: string[]) =>
  renewNativeRedraft({ leagueId: 'L1', userId: 'commish', expectedSeason: 2026, draftOrder: 'random', removeMemberIds })

let mem: ReturnType<typeof makeMemoryDb>
beforeEach(() => {
  vi.clearAllMocks()
  h.archive.mockResolvedValue({ ok: true })
})

describe('NBA renewal: the clock by round carries into the new draft', () => {
  const newDraft = () => mem.tables.draftSession.find((d) => d.status === 'pre_draft')!

  it('the league\'s saved rules are on next season\'s draft', async () => {
    const seed = nbaLeagueAfterSeason()
    seed.league[0]!.settings = { draft_timer_rules: [{ fromRound: 5, seconds: 600 }, { fromRound: 20, seconds: 60 }] } as never
    mem = makeMemoryDb(seed); h.db = mem.db
    await expect(renew()).resolves.toMatchObject({ ok: true, nextSeason: 2027 })
    // 13 rounds: the round-20 rule has no round to apply to.
    expect(newDraft()).toMatchObject({ rounds: 13, timerSeconds: 90, timerRules: [{ fromRound: 5, seconds: 600 }] })
  })

  it('with none saved on the league, the last draft\'s rules carry over', async () => {
    const seed = nbaLeagueAfterSeason()
    ;(seed.draftSession[0] as Record<string, unknown>).timerRules = [{ fromRound: 3, seconds: 300 }]
    mem = makeMemoryDb(seed); h.db = mem.db
    await renew()
    expect(newDraft().timerRules).toEqual([{ fromRound: 3, seconds: 300 }])
  })

  it('[control] a league with no rules gets none', async () => {
    mem = makeMemoryDb(nbaLeagueAfterSeason()); h.db = mem.db
    await renew()
    expect(newDraft().timerRules).toEqual([])
  })
})

describe('NBA renewal: a removed manager leaves the league', () => {
  it('[control] renewing with nobody removed keeps every manager in', async () => {
    mem = makeMemoryDb(nbaLeagueAfterSeason()); h.db = mem.db
    await expect(renew()).resolves.toMatchObject({ ok: true, nextSeason: 2027 })
    for (const u of ['commish', 'user-b', 'user-c']) expect(isLeagueMember(mem.tables, 'L1', u)).toBe(true)
  })

  it('🛑 the removed manager is out of their team AND the league', async () => {
    mem = makeMemoryDb(nbaLeagueAfterSeason()); h.db = mem.db
    await renew(['T-b'])
    const next = mem.tables.redraftSeason.find((s) => s.season === 2027)!
    expect(mem.tables.redraftRoster.find((r) => r.seasonId === next.id && r.ownerId === 'roster:R-b')).toMatchObject({ ownerName: 'Open team' })
    expect(mem.tables.roster.find((r) => r.id === 'R-b')).toMatchObject({ platformUserId: 'roster:R-b', managerUserId: null })
    expect(mem.tables.redraftLeagueMember.some((m) => m.userId === 'user-b')).toBe(false)
    expect(isLeagueMember(mem.tables, 'L1', 'user-b')).toBe(false)
    expect(isLeagueMember(mem.tables, 'L1', 'user-c')).toBe(true)
    expect(isLeagueMember(mem.tables, 'L1', 'commish')).toBe(true)
  })

  it('a manager who still runs another team here stays a member', async () => {
    const seed = nbaLeagueAfterSeason()
    // user-c also runs a second team: R-d, held under an extra-team key with user-c as its manager.
    seed.roster.push({ id: 'R-d', leagueId: 'L1', platformUserId: 'user-c#2', managerUserId: 'user-c', faabRemaining: 0, playerData: {} })
    seed.leagueTeam.push({ id: 'T-d', leagueId: 'L1', externalId: 'R-d', platformUserId: 'user-c#2', claimedByUserId: null, isCommissioner: false, isOrphan: false, ownerName: 'Cal', teamName: 'D' })
    mem = makeMemoryDb(seed); h.db = mem.db
    await renew(['T-c'])
    expect(mem.tables.redraftLeagueMember.some((m) => m.userId === 'user-c')).toBe(true)
    expect(mem.tables.roster.find((r) => r.id === 'R-c')!.platformUserId).toBe('roster:R-c')
  })

  it("the commissioner's own team is never released", async () => {
    mem = makeMemoryDb(nbaLeagueAfterSeason()); h.db = mem.db
    await renew(['T-a'])
    expect(mem.tables.roster.find((r) => r.id === 'R-a')!.platformUserId).toBe('commish')
    expect(mem.tables.redraftLeagueMember.some((m) => m.userId === 'commish')).toBe(true)
  })
})
