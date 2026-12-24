// @vitest-environment node
/**
 * One league, stored the two ways imports store it, must read the same everywhere.
 *
 * 🛑 Sleeper keeps one entry per slot, in lineup order. ESPN, Yahoo, MFL, Fantrax and Fleaflicker keep `SLOT:COUNT`
 * pairs. A reader that takes a pair for a slot name sees a slot called "RB:2" that no position fits, so on 2026-12-24
 * every one of those leagues (33 on production) had no waiver suggestions, no defense or kicker values, a
 * "16 players against 8 roster spots" warning on every trade, and a bench counted as one man.
 */
import { describe, expect, it } from 'vitest'

import { rosterStructure } from '@/lib/chimmy/portfolio/metrics'
import { scoringContextFor } from '@/lib/chimmy-trade/describedTradeEvaluator'
import { readRequiredStarterCount } from '@/lib/commissioner-hub/requiredStarters'
import {
  detectQbFormat,
  footballSlotNames,
  isReserveSlot,
  lineupSeatsFromSettings,
  slotNamesOf,
  startingSeats,
  startingSlots,
  starterNeedsFromSlots,
} from '@/lib/core-app/slotEligibility'
import { keeperShareFromSettings, valueBookFor } from '@/lib/core-app/valueBook'
import { countDefenseSlots } from '@/lib/defense-values/leagueDefenseValue'
import { countIdpSlots, detectIdpLeague, detectKickerLeague } from '@/lib/idp-kicker-values'
import { parseIdpSlots } from '@/lib/idp-projections/idpValuation'
import { countKickerSlots } from '@/lib/kicker-values/leagueKickerValue'
import { normalizeLeagueScoring } from '@/lib/league-context-engine/normalizeScoring'
import { importedRuleSnapshot } from '@/lib/league-rules-explainer/snapshot'
import { assessLeagueScale } from '@/lib/trade-intel/leagueScale'
import { readSlotRequirements } from '@/lib/trade-intel/rosterNeed'
import { activeRosterCapacity } from '@/lib/trade-intel/rosterShape'
import { buildTeamProfile } from '@/lib/trade-value/teamProfile'

/** One entry per slot, the way Sleeper stores it: two QB-capable seats, a kicker, a defense and two defenders. */
const ORDERED = [
  'QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'SUPER_FLEX', 'K', 'DEF', 'DL', 'IDP_FLEX',
  'BN', 'BN', 'BN', 'BN', 'BN', 'BN',
]
/** The same league under each provider's own slot names, in the order that provider lists them. */
const PAIRS: Record<string, string[]> = {
  yahoo: ['QB:1', 'WR:2', 'RB:2', 'TE:1', 'W/R/T:1', 'Q/W/R/T:1', 'K:1', 'DEF:1', 'DL:1', 'D:1', 'BN:6', 'IR:2'],
  espn: ['QB:1', 'RB:2', 'WR:2', 'TE:1', 'OP:1', 'D/ST:1', 'K:1', 'DL:1', 'DP:1', 'BE:6', 'IR:2', 'FLEX:1'],
  fantrax: ['QB:1', 'RB:2', 'WR:2', 'TE:1', 'RWT:1', 'SFX:1', 'PK:1', 'DST:1', 'DL:1', 'IDP:1', 'BN:6', 'IR:2'],
}

const PLAYERS = [
  ['qb1', 'QB'], ['qb2', 'QB'], ['rb1', 'RB'], ['rb2', 'RB'], ['rb3', 'RB'], ['wr1', 'WR'], ['wr2', 'WR'],
  ['te1', 'TE'], ['k1', 'K'], ['def1', 'DEF'], ['dl1', 'DE'], ['lb1', 'LB'],
].map(([id, position]) => ({ id: id!, position: position!, reserve: false }))
const TEAM = { rosterId: 'r1', wins: 6, losses: 6, pointsFor: 1000, leagueSize: 12 }

const sorted = <T>(value: T): T => (Array.isArray(value) ? ([...value].sort() as T) : value)

/** Everything a screen asks of the stored list, and what this league's honest answer is. */
const READERS: Array<{ name: string; read: (slots: string[]) => unknown; answer: unknown }> = [
  { name: 'every starting seat', read: (s) => sorted(startingSeats({ roster_positions: s })), answer: sorted(ORDERED.slice(0, 12)) },
  { name: 'the lineup optimizer’s seats', read: (s) => sorted(lineupSeatsFromSettings({ roster_positions: s })?.map((x) => x.slot) ?? null), answer: sorted(ORDERED.slice(0, 12)) },
  { name: 'superflex or one quarterback', read: (s) => detectQbFormat(s), answer: 'SUPERFLEX' },
  { name: 'what each team must start', read: (s) => starterNeedsFromSlots(s), answer: { needs: { QB: 1, RB: 2, WR: 2, TE: 1, K: 1, DEF: 1, DL: 1 }, flex: 3, superflex: true } },
  { name: 'which positions this team is thin at', read: (s) => sorted(buildTeamProfile({ ...TEAM, positions: PLAYERS.map((p) => p.position), rosterSlots: s }).weakPositions), answer: [] },
  { name: 'team-defense slots', read: (s) => countDefenseSlots(s), answer: 1 },
  { name: 'kicker slots', read: (s) => countKickerSlots(s), answer: 1 },
  { name: 'does it start a kicker', read: (s) => detectKickerLeague(s), answer: true },
  { name: 'does it start defenders', read: (s) => detectIdpLeague(s), answer: true },
  { name: 'how many defenders', read: (s) => countIdpSlots(s), answer: 2 },
  { name: 'defender slots by group', read: (s) => parseIdpSlots(s), answer: { dedicated: { LB: 0, DL: 1, DB: 0 }, flex: 1 } },
  {
    name: 'the trade notes’ requirements',
    read: (s) => {
      const r = readSlotRequirements(s, 'NFL')
      return { dedicated: Object.fromEntries([...r!.dedicated].sort()), flex: r!.flex.map((f) => f.slot).sort() }
    },
    answer: { dedicated: { DEF: 1, DL: 1, K: 1, QB: 1, RB: 2, TE: 1, WR: 2 }, flex: ['FLEX', 'IDP_FLEX', 'SUPER_FLEX'] },
  },
  { name: 'active roster spots', read: (s) => activeRosterCapacity({ slots: s, players: ['a'], reserve: [], taxi: [], outgoingIds: [] }).rosterSize, answer: 18 },
  { name: 'starters a complete lineup needs', read: (s) => readRequiredStarterCount({ starters: s }), answer: 12 },
  {
    name: 'seats covered at the start of a portfolio check',
    read: (s) => rosterStructure(s, PLAYERS).map((m) => [m.key, m.value]),
    answer: rosterStructure(ORDERED.slice(0, 12), PLAYERS).map((m) => [m.key, m.value]),
  },
  { name: 'league labels', read: (s) => normalizeLeagueScoring({ sport: 'NFL', scoringColumn: null, settings: null, starters: s }).labels, answer: expect.objectContaining({ isSuperflex: true, idpSlotsPresent: true }) },
]

describe('a league reads the same however its import stored the slots', () => {
  for (const { name, read, answer } of READERS) {
    it(`${name}: one entry per slot`, () => expect(read(ORDERED)).toEqual(answer))
    for (const provider of Object.keys(PAIRS)) {
      it(`${name}: ${provider}’s counts`, () => expect(read(PAIRS[provider]!)).toEqual(answer))
    }
  }

  it('league scale counts the same starters and spots', () => {
    for (const starters of [ORDERED, ...Object.values(PAIRS)]) {
      const scale = assessLeagueScale({ teamCount: 12, starters, sport: 'NFL' })!
      expect(scale).toMatchObject({ startingSlots: 12, leagueWideSlots: 144, scrutiny: 'shallow', unpricedSlots: 4 })
      expect(sorted(scale.unpricedPositions)).toEqual(['DEF', 'DL', 'IDP_FLEX', 'K'])
      expect(scale.notes.join(' ')).toContain('Only 216 players are rostered across the whole league (12 teams × 18 spots)')
    }
    // Its pick curve, market feed and "most of the NFL" are football's, so a basketball trade gets none of it.
    expect(assessLeagueScale({ teamCount: 12, starters: ['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'UTIL', 'BN'], sport: 'NBA' })).toBeNull()
  })

  it('a described trade is priced on the same league shape', () => {
    const context = (starters: string[]) => scoringContextFor({ sport: 'NFL', starters, teamCount: 12, settings: { scoring_settings: { rec: 1 } } } as never)
    const ordered = context(ORDERED)
    for (const slots of Object.values(PAIRS)) {
      const read = context(slots)
      expect({ ...read, shape: null }).toEqual({ ...ordered, shape: null })
    }
  })

  it('a keeper share divides by the players a team holds, not by the kinds of slot', () => {
    // 9 of 18 players carry over: half, so the league prices on the dynasty chart. Counted as pairs it read 9 of 11.
    const settings = (slots: string[]) => ({ max_keepers: 9, roster_positions: slots })
    for (const slots of [ORDERED, ...Object.values(PAIRS)]) expect(keeperShareFromSettings(settings(slots))).toBe(0.5)
    const three = { max_keepers: 6, roster_positions: PAIRS.yahoo }
    expect(keeperShareFromSettings(three)).toBeCloseTo(1 / 3)
    expect(valueBookFor(three, 'keeper').format).toBe('REDRAFT')
  })

  it('the rules explainer lists slots by name', () => {
    const snapshot = (platform: string, roster_positions: string[]) =>
      importedRuleSnapshot({ platform, sport: 'NFL', leagueType: 'redraft', leagueSize: 12, scoring: 'ppr', settings: { roster_positions } } as never).rosterSlots
    const spots = { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, SUPER_FLEX: 1, K: 1, DEF: 1, DL: 1, IDP_FLEX: 1, BN: 6 }
    expect(snapshot('sleeper', ORDERED)).toEqual(spots)
    for (const [platform, slots] of Object.entries(PAIRS)) expect(snapshot(platform, slots)).toEqual({ ...spots, IR: 2 })
  })
})

describe('slot counts have no lineup order', () => {
  it('🛑 `startingSlots` refuses them, so nobody is named in the wrong slot', () => {
    for (const slots of Object.values(PAIRS)) expect(startingSlots({ roster_positions: slots })).toBeNull()
    expect(startingSlots({ roster_positions: ORDERED })).toEqual(ORDERED.slice(0, 12))
  })

  it('a list that already has one entry per slot is left alone', () => {
    expect(slotNamesOf([' qb', 'WRRB_WRT', 'bn'])).toEqual(['QB', 'WRRB_WRT', 'BN'])
    expect(startingSeats({ roster_positions: ['QB', 'BN', 'IR', 'TAXI'] })).toEqual(['QB'])
  })

  it('keeps a slot it does not know, and seats nobody in it', () => {
    expect(startingSeats({ roster_positions: ['QB:1', 'EDR:1', 'BE:5'] })).toEqual(['QB', 'EDR'])
    expect(lineupSeatsFromSettings({ roster_positions: ['QB:1', 'EDR:1', 'BE:5'] })).toBeNull()
  })

  it('nothing stored is null, never an empty lineup', () => {
    for (const settings of [null, {}, { roster_positions: [] }, { roster_positions: ['BN:6', 'IR:2'] }]) expect(startingSeats(settings)).toBeNull()
  })
})

describe('another sport’s slots never go through football’s rules', () => {
  // Yahoo's and Fantrax's own lists. `SS` is a shortstop, `SF` a small forward, `DL` the old disabled list.
  const MLB = ['C:1', '1B:1', '2B:1', '3B:1', 'SS:1', 'OF:3', 'UTIL:1', 'SP:2', 'RP:2', 'P:3', 'BN:5', 'IL:3', 'IL+:1', 'NA:2', 'DL:1']
  const NBA = ['PG:1', 'SG:1', 'G:1', 'SF:1', 'PF:1', 'F:1', 'C:2', 'UTIL:2', 'BN:3', 'IL:2', 'IL+:1']

  it('spells the counts out under the sport’s own names', () => {
    expect(startingSeats({ roster_positions: MLB }, 'MLB')).toEqual([
      'C', '1B', '2B', '3B', 'SS', 'OF', 'OF', 'OF', 'UTIL', 'SP', 'SP', 'RP', 'RP', 'P', 'P', 'P',
    ])
    expect(startingSeats({ roster_positions: NBA }, 'NBA')).toEqual(['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'C', 'UTIL', 'UTIL'])
    // `DL` is a lineman where the sport is football.
    expect(startingSeats({ roster_positions: ['QB:1', 'DL:1'] }, 'NFL')).toEqual(['QB', 'DL'])
  })

  it('a football reader is handed the stored list, which matches nothing it knows', () => {
    expect(footballSlotNames(NBA, 'NBA')).toEqual(NBA)
    // The league's sport decides when it is known: a shortstop is not a safety, nor hockey's `D` an IDP flex.
    expect(slotNamesOf(['SS:1', 'SF:1', 'D:2'], 'MLB')).toEqual(['SS', 'SF', 'D', 'D'])
    expect(slotNamesOf(['QB:1', 'SF:1', 'D:2'], 'NFL')).toEqual(['QB', 'SUPER_FLEX', 'IDP_FLEX', 'IDP_FLEX'])
    expect(detectQbFormat(NBA, 'NBA')).toBe('ONE_QB')
    expect(readSlotRequirements(NBA, 'NBA')!.flex).toEqual([])
    expect(normalizeLeagueScoring({ sport: 'MLB', scoringColumn: null, settings: null, starters: MLB }).labels).toMatchObject({ isSuperflex: false, idpSlotsPresent: false })
    // CONTROL: the same names in a football league do mean superflex.
    expect(detectQbFormat(['QB:1', 'SF:1'], 'NFL')).toBe('SUPERFLEX')
    // No sport on file reads as football, as it always has.
    expect(footballSlotNames(['QB:1', 'SF:1'], null)).toEqual(['QB', 'SUPER_FLEX'])
  })

  it('🛑 a helper that is handed slots and no sport is not fooled either', () => {
    // Four defensemen are not four IDP flexes, and a pitcher is not a punter.
    const NHL = ['C:2', 'LW:2', 'RW:2', 'D:4', 'G:2', 'BN:4', 'IR+:1']
    for (const slots of [NHL, MLB, NBA]) {
      expect(countIdpSlots(slots)).toBe(0)
      expect(detectIdpLeague(slots)).toBe(false)
      expect(parseIdpSlots(slots)).toEqual({ dedicated: { LB: 0, DL: 0, DB: 0 }, flex: 0 })
      expect(countKickerSlots(slots) + countDefenseSlots(slots)).toBe(0)
      expect(detectQbFormat(slots)).toBe('ONE_QB')
      expect(starterNeedsFromSlots(slots)).toEqual({ needs: {}, flex: 0, superflex: false })
      expect(lineupSeatsFromSettings({ roster_positions: slots })).toBeNull()
    }
    // Still one name per seat, for anything that only counts them.
    expect(slotNamesOf(NHL)).toHaveLength(17)
    expect(startingSeats({ roster_positions: MLB })).toEqual(startingSeats({ roster_positions: MLB }, 'MLB'))
    // CONTROL: the same `D` in a football list is a defender.
    expect(countIdpSlots(['QB:1', 'D:4', 'BN:4'])).toBe(4)
  })

  it('knows which slots are outside the active roster', () => {
    for (const s of ['IR', 'IR+', 'IL', 'il+', 'IL10', 'TAXI', 'NA', 'MINORS', 'DEVY', 'RES']) expect(isReserveSlot(s), s).toBe(true)
    for (const s of ['BN', 'BE', 'DL', 'ILB', 'IDP', 'RB', 'UTIL']) expect(isReserveSlot(s), s).toBe(false)
  })
})

describe('labels read the slot, not a letter in it', () => {
  it('🛑 a superflex league is not an IDP league because SUPER_FLEX contains an S', () => {
    const labels = (starters: string[]) => normalizeLeagueScoring({ sport: 'NFL', scoringColumn: null, settings: null, starters }).labels
    expect(labels(['QB', 'RB', 'WR', 'TE', 'SUPER_FLEX', 'BN'])).toMatchObject({ isSuperflex: true, idpSlotsPresent: false })
    expect(labels(['QB:1', 'RB:2', 'D/ST:1', 'BE:7'])).toMatchObject({ isSuperflex: false, isTwoQB: false, idpSlotsPresent: false })
    expect(labels(['QB:2', 'RB:2', 'BE:7'])).toMatchObject({ isTwoQB: true })
  })

  it('🛑 a team that holds a defense is not weak at defense', () => {
    // Its players were counted as DST and the need was filed under DEF, so every team in such a league read as thin.
    const weak = (positions: string[]) => buildTeamProfile({ ...TEAM, positions, rosterSlots: ['QB', 'DEF', 'DL', 'DB'] }).weakPositions
    expect(weak(['QB', 'DEF', 'DE', 'CB'])).toEqual([])
    expect(weak(['QB', 'DST', 'DT', 'S'])).toEqual([])
    expect(weak(['QB'])).toEqual(['DEF', 'DL', 'DB'])
  })
})
