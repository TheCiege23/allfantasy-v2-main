/**
 * The one sentence that says what a trade is: "Harbor Kings offer Theo Lindqvist and their 2027 1st for your Marcus Vale."
 * Written once for every trade screen, for two teams or up to five, in English and Spanish.
 */
import { describe, expect, it } from 'vitest'
import {
  possessive, sentenceAssetFromCard, sentenceFromSides, sentencePick, teamTakesPluralVerb, tradeSentence, tradeSentenceText,
  type SentenceAsset, type SentenceMove,
} from '@/lib/trades/tradeSentence'
import { sentenceOfTrade } from '@/lib/trades/tradeSides'

const player = (name: string): SentenceAsset => ({ kind: 'player', name })
const first: SentenceAsset = { kind: 'pick', season: 2027, round: 1, own: true }
const YOU = { id: 'me', name: 'You', isViewer: true }
const KINGS = { id: 'hk', name: 'Harbor Kings' }
const SHIFT = { id: 'ns', name: 'Night Shift' }
const BARONS = { id: 'ib', name: 'Ice Barons' }
const move = (from: string, to: string, asset: SentenceAsset): SentenceMove => ({ from, to, asset })
const offer = [move('hk', 'me', player('Theo Lindqvist')), move('hk', 'me', first), move('me', 'hk', player('Marcus Vale'))]

describe('two teams', () => {
  it('ends with one full stop after a name like "Omar Cooper Jr."', () => {
    const jr = [move('me', 'hk', player('Marcus Vale')), move('hk', 'me', player('Omar Cooper Jr.'))]
    expect(tradeSentenceText({ teams: [YOU, KINGS], moves: jr, proposerId: 'me' })).toBe('You offer Marcus Vale for Harbor Kings’ Omar Cooper Jr.')
    expect(tradeSentenceText({ teams: [YOU, KINGS], moves: jr, proposerId: 'me', language: 'es' })).toMatch(/[^.]Omar Cooper Jr\.$/)
  })

  it('an offer to you, from the team that made it', () => {
    expect(tradeSentenceText({ teams: [YOU, KINGS], moves: offer, proposerId: 'hk' })).toBe('Harbor Kings offer Theo Lindqvist and their 2027 1st for your Marcus Vale.')
    expect(tradeSentenceText({ teams: [YOU, KINGS], moves: offer, proposerId: 'hk', language: 'es' })).toMatch(/^Harbor Kings .*Theo Lindqvist.*Marcus Vale/)
  })
  it('your own offer, and a trade between two other teams', () => {
    expect(tradeSentenceText({ teams: [YOU, KINGS], moves: offer, proposerId: 'me' })).toBe('You offer Marcus Vale for Harbor Kings’ Theo Lindqvist and 2027 1st.')
    expect(tradeSentenceText({ teams: [SHIFT, KINGS], moves: [move('ns', 'hk', player('Ana Uno')), move('hk', 'ns', { kind: 'faab', amount: 12 })], proposerId: 'ns' }))
      .toBe('Night Shift offers Ana Uno for Harbor Kings’ $12 FAAB.')
  })
  it('a finished trade is not worded as an open offer', () => {
    expect(tradeSentenceText({ teams: [YOU, KINGS], moves: offer, proposerId: 'me', done: true })).toBe('You traded Marcus Vale for Harbor Kings’ Theo Lindqvist and 2027 1st.')
  })
  it('an offer that asks for something and gives nothing never invents a return', () => {
    const text = tradeSentenceText({ teams: [YOU, KINGS], moves: [offer[2]!], proposerId: 'hk' })
    expect(text).toContain('Marcus Vale')
    expect(text).toMatch(/nothing/)
  })
  it('counts the rest of a long list, and prints nothing for an empty deal', () => {
    const many = ['A', 'B', 'C', 'D', 'E', 'F'].map((n) => move('me', 'hk', player(n)))
    expect(tradeSentenceText({ teams: [YOU, KINGS], moves: [...many, offer[0]!], proposerId: 'me' })).toMatch(/and \d+ more for Harbor Kings’ Theo Lindqvist\.$/)
    expect(tradeSentence({ teams: [YOU, KINGS], moves: [] })).toEqual([])
  })
  it('marks each asset, so a screen can colour it', () => {
    const parts = tradeSentence({ teams: [YOU, KINGS], moves: offer, proposerId: 'hk' }).flat()
    const marked = parts.filter((p) => p.asset).map((p) => p.text).join(' | ')
    for (const name of ['Theo Lindqvist', '2027 1st', 'Marcus Vale']) expect(marked).toContain(name)
    expect(marked).not.toContain('Harbor Kings')
  })
})

describe('three teams', () => {
  const moves = [
    move('me', 'ib', player('Viktor Hale')), move('ns', 'me', player('Emil Strand')),
    move('ib', 'ns', player('Jonas Beck')), move('ib', 'ns', { kind: 'faab', amount: 12 }),
  ]
  it('says your side first, then what the others trade between them', () => {
    const text = tradeSentenceText({ teams: [YOU, SHIFT, BARONS], moves })
    expect(text.startsWith('You ')).toBe(true)
    for (const name of ['Viktor Hale', 'Ice Barons', 'Emil Strand', 'Night Shift', 'Jonas Beck', '$12 FAAB']) expect(text).toContain(name)
    expect(text.indexOf('Emil Strand')).toBeLessThan(text.indexOf('Jonas Beck'))
  })
  it('reads in Spanish with no English verbs left in it', () => {
    const text = tradeSentenceText({ teams: [YOU, SHIFT, BARONS], moves, language: 'es' })
    expect(text).toContain('Viktor Hale')
    expect(text).not.toMatch(/\b(send|sends|gets?|from|and)\b/)
  })
})

describe('words', () => {
  it('possessives and verbs follow the name', () => {
    expect([possessive('Harbor Kings'), possessive('Night Shift')]).toEqual(['Harbor Kings’', 'Night Shift’s'])
    expect([teamTakesPluralVerb('Harbor Kings'), teamTakesPluralVerb('Night Shift')]).toEqual([true, false])
  })
  it('a pick is read from the label the builder shows', () => {
    expect(sentencePick({ label: '2027 1st' })).toMatchObject({ season: 2027, round: 1, own: true, originalTeam: null })
    expect(sentencePick({ label: '2028 2nd (Night Shift)' })).toMatchObject({ season: 2028, round: 2, own: false, originalTeam: 'Night Shift' })
    // A numbered spot tells the reader more than the round.
    expect(sentencePick({ label: '2026 Round 1, Pick 4' })).toEqual({ kind: 'pick', round: null, label: '2026 Round 1, Pick 4' })
  })
  it('a card’s FAAB is read as money', () => {
    expect(sentenceAssetFromCard({ label: '$12 FAAB' }, 'hk', () => null)).toMatchObject({ kind: 'faab', amount: 12 })
  })
})

describe('from a trade row', () => {
  const asset = (id: string, label: string) => ({ id, label })
  it('sends each asset to the side that receives it', () => {
    const { moves } = sentenceFromSides([
      { rosterId: 'a', name: 'A', assets: [asset('1', 'One')], received: [asset('3', 'Three')] },
      { rosterId: 'b', name: 'B', assets: [asset('2', 'Two')], received: [asset('1', 'One')] },
      { rosterId: 'c', name: 'C', assets: [asset('3', 'Three')], received: [asset('2', 'Two')] },
    ])
    expect(moves.map((m) => `${m.from}>${m.to}`)).toEqual(['a>b', 'b>c', 'c>a'])
  })
  it('a row with no team list still reads, and never prints a status as a team name', () => {
    const words = { you: 'You', otherTeam: 'the other team' }
    const row = { direction: 'outgoing' as const, partnerName: 'Awaiting response', sent: [asset('1', 'Ana Uno')], received: [asset('2', 'Beto Dos')] }
    const mine = tradeSentenceText(sentenceOfTrade(row, words))
    expect(mine).toBe('You offer Ana Uno for the other team’s Beto Dos.')
    expect(mine).not.toContain('Awaiting')
    expect(tradeSentenceText(sentenceOfTrade({ ...row, direction: 'incoming', partnerName: 'Night Shift' }, words))).toBe('Night Shift offers Beto Dos for your Ana Uno.')
  })
})
