/**
 * King of the Hill in Spanish, inside a league: the weekly crown post in league chat, the crown card on league home
 * and the League tab, and the "King +10" beside the King's score.
 *
 * The chat post is stored once, in English. A Spanish reader's copy is read back out of it, so every form the app can
 * write is generated here and translated: one that stopped matching would quietly show English.
 */
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { translations } from '@/lib/i18n/translations'

const lang = vi.hoisted(() => ({ value: 'es' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  const value = () => ({ t: (key: string) => translations[lang.value]?.[key] ?? translations.en[key] ?? key, language: lang.value, setLanguage: () => {}, tInterpolate: (key: string) => key })
  return { ...actual, useLanguage: value, useOptionalLanguage: value }
})

import { KingOfTheHillHomeCard } from '@/components/league/native/KingOfTheHillHomeCard'
import { CrownBonusNote } from '@/components/league/native/screens/CrownBonusNote'
import { sanitizeClientMessageMetadata } from '@/lib/chat-core/clientMessageInput'
import { missingMessages } from '@/lib/i18n/messages'
import { kothChampionAnnouncement, kothPostInSpanish, kothWeekAnnouncement, type KothReleaseKind } from '@/lib/king-of-the-hill/announcement'
import { kothHomeMessages, kothRoundName } from '@/lib/king-of-the-hill/homeMessages'
import { KOTH_DEFAULT_RULES } from '@/lib/king-of-the-hill/rules'
import type { KothHomeView, KothNextDefense } from '@/lib/king-of-the-hill/service'
import type { KothLedgerEntry } from '@/lib/king-of-the-hill/state'
import { kothHomeText } from '@/lib/king-of-the-hill/statusText'
import { leaguePostText } from '@/lib/league-chat/leaguePostText'

const ENGLISH = /\b(the|and|of|is|in|week|weekly|round|score[sd]?|highest|players?|crown|every|season|matchup|waivers?|keeps?|loses?|lost|won|wins|tied?|bonus|points?|with|this|your?|you’re|king|free|claim|first|new|semifinal|championship)\b/i

/* Names a manager could really pick, including ones made of the post's own words. */
const NAME_SETS = [
  { r1: 'Los Lobos', r2: 'Ana FC', r3: 'Xolos' },
  { r1: 'Week 3: Equipo $1', r2: 'St. Ajax (B)', r3: 'O’Neil & Hijos, S.A.' },
]
const namer = (names: Record<string, string>) => (id: string | null | undefined) => names[id ?? ''] ?? 'A team'

const entry = (over: Partial<KothLedgerEntry>): KothLedgerEntry => ({
  week: 4, weeks: [4], phase: 'regular', round: null, kingBefore: 'r1', kingAfter: 'r2', outcome: 'dethroned', reason: 'lost_matchup', beatenBy: 'r3',
  topScore: 141.36, kingScore: 98.5, tiebreak: false, drops: [], bonus: null, announced: false, ...over,
}) as KothLedgerEntry

const drop = (playerName: string, position: string, status = 'dropped') => ({ playerId: playerName, playerName, position, status }) as KothLedgerEntry['drops'][number]
const DROPS = [[], [drop('J. Cruz', 'RB')], [drop('J. Cruz', 'RB'), drop('A. St. Brown', 'WR'), drop('Nobody', 'TE', 'skipped')]]
const BONUSES = [null, { rosterId: 'r2', points: 10, weeks: [5], round: null }, { rosterId: 'r2', points: 2.5, weeks: [], round: 1 }] as unknown as KothLedgerEntry['bonus'][]
const DECISIONS: Array<Partial<KothLedgerEntry>> = [
  { outcome: 'first_crown', kingBefore: null }, { outcome: 'first_crown', kingBefore: null, tiebreak: true },
  ...['won_matchup', 'tied_matchup', 'top_score', 'tied_top_score', 'bye'].map((reason) => ({ outcome: 'defended', reason, kingBefore: 'r2' }) as Partial<KothLedgerEntry>),
  ...['lost_matchup', 'outscored'].flatMap((reason) => [false, true].map((tiebreak) => ({ outcome: 'dethroned', reason, tiebreak }) as Partial<KothLedgerEntry>)),
  { outcome: 'vacated' }, { outcome: 'no_decision' },
]
const WHEN = [
  { over: { phase: 'regular' }, roundName: null },
  ...['Quarterfinal', 'Semifinal', 'Championship', 'Round 1', null].map((roundName) => ({ over: { phase: 'playoffs', round: 2 }, roundName })),
] as Array<{ over: Partial<KothLedgerEntry>; roundName: string | null }>

const posts = NAME_SETS.flatMap((names) => WHEN.flatMap(({ over, roundName }) => DECISIONS.flatMap((decision) => BONUSES.flatMap((bonus) =>
  DROPS.flatMap((drops) => (['faab', 'waivers', 'free_agents'] as KothReleaseKind[]).map((release) => {
    const e = entry({ ...over, ...decision, bonus, drops })
    return { names, body: kothWeekAnnouncement(e, namer(names), { roundName, release }) }
  }))))))
/** The post without the league's own names, which stay in whatever language they were typed. */
const withoutNames = (text: string, names: Record<string, string>) =>
  Object.values(names).concat('J. Cruz (RB)', 'A. St. Brown (WR)').sort((a, b) => b.length - a.length).reduce((out, name) => out.split(name).join('§'), text)

describe('the crown post in league chat', () => {
  it('🛑 reads in Spanish in every form the app can write, with the same names and numbers', () => {
    expect(new Set(posts.map((p) => p.body)).size).toBeGreaterThan(500)
    for (const { names, body } of posts) {
      const spanish = kothPostInSpanish(body)
      expect(spanish, body).not.toBeNull()
      const said = withoutNames(spanish!, names)
      expect(said, body).not.toMatch(ENGLISH)
      expect(said, body).not.toMatch(/undefined|null|\s{2}|\.\./)
      const facts = (text: string) => (text.match(/\d+(?:\.\d+)?/g) ?? []).sort()
      expect(facts(said), body).toEqual(facts(withoutNames(body, names)))
      for (const name of [...Object.values(names), 'J. Cruz (RB)', 'A. St. Brown (WR)']) expect(spanish!.includes(name), `${name} in ${body}`).toBe(body.includes(name))
    }
  })

  it('says it the way a person would', () => {
    const names = namer(NAME_SETS[0]!)
    expect(kothPostInSpanish(kothWeekAnnouncement(entry({ drops: DROPS[2], bonus: BONUSES[1] }), names))).toBe(
      '👑 Semana 4: la corona cambia de manos. Los Lobos perdió contra Xolos, y Ana FC es el nuevo Rey de la colina, con el mejor puntaje: 141.36. '
      + 'Los Lobos pierde a J. Cruz (RB), A. St. Brown (WR), que pasan a reclamos. Cualquiera puede pujar con FAAB, incluido Los Lobos. Ana FC suma +10 en la semana 5.')
    expect(kothPostInSpanish(kothWeekAnnouncement(entry({ phase: 'playoffs', outcome: 'defended', reason: 'won_matchup', kingBefore: 'r2', bonus: BONUSES[2] }), names, { roundName: 'Semifinal' }))).toBe(
      '👑 Semifinales: Ana FC sigue siendo el Rey de la colina. Ganó su enfrentamiento. Ana FC suma +2.5 en la próxima ronda de playoffs.')
  })

  it('crowns the season’s champion in Spanish', () => {
    for (const baseFormat of ['redraft', 'keeper'] as const) for (const reigns of [0, 1, 6]) for (const championName of ['Los Lobos', 'St. Ajax (B)']) {
      const body = kothChampionAnnouncement({ season: 2026, championName, reigns, rules: { baseFormat } })
      const spanish = kothPostInSpanish(body)
      expect(spanish, body).toContain(`${championName} gana el campeonato de 2026`)
      expect(withoutNames(spanish!, { championName }), body).not.toMatch(ENGLISH)
      expect(spanish!.includes(`${reigns} semana`)).toBe(reigns > 0)
    }
  })

  it('🛑 only touches the app’s own post, and only for a Spanish reader', () => {
    const body = kothWeekAnnouncement(entry({}), namer(NAME_SETS[0]!))
    const crown = { contentType: 'koth_crown', kothCrown: true }
    expect(leaguePostText(body, crown, 'es')).toBe(kothPostInSpanish(body))
    expect(leaguePostText(kothChampionAnnouncement({ season: 2026, championName: 'X', reigns: 1, rules: { baseFormat: 'redraft' } }), { contentType: 'koth_champion', kothChampion: true }, 'es')).toContain('gana el campeonato')
    for (const language of ['en', null, undefined]) expect(leaguePostText(body, crown, language)).toBe(body)
    // The same words typed by a member, and a post the commissioner has since edited, stay as they were written.
    expect(leaguePostText(body, null, 'es')).toBe(body)
    expect(leaguePostText(`${body} Nice one!`, crown, 'es')).toBe(`${body} Nice one!`)
    // A member's app cannot mark its own message as the crown post.
    const fake = sanitizeClientMessageMetadata({ ...crown, kothChampion: true, gifId: 'g' })
    expect(fake).toHaveProperty('gifId')
    expect(leaguePostText(body, fake, 'es')).toBe(body)
  })
})

describe('the crown card', () => {
  const rules = { ...KOTH_DEFAULT_RULES }
  const history = (['first_crown', 'defended', 'dethroned'] as const).map((outcome, i) => ({
    week: i + 1, phase: 'regular' as const, round: null, outcome, kingBefore: null, kingAfter: 'r1', kingName: 'Los Lobos', previousKingName: 'Ana FC', topScore: 1, drops: [],
  })) as unknown as KothHomeView['history']
  const games: Array<KothNextDefense | null> = [null, ...(['regular', 'playoffs'] as const).flatMap((phase) => (['game', 'bye', 'out', 'unset'] as const).flatMap((situation) =>
    [0, 1, 10].map((bonus) => ({ phase, week: phase === 'regular' ? 6 : null, roundName: phase === 'regular' ? null : situation === 'unset' ? null : 'Semifinal', situation, opponent: situation === 'game' ? { rosterId: 'r2', teamName: 'Ana FC' } : null, bonus }))))]
  const viewers = [null, { isKing: true, playsKing: false, isChampion: true }, { isKing: false, playsKing: true, isChampion: false }]
  const every: KothHomeView[] = games.flatMap((next) => viewers.flatMap((viewer) => (['matchup', 'top_score'] as const).flatMap((crownMode) => [0, 1, 3].flatMap((dropCount) =>
    [{ king: { rosterId: 'r1', teamName: 'Los Lobos', sinceWeek: 3 }, champion: null }, { king: null, champion: null }, { king: null, champion: { rosterId: 'r1', teamName: 'Los Lobos' } }].map((who) =>
      ({ rules: { ...rules, crownMode, dropCount, playoffDrops: true }, season: 2026, pastKings: [{ season: 2025, teamName: 'Ana FC', crownedAt: '' }], history, next, viewer, ...who }) as unknown as KothHomeView)))))

  it('🛑 has Spanish for every state, and the same English as before when nobody asks for Spanish', () => {
    expect(missingMessages(kothHomeMessages, 'es')).toEqual([])
    for (const view of every) {
      const text = kothHomeText(view, 'es')
      const said = [text.title, text.detail, text.you?.text, ...text.lines.flatMap((l) => [l.label, l.value])].filter(Boolean).join(' | ')
      expect(said).not.toMatch(ENGLISH)
      expect(kothHomeText(view, 'en')).toEqual(kothHomeText(view))
      expect(text.lines).toHaveLength(kothHomeText(view).lines.length)
    }
  })

  it('names the playoff rounds', () => {
    expect(['Quarterfinal', 'Semifinals', 'Championship', 'Round 2', 'Playoff round 3', 'La Grande'].map((n) => kothRoundName(n, 'es')))
      .toEqual(['Cuartos de final', 'Semifinales', 'Campeonato', 'Ronda 2', 'Ronda 3 de playoffs', 'La Grande'])
    expect(kothRoundName('Semifinal', 'en')).toBe('Semifinal')
  })

  beforeEach(() => { lang.value = 'es' })
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  it.each([true, false])('🛑 shows no English on the page (League tab: %s)', async (compact) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => every.find((v) => v.king && v.next?.situation === 'game' && v.viewer?.isKing) }) as Response))
    const { container } = render(<KingOfTheHillHomeCard leagueId="L1" compact={compact} />)
    expect((await screen.findByTestId('koth-home-title')).textContent).toBe('Los Lobos lleva la corona')
    expect(screen.getByTestId('koth-home').getAttribute('aria-label')).toBe('Rey de la colina')
    expect(container.textContent).toContain('Semana 1: Los Lobos ganó la primera corona.')
    expect(container.textContent!.replace(/([a-záéíóú.])([A-Z])/g, '$1 $2')).not.toMatch(ENGLISH)
  })

  it('marks the King’s score in the reader’s language', () => {
    const crown = { points: 10, perWeek: 10 }
    const { container, rerender } = render(<CrownBonusNote crown={crown as never} />)
    expect(container.textContent!.trim()).toBe('Rey +10 puntos de bono, incluidos en el puntaje')
    lang.value = 'en'
    rerender(<CrownBonusNote crown={{ ...crown, points: 0 } as never} />)
    expect(container.textContent!.trim()).toBe('King +10 bonus points this week')
  })
})
