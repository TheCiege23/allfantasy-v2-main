/**
 * @vitest-environment jsdom
 *
 * The Chop page's fixed labels in Spanish (lib/guillotine/guillySpanish.ts). The audit found almost none of the
 * Guilly screens translated; a label with no Spanish yet must still show, in English, never as a blank or a key.
 */
import { describe, expect, it } from 'vitest'
import { GUILLY_ES, guillyText } from '@/lib/guillotine/guillySpanish'

describe('guillyText', () => {
  it('gives the Spanish to a Spanish reader', () => {
    expect(guillyText('es', 'Chop line')).toBe('Línea de corte')
    expect(guillyText('es', 'Who is getting chopped')).toBe('Quién será eliminado')
  })

  it('[control] gives the English to everyone else, untouched', () => {
    expect(guillyText('en', 'Chop line')).toBe('Chop line')
    expect(guillyText(null, 'Chop line')).toBe('Chop line')
  })

  it('a label with no Spanish yet shows in English, never blank', () => {
    expect(guillyText('es', 'Some label nobody translated')).toBe('Some label nobody translated')
  })

  it('no entry is empty, and none says "AI" or "playoffs"', () => {
    for (const [en, es] of Object.entries(GUILLY_ES)) {
      expect(es.trim().length, en).toBeGreaterThan(0)
      expect(es, en).not.toMatch(/\bIA\b|\bAI\b|playoff/i)
    }
  })
})
