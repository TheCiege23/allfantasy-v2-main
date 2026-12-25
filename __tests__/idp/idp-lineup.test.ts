/**
 * IDP lineups and scoring, the pure rules (lib/idp/idpLineup.ts, lib/idp/defenderScoring.ts).
 *
 * The same rules on a real league, from the wizard to a scored week, are in idp-league-db.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { defenderPointsByStatLine, leagueStartsDefenders, withoutDefenderStatsForOffense } from '@/lib/idp/defenderScoring'
import { idpStarterSlotsOf, matchesIdpPreset, rosterTemplateTypeOf, savedIdpLineup, withIdpPreset } from '@/lib/idp/idpLineup'
import { buildIdpStarterSlots } from '@/lib/idp/IDPRosterPresets'
import type { IdpPositionMode, IdpRosterPreset } from '@/lib/idp/types'
import { resolveNcaafRosterTemplate } from '@/lib/ncaaf-roster/NcaafRosterTemplates'
import { resolveNflRosterTemplate } from '@/lib/nfl-roster/NflRosterTemplates'
import { getPositionFilterOptionsForSport } from '@/lib/draft-room/SportDraftUIResolver'
import { filterByPosition } from '@/lib/draft-room/DraftPlayerSearchResolver'
import { poolPlayerMatchesPositionPill } from '@/lib/draft-room/draftPoolPositionGroups'
import { allowedPositionsForSlot } from '@/lib/redraft/lineupValidation'
import { resolveLeagueScoringRules } from '@/lib/redraft/leagueScoringRules'
import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { calculateNflRedraftFantasyPoints, resolveNflRedraftScoringSettings } from '@/lib/scoring-runtime/canonicalNflRedraftScoringRuntime'
import { normalizeNflWeeklyStats } from '@/lib/scoring-runtime/nflStatNormalization'

const PRESETS: IdpRosterPreset[] = ['beginner', 'standard', 'advanced']
const MODES: IdpPositionMode[] = ['standard', 'advanced', 'hybrid']
const total = (slots: Record<string, number>) => Object.values(slots).reduce((n, c) => n + c, 0)
const REDRAFT = { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 6, IR: 1 }
const choice = (preset: IdpRosterPreset, positionMode: IdpPositionMode = 'standard', overrides = null as null | Record<string, number>) => ({ preset, positionMode, overrides })
const settingsWith = (slots: Record<string, number>, more: object = {}) => ({ nfl_roster_config: { slots }, ...more })

describe('the presets', () => {
  it('every button changes the lineup, and the position mode never changes how many defenders start', () => {
    for (const mode of MODES) {
      const layouts = PRESETS.map((p) => JSON.stringify(buildIdpStarterSlots(p, null, mode)))
      expect(new Set(layouts).size, mode).toBe(PRESETS.length)
    }
    for (const preset of PRESETS) {
      const counts = MODES.map((mode) => total(buildIdpStarterSlots(preset, null, mode)))
      expect(new Set(counts).size, preset).toBe(1)
    }
    expect(PRESETS.map((p) => total(buildIdpStarterSlots(p, null, 'standard')))).toEqual([6, 8, 11])
  })

  it('keeps a commissioner\'s own counts, and a custom layout is only those', () => {
    expect(buildIdpStarterSlots('standard', { LB: 3, bench: 9 }, 'standard')).toEqual({ DL: 2, LB: 3, DB: 2, IDP_FLEX: 2 })
    expect(buildIdpStarterSlots('custom', { DE: 1, IDP_FLEX: 4, DB: 0, ir: 2 }, 'standard')).toEqual({ DE: 1, IDP_FLEX: 4 })
  })
})

describe('a new IDP league\'s lineup', () => {
  it.each([
    ['NFL', resolveNflRosterTemplate, 6, 22],
    ['NCAAF', resolveNcaafRosterTemplate, 8, 25],
  ] as const)('%s: the Standard preset, with the bench its Redraft leagues have and no team defense', (_sport, resolve, bench, draftable) => {
    const slots = resolve('idp').slots
    expect(idpStarterSlotsOf(slots)).toEqual({ DL: 2, LB: 2, DB: 2, IDP_FLEX: 2 })
    expect({ DEF: slots.DEF ?? 0, BN: slots.BN, IR: slots.IR }).toEqual({ DEF: 0, BN: bench, IR: 1 })
    expect(total(slots) - slots.IR!).toBe(draftable)
    expect(idpStarterSlotsOf(resolve('redraft').slots), 'a Redraft league is unchanged').toEqual({})
  })

  it('is picked by the variant, because the type says Redraft', () => {
    expect(rosterTemplateTypeOf({ leagueType: 'redraft', leagueVariant: 'idp' })).toBe('idp')
    expect(rosterTemplateTypeOf({ leagueType: null, leagueVariant: 'IDP' })).toBe('idp')
    expect(rosterTemplateTypeOf({ leagueType: 'redraft', leagueVariant: null })).toBe('redraft')
    expect(rosterTemplateTypeOf({ leagueType: 'dynasty', leagueVariant: 'DYNASTY_IDP' })).toBe('dynasty')
  })
})

describe('changing the preset', () => {
  it('replaces the defensive spots and leaves the rest of the roster alone', () => {
    const own = { ...REDRAFT, WR: 3, DL: 2, LB: 2, DB: 2, IDP_FLEX: 2, OLB: 1, BN: 9 }
    const next = withIdpPreset(own, choice('advanced', 'advanced'))
    // A spot that went away is an explicit 0, so the league is told about it.
    expect(next).toEqual({ ...REDRAFT, WR: 3, BN: 9, DL: 0, DB: 0, OLB: 0, DE: 2, DT: 1, LB: 3, CB: 2, S: 2, IDP_FLEX: 1 })
    expect(matchesIdpPreset(next, choice('advanced', 'advanced'))).toBe(true)
    expect(matchesIdpPreset(own, choice('standard'))).toBe(false)
    expect(matchesIdpPreset(REDRAFT, choice('standard')), 'a league with no defensive spots matches none').toBe(false)
  })

  it('reads only the lineup AllFantasy saved', () => {
    expect(savedIdpLineup('NFL', settingsWith({ ...REDRAFT, DL: 1, DEVY: 2 }))).toMatchObject({ starters: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, DL: 1 }, bench: 6, ir: 1 })
    expect(savedIdpLineup('NFL', { roster_positions: ['QB', 'DL', 'LB'] })).toBeNull()
    expect(savedIdpLineup('NCAAF', settingsWith(REDRAFT))).toBeNull()
    expect(savedIdpLineup('NFL', null)).toBeNull()
  })
})

describe('scoring defenders', () => {
  const rules = { idp_solo_tackle: 1, idp_sack: 3, idp_interception: 4, idp_fumble_recovery: 3, rushing_yards: 0.1 }
  const IDP = settingsWith({ ...REDRAFT, DEF: 0, DL: 1 }, { nfl_scoring_config: { rules } })
  const plain = settingsWith(REDRAFT, { nfl_scoring_config: { rules } })
  const tackles = normalizeNflWeeklyStats({ idp_tkl_solo: 5, idp_sack: 1, idp_int: 1 })
  const league = (settings: unknown) => buildLeagueStatScorer({ sport: 'NFL', settings })!

  it('is on in a league whose lineup starts one, and only there', () => {
    expect(league(IDP)(tackles, 'LB')).toBeCloseTo(12, 5)
    expect(league(plain)(tackles, 'LB')).toBe(0)
    // An imported league is scored by its host: its own list of spots does not turn anything on here.
    expect(leagueStartsDefenders('NFL', { roster_positions: ['QB', 'DL', 'LB', 'IDP_FLEX'] })).toBe(false)
    expect(leagueStartsDefenders('NBA', { nba_roster_config: { slots: { S: 1 } } })).toBe(false)
    expect(resolveLeagueScoringRules({ sport: 'NFL', settings: plain })!.categories.some((c) => c.group === 'idp')).toBe(false)
  })

  it('pays nobody else for a defensive play', () => {
    // The feed files a back's recovery of his own fumble under the same name as a defender's.
    const back = normalizeNflWeeklyStats({ rush_yd: 50, fum_rec: 1 })
    expect(back.idp_fr).toBe(1)
    expect(league(IDP)(back, 'RB')).toBeCloseTo(5, 5)
    expect(league(IDP)(normalizeNflWeeklyStats({ fum_rec: 1 }), 'CB')).toBeCloseTo(3, 5)
    // A position nobody recorded keeps its whole line.
    expect(league(IDP)(normalizeNflWeeklyStats({ fum_rec: 1 }), null)).toBeCloseTo(3, 5)
    const { categories } = resolveLeagueScoringRules({ sport: 'NFL', settings: IDP })!
    expect(withoutDefenderStatsForOffense(categories, back, 'K')).toEqual({ rush_yds: 50 })
    expect(withoutDefenderStatsForOffense(categories, tackles, 'EDGE')).toBe(tackles)
  })

  it('is the same in the scorer that re-runs a week', () => {
    const settings = resolveNflRedraftScoringSettings({ rules: { scoring: { activeRules: [] } } as never, leagueScoring: resolveLeagueScoringRules({ sport: 'NFL', settings: IDP }) })
    for (const [stats, position] of [[tackles, 'S'], [normalizeNflWeeklyStats({ rush_yd: 50, fum_rec: 1 }), 'RB']] as const) {
      expect(calculateNflRedraftFantasyPoints({ settings, stats, position }).points, position).toBeCloseTo(league(IDP)(stats, position), 5)
    }
  })
})

describe('what Chimmy and the IDP pages say a play is worth', () => {
  it('is what the league scores, in the names their stat lines use', () => {
    const own = { ...settingsWith({ ...REDRAFT, DL: 1 }), nfl_scoring_config: { rules: { idp_solo_tackle: 1.5, idp_tackle: 0.5, idp_assisted_tackle: 0.25, idp_sack: 5, idp_interception: 0, idp_fumble_forced: 2, idp_td: 6 } } }
    const points = defenderPointsByStatLine(resolveLeagueScoringRules({ sport: 'NFL', settings: own })!)
    // A point for any tackle is a point for each kind, because those lines carry no total.
    expect(points).toMatchObject({ idp_solo_tackle: 2, idp_assist_tackle: 0.75, idp_sack: 5, idp_forced_fumble: 2, idp_defensive_touchdown: 6 })
    expect(points).not.toHaveProperty('idp_interception')
    // The same plays, scored for the matchup.
    const scorer = buildLeagueStatScorer({ sport: 'NFL', settings: own })!
    expect(scorer(normalizeNflWeeklyStats({ idp_tkl_solo: 4, idp_tkl_ast: 2, idp_tkl: 6, idp_sack: 1 }), 'LB')).toBeCloseTo(4 * 2 + 2 * 0.75 + 5, 5)
  })
})

describe('where a defender fits', () => {
  it.each(['NFL', 'NCAAF'])('%s: grouped spots take every kind, and a safety spot takes strong and free safeties', (sport) => {
    expect(allowedPositionsForSlot(sport, 'S')).toEqual(expect.arrayContaining(['S', 'SS', 'FS']))
    expect(allowedPositionsForSlot(sport, 'S')).not.toContain('CB')
    expect(allowedPositionsForSlot(sport, 'IDP_FLEX')).toEqual(expect.arrayContaining(['DE', 'DT', 'LB', 'CB', 'S']))
  })

  it.each(['NFL', 'NCAAF'])('%s: the draft room has buttons for the defenders of an IDP league', (sport) => {
    const buttons = getPositionFilterOptionsForSport(sport, 'IDP').map((o) => o.value)
    expect(buttons).toEqual(expect.arrayContaining(['DL', 'LB', 'DB', 'IDP_FLEX']))
    // The feeds list some defenders by group and some by position. A button shows both, and its count is what it shows.
    const pool = ['QB', 'WR', 'DEF', 'DL', 'DE', 'DT', 'EDGE', 'LB', 'OLB', 'DB', 'CB', 'S', 'FS'].map((position) => ({ name: position, position, team: 'KC' }))
    const shown = (button: string) => filterByPosition(pool, button).map((p) => p.position)
    expect({ DL: shown('DL'), LB: shown('LB'), DB: shown('DB') }).toEqual({ DL: ['DL', 'DE', 'DT', 'EDGE'], LB: ['LB', 'OLB'], DB: ['DB', 'CB', 'S', 'FS'] })
    expect(shown('IDP_FLEX')).toEqual(pool.slice(3).map((p) => p.position))
    for (const button of ['DL', 'LB', 'DB', 'IDP_FLEX']) {
      expect(pool.filter((p) => poolPlayerMatchesPositionPill(p.position, button, { sport, formatType: 'IDP' })).map((p) => p.position), button).toEqual(shown(button))
    }
  })
})
