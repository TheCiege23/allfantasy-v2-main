// @vitest-environment jsdom
/**
 * Every Career screen in Spanish: the ten tabs, the live board, the weekly story, the ring list and
 * trophy wall, the share cards, and "Your career here" inside one league.
 *
 * The check compares each screen with itself in English. A run of words that reads the same in both is
 * text nobody translated, so a new English sentence on any of these screens fails here by name.
 * Sample data starts with "Zz", so a league or manager name is never mistaken for one.
 */
import React from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push() {}, replace() {}, refresh() {}, prefetch() {} }),
  usePathname: () => '/core/career',
  useSearchParams: () => new URLSearchParams(),
}))
const lang = vi.hoisted(() => ({ language: 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: lang.language, t: (k: string) => k }),
  useLanguage: () => ({ language: lang.language, t: (k: string) => k }),
}))

import { AwardCabinetCard, AwardShareCard } from '@/components/career/AwardShareCard'
import { ShareCard } from '@/components/career/ShareCard'
import { WeeklyStory } from '@/components/core-app/career/WeeklyStory'
import { Career } from '@/components/core-app/screens/Career'
import { LeagueCareer } from '@/components/core-app/screens/LeagueCareer'
import { finalsNoteText } from '@/lib/core-app/careerFinals'
import { weeklyRecordsIn } from '@/lib/core-app/careerRecordBook'
import { careerSettingsText } from '@/lib/core-app/careerSettingsText'
import { careerAskMessages } from '@/lib/core-app/messages/careerAsks'
import { careerAwardMessages } from '@/lib/core-app/messages/careerAwards'
import { careerBriefMessages } from '@/lib/core-app/messages/careerBriefs'
import { careerMilestoneMessages } from '@/lib/core-app/messages/careerMilestones'
import { careerOverviewMessages } from '@/lib/core-app/messages/careerOverview'
import { careerPartMessages } from '@/lib/core-app/messages/careerParts'
import { careerRecordBookMessages } from '@/lib/core-app/messages/careerRecordBook'
import { careerShareCardMessages } from '@/lib/core-app/messages/careerShareCard'
import { careerTimelineMessages } from '@/lib/core-app/messages/careerTimeline'
import { careerWireMessages } from '@/lib/core-app/messages/careerWire'
import { decisionRecordMessages } from '@/lib/core-app/messages/decisionRecord'
import { leagueCareerFactMessages } from '@/lib/core-app/messages/leagueCareerFacts'
import { leagueCareerPageMessages } from '@/lib/core-app/messages/leagueCareerPage'
import { weeklyStoryMessages } from '@/lib/core-app/messages/weeklyStory'
import { headlinePrompt } from '@/lib/core-app/weeklyStoryModel'
import { missingMessages } from '@/lib/i18n/messages'
import * as F from './careerSpanishFixtures'

type Lang = 'en' | 'es'
const career = (l: Lang, s: ReturnType<typeof F.screenFor>, props: Record<string, unknown> = {}) => (
  <Career screen={s} nowIso={F.NOW.toISOString()} {...props} />
)

const VIEWS = ['overview', 'timeline', 'seasons', 'progress', 'peers', 'compare', 'records', 'awards', 'coverage', 'hall'] as const
const VARIANTS = ['full', 'filtered', 'nothing', 'thin'] as const

const SCREENS: Array<[string, (l: Lang) => React.ReactElement]> = [
  ...VIEWS.flatMap((v) => VARIANTS.map((variant): [string, (l: Lang) => React.ReactElement] => [`${v}, ${variant}`, (l) => career(l, F.screenFor(v, l, { variant }))])),
  ...(['title', 'award', 'milestone', 'draft', 'trade', 'rival', 'league'] as const).map(
    (kind): [string, (l: Lang) => React.ReactElement] => [`timeline of one kind: ${kind}`, (l) => career(l, F.screenFor('timeline', l, { kind }))],
  ),
  ['overview of one season', (l) => career(l, F.screenFor('overview', l, { variant: 'one-season' }))],
  ['trophy wall', (l) => career(l, F.screenFor('hall', l, { hallLayout: 'wall' }))],
  ['ring list', (l) => career(l, F.screenFor('hall', l, { hallLayout: 'list' }))],
  ['share preview', (l) => career(l, F.screenFor('share', l), { share: F.shareFor(l) })],
  ['share preview, nothing yet', (l) => career(l, F.screenFor('share', l, { variant: 'nothing' }), { share: null })],
  [
    'overview with the live board, story and decision record',
    (l) => career(l, F.screenFor('overview', l), { wire: F.wireFor(l), story: F.storyFor(l), decisionRecord: F.decisionFor() }),
  ],
  [
    'overview on a first visit',
    (l) =>
      career(l, F.screenFor('overview', l), {
        wire: F.wireFor(l, { firstVisit: true, comparisonPending: true, changes: [] }),
        story: F.storyFor(l, { wins: 1, losses: 0, ties: 0 }),
        decisionRecord: null,
      }),
  ],
  ['overview with nothing new', (l) => career(l, F.screenFor('overview', l), { wire: F.wireFor(l, { changes: [], windowCapped: false }) })],
  ['career card image', (l) => <ShareCard data={F.shareFor(l)!} language={l} />],
  ['award image', (l) => <AwardShareCard data={{ handle: 'ZzGuap', award: F.screenFor('awards', l).awards[0] }} language={l} />],
  [
    'award cabinet image',
    (l) => <AwardCabinetCard data={{ handle: 'ZzGuap', awards: F.screenFor('awards', l).awards, record: '1-0', titles: 4, seasons: 9 }} language={l} />,
  ],
  ...(['h2h', 'h2h-thin', 'chop', 'scores', 'none'] as const).map(
    (k): [string, (l: Lang) => React.ReactElement] => [
      `one league: ${k}`,
      (l) => <LeagueCareer data={F.leagueFor(k, F.leagueWords(l))} allLeaguesHref="/core/career" language={l} />,
    ],
  ),
]

/** Every piece of text a reader sees or hears: between tags, and in the attributes that carry words. */
function pieces(html: string): string[] {
  const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  const attrs = [...html.matchAll(/ (?:aria-label|title|alt|placeholder)="([^"]*)"/g)].map((m) => m[1])
  const text = html.replace(/<style[\s\S]*?<\/style>/g, '').split(/<[^>]+>/)
  return [...attrs, ...text].map((s) => decode(s).replace(/\s+/g, ' ').trim()).filter(Boolean)
}
const show = (l: Lang, el: (l: Lang) => React.ReactElement) => {
  lang.language = l
  return renderToStaticMarkup(el(l))
}
/** The words of a piece, without the made-up names ("Zz Tres"). */
const words = (s: string) => s.replace(/Zz(?: [A-Z])?\w*/g, '').match(/[A-Za-zÀ-ÿ]{2,}/g) ?? []

/** Written the same way in Spanish: brands, sports, format names, level names and words like "drafts". */
const SAME_IN_BOTH = new Set([
  'AllFantasy', 'ai', 'AF', 'Sleeper', 'ESPN', 'Yahoo', 'MFL', 'Fantrax', 'Fleaflicker', 'NFL', 'NBA',
  'Guillotine', 'Survivor', 'Playoffs', 'Drafts', 'pts', 'CC', 'Proven', 'Starter', 'zz', 'no', 'existe',
].map((w) => w.toLowerCase()))
const untranslated = (piece: string) => words(piece).filter((w) => !SAME_IN_BOTH.has(w.toLowerCase()))

/** English inside a line that is otherwise Spanish: everyday words, and dates written the English way. */
const ENGLISH_INSIDE =
  /\b(the|and|your|you|with|for|from|of|to|in|by|week|weeks|season|seasons|league|leagues|game|games|titles?|trades?|points|record|finish|wins?|loss|losses|more|best|yet|ago|last|first|every)\b|\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}\b/i
const englishInside = (ps: string[]) => [...new Set(ps.map((p) => p.replace(/Zz(?: [A-Z])?\w*/g, '')).filter((p) => ENGLISH_INSIDE.test(p)))]

beforeAll(() => vi.useFakeTimers({ now: F.NOW }))
afterAll(() => vi.useRealTimers())

describe('every Career screen in Spanish', () => {
  it.each(SCREENS)('%s has no English left', (_name, el) => {
    const en = new Set(pieces(show('en', el)))
    const es = pieces(show('es', el))
    expect(es.length).toBeGreaterThan(0)
    expect([...new Set(es.filter((p) => en.has(p) && untranslated(p).length > 0))]).toEqual([])
    expect(englishInside(es)).toEqual([])
  })

  it('would name a sentence nobody translated', () => {
    const el = () => <p title="Clear filters">Quitar filtros</p>
    const en = new Set(pieces(show('en', () => <p title="Clear filters">Clear filters</p>)))
    expect(pieces(show('es', el)).filter((p) => en.has(p) && untranslated(p).length > 0)).toEqual(['Clear filters'])
    expect(englishInside(['Zz Tres · 1 oct 2024', 'Zz Tres · Oct 1, 2024', '3 seasons en Zz Dos'])).toHaveLength(2)
  })

  it('has every sentence in every catalog', () => {
    const catalogs = {
      careerAskMessages, careerAwardMessages, careerBriefMessages, careerMilestoneMessages, careerOverviewMessages, careerPartMessages,
      careerRecordBookMessages, careerShareCardMessages, careerTimelineMessages, careerWireMessages, decisionRecordMessages,
      leagueCareerFactMessages, leagueCareerPageMessages, weeklyStoryMessages,
    }
    for (const [name, catalog] of Object.entries(catalogs)) expect({ name, missing: missingMessages(catalog as never, 'es') }).toEqual({ name, missing: [] })
  })

  it('keeps English for a language with no Career translation', () => {
    const [, el] = SCREENS[0]
    lang.language = 'vi'
    const other = renderToStaticMarkup(<Career screen={F.screenFor('overview', 'vi')} nowIso={F.NOW.toISOString()} />)
    expect(pieces(other)).toContain('Best seasons')
    expect(pieces(other)).not.toContain('Mejores temporadas')
    expect(pieces(show('en', el))).toContain('Best seasons')
  })
})

describe('the weekly story, card by card', () => {
  /** Opens the story and walks to the last card, collecting what each one says. */
  async function walk(l: Lang): Promise<string[]> {
    lang.language = l
    const said: string[] = []
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    const story = F.storyFor(l)
    const { container } = render(<WeeklyStory story={story} />)
    await act(async () => void fireEvent.click(container.querySelector('.af-cst-tile')!))
    for (let i = 0; i < story.cards.length; i++) {
      said.push(...pieces(container.innerHTML))
      const next = container.querySelector('.af-cst-zone--next')
      if (next) await act(async () => void fireEvent.click(next))
    }
    expect(container.textContent).toContain(`${story.cards.length} / ${story.cards.length}`)
    cleanup()
    vi.unstubAllGlobals()
    return said
  }

  it('has no English on any card, and reaches every kind of card', async () => {
    expect([...new Set(F.storyFor('es').cards.map((c) => c.kind))].sort()).toEqual(['award', 'cover', 'more', 'next', 'result', 'top-scorer', 'upset'])
    const en = new Set(await walk('en'))
    const es = await walk('es')
    expect([...new Set(es.filter((p) => en.has(p) && untranslated(p).length > 0))]).toEqual([])
    expect(englishInside(es)).toEqual([])
    expect(es).toEqual(expect.arrayContaining(['Cerrar historia', 'Tu mejor titular', 'Que cuente', 'Toca para continuar']))
  })
})

describe('what the stored English becomes', () => {
  it('rebuilds the weekly records and leaves names alone', () => {
    const stored = F.weeklyData()
    const es = weeklyRecordsIn(stored, 'es')
    const labels = es.records.map((r) => r.label)
    expect(labels).toContain('Semana con más puntos')
    expect(es.records.map((r) => r.key)).toEqual(stored.records.map((r) => r.key))
    expect(es.records.find((r) => r.key === 'rival-most')?.context).toContain('Zz Rival0')
    expect(weeklyRecordsIn(stored, 'en')).toBe(stored)
  })

  it('reads the finals note back with its counts', () => {
    const note = careerBriefMessages.en.finalsPartly('12,345', '20,000')
    expect(finalsNoteText(note, 'es')).toContain('12.345 de 20.000')
    expect(finalsNoteText(note, 'es')).toMatch(/^Las finales perdidas/)
    expect(finalsNoteText(note, 'en')).toBe(note)
    expect(finalsNoteText('A note from a newer version.', 'es')).toBe('A note from a newer version.')
  })

  it.each([
    ['DYNASTY · HALF PPR · 12 TEAM', 'DYNASTY · MEDIO PPR · 12 EQUIPOS'],
    ['REDRAFT · STANDARD · 10 TEAM', 'REDRAFT · ESTÁNDAR · 10 EQUIPOS'],
    ['SUPERFLEX · TEP', 'SUPERFLEX · TEP'],
  ])('settings tag %s', (stored, es) => {
    expect(careerSettingsText(stored, 'es')).toBe(es)
    expect(careerSettingsText(stored, 'en')).toBe(stored)
  })
})

describe('Chimmy’s cover line', () => {
  it('is asked for in Spanish only for a Spanish reader, from the same facts', () => {
    const story = F.storyFor('en')
    const en = headlinePrompt(story)
    const es = headlinePrompt(story, 'es')
    expect(en).not.toContain('Spanish')
    expect(es).toContain('Write the headline in Spanish')
    expect(es.replace(`${weeklyStoryMessages.es.writeIn}\n`, '')).toBe(en)
  })
})
