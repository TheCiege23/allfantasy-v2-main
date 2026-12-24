/**
 * Three Pirate rules are part of the AF Commissioner plan: a season cap on steals, a wait before stealing from the
 * same team again, and locks that follow the standings. The plan is checked when the commissioner saves the rules.
 * League creation is meant to start every one of them off.
 *
 * It cleaned one stored copy of the request and left another: the preset engine copies the create request's
 * `conceptSetup` into `settings.conceptRules.extensions`, unchecked, and `readPirateRules` reads that copy last.
 * So a hand-made create request switched the paid rules on for a league with no plan.
 */
import { describe, expect, it } from 'vitest'
import { newPirateLeagueRuleSettings, readPirateRules } from '@/lib/pirate/rules'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'

const PAID = { maxStealsPerSeason: 4, stealCooldownWeeks: 2, standingsLocks: true }
const ALL_OFF = { maxStealsPerSeason: 0, stealCooldownWeeks: 0, standingsLocks: false }

/** What creation stores for a Pirate League, built the way the creation transaction builds it. */
function storedSettingsFor(sport: string, pirate: Record<string, unknown>) {
  const conceptSetup = { pirate }
  const engine = runPresetEngine({
    concept: 'pirate', sport, draftType: 'snake', scoringPreset: 'default', teamCount: 12, commissionerId: 'u1', conceptSetup,
  } as never)
  const baseFormat = typeof pirate.baseFormat === 'string' ? pirate.baseFormat : 'redraft'
  const settings = { ...engine.settingsSnapshot, ...newPirateLeagueRuleSettings({ conceptSetup, conceptRules: engine.settingsSnapshot.conceptRules, baseFormat }) }
  return { engine, settings: settings as Record<string, unknown> }
}

describe('a create request cannot switch on the AF Commissioner Pirate rules', () => {
  it('[control] the preset engine does carry the request, unchecked, into the second copy', () => {
    const { engine } = storedSettingsFor('NFL', { protectionLimit: 3, ...PAID })
    const extensions = (engine.settingsSnapshot.conceptRules as { extensions: { pirate: Record<string, unknown> } }).extensions
    expect(extensions.pirate).toMatchObject(PAID)
    // And that copy is the one the rules reader believes: this is the league a hand-made request used to get.
    expect(readPirateRules({
      conceptSetup: { pirate: { protectionLimit: 3, ...ALL_OFF } },
      conceptRules: engine.settingsSnapshot.conceptRules,
    })).toMatchObject(PAID)
  })

  it.each(['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'])('🛑 %s: a new league reads all three as off, whatever the request asked for', (sport) => {
    const { settings } = storedSettingsFor(sport, { protectionLimit: 4, ...PAID })
    expect(readPirateRules(settings)).toMatchObject({ ...ALL_OFF, protectionLimit: 4 })
  })

  it.each(['redraft', 'keeper', 'best_ball'])('Pirate %s: the same', (baseFormat) => {
    const { settings } = storedSettingsFor('NFL', { baseFormat, protectionLimit: 2, ...PAID })
    expect(readPirateRules(settings)).toMatchObject(ALL_OFF)
    expect((settings.conceptSetup as { pirate: { baseFormat: string } }).pirate.baseFormat).toBe(baseFormat)
  })

  it('both stored copies hold the same checked rules, so neither can disagree with the other', () => {
    const { settings } = storedSettingsFor('NFL', { protectionLimit: 5, weeklyCommissionerSummary: true, ...PAID })
    const setup = (settings.conceptSetup as { pirate: Record<string, unknown> }).pirate
    const rules = (settings.conceptRules as { extensions: { pirate: Record<string, unknown> } }).extensions.pirate
    expect(rules).toEqual(setup)
    expect(setup).toMatchObject({ ...ALL_OFF, weeklyCommissionerSummary: false, protectionLimit: 5 })
    expect(readPirateRules(settings).weeklyCommissionerSummary).toBe(false)
  })

  it('the free choices a commissioner makes at creation are kept', () => {
    const { settings } = storedSettingsFor('NHL', {
      protectionLimit: 5, claimHours: 12, selectionHours: 48, playoffClaims: true, tradePolicy: 'open', stolenPlayersCanBeKept: false,
    })
    expect(readPirateRules(settings)).toMatchObject({
      protectionLimit: 5, claimHours: 12, selectionHours: 48, playoffClaims: true, tradePolicy: 'open', stolenPlayersCanBeKept: false,
      // The two defaults every new Pirate League starts with.
      keepLastWeekLocks: true, autoReverseCorrections: true,
    })
  })

  it('a request with no Pirate choices gets the defaults, steals ending with the regular season', () => {
    const { settings } = storedSettingsFor('NBA', {})
    expect(readPirateRules(settings)).toMatchObject({ ...ALL_OFF, protectionLimit: 3, claimHours: 24, selectionHours: 24, playoffClaims: false })
  })

  it('everything else the preset engine stored beside the Pirate rules is kept', () => {
    const { engine, settings } = storedSettingsFor('NFL', { protectionLimit: 3 })
    const before = engine.settingsSnapshot.conceptRules as Record<string, unknown>
    const after = settings.conceptRules as Record<string, unknown>
    expect(after.concept).toBe(before.concept)
    expect(after.aliasTags).toEqual(before.aliasTags)
    expect(after.formatModifiers).toEqual(before.formatModifiers)
  })
})
