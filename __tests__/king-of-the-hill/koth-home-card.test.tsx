/**
 * The King of the Hill card on league home.
 *
 *   - Who wears the crown and since when, the King's next opponent and bonus, how the crown is kept and what
 *     losing it costs, and what that means for the person looking (the King, the King's opponent, everyone else).
 *   - Before the first King, in the playoffs, and once the champion is crowned.
 *   - Only on an AllFantasy-hosted King of the Hill league's home, and nothing at all when the read fails.
 *
 * The data behind it (`next`, `viewer`) is checked against real played seasons in koth-full-season.test.ts.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import React from 'react'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KingOfTheHillHomeCard } from '@/components/league/native/KingOfTheHillHomeCard'
import { KOTH_DEFAULT_RULES } from '@/lib/king-of-the-hill/rules'
import type { KothHomeView, KothNextDefense } from '@/lib/king-of-the-hill/service'
import { kothHomeText } from '@/lib/king-of-the-hill/statusText'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const game = (over: Partial<KothNextDefense> = {}): KothNextDefense => ({
  phase: 'regular', week: 6, roundName: null, situation: 'game', opponent: { rosterId: 'r2', teamName: 'Hail Marys' }, bonus: 10, ...over,
})
const playoffGame = (over: Partial<KothNextDefense> = {}) => game({ phase: 'playoffs', week: null, roundName: 'Semifinals', ...over })
const nobody = { isKing: false, playsKing: false, isChampion: false }

const view = (over: Partial<KothHomeView> = {}): KothHomeView => ({
  rules: { ...KOTH_DEFAULT_RULES },
  season: 2026,
  king: { rosterId: 'r1', teamName: 'Bench Mob', sinceWeek: 3 },
  champion: null,
  pastKings: [],
  history: [],
  next: game(),
  viewer: nobody,
  ...over,
})
const rules = (over: Partial<KothHomeView['rules']>) => ({ ...KOTH_DEFAULT_RULES, ...over })
const line = (status: KothHomeView, label: string) => kothHomeText(status).lines.find((l) => l.label === label)?.value

describe('what the card says', () => {
  it('the King, since when, who they face, the bonus, and what is at stake', () => {
    const text = kothHomeText(view())
    expect(text.title).toBe('Bench Mob wears the crown')
    expect(text.detail).toBe('King since week 3')
    expect(text.lines).toEqual([
      { label: 'Week 6', value: 'King vs Hail Marys with +10 points' },
      { label: 'Keeps the crown by', value: 'Winning the weekly matchup' },
      { label: 'If the King falls', value: 'Their top 3 scorers go to waivers, one per position' },
    ])
    // Neither the King nor the King's opponent: nothing is addressed to you.
    expect(text.you).toBeNull()
  })

  it('tells the King what keeps the crown, by the league’s own rule', () => {
    const king = { ...nobody, isKing: true }
    expect(kothHomeText(view({ viewer: king })).you).toEqual({ text: 'You wear the crown. Beat Hail Marys this week to keep it.', tone: 'good' })
    expect(kothHomeText(view({ viewer: king, rules: rules({ crownMode: 'top_score' }) })).you?.text).toBe('You wear the crown. Post the week’s top score to keep it.')
    expect(kothHomeText(view({ viewer: king, next: playoffGame() })).you?.text).toBe('You wear the crown. Beat Hail Marys this round to keep it.')
    expect(kothHomeText(view({ viewer: king, next: playoffGame(), rules: rules({ crownMode: 'top_score' }) })).you?.text)
      .toBe('You wear the crown. Win your game and post the round’s top score to keep it.')
    expect(kothHomeText(view({ viewer: king, next: null })).you?.text).toBe('You wear the crown.')
  })

  it('a bye is safe only where the rules make it safe', () => {
    const king = { ...nobody, isKing: true }
    const bye = game({ situation: 'bye', opponent: null })
    expect(kothHomeText(view({ viewer: king, next: bye })).you?.text).toBe('You wear the crown, and you have no opponent this week, so it stays with you.')
    // Under the top-score rule a King with no opponent can still be outscored.
    expect(kothHomeText(view({ viewer: king, next: bye, rules: rules({ crownMode: 'top_score' }) })).you?.text).toBe('You wear the crown. Post the week’s top score to keep it.')
    expect(line(view({ next: bye }), 'Week 6')).toBe('The King has no opponent, but still scores +10 points')
    expect(line(view({ next: { ...bye, bonus: 0 } }), 'Week 6')).toBe('The King has no opponent')
  })

  it('tells the King’s opponent what a win does', () => {
    const foe = { ...nobody, playsKing: true }
    expect(kothHomeText(view({ viewer: foe })).you).toEqual({ text: 'You’re playing the King this week. Win, and the crown goes to the week’s top scorer.', tone: 'neutral' })
    expect(kothHomeText(view({ viewer: foe, next: playoffGame() })).you?.text).toBe('You’re playing the King this round. Win, and the crown goes to the round’s top-scoring winner.')
  })

  it('in the playoffs nobody loses players unless the commissioner turned that on', () => {
    expect(line(view({ next: playoffGame() }), 'Semifinals')).toBe('King vs Hail Marys with +10 points')
    expect(line(view({ next: playoffGame() }), 'If the King falls')).toBe('No players lost')
    expect(line(view({ next: playoffGame(), rules: rules({ playoffDrops: true }) }), 'If the King falls')).toBe('Their top 3 scorers go to waivers, one per position')
    expect(line(view({ next: playoffGame({ bonus: 0 }) }), 'Semifinals')).toBe('King vs Hail Marys')
  })

  it('a King who missed the title bracket: the crown is open', () => {
    const out = playoffGame({ situation: 'out', opponent: null, bonus: 0 })
    expect(kothHomeText(view({ next: out })).lines).toEqual([{ label: 'Semifinals', value: 'The King is out, so the crown is open' }])
    expect(kothHomeText(view({ next: out, viewer: { ...nobody, isKing: true } })).you?.tone).toBe('neutral')
  })

  it('between the regular season and the bracket: the playoff rules, and no game made up', () => {
    const unset = game({ phase: 'playoffs', week: null, situation: 'unset', opponent: null, bonus: 0 })
    expect(kothHomeText(view({ next: unset, viewer: { ...nobody, isKing: true } }))).toMatchObject({
      you: { text: 'You wear the crown into the playoffs.' },
      lines: [
        { label: 'Playoffs', value: 'The next games are not set yet' },
        { label: 'King’s bonus', value: '+10 points a week' },
        { label: 'Keeps the crown by', value: 'Winning the playoff game' },
        { label: 'If the King falls', value: 'No players lost' },
      ],
    })
    expect(line(view({ next: unset, rules: rules({ playoffBonus: false }) }), 'King’s bonus')).toBeUndefined()
  })

  it('with nothing left to play it only says who the King is', () => {
    expect(kothHomeText(view({ next: null }))).toMatchObject({ title: 'Bench Mob wears the crown', lines: [] })
  })

  it('says the commissioner’s penalty, whatever it is', () => {
    expect(line(view({ rules: rules({ dropCount: 0 }) }), 'If the King falls')).toBe('No players lost')
    expect(line(view({ rules: rules({ dropCount: 1 }) }), 'If the King falls')).toBe('Their top scorer goes to waivers')
    expect(line(view({ rules: rules({ dropCount: 2 }) }), 'If the King falls')).toBe('Their top 2 scorers go to waivers, one per position')
  })

  it('before the first King: how the first crown is won, and last season’s King', () => {
    const open = view({ king: null, next: null })
    const text = kothHomeText(open)
    expect(text.title).toBe('The crown is up for grabs')
    expect(text.detail).toBe('The highest-scoring team of the league’s first week takes the first crown.')
    expect(line(open, 'King’s bonus')).toBe('+10 points a week')
    expect(line(view({ king: null, next: null, rules: rules({ crownBonus: 0 }) }), 'King’s bonus')).toBeUndefined()
    const renewed = view({ king: null, next: null, pastKings: [{ season: 2024, teamName: 'Old Guard', crownedAt: '' }, { season: 2025, teamName: 'Taco Tuesday', crownedAt: '' }] })
    expect(line(renewed, '2025 King')).toBe('Taco Tuesday')
    expect(line(renewed, '2024 King')).toBeUndefined()
  })

  it('the champion is King for the season, and is told so', () => {
    const done = view({ champion: { rosterId: 'r1', teamName: 'Bench Mob' }, next: null })
    expect(kothHomeText(done)).toMatchObject({ title: 'Bench Mob is the 2026 King of the Hill', you: null, lines: [] })
    expect(kothHomeText({ ...done, viewer: { isKing: true, playsKing: false, isChampion: true } }).you?.text).toBe('That’s you. Long live the King.')
  })

  it('someone with no team in the league is never told they are anything', () => {
    for (const next of [game(), playoffGame(), null]) expect(kothHomeText(view({ viewer: null, next })).you).toBeNull()
  })
})

describe('the card', () => {
  const answer = (body: unknown, ok = true) => {
    const fetchMock = vi.fn(async () => ({ ok, status: ok ? 200 : 500, json: async () => body }) as Response)
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('reads the league’s crown and shows it, with the season’s history newest first', async () => {
    const entry = (week: number, outcome: 'first_crown' | 'defended' | 'dethroned', kingName: string, previousKingName: string | null, drops: KothHomeView['history'][number]['drops'] = []) =>
      ({ week, phase: 'regular' as const, round: null, outcome, kingBefore: null, kingAfter: 'r1', kingName, previousKingName, topScore: 120, drops })
    const fetchMock = answer(view({
      viewer: { ...nobody, isKing: true },
      history: [
        entry(1, 'first_crown', 'Sunday Scaries', null),
        entry(2, 'defended', 'Sunday Scaries', 'Sunday Scaries'),
        entry(3, 'dethroned', 'Bench Mob', 'Sunday Scaries', [{ playerName: 'B. Robinson', position: 'RB', status: 'dropped' }, { playerName: 'J. Chase', position: 'WR', status: 'skipped' }]),
      ],
    }))
    render(<KingOfTheHillHomeCard leagueId="L 1" />)
    expect(await screen.findByTestId('koth-home-title')).toHaveTextContent('Bench Mob wears the crown')
    expect(fetchMock).toHaveBeenCalledWith('/api/leagues/L%201/king-of-the-hill', expect.anything())
    expect(screen.getByTestId('koth-home-you')).toHaveTextContent('Beat Hail Marys this week to keep it')
    expect(within(screen.getByTestId('koth-home-history')).getAllByRole('listitem', { hidden: true }).map((li) => li.textContent)).toEqual([
      'Week 3: Bench Mob took the crown from Sunday Scaries. Sunday Scaries lost B. Robinson (RB).',
      'Week 2: Sunday Scaries kept the crown.',
      'Week 1: Sunday Scaries took the first crown.',
    ])
  })

  it('has no history to open before the first week is decided', async () => {
    answer(view({ king: null, next: null }))
    render(<KingOfTheHillHomeCard leagueId="L1" />)
    expect(await screen.findByTestId('koth-home-title')).toHaveTextContent('The crown is up for grabs')
    expect(screen.queryByTestId('koth-home-history')).toBeNull()
  })

  it.each([
    ['an error', { error: 'King of the Hill is unavailable right now. Try again in a moment.' }, false],
    ['an answer with no crown in it', {}, true],
  ])('shows nothing, not a broken card, on %s', async (_what, body, ok) => {
    const fetchMock = answer(body, ok)
    render(<KingOfTheHillHomeCard leagueId="L1" />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await new Promise((done) => setTimeout(done, 20))
    expect(screen.queryByTestId('koth-home')).toBeNull()
  })
})

describe('where it shows', () => {
  const shell = readFileSync(resolve(__dirname, '../../app/league/[leagueId]/LeagueShell.tsx'), 'utf8').replace(/\r\n/g, '\n')
  const home = shell.slice(shell.indexOf("case 'native_home': {"), shell.indexOf("case 'home':"))

  it('fills league home’s format slot for a King of the Hill league hosted here, and for no other', () => {
    expect(home).toMatch(/: !imported && isKingOfTheHillLeague\(selectedLeague\) \? <KingOfTheHillHomeCard leagueId=\{leagueId\} \/> : null\}/)
    expect(shell.match(/<KingOfTheHillHomeCard/g)).toHaveLength(1)
  })
})
