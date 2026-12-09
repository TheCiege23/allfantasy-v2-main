import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFootballDraftDeclarations } from '@/lib/league/collegePro/footballDraftDeclarations'
import { nflDraftDeclarationTrackerUrl } from '@/lib/devy/nflDraftDeclarationTracker'

const { tx, sync, leagueRows, rosters, realPicks } = vi.hoisted(() => ({
  tx: {
    $queryRaw: vi.fn(), league: { findMany: vi.fn(), update: vi.fn() },
    leagueTeam: { findMany: vi.fn() },
    roster: { findMany: vi.fn(), updateMany: vi.fn() },
    sportsDataCache: { findMany: vi.fn() }, sportsPlayer: { upsert: vi.fn() },
    devyPlayer: { findMany: vi.fn() }, devyRights: { updateMany: vi.fn() },
  },
  sync: vi.fn(),
  leagueRows: [] as Array<{ id: string; settings: Record<string, unknown> }>,
  rosters: [] as Array<{ id: string; leagueId: string; updatedAt: Date; playerData: Record<string, unknown> }>,
  realPicks: [] as Array<{ collegeAthleteId: string; name: string; position: string; nflTeam: string; round: number; pick: number }>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: (run: (transaction: typeof tx) => unknown) => run(tx) } }))
vi.mock('@/lib/league-runtime/redraftRosterMoveSync', () => ({ applyRedraftRosterMoves: sync }))
vi.mock('@/lib/league/collegePro/leaguePair', async () => ({
  readLeaguePair: (await import('@/lib/league/collegePro/pairRecord')).readLeaguePair,
  loadPairContext: async () => ({ pro: { id: 'pro' }, college: { id: 'college' } }),
  teamsOf: async (league: { settings: { collegeProNativeTeamKeys: Record<string, string> } }) =>
    ({ byExternalId: new Map(Object.entries(league.settings.collegeProNativeTeamKeys)) }),
}))

import { updateFootballDraftPromotions } from '@/lib/league/collegePro/footballDraftPromotion'

const resultsYear = new Date().getUTCFullYear()

describe('paired NFL draft roster moves', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    rosters.length = 0
    leagueRows.length = 0
    realPicks.length = 0
    const proKeys: Record<string, string> = {}
    const collegeKeys: Record<string, string> = {}
    for (const [leagueId, count, keys] of [['pro', 34, proKeys], ['college', 140, collegeKeys]] as const) {
      for (let index = 0; index < count; index++) {
        const id = `${leagueId}-${index}`
        keys[id] = `provider-${id}`
        rosters.push({ id, leagueId, updatedAt: new Date(), playerData: { players: [], lineup_sections: { bench: [] } } })
      }
    }
    for (const [id, players] of [['college-77', ['101']], ['college-139', ['102', '103', '104']]] as const) {
      rosters.find((roster) => roster.id === id)!.playerData = {
        players, starters: players, lineup_sections: { starters: players.map((player) => ({ id: player })), bench: [] },
      }
    }
    for (const [id, otherLeagueId, sport, keys] of [['pro', 'college', 'NFL', proKeys], ['college', 'pro', 'NCAAF', collegeKeys]] as const) {
      const row = {
        id, sport, platform: 'manual', settings: {
          collegeProPair: { role: id, otherLeagueId, linkedByUserId: 'commissioner' },
          collegeProNativeTeamKeys: keys,
          ...(id === 'pro' ? { collegeProAffiliations: { 'provider-college-77': 'provider-pro-33', 'provider-college-139': 'provider-pro-33' } } : {}),
        },
      }
      leagueRows.push(row)
    }
    realPicks.push({ collegeAthleteId: '101', name: 'Drafted prospect', position: 'WR', nflTeam: 'DEN', round: 1, pick: 15 })
    tx.sportsDataCache.findMany.mockImplementation(async () => [{ data: { year: resultsYear, picks: realPicks } }])
    tx.league.findMany.mockImplementation(async () => structuredClone(leagueRows))
    tx.leagueTeam.findMany.mockResolvedValue([])
    tx.league.update.mockImplementation(async ({ where, data }) => Object.assign(leagueRows.find(({ id }) => id === where.id)!, data))
    tx.roster.findMany.mockImplementation(async () => structuredClone(rosters))
    tx.roster.updateMany.mockImplementation(async ({ where, data }) => {
      Object.assign(rosters.find(({ id }) => id === where.id)!, data)
      return { count: 1 }
    })
    tx.devyPlayer.findMany.mockResolvedValue([
      { id: 'rights-101', cfbdId: '101', name: 'Drafted prospect', position: 'WR', sleeperId: '665' },
      { id: 'rights-102', cfbdId: '102', name: 'Undrafted prospect', position: 'RB', sleeperId: null },
      { id: 'rights-103', cfbdId: '103', name: 'Returning prospect', position: 'QB', sleeperId: null },
      { id: 'rights-104', cfbdId: '104', name: 'Playable starter', position: 'TE', sleeperId: null },
    ])
  })

  it('moves drafted and verified undrafted players to one NFL franchise at full league size', async () => {
    expect(rosters.filter(({ leagueId }) => leagueId === 'college')).toHaveLength(140)
    expect(rosters.filter(({ leagueId }) => leagueId === 'pro')).toHaveLength(34)
    await expect(updateFootballDraftPromotions('pro', 'commissioner', { type: 'declared', year: resultsYear, athleteId: '102' })).resolves.toMatchObject({ ok: true, promoted: 0 })
    expect(readFootballDraftDeclarations(leagueRows[1]?.settings)['102']?.status).toBe('declared')
    await expect(updateFootballDraftPromotions('pro', 'commissioner', { type: 'sync' })).resolves.toMatchObject({ ok: true, promoted: 1 })
    await expect(updateFootballDraftPromotions('pro', 'commissioner', { type: 'undrafted', year: resultsYear, athleteId: '102' })).resolves.toMatchObject({ ok: true, promoted: 1 })
    expect(rosters.find(({ id }) => id === 'college-77')?.playerData).toMatchObject({ players: [], starters: ['0'] })
    expect(rosters.find(({ id }) => id === 'college-139')?.playerData).toMatchObject({ players: ['103', '104'], starters: ['0', '103', '104'] })
    const pro = rosters.filter(({ leagueId }) => leagueId === 'pro')
    expect(pro.find(({ id }) => id === 'pro-33')?.playerData).toMatchObject({ players: ['665', 'cfbd-udfa:102'] })
    expect(pro.filter(({ playerData }) => (playerData.players as string[]).length)).toHaveLength(1)
    expect(tx.sportsPlayer.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ team: null }) }))
    expect(sync).toHaveBeenCalledTimes(4)
    await expect(updateFootballDraftPromotions('pro', 'commissioner', { type: 'sync' })).resolves.toMatchObject({ ok: true, promoted: 0 })
  })

  it('leaves rights on College when the franchise is unmapped or the player is on another NFL roster', async () => {
    leagueRows[0]!.settings.collegeProAffiliations = {}
    await expect(updateFootballDraftPromotions('pro', 'commissioner', { type: 'sync' })).resolves.toMatchObject({ promoted: 0, pending: ['Drafted prospect'] })
    leagueRows[0]!.settings.collegeProAffiliations = { 'provider-college-77': 'provider-pro-33' }
    rosters.find(({ id }) => id === 'pro-17')!.playerData.players = ['665']
    await expect(updateFootballDraftPromotions('pro', 'commissioner', { type: 'sync' })).resolves.toMatchObject({ promoted: 0, pending: ['Drafted prospect'] })
    expect(tx.roster.updateMany).not.toHaveBeenCalled()
    await expect(updateFootballDraftPromotions('pro', 'commissioner', { type: 'undrafted', year: resultsYear, athleteId: '103' })).resolves.toMatchObject({ ok: false })
  })

  it('uses a unique shared manager claim, while an explicit unassignment blocks the move', async () => {
    tx.leagueTeam.findMany.mockResolvedValue([
      { leagueId: 'college', externalId: 'college-77', claimedByUserId: 'same-manager' },
      { leagueId: 'pro', externalId: 'pro-1', claimedByUserId: 'same-manager' },
    ])
    leagueRows[0]!.settings.collegeProAffiliations = { 'provider-college-77': null }
    await expect(updateFootballDraftPromotions('pro', 'commissioner', { type: 'sync' })).resolves.toMatchObject({ promoted: 0 })
    leagueRows[0]!.settings.collegeProAffiliations = {}
    await expect(updateFootballDraftPromotions('pro', 'commissioner', { type: 'sync' })).resolves.toMatchObject({ promoted: 1 })
    expect(rosters.find(({ id }) => id === 'pro-1')?.playerData.players).toEqual(['665'])
  })

  it('links a later NFL player ID on the current fantasy roster after a trade', async () => {
    await updateFootballDraftPromotions('pro', 'commissioner', { type: 'declared', year: resultsYear, athleteId: '102' })
    await updateFootballDraftPromotions('pro', 'commissioner', { type: 'undrafted', year: resultsYear, athleteId: '102' })
    const from = rosters.find(({ id }) => id === 'pro-33')!
    const to = rosters.find(({ id }) => id === 'pro-5')!
    to.playerData = from.playerData
    from.playerData = { players: [] }
    tx.devyPlayer.findMany.mockResolvedValue([{ id: 'rights-102', cfbdId: '102', name: 'Undrafted prospect', position: 'RB', sleeperId: '767' }])
    await expect(updateFootballDraftPromotions('pro', 'commissioner', { type: 'sync' })).resolves.toMatchObject({ promoted: 0, linked: 1 })
    expect(to.playerData).toMatchObject({ players: ['767'], lineup_sections: { bench: [{ id: '767' }] } })
    expect(from.playerData.players).toEqual([])
  })

  it('shows an NFL tracker declaration while its player still belongs to College', async () => {
    const source = nflDraftDeclarationTrackerUrl(resultsYear + 1)
    tx.sportsDataCache.findMany.mockResolvedValue([
      { data: { year: resultsYear, picks: realPicks } },
      { data: { year: resultsYear + 1, source, entries: [{ athleteId: '102', name: 'Undrafted prospect', position: 'RB' }] } },
    ])
    await expect(updateFootballDraftPromotions('pro', 'commissioner', { type: 'sync' })).resolves.toMatchObject({ promoted: 1, declared: 1 })
    expect(readFootballDraftDeclarations(leagueRows[1]?.settings)['102']).toMatchObject({ status: 'declared', source })
    expect(rosters.find(({ id }) => id === 'college-139')?.playerData.players).toEqual(['102', '103', '104'])
    expect(tx.sportsPlayer.upsert).not.toHaveBeenCalled()
  })
})
