import { describe, expect, it } from 'vitest'
import { isNoChargeChimmyIntent } from '@/lib/ai/chimmyIntentRouter'
import {
  buildChimmyShorthandPrompt,
  CHIMMY_SPORTS_SHORTHAND,
  interpretChimmyShorthand,
  renderChimmyShorthandDefinition,
} from '@/lib/chimmy/sportsShorthand'

const catalog = Object.entries(CHIMMY_SPORTS_SHORTHAND).flatMap(([sport, terms]) =>
  Object.entries(terms).map(([term, full]) => ({ sport, term, full })),
)

describe('Chimmy sports shorthand', () => {
  it('covers exactly 100 unique terms across the seven fantasy sports', () => {
    expect(Object.keys(CHIMMY_SPORTS_SHORTHAND)).toHaveLength(7)
    expect(new Set(catalog.map(({ term }) => term)).size).toBe(100)
  })

  it.each(catalog)('recognizes $term in $sport', ({ sport, term, full }) => {
    const question = `What does ${term} mean in ${sport}?`
    const result = interpretChimmyShorthand(question)
    expect(result.definition).toMatchObject({ abbreviation: term, meanings: [{ sport, full }] })
    expect(renderChimmyShorthandDefinition(result.definition!)).toContain(full)
    expect(isNoChargeChimmyIntent(question)).toBe(true)
  })

  it('uses distinct shorthand to infer the sport even from another selected league', () => {
    const result = interpretChimmyShorthand("What's Ohtani's wRC+ and OPS?", 'NFL')
    expect(result.inferredSport).toBe('MLB')
    expect(result.matches.map(m => m.abbreviation)).toEqual(['wRC+', 'OPS'])
    expect(buildChimmyShorthandPrompt(result.matches)).toContain('MLB: weighted runs created plus')
  })

  it('leaves shared stats ambiguous unless a question or league resolves them', () => {
    const global = interpretChimmyShorthand('What does PPG mean?')
    expect(global.inferredSport).toBeUndefined()
    expect(renderChimmyShorthandDefinition(global.definition!)).toMatch(/Which sport.*power-play goals/s)
    const hockey = interpretChimmyShorthand('What does PPG mean?', 'NHL')
    expect(hockey.definition?.meanings).toEqual([{ sport: 'NHL', full: 'power-play goals' }])
    const soccer = interpretChimmyShorthand('What does PK mean in soccer?', 'NHL')
    expect(soccer.definition?.meanings).toEqual([{ sport: 'SOCCER', full: 'penalty kick' }])
    expect(interpretChimmyShorthand('NBA Q1 score').matches[0]?.meanings[0]?.full).toBe('first quarter')
  })

  it('recognizes punctuation and established aliases without changing the original question', () => {
    const question = 'M.N.F., D/ST, half-PPR, and K/9?'
    const matches = interpretChimmyShorthand(question).matches.map(m => m.abbreviation)
    expect(matches).toEqual(['MNF', 'DST', 'HPPR', 'K/9'])
    expect(interpretChimmyShorthand(question).inferredSport).toBeUndefined()
  })

  it('recognizes a Spanish definition question and does not charge for it', () => {
    const question = '¿Qué significa xG en fútbol?'
    const shorthand = interpretChimmyShorthand(question)
    expect(renderChimmyShorthandDefinition(shorthand.definition!, 'es')).toContain('xG significa **expected goals**')
    expect(isNoChargeChimmyIntent(question)).toBe(true)
  })

  it('does not activate on ordinary words or charge a glossary lookup as advice', () => {
    expect(interpretChimmyShorthand('so far the net is doing fine in this era', 'NHL').matches).toEqual([])
    expect(interpretChimmyShorthand('Can you email HR about our benefits?', 'NFL').matches).toEqual([])
    expect(interpretChimmyShorthand('My climbing partner needs a VAR variable', 'NFL').matches).toEqual([])
    expect(isNoChargeChimmyIntent('Should I trade for more PPR production?')).toBe(false)
  })
})
