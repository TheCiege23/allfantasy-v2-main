/**
 * @vitest-environment jsdom
 *
 * The Chop page's fixed labels in Spanish (lib/guillotine/guillySpanish.ts). The audit found almost none of the
 * Guilly screens translated; a label with no Spanish yet must still show, in English, never as a blank or a key.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { GUILLY_ES, guillySentenceEs, guillyText } from '@/lib/guillotine/guillySpanish'
import { GUILLY_RULES_ES, GUILLY_RULES_OPTIONS_ES } from '@/lib/guillotine/guillyRulesSpanish'
import { GUILLY_WARROOM_ES, guillyWarRoomEs } from '@/lib/guillotine/guillyWarRoomSpanish'
import { DEFAULT_CHOP_AUCTION, describeChopAuction } from '@/lib/guillotine/chopAuction'
import { guillotineBannerLine } from '@/lib/guillotine/guillotineAtmosphere'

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

describe('the rules page choices that come from other files', () => {
  const sources = ['rulesPresets', 'guillotineRules', 'faabOnChop', 'chopListOrder', 'rosterSchedule', 'chopPatterns']
    .map((f) => readFileSync(`lib/guillotine/${f}.ts`, 'utf8'))
    .join('\n')

  it('every English key is still in the file it came from', () => {
    const gone = Object.keys(GUILLY_RULES_OPTIONS_ES).filter((en) => en !== 'or' && !sources.includes(en))
    expect(gone).toEqual([])
  })

  it('no entry is empty, and none says "AI", "playoffs" or "waiver"', () => {
    for (const [en, es] of Object.entries(GUILLY_RULES_OPTIONS_ES)) {
      expect(es.trim().length, en).toBeGreaterThan(0)
      expect(es, en).not.toMatch(/\bIA\b|\bAI\b|playoff|waiver/i)
    }
  })

  it('choices and the lines built with a number', () => {
    const es = (english: string) => guillyText('es', english)
    expect(es('Lower score last week is chopped')).toBe('Cae quien puntuó menos la semana pasada')
    expect(es('Week 7')).toBe('Semana 7')
    expect(es('Week 4 of 11')).toBe('Semana 4 de 11')
    expect(es('Weeks 3–4 of 18')).toBe('Semanas 3–4 de 18')
    expect(es('From week 10')).toBe('Desde la semana 10')
    expect(es('1 team')).toBe('1 equipo')
    expect(es('3 teams')).toBe('3 equipos')
    expect(es('4 teams are left')).toBe('Quedan 4 equipos')
    expect(es('Teams chopped each period')).toBe('Equipos eliminados cada periodo')
    expect(es('50% of it leaves with the chopped team.')).toBe('El 50% se va con el equipo eliminado.')
    expect(es('The final 3 is decided in week 14.')).toBe('La final de 3 se decide en la semana 14.')
    expect(es('The chop runs by Tuesday 9:00 AM ET; waivers run Wednesday 3:00 AM ET.')).toBe('La eliminación corre a más tardar el martes 9:00 AM ET; los reclamos se procesan el miércoles 3:00 AM ET.')
    expect(es('Set lineup')).toBe('Poner alineación')
    expect(es('Waivers')).toBe('Agentes libres')
  })
})

describe('the War Room advice', () => {
  const engines = readdirSync('lib/guillotine-war-room').filter((f) => f.endsWith('.ts')).map((f) => readFileSync(`lib/guillotine-war-room/${f}`, 'utf8')).join('\n')
  const panel = readFileSync('app/league/[leagueId]/tabs/guillotine/GuillotineWarRoomPanel.tsx', 'utf8')
  // The trade grade line and the War Room grader's own reasons, shown inside the panel's trade analyzer.
  const gradeLine = readFileSync('app/league/[leagueId]/tabs/WarRoomTradeGradeLine.tsx', 'utf8')
  const grader = readFileSync('lib/decision-os/trade/warRoomTradeGrade.ts', 'utf8')
  // The engines write an apostrophe as \' inside a single-quoted string.
  const sources = `${engines}\n${panel}\n${gradeLine}\n${grader}`.replace(/\\'/g, "'")

  it('every fixed sentence is still written by an engine or the panel', () => {
    // Built by the panel from an engine value: `confidence ${level}`, `${urgency} urgency`, posture with its underscore spaced.
    const built = /^(confidence (none|low|high)|(low|medium|high) urgency|ceiling needed|Questionable|Doubtful|Out|Probable|Suspended)$/
    const gone = Object.keys(GUILLY_WARROOM_ES).filter((en) => !built.test(en) && !sources.includes(en))
    expect(gone).toEqual([])
  })

  it('no entry is empty, and none says "AI", "playoffs" or "waiver"', () => {
    for (const [en, es] of Object.entries(GUILLY_WARROOM_ES)) {
      expect(es.trim().length, en).toBeGreaterThan(0)
      expect(es, en).not.toMatch(/\bIA\b|\bAI\b|playoff|waiver/i)
    }
  })

  it('sentences built with a name, a position or a number', () => {
    const es = (s: string) => guillyText('es', s)
    expect(es('Consider adding Bijan Robinson (RB).')).toBe('Considera fichar a Bijan Robinson (RB).')
    expect(es('Address RB weakness')).toBe('Cubrir la debilidad en RB')
    expect(es('FAAB: aggressive')).toBe('FAAB: agresivo')
    expect(es('Max bid ~40 (35% of remaining).')).toBe('Oferta máxima ~40 (35% de lo que queda).')
    expect(es('Target WR/TE on waivers — no pool listed yet.')).toBe('Busca WR/TE en agentes libres: aún no hay jugadores liberados.')
    expect(es("Fills QB need (ADP 12.5) from an eliminated team's pool.")).toBe('Cubre tu necesidad en QB (ADP 12.5); viene de un equipo eliminado.')
    expect(es('Trading Josh Allen worsens an elimination-risk QB weakness.')).toBe('Intercambiar a Josh Allen agrava una debilidad en QB que te acerca a la eliminación.')
    expect(es('0 rostered TE for 1 starting slot(s) — a hole drags your weekly floor down.')).toBe('0 TE en plantilla para 1 puesto(s) titular(es): un hueco baja tu piso de cada semana.')
    expect(es('Chopped in week 3: there is no lineup to set and no bids to make.')).toBe('Eliminado en la semana 3: no hay alineación que poner ni ofertas que hacer.')
    expect(es('9 teams alive · 3 chopped')).toBe('9 equipos vivos · 3 eliminados')
    expect(es('Questionable')).toBe('Dudoso')
    expect(es('League grade: You B · Them C')).toBe('Nota de la liga: tú B · ellos C')
    expect(es('You get 4,875 for 4,210 in league value')).toBe('Recibes 4,875 por 4,210 en valor de liga')
    expect(es('Add something to both sides to grade this trade.')).toBe('Agrega algo a ambos lados para calificar este intercambio.')
    expect(es('1 team chopped each week · danger within 10 points of the chop line')).toBe('1 equipo eliminado cada semana · peligro a menos de 10 puntos de la línea de corte')
    expect(es('+12.4 points over the chop line')).toBe('+12.4 puntos sobre la línea de corte')
  })

  it('English is untouched, and so is a sentence nobody wrote a rule for', () => {
    expect(guillyText('en', 'Consider adding Bijan Robinson (RB).')).toBe('Consider adding Bijan Robinson (RB).')
    expect(guillyWarRoomEs('Something an engine does not say.')).toBeNull()
  })
})

describe('the rest of the rules page', () => {
  const es = (s: string) => guillyText('es', s)
  it('day names in the chop time', () => {
    expect(es('The chop runs by Wednesday 7:00 AM ET; waivers run Thursday 7:00 AM ET.')).toBe('La eliminación corre a más tardar el miércoles 7:00 AM ET; los reclamos se procesan el jueves 7:00 AM ET.')
  })
  it('the pattern preview', () => {
    expect(es('Weeks 1, 3 and 5: 2 teams chopped.')).toBe('Semanas 1, 3 y 5: 2 equipos eliminados.')
    expect(es('Week 4: no chop.')).toBe('Semana 4: sin eliminación.')
  })
  it('the chop-night auction, off and on', () => {
    expect(es(describeChopAuction({ ...DEFAULT_CHOP_AUCTION, enabled: false }))).toMatch(/^Desactivada\./)
    const on = es(describeChopAuction({ ...DEFAULT_CHOP_AUCTION, enabled: true }))
    expect(on).toMatch(/^Una subasta de FAAB en vivo/)
    expect(on).not.toMatch(/auction|chop|waiver/i)
  })
})

describe('the league header line and the chop time under the countdown', () => {
  const es = (s: string) => guillyText('es', s)
  it('every shape the header line takes', () => {
    expect(es('Chop week 12 · 9 alive')).toBe('Semana de eliminación 12 · 9 vivos')
    expect(es('16 alive · First chop wk 10')).toBe('16 vivos · Primera eliminación: sem. 10')
    expect(es('9 alive · Last chop wk 17')).toBe('9 vivos · Última eliminación: sem. 17')
    expect(es('Final chop · wk 17 · 2 alive')).toBe('Eliminación final · sem. 17 · 2 vivos')
    expect(es('Chopped wk 4 · 8 alive')).toBe('Eliminado en la sem. 4 · 8 vivos')
  })
  it('what the real builder writes comes out with no English left', () => {
    const line = guillotineBannerLine({ mood: 'chop_week', week: 6, alive: 11, firstChopWeek: 1, lastChopWeek: 17, myChopWeek: null } as never)
    expect(es(line)).not.toMatch(/chop|alive|week|wk/i)
  })
  it('the chop time', () => {
    expect(es('By Wednesday 7:00 AM ET')).toBe('A más tardar el miércoles 7:00 AM ET')
    expect(es('Monday 12:00 PM ET')).toBe('El lunes 12:00 PM ET')
    expect(es('Tue 9:00 AM ET')).toBe('mar 9:00 AM ET')
    expect(guillyText('en', 'By Wednesday 7:00 AM ET')).toBe('By Wednesday 7:00 AM ET')
  })
})
