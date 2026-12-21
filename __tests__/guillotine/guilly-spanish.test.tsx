/**
 * @vitest-environment jsdom
 *
 * The Chop page's fixed labels in Spanish (lib/guillotine/guillySpanish.ts). The audit found almost none of the
 * Guilly screens translated; a label with no Spanish yet must still show, in English, never as a blank or a key.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { GUILLY_ES, guillySentenceEs, guillyText } from '@/lib/guillotine/guillySpanish'
import { GUILLY_RULES_ES } from '@/lib/guillotine/guillyRulesSpanish'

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
      expect(es, en).not.toMatch(/\bIA\b|\bAI\b|playoff|waiver/i)
    }
  })
})

describe('sentences with names and numbers', () => {
  const es = (english: string) => guillyText('es', english)

  it('the headline in every state', () => {
    expect(es('Safe by 12.4')).toBe('A salvo por 12.4')
    expect(es('Only 3.1 above the chop line')).toBe('Solo 3.1 sobre la línea de corte')
    expect(es('8.0 pts from safety')).toBe('A 8.0 pts de salvarte')
    expect(es('You were chopped in week 6')).toBe('Te eliminaron en la semana 6')
    expect(es('You survived by 2.2')).toBe('Sobreviviste por 2.2')
    expect(es('Chops start in week 3')).toBe('Las eliminaciones empiezan en la semana 3')
    expect(es('Ana and Luis were chopped')).toBe('Ana y Luis quedaron eliminados')
    expect(es('Team Rocket was chopped')).toBe('Team Rocket quedó eliminado')
  })

  it('a detail line made of several sentences is translated whole, names kept', () => {
    expect(es('Pass Dr. J (101.5) to get above the chop line. You have 3 players left to play; Dr. J has 1.'))
      .toBe('Supera a Dr. J (101.5) para quedar sobre la línea de corte. Te quedan 3 jugadores por jugar; Dr. J tiene 1.')
    expect(es('5 teams are below you. Chop line: 88.0.')).toBe('Hay 5 equipos debajo de ti. Línea de corte: 88.0.')
    expect(es('1 team is below you. Chop line: 88.0.')).toBe('Hay 1 equipo debajo de ti. Línea de corte: 88.0.')
    expect(es('No scores yet. The lowest score gets chopped when week 4 ends, so every point counts. You are projected 7th of 12.'))
      .toBe('Aún no hay puntuaciones. La puntuación más baja queda eliminada cuando termine la semana 4, así que cada punto cuenta. Se proyecta que termines 7.º de 12.')
    expect(es('Week 4, final. Chop line: 80.0. Ana was chopped.')).toBe('Semana 4, final. Línea de corte: 80.0. Ana quedó eliminado.')
    expect(es('Week 4. 2 teams get chopped this week.')).toBe('Semana 4. 2 equipos quedan eliminados esta semana.')
  })

  it('the phrases the Chop page builds', () => {
    expect(es('3 to play')).toBe('3 por jugar')
    expect(es('proj 98.2')).toBe('proy. 98.2')
    expect(es('+5.3 over the line')).toBe('+5.3 sobre la línea')
    expect(es('from your 1 player left to clear the line.')).toBe('de tu jugador restante para pasar la línea.')
    expect(es('has 2 more games left than you')).toBe('tiene 2 partidos más por jugar que tú')
    expect(es('Wk 3')).toBe('Sem 3')
  })

  it('[control] a sentence no rule knows is left exactly as it was', () => {
    expect(guillySentenceEs('Totally new sentence 12.')).toBe('Totally new sentence 12.')
    expect(guillyText('en', 'Safe by 12.4')).toBe('Safe by 12.4')
  })
})

describe('the rules page dictionary', () => {
  const page = readFileSync('components/league-settings/home/GuillotineRulesPage.tsx', 'utf8')

  it('every English key is still on the page, so a reworded label cannot silently lose its Spanish', () => {
    const gone = Object.keys(GUILLY_RULES_ES).filter((en) => !page.includes(en))
    expect(gone).toEqual([])
  })

  it('no entry is empty, and none says "AI" or "playoffs"', () => {
    for (const [en, es] of Object.entries(GUILLY_RULES_ES)) {
      expect(es.trim().length, en).toBeGreaterThan(0)
      expect(es, en).not.toMatch(/\bIA\b|\bAI\b|playoff|waiver/i)
    }
  })

  it('a rules label reaches a Spanish reader through the same guillyText', () => {
    expect(guillyText('es', 'First chop week')).toBe('Primera semana de eliminación')
  })
})
