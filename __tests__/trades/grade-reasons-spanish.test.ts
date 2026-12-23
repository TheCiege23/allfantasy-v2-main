/**
 * A grade explains itself in one paragraph of facts. Every sentence step 3 of the trade engine audit added has a Spanish
 * form, built here by the same code that writes it, so a reworded reason fails instead of quietly showing in English.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { tradeVisualCopy } from '@/lib/core-app/tradeVisualCopy'
import { eliteProspectNote } from '@/lib/decision-os/trade/leagueAssetRules'
import { keeperCostsNote, keeperGapNote } from '@/lib/decision-os/trade/keeperDeal'
import { contractFact, NO_SALARIES_NOTE } from '@/lib/decision-os/trade/leagueCosts'
import { leagueFaabNote, waiverWire } from '@/lib/trade-value/faabValue'

const es = (text: string) => tradeVisualCopy(text, 'es')
const english = /\b(the|this|league|player|worth|not|weeks|priced|counts)\b/i

describe('grade reasons in Spanish', () => {
  const state = { balances: [100, 40], weeksLeft: 3, seasonWeeks: 14 }
  it.each([
    keeperGapNote({ mode: 'no_difference', missing: ['Ana Uno'] }),
    keeperGapNote({ mode: 'not_counted', missing: ['Ana Uno', 'Beto Dos', 'Caro Tres'] }),
    NO_SALARIES_NOTE,
    eliteProspectNote(['Ana Uno']),
    eliteProspectNote(['Ana Uno', 'Beto Dos']),
    leagueFaabNote(state),
    leagueFaabNote({ ...state, balances: [], wire: waiverWire(600, 'NFL', true) }),
    leagueFaabNote({ ...state, wire: waiverWire(160, 'NFL') }),
    leagueFaabNote({ ...state, weeksLeft: 0 }),
    'Each division uses its own scale. The grade counts both.',
    `Each contract is counted against this league’s going rate, over the years left on it. ${contractFact('Ana Uno Jr.', { salary: 45, yearSigned: 2026, yearsTotal: 2 }, 23.4)}`,
    contractFact('Ana Uno', { salary: 4, yearSigned: 2026, yearsTotal: 1 }, 0.2),
    keeperCostsNote([{ name: 'Ana Uno Jr.', cost: 'round 9' }, { name: 'Beto Dos', cost: '$25' }, { name: 'Caro Tres', cost: 'free' }, { name: 'Dani Cuatro', cost: 'can’t be kept' }]),
  ])('%s', (text) => {
    expect(text.trim()).not.toBe('')
    expect(es(text)).not.toBe(text)
    expect(es(text)).not.toMatch(english)
  })
  it('keeps the numbers and names, and leaves a sentence it does not know as written', () => {
    expect(es(leagueFaabNote({ ...state, wire: waiverWire(400, 'NFL', true) }))).toMatch(/3 de 14 semanas.*400 jugadores.*25% menos/)
    expect(es(`Something nobody translated. ${NO_SALARIES_NOTE}`)).toMatch(/^Something nobody translated\. Los salarios/)
    expect(es(keeperCostsNote([{ name: 'Ana Uno', cost: 'round 9' }, { name: 'Beto Dos', cost: '$25' }]).trim())).toBe('Costo de conservar: Ana Uno, ronda 9; Beto Dos, $25.')
    // The paragraph as the screen gets it: the chart, then each reason. "round 9" must not swallow the sentences around it.
    expect(es(`Redraft · 1QB · 12 teams · PPR. ${leagueFaabNote(state)}${keeperCostsNote([{ name: 'Ana Uno', cost: 'round 9' }])} ${NO_SALARIES_NOTE}`))
      .toMatch(/12 equipos · PPR\. El FAAB vale .* Costo de conservar: Ana Uno, ronda 9\. Los salarios/)
    expect(es('Marvin Harrison Jr. Trade')).toBe('Marvin Harrison Jr. Trade')
    expect(tradeVisualCopy(NO_SALARIES_NOTE, 'en')).toBe(NO_SALARIES_NOTE)
  })
})
