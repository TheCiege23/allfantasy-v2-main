/**
 * The import review step in Spanish, and its notes naming the button that is really there.
 *
 * Two things were wrong on this step. Notes told people to "re-run the import" while the button said
 * "Refresh preview", and most of the step stayed English with the site set to Spanish.
 *
 * The Spanish check compares the SAME screen in both languages: any words that read the same in both,
 * other than the names below, were never translated. A sentence added later in English only fails here
 * without anyone having to list it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ language: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => ({
  ...(await original<object>()),
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k }),
}))
vi.mock('@/lib/analytics/client', () => ({ sendProductAnalyticsBeacon: vi.fn() }))
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}))
const fetchImportPreview = vi.fn()
vi.mock('@/lib/league-import/LeagueCreationImportSubmissionService', () => ({
  discoverProviderLeagues: async () => ({ ok: false, error: 'no discovery' }),
  submitImportCreation: vi.fn(),
  fetchImportPreview: (...a: unknown[]) => fetchImportPreview(...a),
}))
vi.mock('@/components/league/LeagueTypeConfirm', () => ({ default: () => null }))

import { EspnTeamCodeVerify } from '@/components/core-app/import/EspnTeamCodeVerify'
import ImportV4 from '@/components/core-app/screens/ImportV4'
import { ImportOtherHalfPicker } from '@/components/import/ImportOtherHalfPicker'
import { ImportReviewPanel } from '@/components/import/ImportReviewPanel'
import { ImportRookieDraftQuestion } from '@/components/import/ImportRookieDraftQuestion'
import { importReviewPanel, reviewText } from '@/lib/i18n/import-review-copy'
import { espnTeamCode, importBlockedReasons, importReviewStep } from '@/lib/i18n/import-review-step-copy'
import { importCopy } from '@/lib/i18n/importMessages'
import { missingMessages } from '@/lib/i18n/messages'
import { buildImportReview } from '@/lib/league-import/review/buildImportReview'
import type { ImportReview, ImportReviewPreviewInput } from '@/lib/league-import/review/types'

type Manager = ImportReviewPreviewInput['managers'][number]
const manager = (rosterId: string, teamName: string, displayName: string, over: Partial<Manager> = {}): Manager => ({
  rosterId, teamName, displayName, players: [], starters: [], reserve: [], taxi: [], ...over,
})

/** A dynasty league with something wrong in every way the review can report. */
function troubled(): ImportReviewPreviewInput {
  return {
    league: { name: 'Los Primos', sport: 'NFL', season: 2026, teamCount: 8, settings: { ppr: true, superflex: true } },
    managers: [
      manager('1', 'Night Owls', 'Alicia', { players: ['p1', 'p2', 'p3', 'p4'], starters: ['p1'], reserve: ['p3'] }),
      manager('2', 'Tribal Beef', '', { players: ['p5', 'p6', 'p7', 'p8'], starters: ['p5'] }),
      manager('3', '', 'Beto', { players: ['p9'] }),
      manager('4', 'Gridiron Gang', 'Carla'),
    ],
    rosterPositions: ['QB', 'SUPER_FLEX', 'BN', 'IR'],
    formatSummary: { detectedFormat: 'Dynasty', unsupportedPositions: ['BN'] },
    playerMap: {
      p1: { name: 'Alpha Uno', position: 'QB', team: 'BUF' },
      p2: { name: 'Bravo Dos', position: 'RB', team: 'KC' },
      p3: { name: 'Charlie Tres', position: 'WR', team: 'DAL' },
    },
    draftPickCount: 12,
    matchupWeeks: 0,
    dataQuality: undefined,
    reviewFacts: {
      rosterSize: 3, isDynasty: true, isKeeper: true, scoringFormat: 'half_ppr', scoringRuleCount: 0,
      regularSeasonLength: 14, playoffStartWeek: 15, tradeDeadlineWeek: 11, tradedPickCount: 4,
      waiverType: 'faab', faabBudget: 100, taxiSlots: 3, failedRosterTeamIds: ['4'], leagueScoring: 'ppr',
    },
  } as ImportReviewPreviewInput
}

const review = (over: Partial<Parameters<typeof buildImportReview>[0]> = {}): ImportReview =>
  buildImportReview({
    platform: 'sleeper',
    preview: troubled(),
    playerMatches: { p1: true, p2: false, p3: true },
    canonical: {
      warnings: [
        { code: 'concept_unmapped', metadata: { rawConcept: 'Kraken' } },
        { code: 'specialty_partial' },
        { code: 'scoring_preset_inferred' },
        { code: 'scoring_rule_collision', metadata: { statKeys: ['rec_td'] } },
      ],
    } as never,
    previous: {
      lastImportedAt: '2026-10-01T00:00:00Z',
      teams: [
        { teamId: '1', teamName: 'Early Birds', ownerName: 'Alicia' },
        { teamId: '2', teamName: 'Tribal Beef', ownerName: 'Dora' },
        { teamId: '9', teamName: 'Gone Fishing', ownerName: 'Elio' },
      ],
      rosters: { '1': ['p1', 'p77'], '2': ['p5', 'p6', 'p7', 'p8'] },
      settings: { teamCount: 10, scoringFormat: 'half', isDynasty: false, regularSeasonLength: 13, rosterPositions: ['QB'] },
    } as never,
    ...over,
  })

/** Everything a reader sees or hears: text, box hints, spoken labels and tooltips. */
function wordsIn(root: HTMLElement): string[] {
  const out: string[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) out.push(walker.currentNode.textContent ?? '')
  for (const el of root.querySelectorAll('[aria-label],[placeholder],[title]'))
    for (const a of ['aria-label', 'placeholder', 'title']) out.push(el.getAttribute(a) ?? '')
  return out.map((s) => s.trim()).filter((s) => /\p{L}{2,}/u.test(s))
}

/** League, team and player names, and the football words Spanish readers use as they are. */
const SAME_IN_BOTH = new Set([
  'Los Primos', 'Night Owls', 'Tribal Beef', 'Gridiron Gang', 'Gone Fishing', 'Alicia', 'Beto', 'Carla',
  'Alpha Uno', 'Bravo Dos', 'Charlie Tres', 'BUF', 'KC', 'DAL', 'QB', 'RB', 'WR', 'IR',
  'RB · KC · Night Owls', 'Sleeper', 'ESPN', 'Fleaflicker', 'Superflex', 'TE premium', 'Taxi', 'K9X2',
  // League types on the picker.
  'Redraft', 'Keeper', 'Best Ball', 'Devy', 'Campus to Canton (C2C)', 'Campus to Canton', 'Guilly', 'Survivor',
  'Big Brother', 'Zombie', 'Survivor Guilly', 'EFL',
])

function untranslated(show: () => HTMLElement): string[] {
  h.language = 'en'
  const english = new Set(wordsIn(show()))
  cleanup()
  h.language = 'es'
  const spanish = wordsIn(show())
  cleanup()
  expect(english.size).toBeGreaterThan(0)
  return [...new Set(spanish.filter((s) => english.has(s) && !SAME_IN_BOTH.has(s)))]
}

const showPanel = (r: ImportReview, props: object = {}) => {
  const { container } = render(<ImportReviewPanel review={r} provider="sleeper" onConfirm={vi.fn()} onRerun={vi.fn()} onBack={vi.fn()} {...props} />)
  return container
}

beforeEach(() => {
  h.language = 'en'
  fetchImportPreview.mockReset()
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ auths: [] }) })))
})
afterEach(cleanup)

describe('the import review in Spanish', () => {
  it('every message has a Spanish version', () => {
    for (const catalog of [importReviewPanel, importReviewStep, espnTeamCode, importBlockedReasons])
      expect(missingMessages(catalog as never, 'es')).toEqual([])
  })

  it('leaves no English on the panel, with every warning, a roster and the changes open', () => {
    const r = review()
    // The league really does trigger the whole list, so the comparison below covers it.
    expect(new Set(r.warnings.map((w) => w.code))).toEqual(
      new Set([
        'fewer_teams_than_declared', 'team_no_owner', 'team_name_missing', 'roster_fetch_failed', 'roster_size_mismatch',
        'players_unmatched', 'unsupported_roster_slots', 'unsupported_concept', 'specialty_format_partial',
        'scoring_preset_assumed', 'scoring_rule_collision',
      ]),
    )
    expect(r.changes?.items.length).toBeGreaterThan(6)
    expect(
      untranslated(() => {
        const root = showPanel(r)
        for (const b of root.querySelectorAll<HTMLElement>('button[aria-expanded="false"]')) fireEvent.click(b)
        return root
      }),
    ).toEqual([])
  })

  it('leaves no English when no teams came, or when players were not checked', () => {
    const none = review({ preview: { ...troubled(), managers: [] }, previous: null, canonical: null })
    expect(none.warnings.map((w) => w.code)).toContain('no_teams')
    expect(untranslated(() => showPanel(none))).toEqual([])

    const unchecked = review({ playerMatches: null, previous: null, canonical: null })
    expect(unchecked.warnings.map((w) => w.code)).toContain('player_matching_unchecked')
    expect(untranslated(() => showPanel(unchecked))).toEqual([])
  })

  it('keeps an older server’s review readable: English when it sent no Spanish', () => {
    const old = JSON.parse(JSON.stringify(review()), (key, value) => (key === 'es' ? undefined : value)) as ImportReview
    h.language = 'es'
    showPanel(old)
    expect(screen.getByText('Tribal Beef has no owner')).toBeInTheDocument()
    expect(screen.getByText('Revisa la importación')).toBeInTheDocument()
  })

  it('answers the two extra questions and the ESPN code in Spanish', async () => {
    expect(
      untranslated(
        () => render(<ImportRookieDraftQuestion season={2026} platformLabel="Sleeper" fromPlatform={null} value={null} onChange={vi.fn()} />).container,
      ),
    ).toEqual([])
    expect(
      untranslated(
        () => render(<ImportOtherHalfPicker sport="NFL" value={{ kind: 'later' }} onChange={vi.fn()} load={() => new Promise(() => {})} />).container,
      ),
    ).toEqual([])

    h.language = 'es'
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, code: 'K9X2', found: false }))))
    render(<EspnTeamCodeVerify leagueInput="123456" onVerified={vi.fn()} />)
    await screen.findByText('K9X2')
    fireEvent.click(screen.getByTestId('espn-team-code-check'))
    expect(await screen.findByText(/Todavía no vemos K9X2/)).toBeInTheDocument()
  })
})

describe('a note that sends someone to the refresh button uses its real name', () => {
  const WARNINGS = ['no_teams', 'roster_fetch_failed', 'player_matching_unchecked']
  const all = () => [
    ...review({ preview: { ...troubled(), managers: [] } }).warnings,
    ...review({ playerMatches: null }).warnings,
  ]

  it.each([['en'], ['es']])('in %s', (language) => {
    h.language = language
    const name = importCopy(language === 'es').refreshPreview
    showPanel(review({ preview: { ...troubled(), managers: [] } }))
    expect(screen.getByTestId('import-review-rerun').textContent?.trim()).toBe(name)
    expect(screen.getByText(new RegExp(language === 'es' ? 'marcado «por corregir»' : 'marked “must fix”')).textContent).toContain(name)

    for (const code of WARNINGS) {
      const warning = all().find((w) => w.code === code)!
      expect(reviewText(warning, language).detail, code).toContain(name)
    }
  })

  it('and none of them says "re-run" any more', () => {
    for (const w of all()) expect(w.detail).not.toMatch(/re-run/i)
    for (const text of Object.values(importReviewPanel.en)) if (typeof text === 'string') expect(text).not.toMatch(/re-run/i)
  })
})

describe('the whole review step on the import screen', () => {
  const preview = (over: object = {}) => ({
    league: { name: 'Los Primos' },
    managers: [
      { rosterId: '1', teamName: 'Night Owls', displayName: 'Alicia' },
      { rosterId: '2', teamName: 'Tribal Beef', displayName: 'Beto', isCommissionerTeam: true },
      ...Array.from({ length: 10 }, (_, i) => ({ rosterId: `x${i}`, teamName: 'Gridiron Gang', displayName: 'Carla' })),
    ],
    review: review(),
    dataQuality: {
      coverageSummary: [
        { key: 'currentRosters', state: 'full', count: 12 },
        { key: 'currentSchedule', state: 'missing', count: null },
        { key: 'tradeHistory', state: 'partial', count: 3 },
        { key: 'previousSeasons', state: 'full', count: 2 },
        { key: 'historicalRosterSnapshots', state: 'partial', pendingHistory: true, count: null },
      ],
      coverageNarrative: {
        sentence: 'We could not bring over schedule from this platform yet.',
        missing: ['currentSchedule'],
        partial: ['tradeHistory'],
      },
    },
    ...over,
  })

  async function step(provider: string, data: object, act?: (section: HTMLElement) => void) {
    fetchImportPreview.mockResolvedValue({ ok: true, data })
    render(<ImportV4 defaultProvider={provider as never} initialLeagueSourceId="206154" />)
    const section = (await screen.findByTestId('import-commit')).closest('section')!
    act?.(section)
    const words = wordsIn(section)
    cleanup()
    return words
  }

  async function leftover(provider: string, data: () => object, act?: (section: HTMLElement) => void) {
    h.language = 'en'
    const english = new Set(await step(provider, data(), act))
    h.language = 'es'
    const spanish = await step(provider, data(), act)
    expect(english.size).toBeGreaterThan(30)
    return [...new Set(spanish.filter((s) => english.has(s) && !SAME_IN_BOTH.has(s)))]
  }

  it('Fleaflicker: coverage, team choice, commissioner box and buttons', async () => {
    expect(await leftover('fleaflicker', () => preview({ commissionerConfirmable: true }))).toEqual([])
  })

  it('ESPN: who runs the league, before and after answering', async () => {
    const blocked = () => preview({ importable: false, importBlockedReason: importBlockedReasons.en.teamNotProven })
    expect(await leftover('espn', blocked)).toEqual([])
    for (const answer of ['member', 'me'])
      expect(
        await leftover('espn', blocked, (section) => fireEvent.click(section.querySelector(`input[value="${answer}"]`)!)),
        answer,
      ).toEqual([])
  })

  it('ESPN: the reason a league cannot be imported', async () => {
    h.language = 'es'
    const words = await step('espn', { league: { name: 'Los Primos' }, importable: false, importBlockedReason: importBlockedReasons.en.teamNotProven })
    expect(words).toContain(importBlockedReasons.es!.teamNotProven)
  })

  it('knows the server’s own sentences word for word', () => {
    const gate = readFileSync(join(process.cwd(), 'lib/league-import/commissionerGate.ts'), 'utf8').replace(/['"`]\s*\+\s*['"`]/g, '').replace(/\\'/g, "'")
    for (const sentence of [importBlockedReasons.en.wrongAccount, importBlockedReasons.en.teamNotProven]) expect(gate).toContain(sentence)
  })
})
