import { describe, expect, it, vi } from 'vitest'
import { importedNflSettings } from '@/lib/league-creation/canonical/importedScoringSettings'
import { sleeperHostScoring } from '@/lib/nfl-scoring/sleeperHost'
import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { countTradedPicks } from '@/lib/league-import/ImportedLeaguePreviewBuilder'
import { copyImportedHistory } from '@/lib/league-creation/canonical/copyImportedHistory'

const weights = {"sack":1,"fgm_40_49":4,"bonus_rec_te":0.5,"pass_int":-1,"pts_allow_0":10,"pass_2pt":2,"st_td":6,"rec_td":6,"fgm_30_39":3,"xpmiss":-1,"rush_td":6,"rec_2pt":2,"st_fum_rec":1,"fgmiss":-1,"ff":1,"rec":1,"pts_allow_14_20":1,"fgm_0_19":3,"int":2,"def_st_fum_rec":1,"fum_lost":-2,"pts_allow_1_6":7,"fgm_20_29":3,"pts_allow_21_27":0,"xpm":1,"rush_2pt":2,"fum_rec":2,"def_st_td":6,"fgm_50p":5,"def_td":6,"safe":2,"pass_yd":0.04,"blk_kick":2,"pass_td":4,"rush_yd":0.1,"fum":-1,"pts_allow_28_34":-1,"pts_allow_35p":-4,"fum_rec_td":6,"rec_yd":0.1,"def_st_ff":1,"pts_allow_7_13":4,"st_ff":1}
const league = { sport: 'NFL', platform: 'sleeper', settings: { scoring_settings: weights } }
describe('connected Sleeper dynasty', () => {
  it('maps every weight, including zero, and scores TE and WR receptions separately', () => {
    const host = sleeperHostScoring(league)!
    expect(host).toMatchObject({ exact: true, convertedCount: 43, sourceRules: weights })
    expect(sleeperHostScoring({ ...league, platform: 'manual' })).toBeNull()
    expect(sleeperHostScoring({ ...league, settings: { ...league.settings, nfl_scoring_config: { lastUpdatedBy: 'editor' } } })).toBeNull()
    const score = buildLeagueStatScorer(league)!
    expect(score({ rec: 4, rec_yds: 50 }, 'TE')).toBe(11)
    expect(score({ rec: 4, rec_yds: 50 }, 'WR')).toBe(9)
  })
  it('scores the same stat lines after conversion, including a correction across a defense threshold', () => {
    const native = { sport: 'NFL', platform: 'manual', settings: importedNflSettings({}, sleeperHostScoring(league)!, 'commissioner') }
    for (const side of [league, native]) {
      const score = buildLeagueStatScorer(side)!
      expect(score({ pass_yds: 250, pass_td: 2, pass_int: 1, fum: 1, fum_lost: 1 }, 'QB')).toBe(14)
      expect(score({ rec: 4, rec_yds: 50 }, 'TE')).toBe(11)
      expect(score({ rec: 4, rec_yds: 50 }, 'WR')).toBe(9)
      expect(score({ fg_40_49: 1, fg_50_plus: 1, xp_made: 2, fg_miss: 1 }, 'K')).toBe(10)
      expect(score({ def_points_allowed: 27, def_sack: 3, def_int: 1 }, 'DEF')).toBe(5)
      expect(score({ def_points_allowed: 28, def_sack: 3, def_int: 1 }, 'DEF')).toBe(4)
    }
  })
  it('counts distinct outstanding slots in the same three drafts as inventory', () => {
    const rows = (season: number, count: number, returned: number) => Array.from({ length: count }, (_, i) => ({
      season, round: 1 + Math.floor(i / 14), original_roster_id: String(i % 14 + 1),
      current_owner_roster_id: String(i < returned ? i % 14 + 1 : (i + 1) % 14 + 1),
    }))
    const picks = [...rows(2026,30,2), ...rows(2027,20,2), ...rows(2028,7,0)]
    const input = { source: { source_provider: 'sleeper' }, league: { season: 2026, status: 'post_season' }, traded_picks: picks }
    expect(countTradedPicks(input as never)).toBe(25)
    expect(countTradedPicks({ ...input, traded_picks: [...picks, ...rows(2028,7,0), ...rows(2030,3,0)] } as never)).toBe(25)
  })
  it('cancels the copy if a trade disappears on the destination', async () => {
    const table = (rows: unknown[] = []) => ({ findMany: vi.fn().mockResolvedValue(rows), createMany: vi.fn() })
    const tx = { leagueSeason: table(), matchupFact: table(), draftFact: table(), transactionFact: table(),
      seasonStandingFact: table(), leagueDynastySeason: table([{provider:'sleeper',season:2025}]), rosterSnapshot: table(), seasonResult: table() }
    tx.transactionFact.findMany.mockResolvedValueOnce([{ type: 'trade', payload: { sleeperTransactionId: '123' } }])
    await expect(copyImportedHistory(tx as never,'source','target',new Map())).rejects.toThrow(/did not reconcile/)
  })
})

it('distinguishes a live score correction from a changed lineup or missing roster', async () => {
  const { rosterHistoryMatches, weekMatches } = await import('@/lib/league-import/sleeper/SleeperHistoryVerification')
  const row = { ext: 'active', hp: 'players', hl: 'lineup', hs: 'current',
    weeks: { id: 'active', hp: 'players', hl: 'lineup', hs: 'previous' } }
  expect(weekMatches(row as never, 'active')).toBe(false)
  expect(rosterHistoryMatches(row as never, 'active')).toBe(true)
  expect(rosterHistoryMatches({ ...row, hl: 'changed' } as never, 'active')).toBe(false)
  expect(rosterHistoryMatches({ ...row, hp: 'changed' } as never, 'active')).toBe(false)
  expect(rosterHistoryMatches(row as never, 'other')).toBe(false)
  expect(rosterHistoryMatches(undefined, 'active')).toBe(false)
})
