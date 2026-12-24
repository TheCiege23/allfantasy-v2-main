/**
 * One limit on a FAAB budget, $1,000,000, everywhere one is saved (owner, 2026-12-24).
 *
 * There were seven: a list that stopped at $1,000, tabs that took 10,000, a tournament stage 1,000, Survivor Guilly
 * 100,000, and a League Settings save that checked nothing. Each rule below is asked for exactly the limit (taken)
 * and one dollar more (refused), so a screen can never offer a budget another part of the app turns away.
 */
import { describe, expect, it } from 'vitest'
import { MAX_FAAB_BUDGET, faabBudgetRefusal, formatFaab, readFaabBudget } from '@/lib/waiver-wire/faabBudgetLimit'
import { waiverSettingsRequestSchema } from '@/lib/waiver-wire/settings-request'
import { defaultWaiverExtras, waiverExtrasSchema } from '@/lib/waivers/waiverExtras'
import { MAX_FAAB_AMOUNT } from '@/lib/guillotine/chopSchedule'
import { buildSGSchedule, defaultSGConfig } from '@/lib/survivor-guillotine/config'
import { AMENDABLE } from '@/lib/constitution/constitutionBuilder'
import { SETTINGS_CATALOG } from '@/lib/chimmy/actions/settingsCatalog'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'

describe('reading what was typed', () => {
  it.each([
    ['0', 0], ['250', 250], ['1000000', 1_000_000], ['1,000,000', 1_000_000], ['$1,000,000', 1_000_000], ['$ 500', 500],
    ['1.000.000', 1_000_000], ['1 000 000', 1_000_000], ['1\u00a0000', 1_000], [' 75 ', 75], [1_000_000, 1_000_000], [0, 0],
  ])('%j is a budget', (raw, value) => {
    expect(readFaabBudget(raw)).toEqual({ ok: true, value })
  })

  it.each([
    ['', 'empty'], ['   ', 'empty'], ['$', 'empty'], [null, 'empty'], [undefined, 'empty'],
    ['1.5', 'not_whole'], ['1e6', 'not_whole'], ['1,00', 'not_whole'], ['ten', 'not_whole'], ['1,000.50', 'not_whole'], ['1,000.000', 'not_whole'],
    [99.5, 'not_whole'], [Number.NaN, 'not_whole'], [Infinity, 'not_whole'], [true, 'not_whole'], [[500], 'not_whole'],
    ['-5', 'too_low'], [-1, 'too_low'], ['1000001', 'too_high'], ['1,000,001', 'too_high'], ['99999999999999999999', 'too_high'],
  ])('%j is refused, never guessed at (%s)', (raw, problem) => {
    expect(readFaabBudget(raw)).toEqual({ ok: false, problem })
  })

  it('takes a minimum, and prints with commas', () => {
    expect(readFaabBudget('0', 1)).toEqual({ ok: false, problem: 'too_low' })
    expect(formatFaab(1_000_000)).toBe('$1,000,000')
    expect(formatFaab(0)).toBe('$0')
    expect(faabBudgetRefusal()).toBe('The FAAB budget must be a whole number from $0 to $1,000,000.')
  })
})

describe('every place a budget is saved has the same limit', () => {
  const settings = (faabBudget: number) => waiverSettingsRequestSchema.safeParse({ waiverType: 'faab', faabBudget }).success
  const extras = (amount: number) => waiverExtrasSchema.safeParse({ ...defaultWaiverExtras(), faabRefills: [{ week: 9, amount }] }).success
  const survivorGuilly = (faabBudget: number) => !buildSGSchedule({ ...defaultSGConfig('NFL'), faabBudget }).errors.some((e) => /FAAB budget/.test(e))
  const chimmy = (raw: number) => SETTINGS_CATALOG.waiverBudget.parse(raw, { teamCount: 12 }).ok
  const create = (concept: string) => (faabBudget: number) => validateCreatePayload({
    concept, sport: 'NBA', scoringPreset: 'nba_points', teamCount: 10, draftType: 'snake', leagueName: 'Rich league', conceptSetup: { faabBudget },
  }).ok

  it.each([
    ['the waiver settings save', settings],
    ['an AF Commissioner FAAB refill', extras],
    ['Survivor Guilly rules', survivorGuilly],
    ['asking Chimmy', chimmy],
    ['creating a Redraft league', create('redraft')],
    ['creating a Dynasty league', create('dynasty')],
    ['creating a Guilly league', create('guillotine')],
  ])('%s', (_name, takes) => {
    expect(takes(MAX_FAAB_BUDGET)).toBe(true)
    expect(takes(MAX_FAAB_BUDGET + 1)).toBe(false)
  })

  it('a league vote and the FAAB reset after a chop', () => {
    expect(AMENDABLE.waiverBudget).toMatchObject({ min: 0, max: MAX_FAAB_BUDGET })
    expect(MAX_FAAB_AMOUNT).toBe(MAX_FAAB_BUDGET)
  })
})
