// @vitest-environment jsdom
/**
 * Chimmy's trade posts, read in Spanish. The English is stored once for the whole league; every sentence
 * here comes from the two writers themselves, so a reworded take that Spanish readers would see in
 * English fails this file.
 */
import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { englishLeft } from '../helpers/englishLeft'
import type { FantasyCalcPlayer } from '@/lib/fantasycalc'
import { buildChimmyTradeTake } from '@/lib/league-chat/chimmyTradeTake'
import { gradedTradeTakeText, type TradeCardGrade } from '@/lib/league-chat/tradeCardGradeView'
import { leaguePostText } from '@/lib/league-chat/leaguePostText'

const lang = vi.hoisted(() => ({ language: 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: lang.language, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))
import { TradeCardView, type TradeCard } from '@/components/core-app/comms/TradeCardView'

const meta = (tradeCard: Record<string, unknown>) => ({ chimmy: true, chimmyMoment: { v: 1, kind: 'trade' }, tradeCard })
const es = (body: string, card: Record<string, unknown>) => leaguePostText(body, meta(card), 'es')

/** Names a naive parser would trip on, and the writers' own stand-ins for a name they do not have. */
const PAIRS: Array<[string, string | null]> = [
  ['Casey', 'Jordan'],
  ['Pat, the GOAT', "Lou (it isn't close)"],
  ['Sam C, B', 'Win for Now. Really.'],
  ['A league mate', 'A league mate'],
  ['A manager', null],
  ['Ñico', 'Casey C'],
]
const allow = PAIRS.flat().filter((n): n is string => Boolean(n) && !/^A (manager|league mate)$/.test(n!))
const seeds = Array.from({ length: 12 }, (_, i) => `s${i}`)
const numbers = (text: string) => (text.match(/\d+(?:,\d{3})*/g) ?? []).sort()

function expectSpanish(english: string, spanish: string) {
  expect(spanish).not.toBe(english)
  const el = document.createElement('p')
  el.textContent = spanish
  expect(englishLeft(el, allow), spanish).toEqual([])
}

describe('the graded take', () => {
  const bases: Array<Partial<Extract<TradeCardGrade, { graded: true }>> & { basis: 'today' | 'at-proposal' | 'first-graded' }> = [
    { basis: 'today' },
    { basis: 'at-proposal' },
    { basis: 'first-graded', frozenAt: '2026-09-30T12:00:00Z' },
    { basis: 'first-graded', frozenAt: '2026-09-30T12:00:00Z', frozenBasis: 'trade_date', tradeAt: '2026-09-14T12:00:00Z' },
    { basis: 'first-graded', frozenAt: '2026-09-30T12:00:00Z', frozenBasis: 'first_graded', tradeAt: '2026-09-14T12:00:00Z' },
    { basis: 'first-graded', frozenAt: '2026-09-14T12:00:00Z', frozenBasis: 'first_graded', tradeAt: '2026-09-14T12:00:00Z' },
  ]
  it('reads in Spanish for every letter, moment, closing line and pair of names', () => {
    let checked = 0
    for (const [manager, partner] of PAIRS)
      for (const [letter, partnerLetter] of [['A', 'F'], ['D', 'B'], ['C', 'C'], ['F', 'A']])
        for (const when of bases)
          for (const seed of seeds) {
            const grade = { graded: true, letter, partnerLetter, ...when } as TradeCardGrade
            const english = gradedTradeTakeText({ manager, partner, grade, seed })!
            const spanish = es(english, { manager, partner, grade })
            expectSpanish(english, spanish)
            expect(numbers(spanish), spanish).toEqual(numbers(english))
            checked += 1
          }
    expect(checked).toBe(PAIRS.length * 4 * bases.length * seeds.length)
  })

  it('keeps who won, and who is being teased', () => {
    const grade: TradeCardGrade = { graded: true, letter: 'D', partnerLetter: 'B', basis: 'at-proposal' }
    const said = new Set(seeds.map((seed) => es(gradedTradeTakeText({ manager: 'Casey', partner: 'Jordan', grade, seed })!, { manager: 'Casey', partner: 'Jordan' })))
    expect(said).toEqual(
      new Set([
        'Calificación de la liga: Casey D, Jordan B. Jordan sale ganando, calificado cuando se propuso. Casey, más vale que este te gane una semana.',
        'Calificación de la liga: Casey D, Jordan B. Jordan sale ganando, calificado cuando se propuso. Casey apuesta por el encaje antes que por la calificación. Ya veremos.',
        'Calificación de la liga: Casey D, Jordan B. Jordan sale ganando, calificado cuando se propuso. Casey, haz que valga la pena.',
      ]),
    )
  })
})

describe('the market take', () => {
  const player = (id: string, value: number) => ({ player: { sleeperId: id, name: id, position: 'WR' }, value }) as unknown as FantasyCalcPlayer
  const market = [player('1', 8800), player('2', 3560), player('3', 5000), player('4', 4900), player('5', 5300), player('6', 4400)]
  const verdicts: Array<[string, string]> = [['1', '2'], ['2', '1'], ['3', '6'], ['5', '3'], ['3', '4'], ['6', '3']]

  it('reads in Spanish for every verdict, closing line and pair of names, with the same numbers', () => {
    for (const [manager, partner] of PAIRS)
      for (const [aGets, bGets] of verdicts)
        for (const seed of seeds) {
          const take = buildChimmyTradeTake({
            sides: [
              { manager, receives: [{ kind: 'player', sleeperId: aGets }] },
              { manager: partner ?? 'their trade partner', receives: [{ kind: 'player', sleeperId: bGets }] },
            ],
            players: market, isDynasty: false, seed,
          })!
          const spanish = es(take.text, { manager, partner })
          expectSpanish(take.text, spanish)
          expect(numbers(spanish), spanish).toEqual(numbers(take.text))
        }
  })

  it('says who takes in what', () => {
    const english = "On paper, Jordan wins this one, and it isn't close: 8,800 of market value coming in, 3,560 going out (+5,240). Casey, the market says you paid up. Make it count."
    expect(es(english, { manager: 'Casey', partner: 'Jordan' })).toBe(
      'En el papel, Jordan gana este intercambio, y por mucho: recibe 8,800 de valor de mercado y entrega 3,560 (+5,240). Casey, el mercado dice que pagaste de más. Haz que valga la pena.',
    )
  })
})

describe('the plain summary', () => {
  const card = {
    manager: 'Casey', partner: 'Jordan',
    gave: [{ id: '1', name: 'Travis Kelce' }], got: [{ id: '2', name: "Ja'Marr Chase" }, { id: '3', name: 'Salt and Pepper' }],
  }
  it.each([
    ["Casey traded Travis Kelce to Jordan for Ja'Marr Chase.", "Casey cambió Travis Kelce con Jordan por Ja'Marr Chase."],
    [
      "Casey traded Travis Kelce, a 2027 round 1 pick and $12 FAAB to Jordan for Ja'Marr Chase and a round 2 pick.",
      "Casey cambió Travis Kelce, una selección de ronda 1 de 2027 y $12 FAAB con Jordan por Ja'Marr Chase y una selección de ronda 2.",
    ],
    ['Casey traded an unknown player and a devy pick to Jordan for nothing.', 'Casey cambió un jugador desconocido y una selección devy con Jordan por nada.'],
    ['Casey traded a special asset to Jordan for a draft pick.', 'Casey cambió un activo especial con Jordan por una selección de draft.'],
    // "and" inside a name is part of the name.
    ['Casey traded Travis Kelce to Jordan for Salt and Pepper.', 'Casey cambió Travis Kelce con Jordan por Salt and Pepper.'],
    // The imported-league form names no partner and has no full stop.
    ["Casey traded Travis Kelce, an unknown player + 2 picks for Ja'Marr Chase + 1 pick", "Casey cambió Travis Kelce, un jugador desconocido + 2 selecciones de draft por Ja'Marr Chase + 1 selección de draft"],
    ["Casey traded nothing for Ja'Marr Chase", "Casey cambió nada por Ja'Marr Chase"],
  ])('%s', (english, spanish) => expect(es(english, card)).toBe(spanish))
})

describe('what is never translated', () => {
  const english = 'Casey traded nothing to Jordan for nothing.'
  it("a member's own words, an unknown sentence, a post with no card, and an English reader", () => {
    expect(leaguePostText(english, { tradeCard: { manager: 'Casey', partner: 'Jordan' } }, 'es')).toBe(english)
    expect(es('League grade: Casey A, Jordan F — something new.', { manager: 'Casey', partner: 'Jordan' })).toBe('League grade: Casey A, Jordan F — something new.')
    expect(leaguePostText(english, { chimmy: true, chimmyMoment: { v: 1, kind: 'trade' } }, 'es')).toBe(english)
    expect(leaguePostText(english, meta({ manager: 'Casey', partner: 'Jordan' }), 'en')).toBe(english)
  })
})

describe('the card under it', () => {
  const card: TradeCard = {
    manager: 'A league mate', partner: 'Jordan', season: 2026, week: 3,
    gave: [{ id: '1', name: 'Travis Kelce', position: 'TE', team: 'KC' }], got: [], picksGave: 0, picksGot: 1,
    extrasGave: ['a devy pick'], extrasGot: ['$12 FAAB'], valueBasis: null,
    note: 'Accepted. It goes to commissioner review before it processes.',
  }
  it('is Spanish down to the status line, and unchanged in English', () => {
    lang.language = 'es'
    const spanish = render(<TradeCardView card={card} />).container
    expect(englishLeft(spanish, ['Jordan', 'Travis Kelce'])).toEqual([])
    expect(spanish.textContent).toContain('Aceptado. Pasa a revisión del comisionado antes de procesarse.')
    expect(spanish.textContent).toContain('una selección devy')
    lang.language = 'en'
    const english = render(<TradeCardView card={card} />).container
    for (const line of [card.note!, 'a devy pick', 'A league mate traded with Jordan']) expect(english.textContent).toContain(line)
  })
})
