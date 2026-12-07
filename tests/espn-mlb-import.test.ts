import { buildProviderSourceRef } from '@/lib/league-import/sourceRef'
import { parseEspnDailySource } from '@/lib/league-import/espn/EspnDailySource'
import { parseEspnDailyWebConfig, readEspnDailyCalendar } from '@/lib/league-import/espn/espnDailyWebConfig'
import { describe, it, expect, vi, afterEach } from 'vitest'
import fixture from '../contracts/espn/fixtures/fantasy-league.MLB.2026.json'
vi.mock('@/lib/league-sync-core', () => ({ getDecryptedAuth: vi.fn() }))
import { getDecryptedAuth } from '@/lib/league-sync-core'
import { parseEspnMlbPayload, fetchEspnMlbLeagueForImport } from '@/lib/league-import/espn/EspnMlbLeagueFetchService'
import { parseEspnMlbSource, isEspnMlbSource } from '@/lib/league-import/espn/EspnMlbSource'
import { EspnAdapter } from '@/lib/league-import/adapters/espn/EspnAdapter'
import { fetchEspnLeagueForImport, fetchEspnActivityForSync } from '@/lib/league-import/espn/EspnLeagueFetchService'

afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks() })
describe('ESPN MLB captured contract', () => {
  it.each(['MLB:2026:13262', '2026:MLB:13262', 'https://fantasy.espn.com/baseball/league?leagueId=13262&seasonId=2026'])(
    'accepts a sport-qualified source %s', s => expect(parseEspnMlbSource(s)).toEqual({ leagueId:'13262',season:2026 }))
  it('never interprets a football link or bare id as baseball', () => {
    expect(isEspnMlbSource('13262')).toBe(false)
    expect(isEspnMlbSource('https://fantasy.espn.com/football/league?leagueId=13262')).toBe(false)
    expect(() => parseEspnMlbSource('https://evil.example/baseball?leagueId=13262')).toThrow()
  })
  it('preserves every owned player and correctly separates MLB starters, bench and IL', () => {
    const p = parseEspnMlbPayload(fixture, 'MLB:2026:13262')
    expect(p.league).toMatchObject({sport:'MLB',leagueId:'MLB:13262',size:12})
    expect(p.teams).toHaveLength(12)
    expect(p.teams.reduce((s,t) => s+t.rosterPlayerIds.length,0)).toBe(395)
    expect(p.draftPicks).toHaveLength(360)
    expect(p.teams[0]?.seasonCategoryTotals).toMatchObject({ 0: 7195, 1: 1828, 34: 4244, 45: 668 })
    expect(p.schedule[0]?.matchups.some((game) => game.categories1?.['0'] != null && game.categories1['34'] != null)).toBe(true)
    for (const [i,t] of p.teams.entries()) {
      const entries = fixture.teams[i].roster.entries
      expect(t.starterPlayerIds).toEqual(entries.filter(e => ![16,17,19].includes(e.lineupSlotId)).map(e=>String(e.playerPoolEntry.player.id)))
      expect(t.reservePlayerIds).toEqual(entries.filter(e => e.lineupSlotId===17).map(e=>String(e.playerPoolEntry.player.id)))
      expect(Object.values(t.playerMap).some(p => ['QB','RB','WR','TE','D/ST'].includes(p.position))).toBe(false)
    }
    expect(p.settings?.lineupSlotCounts.find(s=>s.slotId===0)?.slot).toBe('C')
    expect(p.settings?.raw).toMatchObject({ ...fixture.settings,
      categoryPitchingQualification: { outs: 120, categories: expect.arrayContaining(['41', '47', '49', '54', '82']) }, categoryPlayoff: {
      season: 2026, firstWeek: 23, currentWeek: 25, fieldSize: 6,
      seeds: expect.arrayContaining([expect.objectContaining({ seed: 1 })]),
      games: expect.arrayContaining([expect.objectContaining({ week: 23 }), expect.objectContaining({ week: 25 })]),
    } })
    expect(p.transactionsFetched).toBe(false)
  })
  it('does not turn MLB wins stat 53 into NFL PPR', async () => {
    const n = await EspnAdapter.normalize(parseEspnMlbPayload(fixture,'MLB:2026:13262'))
    expect(n.league.scoring).toBe('H2H_MOST_CATEGORIES')
    expect(n.league.sport).toBe('MLB')
    expect(n.source.source_league_id).toBe('MLB:13262')
  })
  it('rejects a payload from a different sport-qualified league/season', () => {
    expect(()=>parseEspnMlbPayload(fixture,'MLB:2025:13262')).toThrow('different league or season')
  })
  it('dispatches a connected private account to flb without spoofed headers', async () => {
    vi.mocked(getDecryptedAuth).mockResolvedValue({espnSwid:'fixture-manager-1',espnS2:'synthetic-test-cookie'} as any)
    const f = vi.fn().mockResolvedValue({ok:true,status:200,json:async()=>fixture}); vi.stubGlobal('fetch',f)
    const p = await fetchEspnLeagueForImport('test-user','MLB:2026:13262')
    expect(p.viewerTeamId).toBeTruthy()
    expect(f.mock.calls[0][0]).toContain('/games/flb/')
    expect(f.mock.calls[0][1].headers).toEqual({Accept:'application/json',Cookie:'SWID=fixture-manager-1; espn_s2=synthetic-test-cookie'})
    expect(f).toHaveBeenCalledTimes(1)
  })
  it.each([401,403])('stops on private authorization failure %s', async status => {
    vi.mocked(getDecryptedAuth).mockResolvedValue(null)
    const f=vi.fn().mockResolvedValue({ok:false,status}); vi.stubGlobal('fetch',f)
    await expect(fetchEspnMlbLeagueForImport('test','MLB:2026:13262')).rejects.toThrow('Connected Accounts')
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('never polls the NFL communication endpoint for a persisted MLB league', async () => {
    const f=vi.fn(); vi.stubGlobal('fetch',f)
    expect(await fetchEspnActivityForSync('test','MLB:13262',2026)).toEqual({teams:[],transactions:[],transactionsFetched:false})
    expect(f).not.toHaveBeenCalled()
  })
})


it.each([
  ['NBA', 'basketball', 'FBA'], ['NHL', 'hockey', 'FHL'],
])('uses ESPN’s end-year namespace and actual scoring dates for %s', (sport, path, abbreviation) => {
  const source = parseEspnDailySource(`https://fantasy.espn.com/${path}/league?leagueId=13262&seasonId=2027`)
  expect(source).toMatchObject({ sport, season: 2026, hostSeason: 2027, leagueId: '13262' })
  expect(buildProviderSourceRef({ provider: 'espn', externalLeagueId: `${sport}:13262`, sport, season: 2026 }))
    .toBe(`${sport}:2026:13262`)
  const constants = { scoringPeriods: [1, 2, 3, 4, 5, 6].map((id) => ({ id, endDate: Date.UTC(2026, 11, id + 1, 8), postSeason: false })),
    segments: [{ id: 0, periodTypes: [{ weekly: true, periods: [{ id: 4, scoringPeriodStart: 1, scoringPeriodEnd: 2 },
      { id: 5, scoringPeriodStart: 3, scoringPeriodEnd: 4 }, { id: 6, scoringPeriodStart: 5, scoringPeriodEnd: 6 }] }] }] }
  const config = { props: { pageProps: { page: { config: { abbreviation, currentSeason: 2027, constants } } } } }
  const observed = parseEspnDailyWebConfig(`<script>__NEXT_DATA__ = ${JSON.stringify(config)}\n</script>`, source)
  const raw = { segmentId: 0, status: { firstScoringPeriod: 3, finalScoringPeriod: 6 },
    settings: { scoringSettings: { scoringType: 'H2H_POINTS' }, scheduleSettings: { matchupPeriods: { 4: [4], 5: [5, 6] } } } }
  expect(readEspnDailyCalendar(observed, raw)).toEqual([{ week: 5, startDay: '2026-12-03', endDay: '2026-12-06',
    firstScoringPeriod: 3, finalScoringPeriod: 6 }])
})

it.each(['13262','MLB:13262'])('restores saved sport/year before refreshing ESPN baseball %s', externalLeagueId => {
  const source=buildProviderSourceRef({provider:'espn',externalLeagueId,sport:'MLB',season:2024})
  expect(source).toBe('MLB:2024:13262')
  expect(parseEspnMlbSource(source)).toEqual({leagueId:'13262',season:2024})
})
it('preserves explicitly scoped MLB inputs and existing football/MFL source encoding', () => {
  expect(buildProviderSourceRef({provider:'espn',externalLeagueId:'MLB:2023:13262',sport:'MLB',season:2024})).toBe('MLB:2023:13262')
  expect(buildProviderSourceRef({provider:'espn',externalLeagueId:'13262',sport:'NFL',season:2024})).toBe('13262:2024')
  expect(buildProviderSourceRef({provider:'mfl',externalLeagueId:'13262',sport:'NFL',season:2024})).toBe('13262:2024')
})
