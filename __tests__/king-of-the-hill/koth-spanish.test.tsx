/**
 * King of the Hill in Spanish: the create form, and the editor and card in League Settings.
 *
 * The season lines and the two crown rules were English on a Spanish create form (2026-12-24). They now come from the
 * catalog keys the League Rules popup already read (`leagueRules.koth.*`), with the English beside them in
 * lib/king-of-the-hill/rules.ts as the fallback. These tests hold the two together and look at every screen for English.
 */
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { translations } from '@/lib/i18n/translations'

const lang = vi.hoisted(() => ({ value: 'es' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  const value = () => ({ t: (key: string) => translations[lang.value]?.[key] ?? translations.en[key] ?? key, language: lang.value, setLanguage: () => {}, tInterpolate: (key: string) => key })
  return { ...actual, useLanguage: value, useOptionalLanguage: value }
})

import { KingOfTheHillSetup, nextStateForKingOfTheHill, nextStateForSport } from '@/components/create-league-v2/CreateLeagueWizard'
import { KingOfTheHillRulesEditor } from '@/components/league-settings/home/KingOfTheHillRulesEditor'
import { KingOfTheHillSummary, kothRuleRows } from '@/components/league-settings/hub/KingOfTheHillCard'
import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { KOTH_CREATE_SPORTS, kothBonusHint } from '@/lib/king-of-the-hill/creation'
import {
  KOTH_BASE_FORMATS, KOTH_CROWN_MODES, KOTH_DEFAULT_RULES, kingOfTheHillRuleLines, kothBaseText, kothCrownModeText, type KingOfTheHillRules,
} from '@/lib/king-of-the-hill/rules'
import { kothCrownSentence, kothHistoryLine } from '@/lib/king-of-the-hill/statusText'
import { hubText } from '@/lib/league-settings-hub/hubI18n'

const tFor = (l: 'en' | 'es') => (key: string) => translations[l]![key] ?? key
const en = tFor('en')
const es = tFor('es')

/** Every form the season can take. */
const ALL_RULES: KingOfTheHillRules[] = (['redraft', 'keeper'] as const).flatMap((baseFormat) =>
  (['matchup', 'top_score'] as const).flatMap((crownMode) => [0, 1, 2.5, 60].flatMap((crownBonus) => [0, 1, 2, 3].flatMap((dropCount) =>
    [true, false].flatMap((playoffBonus) => [true, false].flatMap((playoffDrops) => [true, false].map((bestBall) =>
      ({ baseFormat, crownMode, crownBonus, dropCount, playoffBonus, playoffDrops, bestBall }))))))))

/** Words an English line has and a Spanish one never does. League, Redraft, Keeper, draft and best ball stay as they are. */
const ENGLISH = /\b(the|and|of|week|weekly|score[sd]?|players?|crown|every|each|season|lineups?|matchup|waivers?|keeps?|loses?|bonus|points?|with|rules|when|this)\b/i

describe('the season in words', () => {
  it('says exactly the catalog’s English, so the two copies cannot drift', () => {
    for (const rules of ALL_RULES) expect(kingOfTheHillRuleLines(rules, en)).toEqual(kingOfTheHillRuleLines(rules))
    for (const { id, label, hint } of KOTH_CROWN_MODES) expect(kothCrownModeText(id, en)).toEqual({ label, hint })
    for (const { id, label, hint } of KOTH_BASE_FORMATS) expect(kothBaseText(id, en)).toEqual({ label, hint })
  })

  it('🛑 has a Spanish line for every English one, with the league’s own numbers in it', () => {
    for (const rules of ALL_RULES) {
      const english = kingOfTheHillRuleLines(rules)
      const spanish = kingOfTheHillRuleLines(rules, es)
      expect(spanish).toHaveLength(english.length)
      for (const line of spanish) {
        expect(line).not.toMatch(ENGLISH)
        expect(line).not.toMatch(/\{\{|leagueRules/)
      }
      if (rules.crownBonus > 0) expect(spanish.join(' ')).toContain(`+${rules.crownBonus} ${rules.crownBonus === 1 ? 'punto ' : 'puntos '}`)
      if (rules.dropCount > 1) expect(spanish.join(' ')).toContain(`sus ${rules.dropCount} máximos anotadores`)
    }
  })

  it('shows the English while the Spanish dictionary is still loading, never a key or an empty line', () => {
    for (const t of [() => '', (key: string) => key]) expect(kingOfTheHillRuleLines(KOTH_DEFAULT_RULES, t)).toEqual(kingOfTheHillRuleLines(KOTH_DEFAULT_RULES))
  })
})

describe('the crown’s history', () => {
  const entry = { week: 3, phase: 'regular' as const, outcome: 'dethroned' as const, kingName: 'Ana FC', previousKingName: 'Lobos', drops: [{ playerName: 'J. Cruz', position: 'RB', status: 'dropped' }, { playerName: 'P. Gil', position: 'WR', status: 'skipped' }] }
  const every = (['first_crown', 'defended', 'dethroned', 'vacated', 'no_decision'] as const).flatMap((outcome) =>
    (['regular', 'playoffs'] as const).flatMap((phase) => ['Lobos', null].map((previousKingName) => ({ ...entry, outcome, phase, previousKingName }))))

  it('reads the same in English as before, and wholly in Spanish', () => {
    expect(kothHistoryLine(entry)).toBe('Week 3: Ana FC took the crown from Lobos. Lobos lost J. Cruz (RB).')
    expect(kothHistoryLine(entry, es)).toBe('Semana 3: Ana FC le quitó la corona a Lobos. Lobos perdió a J. Cruz (RB).')
    for (const e of every) {
      expect(kothHistoryLine(e, en)).toBe(kothHistoryLine(e))
      expect(kothHistoryLine(e, es)).not.toMatch(ENGLISH)
    }
  })

  it('names the King, the champion or nobody', () => {
    const base = { season: 2026, king: null, champion: null }
    const cases = [base, { ...base, king: { teamName: 'Lobos', sinceWeek: 4 } }, { ...base, king: { teamName: 'Lobos', sinceWeek: null } }, { ...base, champion: { teamName: 'Lobos' } }]
    for (const c of cases) {
      expect(kothCrownSentence(c, en)).toBe(kothCrownSentence(c))
      expect(kothCrownSentence(c, es)).not.toMatch(ENGLISH)
    }
    expect(cases.map((c) => kothCrownSentence(c))).toEqual([
      'No King yet. The highest-scoring team of the league’s first week takes the first crown.',
      'Lobos wears the crown, since week 4.', 'Lobos wears the crown.', 'Lobos is the 2026 King of the Hill champion.',
    ])
  })
})

describe('the screens', () => {
  const fetchMock = vi.fn()
  const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response
  beforeEach(() => { lang.value = 'es'; fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock) })
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  /** Every piece of text on the screen. The format is «Rey de la colina» everywhere the app speaks Spanish. */
  const texts = (root: HTMLElement) => {
    const out: string[] = []
    const walk = (node: Node) => { if (node.nodeType === 3) { if (node.textContent?.trim()) out.push(node.textContent.trim()) } else node.childNodes.forEach(walk) }
    walk(root)
    return out
  }

  it.each(['redraft', 'keeper'] as const)('🛑 the create form has no English left in a %s league', (base) => {
    let state = { ...DEFAULT_V2_STATE, ...nextStateForSport(DEFAULT_V2_STATE, 'NBA' as never) } as CreateLeagueV2State
    state = { ...state, ...nextStateForKingOfTheHill(state, base) }
    const Form = () => { const [s, set] = React.useState(state); return <KingOfTheHillSetup state={s} onChange={(p) => set((x) => ({ ...x, ...p }) as CreateLeagueV2State)} fieldErrors={null} /> }
    const { container } = render(<Form />)
    fireEvent.click(screen.getByTestId('g30-koth-best-ball').querySelector('button,input')!)
    expect(screen.getByTestId('g30-koth-season').textContent).toContain('Alineaciones best ball')
    expect(screen.getByTestId('g30-koth-mode-matchup').textContent).toContain('Ganar el enfrentamiento de la semana')
    for (const text of texts(container)) expect(text).not.toMatch(ENGLISH)
  })

  it.each(['open', 'locked'] as const)('🛑 the settings editor has no English left (best ball %s)', async (bestBallSwitch) => {
    fetchMock.mockResolvedValue(json({ rules: { ...KOTH_DEFAULT_RULES, bestBall: true }, canEdit: true, bestBallSwitch, bonusHint: kothBonusHint('NBA') }))
    const { container } = render(<KingOfTheHillRulesEditor leagueId="L1" />)
    await screen.findByTestId('koth-rules-season')
    for (const text of texts(container)) expect(text).not.toMatch(ENGLISH)
    fireEvent.change(screen.getByTestId('koth-rules-bonus'), { target: { value: '500' } })
    expect(screen.getByRole('alert').textContent).toBe('Escribe un bono de 0 a 100 puntos.')
    fireEvent.change(screen.getByTestId('koth-rules-bonus'), { target: { value: '12' } })
    fireEvent.click(screen.getByTestId('koth-rules-save'))
    await waitFor(() => expect(screen.getByTestId('koth-rules-saved').textContent).toMatch(/^Guardado\./))
  })

  it('🛑 the settings card has no English left, whatever the rules', async () => {
    for (const rules of ALL_RULES) for (const row of kothRuleRows(rules)) {
      expect(hubText('es', row.label)).not.toBe(row.label)
      if (!['Redraft', 'Keeper'].includes(row.value)) expect(hubText('es', row.value)).not.toBe(row.value)
    }
    fetchMock.mockResolvedValue(json({
      rules: { ...KOTH_DEFAULT_RULES, bestBall: true }, season: 2026, king: { teamName: 'Lobos', sinceWeek: 3 }, champion: null, pastKings: [{ season: 2025, teamName: 'Ana FC' }],
      history: [{ week: 3, phase: 'regular', outcome: 'first_crown', kingName: 'Lobos', previousKingName: null, drops: [] }],
    }))
    const { container } = render(<KingOfTheHillSummary leagueId="L1" />)
    await screen.findByTestId('koth-card-history')
    for (const text of texts(container)) expect(text).not.toMatch(ENGLISH)
  })

  it('translates the suggested bonus as the create form words it, in every sport', () => {
    for (const sport of KOTH_CREATE_SPORTS) expect(hubText('es', kothBonusHint(sport))).toBe(kothBonusHint(sport, 'es'))
  })

  it('is unchanged in English', async () => {
    lang.value = 'en'
    fetchMock.mockResolvedValue(json({ rules: KOTH_DEFAULT_RULES, canEdit: true, bestBallSwitch: 'open' }))
    render(<KingOfTheHillRulesEditor leagueId="L1" />)
    const season = await screen.findByTestId('koth-rules-season')
    for (const line of kingOfTheHillRuleLines(KOTH_DEFAULT_RULES)) expect(season.textContent).toContain(line)
    expect(screen.getByTestId('koth-rules-mode-matchup').textContent).toBe('Win the weekly matchupThe King keeps the crown by winning their head-to-head game.')
  })
})
