import React from 'react'
import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * Rankings in Spanish: the four scopes, Compare, "How ranking works", the career & import tab and the
 * power panel's engine phrases. Each view is drawn in both languages from the same data; a phrase that
 * reads the same in both must be a name, a figure or a word Spanish shares.
 */
const h = vi.hoisted(() => ({ language: 'en', query: '', answers: {} as Record<string, unknown> }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: h.language }),
  useLanguage: () => ({ language: h.language, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))
vi.mock('next-auth/react', () => {
  const session = { user: { name: 'Zz Reader' } }
  return { useSession: () => ({ data: session, status: 'authenticated' }) }
})
vi.mock('next/navigation', () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }
  return { useRouter: () => router, usePathname: () => '/core/rankings', useSearchParams: () => new URLSearchParams(h.query) }
})
vi.mock('@/components/core-app/rankings/power/PowerRankingsPanel', () => ({ default: () => null }))

import { data } from '@/app/e2e/rankings-guide/sampleData'
import { Rankings } from '@/components/core-app/screens/Rankings'
import { RankingsCompare } from '@/components/core-app/screens/RankingsCompare'
import { RankingsFaq } from '@/components/core-app/screens/RankingsFaq'
import AfRankingsPage from '@/components/rankings/AfRankingsClient'
import { LegacyRankingsImportPanel } from '@/components/rankings/LegacyRankingsImportPanel'
import OverviewInsights from '@/components/legacy/OverviewInsights'
import OverviewLanes from '@/components/legacy/OverviewLanes'
import OverviewReportCard from '@/components/legacy/OverviewReportCard'
import { careerRankTabMessages } from '@/lib/core-app/messages/careerRankTab'
import { legacyImportPanelMessages } from '@/lib/core-app/messages/legacyImportPanel'
import { legacyOverviewMessages } from '@/lib/core-app/messages/legacyOverview'
import { powerPanelMessages } from '@/lib/core-app/messages/powerPanel'
import { rankTableMessages } from '@/lib/core-app/messages/rankTable'
import { rankingsCompareMessages } from '@/lib/core-app/messages/rankingsCompare'
import { rankingsDataMessages } from '@/lib/core-app/messages/rankingsData'
import { rankingsFaqMessages } from '@/lib/core-app/messages/rankingsFaq'
import { rankingsScoreMessages } from '@/lib/core-app/messages/rankingsScore'
import { rankingsScreenMessages } from '@/lib/core-app/messages/rankingsScreen'
import { changeName, driverEvidence, driverFigure, driverName, luckLine, powerText } from '@/lib/core-app/powerPanelText'
import { translationsEsParity } from '@/lib/i18n/translations-es-parity'
import { missingMessages, translateKnown, type Catalog, type Messages } from '@/lib/i18n/messages'
import { buildImportProgressView } from '@/lib/import/importProgressView'
import { roadmapLanguageRule } from '@/lib/legacy/shareCaptionLanguage'
import { LegacyProviderImportHelp, LEGACY_PROVIDER_IDS } from '@/lib/legacy-import-settings'
import { computeCompositeProfile, type LeagueRecord } from '@/lib/legacy/overview-scoring'
import { RANK_LEVELS } from '@/lib/rank/levels'
import type { RankingsData } from '@/lib/core-app/rankings'
import { getAiScoreDescriptor } from '@/lib/rank/tier-theme'
import { buildDynastyRoadmapRequest } from '@/lib/rankings-engine/dynastyRoadmapRequest'

const CATALOGS: Record<string, unknown> = {
  careerRankTabMessages, legacyImportPanelMessages, legacyOverviewMessages, powerPanelMessages, rankTableMessages,
  rankingsCompareMessages, rankingsDataMessages, rankingsFaqMessages, rankingsScoreMessages, rankingsScreenMessages,
}

/** Everything a reader sees or hears: text, labels, hints. */
const phrases = (root: ParentNode) =>
  new Set(
    [...root.querySelectorAll('*:not(style):not(script)')]
      .flatMap((el) => [
        ...[...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent ?? ''),
        ...['aria-label', 'title', 'placeholder', 'data-label'].map((a) => el.getAttribute(a) ?? ''),
      ])
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter((s) => /[A-Za-z]{3}/.test(s)),
  )
/** The seven tiers as the loader builds them (`buildLadder`), from the same ladder. */
const LADDER = [...new Set(RANK_LEVELS.map((l) => l.tierGroup))].map((group) => {
  const rows = RANK_LEVELS.filter((l) => l.tierGroup === group)
  return { group, tier: rows[0].tier, firstLevel: rows[0].level, lastLevel: rows[rows.length - 1].level, minXp: rows[0].minXp, levels: rows.map((r) => r.name) }
}) as unknown as RankingsData['ladder']
const LEVELS = RANK_LEVELS.flatMap((l) => [l.name, l.tier])
/** Level and tier names, brands, and words the two languages share. */
const SHARED = new RegExp(
  `^(?:[^A-Za-z]*(?:${[...new Set([...LEVELS, 'Playoff', 'Champion', 'Dynasty', 'Rookie', 'Redraft', 'Keeper', 'Playoffs', 'Chimmy', 'Rating', 'Provisional', 'Total', 'Top', 'NFL', 'NBA', 'PPR', 'PPG', 'TEP', 'DEF', 'MFL', 'ESPN', 'Yahoo', 'Fantrax', 'Sleeper', 'Fleaflicker', 'MyFantasyLeague', 'AllFantasy', 'robot', 'pts', 'Best ball', 'PLAYOFFS', 'Nov'])]
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')})[^A-Za-z]*)+$`,
)
const invented = (s: string) => /Zz|Sample|zz_/.test(s) || /^(Profile → username|fantasy\.espn\.com\/\S+)$/.test(s)
const digits = (root: ParentNode) => (root.textContent ?? '').replace(/(\d)[.,](?=\d{3}(?!\d))/g, '$1').match(/\d+/g) ?? []

async function both(el: (language: string) => React.ReactElement, act: (root: HTMLElement) => Promise<void> | void = () => {}) {
  const out: Record<string, { said: Set<string>; digits: string[] }> = {}
  for (const language of ['en', 'es']) {
    h.language = language
    const { container } = render(el(language))
    await act(container)
    out[language] = { said: phrases(container), digits: digits(container) }
    cleanup()
  }
  return { untranslated: [...out.es.said].filter((s) => out.en.said.has(s) && !SHARED.test(s) && !invented(s)), en: out.en, es: out.es }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  h.language = 'en'
  h.query = ''
})

describe('the wording', () => {
  it.each(Object.keys(CATALOGS))('%s is complete in Spanish', (name) => {
    expect(missingMessages(CATALOGS[name] as Catalog<Messages>, 'es')).toEqual([])
  })
})

describe('the screens say nothing in English to a Spanish reader', () => {
  const scopes = [['global', 'mid'], ['global', 'top'], ['global', 'none'], ['portfolio', 'mid'], ['league', 'mid'], ['class', 'mid']] as const
  it.each(scopes)('%s, %s', async (scope, you) => {
    const seen = await both((l) => <Rankings data={data(you, null, scope, l)} language={l} />)
    expect(seen.es.said.size).toBeGreaterThan(25)
    expect(seen.untranslated).toEqual([])
  })

  it('How ranking works, with the same numbers', async () => {
    const faq = (l: string) => ({ ...data('mid', null, 'global', l), ladder: LADDER }) as never
    const seen = await both((l) => <RankingsFaq data={faq(l)} language={l} />)
    expect(seen.untranslated).toEqual([])
    // Spanish may order a sentence's figures differently; none is added, dropped or changed.
    expect([...seen.es.digits].sort()).toEqual([...seen.en.digits].sort())
  })

  it.each(['managers', 'leagues', 'teams', 'players'] as const)('Compare: %s before anything is chosen', async (kind) => {
    const blank = {
      leagues: { signedIn: true, options: [{ key: 'a', label: 'Zz A' }], a: null, b: null },
      teams: { leagues: [{ id: 'l', name: 'Zz L' }], leagueId: null, leagueName: null, teams: [], a: null, b: null, reason: null },
      players: { position: null, qa: '', qb: 'zz_', a: null, b: null, matchesA: [], matchesB: [], compareHref: null },
    } as Record<string, unknown>
    const seen = await both((l) => (
      <RankingsCompare kind={kind} result={null} query="" leagues={blank.leagues as never} teams={blank.teams as never} players={blank.players as never} language={l} />
    ))
    expect(seen.untranslated).toEqual([])
  })
})

/* ── The career & import tab ─────────────────────────────────────────────────── */

const RANK = { careerTier: 4, careerTierName: 'Pro Bowl', careerLevel: 13, careerXp: '45200', aiReportGrade: 'B+', aiScore: 88, aiInsight: 'Import your leagues to unlock your Chimmy insight.', winRate: 55.4, playoffRate: 48.2, championshipCount: 3, seasonsPlayed: 6, totalWins: 210, totalLosses: 160, totalTies: 2, playoffAppearances: 14, importedAt: '2026-11-14T05:40:00.000Z' }
const played = (o: Partial<LeagueRecord>): LeagueRecord => ({ league_id: 'x', type: 'redraft', scoring: 'ppr', team_count: 12, wins: 8, losses: 6, is_champion: false, made_playoffs: true, ...o })
const many = (count: number, o: Partial<LeagueRecord>, titles = 0, playoffs = count) => Array.from({ length: count }, (_, i) => played({ ...o, is_champion: i < titles, made_playoffs: i < playoffs }))
const hard = { type: 'dynasty', is_sf: true, is_tep: true, team_count: 14 }
/** One career per headline, tag, strength and next edge the report can print. */
const CAREERS: Record<string, LeagueRecord[]> = {
  elite: [...many(12, { ...hard, wins: 12, losses: 2 }, 8), ...many(12, { wins: 12, losses: 2 }, 6)],
  strong: many(25, { ...hard, wins: 13, losses: 1, specialty_format: 'guillotine' }, 2),
  tested: many(4, { ...hard, wins: 7, losses: 7 }, 1, 2),
  momentum: many(10, { wins: 9, losses: 5 }, 1, 8),
  titles: [played({ is_champion: true, wins: 4, losses: 10 }), played({ wins: 3, losses: 11, made_playoffs: false })],
  starting: many(1, { wins: 2, losses: 12 }, 0, 0),
  volume: [...many(60, { wins: 6, losses: 8 }, 0, 20), ...many(2, { specialty_format: 'survivor', wins: 5, losses: 9 }, 0, 0)],
}

describe('the career & import tab', () => {
  const answer = (answers: Record<string, unknown>) =>
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const hit = Object.entries(answers).find(([path]) => String(url).startsWith(path))?.[1]
      return hit === undefined ? Response.json({}, { status: 500 }) : Response.json(hit)
    }))
  const settled = async (root: HTMLElement) => {
    await waitFor(() => expect(root.textContent).not.toMatch(/Loading your rank|Cargando tu nivel/))
  }
  const full = { imported: true, tier: 'All-Pro', level: 13, xpTotal: 45200, rank: RANK, legacyUsername: 'zz_reader' }
  const job = { status: 'running', progress: 40, seasonsCompleted: 2, totalSeasons: 4, totalLeaguesSaved: 9, lastRankLevel: 8, lastXpTotal: 15200, seasons: [], currentSeason: 2024 }

  it.each([
    ['a ranked manager', '', { '/api/user/rank': full }],
    ['nothing imported', '', { '/api/user/rank': { imported: false, rank: null } }],
    ['a rank still being worked out', '', { '/api/user/rank': { imported: true, rank: null } }],
    ['just back from an import', 'imported=true', { '/api/user/rank': full }],
    ['an import running', 'jobId=1', { '/api/user/rank': full, '/api/leagues/import/progress': { ...job, message: 'Importing the 2024 season…' } }],
    ['an import that stopped', 'jobId=1', { '/api/user/rank': full, '/api/leagues/import/progress': { ...job, stage: 'failed', retryable: true, message: 'The provider interrupted this import. Completed seasons were kept, and you can retry safely.' } }],
    ['a rank that could not be read', 'imported=true', {}],
  ])('%s', async (_name, query, answers) => {
    h.query = query
    answer(answers)
    const seen = await both(() => <AfRankingsPage />, settled)
    expect(seen.untranslated).toEqual([])
  })

  it('every import sentence the server can send', () => {
    const base = { progress: 10, currentSeason: null, totalSeasons: 4, seasonsCompleted: 1, seasonStatuses: [] as string[] }
    const sent = [
      { ...base, status: 'error' }, { ...base, status: 'complete' }, { ...base, status: 'running', progress: 95 },
      { ...base, status: 'running', seasonStatuses: ['processing'] }, { ...base, status: 'running' }, { ...base, status: 'queued' },
    ].map((x) => buildImportProgressView(x).message)
    expect(new Set(sent).size).toBe(6)
    for (const message of sent) expect(translateKnown(careerRankTabMessages, message, 'es'), message).not.toBe(message)
  })

  it('every score word', () => {
    for (const score of [95, 86, 79, 73, 66, 59, 10]) {
      const word = getAiScoreDescriptor(score)
      if (word !== 'Estable') expect(translateKnown(careerRankTabMessages, word, 'es'), word).not.toBe(word)
    }
  })

  it.each(Object.keys(CAREERS))('the report card for a career that is: %s', async (name) => {
    const profile = computeCompositeProfile(CAREERS[name])
    const seen = await both(
      () => (
        <>
          <OverviewReportCard profile={profile} tierLevel={4} />
          <OverviewInsights profile={profile} lanes={profile.lanes} onTabChange={() => {}} />
          <OverviewLanes lanes={profile.lanes} />
        </>
      ),
      (root) => {
        fireEvent.click(root.querySelector('button')!)
        fireEvent.click([...root.querySelectorAll('button')].find((b) => /per-format|por formato/.test(b.textContent ?? ''))!)
      },
    )
    expect(seen.untranslated).toEqual([])
    expect([...seen.es.digits].sort()).toEqual([...seen.en.digits].sort())
  })

  it('the import form, its statuses and its refusals', async () => {
    const statuses = ['failed', 'completed', 'running', 'queued', 'not_started']
    answer({ '/api/user/legacy-import-status': { providers: Object.fromEntries(['sleeper', 'yahoo', 'espn', 'mfl', 'fantrax'].map((id, i) => [id, { importStatus: statuses[i] }])) } })
    const seen = await both(
      () => <LegacyRankingsImportPanel onImportSuccess={() => {}} variant="dashboard" />,
      async (root) => {
        await waitFor(() => expect(root.querySelector('input')).toBeTruthy())
        fireEvent.change(root.querySelector('input')!, { target: { value: 'zz_user' } })
        fireEvent.click([...root.querySelectorAll('button')].find((b) => /Import from|Importar desde/.test(b.textContent ?? ''))!)
        await waitFor(() => expect(root.textContent).toMatch(/not found|No encontramos/))
      },
    )
    expect(seen.untranslated).toEqual([])
  })

  it.each(LEGACY_PROVIDER_IDS)('the help for %s', async (id) => {
    expect((await both(() => <LegacyProviderImportHelp providerId={id} />)).untranslated).toEqual([])
  })
})

/* ── The power panel ─────────────────────────────────────────────────────────── */

describe('the panel’s own labels', () => {
  const labels = Object.entries(translationsEsParity).filter(([key]) => key.startsWith('powerRankingsPage.'))

  it('use the words the rest of Rankings uses, and no engineering ones', () => {
    expect(labels.length).toBeGreaterThan(100)
    // «mánager», «plantilla», «clasificación»: "Power rankings" stays, as the product's name.
    const off = labels.filter(([, text]) => /\bmanagers?\b|roster|workers?\b|\bcolas?\b|\bhub\b|trabajos|(?<!power )rankings/i.test(text))
    expect(off).toEqual([])
  })
})

describe('the ranking engine’s phrases', () => {
  const engine = readFileSync('lib/rankings-engine/league-rankings-v2.ts', 'utf8')
  const labels = [...engine.slice(engine.indexOf('const DRIVER_LABELS'), engine.indexOf('function buildRankChangeDrivers')).matchAll(/^\s+([a-z_]+): '([^']+)'/gm)].map((x) => ({ id: x[1], label: x[2] }))
  const quoted = (field: string) => [...engine.matchAll(new RegExp(`^\\s+${field}: (?:'((?:[^'\\\\]|\\\\.)*)'|"([^"]*)"),$`, 'gm'))].map((x) => (x[1] ?? x[2]).replace(/\\'/g, "'"))

  it('names every driver', () => {
    expect(labels.length).toBeGreaterThanOrEqual(19)
    for (const d of labels) {
      expect(changeName(d, 'en'), d.id).toBe(d.label)
      expect(changeName(d, 'es'), d.id).not.toBe(d.label)
      expect(driverName(d.id, 'es'), d.id).not.toBe(driverName(d.id, 'en'))
    }
  })

  it('knows every next step, reason and piece of advice', () => {
    const steps = quoted('why')
    const advice = quoted('suggestedAction')
    expect([steps.length, advice.length]).toEqual([6, 9])
    const actions = engine.slice(engine.indexOf('function generateNextActions'), engine.indexOf('function validateDrivers'))
    const titles = [...actions.matchAll(/title: (?:'([^']+)'|"([^"]+)")/g)].map((x) => x[1] ?? x[2])
    expect(titles).toHaveLength(6)
    for (const line of [...steps, ...advice, ...titles]) expect(powerText(line, 'es'), line).not.toBe(line)
  })

  it('rebuilds the luck line around the engine’s own figure', () => {
    const frame = { trigger: 'luck_negative_general', subtext: 'Your expected record is 5-1 — the wins will come.' }
    expect(luckLine(frame, 'en')).toBe(frame.subtext)
    expect(luckLine(frame, 'es')).toBe('Tu récord esperado es 5-1: las victorias llegarán.')
    expect(luckLine({ trigger: 'default', subtext: 'Your scores and record are tracking close to expectations.' }, 'es')).toBe('Tus puntos y tu récord van más o menos como se esperaba.')
    expect(luckLine({ trigger: 'new_one', subtext: 'Zz unknown.' }, 'es')).toBe('Zz unknown.')
    expect(luckLine(null, 'es')).toBe('Aún no hay más datos sobre la suerte de este equipo.')
  })

  it('shows a figure with its unit, and never a placeholder the engine left at zero', () => {
    expect(driverFigure(85, 'percentile', 'en')).toBe('85 percentile')
    expect(driverFigure(-3, 'game streak', 'es')).toBe('racha de 3 partidos')
    expect(driverEvidence({ starterPPG: 0, starterPPGDelta: 0, psPercentile: 85 }, 'en')).toBe('Starter strength percentile: 85')
    expect(driverEvidence({ rosterExposureByPos: { QB: 1 } }, 'es')).toBe('Señal del cálculo de la clasificación.')
  })
})

describe('the 3-5 year plan', () => {
  it('is asked for in the reader’s language, and an English request is unchanged', () => {
    const team = { composite: 70, totalRosterValue: 1, positionValues: {}, rosterExposure: {} }
    expect(buildDynastyRoadmapRequest(team, { language: 'es' })).toMatchObject({ language: 'es' })
    expect(buildDynastyRoadmapRequest(team, { language: 'en' })).toEqual(buildDynastyRoadmapRequest(team, {}))
    expect(roadmapLanguageRule('en')).toBe('')
    expect(roadmapLanguageRule('es')).toMatch(/Latin American Spanish/)
  })
})
