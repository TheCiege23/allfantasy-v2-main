import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LeagueFormatFaqLink } from '@/components/league/LeagueFormatFaqLink'
import { leagueFormatFaqHref } from '@/lib/league/leagueFormatFaq'
import { LEAGUE_TYPE_GUIDES } from '@/lib/league/league-type-guide'

const lang = vi.hoisted(() => ({ language: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => lang }))
afterEach(() => { cleanup(); lang.language = 'en' })
const faq = '/league-types/faq'

describe('member format FAQ links', () => {
  it.each(Object.keys(LEAGUE_TYPE_GUIDES))('links %s to its own rules without commissioner privileges', (leagueType) => {
    render(<LeagueFormatFaqLink league={{ leagueType }} />)
    const link = screen.getByRole('link', { name: 'Format rules FAQ' })
    expect(link.getAttribute('href')).toBe(faq + '#' + leagueType)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
    expect(link.getAttribute('title')).toContain('Check your league settings')
  })
  it('uses persisted specialty format before modifiers, legacy labels and mode flags', () => {
    expect(leagueFormatFaqHref({ leagueType: 'dynasty', leagueVariant: 'superflex' })).toBe(faq + '#dynasty')
    expect(leagueFormatFaqHref({ leagueType: 'keeper', settings: { league_type: 'dynasty' }, bestBallMode: true })).toBe(faq + '#keeper')
    expect(leagueFormatFaqHref({ settings: { leagueType: 'SALARY_CAP' }, leagueVariant: 'superflex' })).toBe(faq + '#salary_cap')
    expect(leagueFormatFaqHref({ leagueType: 'future_format', isDynasty: false })).toBe(faq)
  })
  it.each([
    ['bestball', 'best_ball'], ['Best Ball', 'best_ball'], ['devy_dynasty', 'devy'],
    ['merged_devy_c2c', 'c2c'], ['tournament_mode', 'tournament'], ['dynasty_idp', 'dynasty'],
    ['idp', 'modifier-idp'], ['survivor_guillotine', 'survivor-guillotine'],
  ])('recognizes the legacy identity %s', (value, anchor) => {
    expect(leagueFormatFaqHref({ leagueVariant: value })).toBe(faq + '#' + anchor)
  })
  it('honors league type confirmations including specialty concepts on a base format', () => {
    expect(leagueFormatFaqHref({ leagueType: 'dynasty', settings: { leagueTypeConfirmation: { type: 'pirate', baseFormat: 'dynasty' } } })).toBe(faq + '#pirate')
    expect(leagueFormatFaqHref({ leagueType: 'guillotine', settings: { leagueTypeConfirmation: { type: 'survivor_guillotine' } } })).toBe(faq + '#survivor-guillotine')
    expect(leagueFormatFaqHref({ leagueType: 'dynasty', leagueVariant: 'guillotine', settings: { leagueTypeConfirmation: { type: 'redraft' } } })).toBe(faq + '#redraft')
    expect(leagueFormatFaqHref({ leagueType: 'keeper', settings: { leagueTypeConfirmation: { type: 'invalid' } } })).toBe(faq + '#keeper')
  })
  it('recognizes specialty variants and flags on an old default redraft column', () => {
    for (const leagueVariant of ['zombie', 'survivor', 'big_brother', 'guillotine', 'pirate']) {
      expect(leagueFormatFaqHref({ leagueType: 'redraft', leagueVariant })).toBe(faq + '#' + leagueVariant)
    }
    expect(leagueFormatFaqHref({ leagueType: 'redraft', guillotineMode: true })).toBe(faq + '#guillotine')
    expect(leagueFormatFaqHref({ leagueType: 'redraft', isDynasty: true })).toBe(faq + '#dynasty')
    expect(leagueFormatFaqHref({ leagueType: 'redraft', leagueVariant: 'idp' })).toBe(faq + '#redraft')
    expect(leagueFormatFaqHref({ leagueType: 'redraft', leagueVariant: 'superflex' })).toBe(faq + '#redraft')
  })
  /*
   * A native Pirate League stores its base in the type column and `pirate` in the variant. The column alone
   * sent Pirate Keeper to the Keeper rules and Pirate Best Ball to the Best Ball rules.
   */
  it('a Pirate League links to the Pirate rules whichever base it is stored under', () => {
    expect(leagueFormatFaqHref({ leagueType: 'pirate', leagueVariant: 'pirate' })).toBe(faq + '#pirate')
    expect(leagueFormatFaqHref({ leagueType: 'keeper', leagueVariant: 'pirate' })).toBe(faq + '#pirate')
    expect(leagueFormatFaqHref({ leagueType: 'best_ball', leagueVariant: 'pirate', bestBallMode: true })).toBe(faq + '#pirate')
    expect(leagueFormatFaqHref({ leagueType: 'Keeper', leagueVariant: ' Pirate ' })).toBe(faq + '#pirate')
    render(<LeagueFormatFaqLink league={{ leagueType: 'keeper', leagueVariant: 'pirate' }} />)
    expect(screen.getByRole('link', { name: 'Format rules FAQ' }).getAttribute('href')).toBe(faq + '#pirate')
  })
  it('[control] a keeper or best ball league that is not a Pirate League keeps its own rules', () => {
    expect(leagueFormatFaqHref({ leagueType: 'keeper', leagueVariant: 'keeper' })).toBe(faq + '#keeper')
    expect(leagueFormatFaqHref({ leagueType: 'keeper', leagueVariant: 'superflex' })).toBe(faq + '#keeper')
    expect(leagueFormatFaqHref({ leagueType: 'best_ball', leagueVariant: 'best_ball' })).toBe(faq + '#best_ball')
    // A base Pirate is never created on keeps the page of its own column.
    expect(leagueFormatFaqHref({ leagueType: 'dynasty', leagueVariant: 'pirate' })).toBe(faq + '#dynasty')
    // A member-confirmed concept still wins over everything.
    expect(leagueFormatFaqHref({ leagueType: 'keeper', leagueVariant: 'pirate', settings: { leagueTypeConfirmation: { type: 'keeper' } } })).toBe(faq + '#keeper')
  })
  it('recognizes the Survivor Guilly redraft shell without replacing another canonical format', () => {
    expect(leagueFormatFaqHref({ leagueType: 'redraft', leagueVariant: 'survivor_guillotine' })).toBe(faq + '#survivor-guillotine')
    expect(leagueFormatFaqHref({ leagueType: 'dynasty', leagueVariant: 'survivor_guillotine' })).toBe(faq + '#dynasty')
  })
  it('handles imported mode flags, format labels and missing metadata', () => {
    expect(leagueFormatFaqHref({ guillotineMode: true })).toBe(faq + '#guillotine')
    expect(leagueFormatFaqHref({ settings: { best_ball_mode: true } })).toBe(faq + '#best_ball')
    expect(leagueFormatFaqHref({ format: 'Dynasty' })).toBe(faq + '#dynasty')
    expect(leagueFormatFaqHref({ format: 'PPR', isDynasty: true })).toBe(faq + '#dynasty')
    expect(leagueFormatFaqHref({ isDynasty: false })).toBe(faq + '#redraft')
    expect(leagueFormatFaqHref({ settings: [], format: 'PPR' })).toBe(faq)
  })
  it('uses Spanish copy and server-resolved links', () => {
    lang.language = 'es'
    render(<LeagueFormatFaqLink href={faq + '#dynasty'} />)
    expect(screen.getByRole('link', { name: 'Reglas del formato' }).getAttribute('href')).toBe(faq + '#dynasty')
  })
})
