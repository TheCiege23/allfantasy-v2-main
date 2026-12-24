import { describe, expect, it } from 'vitest'

import { readFormatRules } from '@/lib/trade-intel/leagueFormatRules'
import {
  CROWN_BONUS,
  CROWN_PENALTY_PLAYERS,
  crownConcentrationNote,
  crownRisk,
  crownValue,
  dethroneNote,
  kingOfTheHillFormatNote,
} from '@/lib/trade-intel/kingOfTheHill'
import { KOTH_DEFAULT_RULES } from '@/lib/king-of-the-hill/rules'
import { kingOfTheHillModel } from '@/lib/trade-value/formats/kingOfTheHill'

/**
 * Week 1's top scorer takes the crown and scores the league's bonus every week they hold it (+10 unless
 * the commissioner changed it). A dethroned King forfeits that week's top scorers to waivers (3 unless the
 * commissioner changed it, never two at one position), and that week's top scorer takes the crown.
 *
 * 🛑 2026-12-23: THE CROWN RUNS THROUGH THE PLAYOFFS NOW, and the +10 / 3 are league settings. These notes
 * used to state "+10", "3" and "it stops at the playoffs" as fixed facts, whatever the league had chosen.
 */

describe('crownValue: expected, not maximum', () => {
  it('⚠ quoting the ceiling would overstate the crown fourfold in mid-season', () => {
    /*
     * Holding to the playoffs is the maximum and almost nobody does. You keep it
     * until you lose, so the honest figure is the bonus times the weeks you
     * expect to survive — the same geometric result as a single-elimination
     * bracket.
     */
    const v = crownValue({ currentWeek: 6, playoffStartWeek: 15 })!
    expect(v.weeksRemaining).toBe(9)
    expect(v.maxPoints).toBe(90)
    expect(v.expectedPoints).toBeLessThan(25)
    expect(v.basis).toContain('You will lose')
  })

  it('never expects more than about twice the weekly bonus at even odds', () => {
    for (const wk of [1, 4, 8, 12]) {
      const v = crownValue({ currentWeek: wk, playoffStartWeek: 15 })!
      expect(v.expectedPoints).toBeLessThanOrEqual(CROWN_BONUS * 2)
    }
  })

  it('respects a stronger hold rate when one is supplied', () => {
    const even = crownValue({ currentWeek: 6, playoffStartWeek: 15 })!
    const strong = crownValue({ currentWeek: 6, playoffStartWeek: 15, holdRate: 0.8 })!
    expect(strong.expectedPoints).toBeGreaterThan(even.expectedPoints)
  })

  it('withholds once the regular season is over: this prices the regular-season run', () => {
    expect(crownValue({ currentWeek: 15, playoffStartWeek: 15 })).toBeNull()
    expect(crownValue({ currentWeek: 6, playoffStartWeek: null })).toBeNull()
  })
})

describe('crownRisk: the biggest single-week loss in any format here', () => {
  it('prices the three players the penalty takes', () => {
    const r = crownRisk({ rosterValues: [9000, 8000, 7000, 6000, 1000] })!
    expect(r.exposedValue).toBe(24000)
  })

  it('⚠ says the rule is that WEEK’S scorers, not your three best', () => {
    /*
     * The two come apart exactly when a manager most wants to know. Lose in a
     * week your studs busted and you shed bench pieces; lose in a week
     * everything fired and you shed your roster. A big week that still ends in a
     * loss is the worst possible outcome and nobody plans for it.
     */
    const r = crownRisk({ rosterValues: [9000, 8000, 7000] })!
    expect(r.basis).toContain("that WEEK'S top scorers, one per position")
    expect(r.basis).toContain('worst possible outcome')
  })

  it('says the league bids for them, not that they are simply gone', () => {
    expect(crownRisk({ rosterValues: [5000, 4000, 3000] })!.basis).toContain('bid against the whole league')
  })

  it('skips unpriced players rather than counting them as zero', () => {
    const r = crownRisk({ rosterValues: [9000, null, 8000, null, 7000] })!
    expect(r.exposedValue).toBe(24000)
  })

  it('withholds when nothing is priced', () => {
    expect(crownRisk({ rosterValues: [null, null] })).toBeNull()
  })
})

describe('dethroneNote: the crown is only half the prize', () => {
  it('⚠ tells challengers to HOLD FAAB for the week the King looks beatable', () => {
    /*
     * Dethroning dumps three of his players onto waivers for everyone to bid on.
     * The best players of the season hit the wire in bursts, and only when
     * somebody topples him.
     */
    const n = dethroneNote({ viewerIsKing: false, kingName: 'Ridgeback FC' })
    expect(n).toContain('hold FAAB')
    expect(n).toContain('in bursts')
  })

  it('tells the King to trade for consistency while he holds it', () => {
    expect(dethroneNote({ viewerIsKing: true })).toContain('consistency over upside')
  })
})

describe('⚠ concentration runs OPPOSITE to Pirate here', () => {
  it('the King should spread value, because the penalty takes exactly three', () => {
    /*
     * This repo now contains both rules and applying the wrong one is worse than
     * applying neither: Pirate's protection cap rewards stacking value into
     * three men, and this format's penalty takes exactly three.
     */
    const n = crownConcentrationNote({ viewerIsKing: true })!
    expect(n).toContain('Spread value')
    expect(n).toContain('reverse of a Pirate league')
  })

  it('says nothing to a manager who is not the King', () => {
    expect(crownConcentrationNote({ viewerIsKing: false })).toBeNull()
  })

  it('uses the rule’s own numbers', () => {
    expect(CROWN_BONUS).toBe(10)
    expect(CROWN_PENALTY_PLAYERS).toBe(3)
  })
})

describe('⚠ the alias problem: four formats were pricing as something else', () => {
  it('KOTH normalises to "redraft" upstream and would lose everything', () => {
    /*
     * normalizeConcept.ts maps king_of_the_hill -> redraft and keeps the
     * original only as an alias tag. A reader trusting leagueType alone sees a
     * plain redraft league and silently drops the crown, the penalty and the
     * waiver shock.
     */
    expect(readFormatRules({ leagueType: 'redraft' }).concept).toBe('redraft')
    expect(
      readFormatRules({ leagueType: 'redraft', aliasTags: ['king_of_the_hill'] }).concept,
    ).toBe('king_of_the_hill')
  })

  it('the alias wins over the base format, because it is the more specific claim', () => {
    const r = readFormatRules({ leagueType: 'dynasty', aliasTags: ['pirate_vampire'] })
    expect(r.concept).toBe('pirate')
  })

  it('royal and idp still resolve to their base formats, which is correct', () => {
    // These two genuinely ARE their base format for valuation purposes — royal
    // is a dynasty shell and idp is a redraft scoring variant.
    expect(readFormatRules({ leagueType: 'dynasty', aliasTags: ['royal'] }).concept).toBe('dynasty')
    expect(readFormatRules({ leagueType: 'redraft', aliasTags: ['idp'] }).concept).toBe('redraft')
  })

  it('falls back to leagueType when no alias is present', () => {
    expect(readFormatRules({ leagueType: 'guillotine', aliasTags: [] }).concept).toBe('guillotine')
  })

  it('the KOTH note names the penalty, and no longer says the format stops at the playoffs', () => {
    const r = readFormatRules({ leagueType: 'redraft', aliasTags: ['king_of_the_hill'] })
    const note = r.notes.join(' ')
    expect(note).toContain('forfeits')
    expect(note).toContain("top 3 scorers, one per position,")
    expect(note).toContain('+10 a week')
    expect(note).not.toContain('stops at the playoffs')
    expect(note).toContain('In the playoffs the bonus still counts and a dethroned King keeps their players.')
  })
})

/*
 * The league's own rules, not the defaults. A league on +15 with one player lost was told "+10" and "3".
 */
describe('🛑 trade notes quote the league’s own King of the Hill rules', () => {
  const settings = (edits: Record<string, unknown>, base: 'redraft' | 'keeper' = 'redraft') => ({
    conceptSetup: { kingOfTheHill: { ...KOTH_DEFAULT_RULES, baseFormat: base } },
    conceptRules: { concept: base, aliasTags: ['king_of_the_hill'], extensions: { kingOfTheHill: edits } },
  })
  const note = (edits: Record<string, unknown>, base: 'redraft' | 'keeper' = 'redraft') =>
    readFormatRules({ leagueType: base, leagueVariant: 'king_of_the_hill', settings: settings(edits, base) })

  it('a commissioner’s bonus, drop count and crown rule are what the note says', () => {
    const text = note({ crownBonus: 15, dropCount: 1, crownMode: 'top_score' }).notes.join(' ')
    expect(text).toContain('+15 a week')
    expect(text).toContain('is outscored by any team')
    expect(text).toContain("that week's top scorer to waivers")
    expect(text).not.toContain('+10')
    expect(text).not.toContain('top 3')
  })

  it('no bonus and no drops are said plainly', () => {
    const text = note({ crownBonus: 0, dropCount: 0 }).notes.join(' ')
    expect(text).toContain('the King scores no bonus')
    expect(text).toContain('gives up the crown and keeps their players')
    expect(text).not.toContain('In the playoffs')
  })

  it('the playoff switches are read too', () => {
    const text = note({ playoffDrops: true, playoffBonus: false }).notes.join(' ')
    expect(text).toContain('In the playoffs the bonus stops and a dethroned King still loses players.')
  })

  it('a Keeper base is said out loud and leaves future picks unknown instead of "none"', () => {
    const keeper = note({}, 'keeper')
    expect(keeper.concept).toBe('king_of_the_hill')
    expect(keeper.futurePicksTradeable).toBeNull()
    expect(keeper.notes.join(' ')).toContain('This is a Keeper league underneath')
    const redraft = note({})
    expect(redraft.futurePicksTradeable).toBe(false)
    expect(redraft.notes.join(' ')).not.toContain('Keeper league underneath')
  })

  it('the crown’s value uses the league’s bonus, and is nothing when there is none', () => {
    expect(crownValue({ currentWeek: 6, playoffStartWeek: 15, bonus: 15 })!.maxPoints).toBe(135)
    expect(crownValue({ currentWeek: 6, playoffStartWeek: 15, bonus: 15 })!.basis).toContain('+15 a week')
    expect(crownValue({ currentWeek: 6, playoffStartWeek: 15, bonus: 0 })).toBeNull()
    expect(crownValue({ currentWeek: 6, playoffStartWeek: 15 })!.basis).toContain('keeps counting in the playoffs')
    expect(crownValue({ currentWeek: 6, playoffStartWeek: 15, bonusInPlayoffs: false })!.basis).toContain('stops when the playoffs start')
  })

  it('the risk and the challenger’s note use the league’s drop count', () => {
    expect(crownRisk({ rosterValues: [9000, 8000, 7000], penaltyPlayers: 1 })!.exposedValue).toBe(9000)
    expect(crownRisk({ rosterValues: [9000, 8000, 7000], penaltyPlayers: 2 })!.exposedValue).toBe(17000)
    expect(crownRisk({ rosterValues: [9000, 8000, 7000], penaltyPlayers: 0 })).toBeNull()
    expect(dethroneNote({ viewerIsKing: false, bonus: 15, penaltyPlayers: 1 })).toContain('the crown and the +15')
    expect(dethroneNote({ viewerIsKing: false, bonus: 15, penaltyPlayers: 1 })).toContain('puts 1 player of theirs on waivers')
    expect(dethroneNote({ viewerIsKing: false, penaltyPlayers: 0 })).toContain('nothing lands on waivers')
    expect(dethroneNote({ viewerIsKing: true, penaltyPlayers: 0 })).toContain('the crown is the only thing at stake')
    expect(crownConcentrationNote({ viewerIsKing: true, penaltyPlayers: 0 })).toBeNull()
  })

  it('the note builder’s defaults are the league defaults', () => {
    expect(kingOfTheHillFormatNote({})).toBe(kingOfTheHillFormatNote({
      bonus: KOTH_DEFAULT_RULES.crownBonus, penaltyPlayers: KOTH_DEFAULT_RULES.dropCount, crownMode: KOTH_DEFAULT_RULES.crownMode,
      playoffDrops: KOTH_DEFAULT_RULES.playoffDrops, playoffBonus: KOTH_DEFAULT_RULES.playoffBonus, keeperBase: false,
    }))
  })
})

describe('the trade-value model does not guess who holds the crown', () => {
  const shape = { deadlineWeek: 11 } as never

  it('🛑 told nothing about the crown, it says nothing (it used to tell every roster, the King’s included, "you do not hold it")', () => {
    expect(kingOfTheHillModel.adjust({ base: 5000, position: 'WR', shape } as never)).toBeNull()
    expect(kingOfTheHillModel.adjust({ base: 5000, position: 'WR', shape, teamState: {} } as never)).toBeNull()
  })

  it('told the roster is not the King, it says so without a fixed player count', () => {
    const fit = kingOfTheHillModel.adjust({ base: 5000, position: 'WR', shape, teamState: { viewerIsKing: false } } as never)!
    expect(fit.multiplier).toBe(1)
    expect(fit.reasonCode).toBe('kingOfTheHill.notKing')
    expect(fit.reason).not.toMatch(/three/)
  })

  it('the playoffs close no trades: the crown runs through them, and only the league’s deadline closes the market', () => {
    expect(kingOfTheHillModel.canTrade!({ base: 5000, position: 'WR', shape, currentWeek: 15, teamState: { playoffStartWeek: 15 } } as never).ok).toBe(false)
    expect(kingOfTheHillModel.canTrade!({ base: 5000, position: 'WR', shape: { deadlineWeek: null } as never, currentWeek: 15, teamState: { playoffStartWeek: 15 } } as never).ok).toBe(true)
    expect(kingOfTheHillModel.canTrade!({ base: 5000, position: 'WR', shape, currentWeek: 9, teamState: { playoffStartWeek: 15 } } as never).ok).toBe(true)
  })
})
