/**
 * The Rankings share image (`/api/share/career-card?design=rank`) in Spanish.
 *
 * The words change with the reader's language; the figures never do. The English of every label is the
 * rankings engine's own text, so the catalog is held equal to it here.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { RankShareCard } from '@/components/core-app/rankings/RankShareCard'
import { rankCardBoard, rankCardFilters, rankCardParts } from '@/lib/core-app/rankCardText'
import { rankShareCardMessages } from '@/lib/core-app/messages/rankShareCard'
import {
  BOARD_KEYS,
  BOARD_META,
  DEFAULT_FILTERS,
  describeFilters,
  FORMAT_LABEL,
  scoreRows,
  TYPE_LABEL,
  type FormatFilter,
  type LeagueTypeFilter,
} from '@/lib/core-app/rankingsEngine'
import type { RankCardData } from '@/lib/core-app/rankings'
import type { CareerLedgerRow } from '@/lib/rank/careerLedger'
import { missingMessages } from '@/lib/i18n/messages'

const row = (over: Partial<CareerLedgerRow>): CareerLedgerRow =>
  ({
    refId: 'r', providerLeagueId: 'l', platform: 'sleeper', sport: 'NFL', season: 2024, leagueName: 'L', leagueType: 'redraft',
    specialty: null, leagueSize: 12, leagueSizeKnown: true, playoffTeams: 6, playoffKnown: true, wins: 9, losses: 5, ties: 0,
    gamesPlayed: 14, pointsFor: 1700, madePlayoffs: true, wonChampionship: false, completed: true, status: 'complete', updatedAt: null,
    ...over,
  }) as unknown as CareerLedgerRow

const score = scoreRows(
  [
    row({ refId: 'a', wonChampionship: true }),
    row({ refId: 'b', season: 2023, wins: 6, losses: 8 }),
    row({ refId: 'c', season: 2022, specialty: 'guillotine', gamesPlayed: 0, wins: 0, losses: 0, survival: { periods: 10, totalPeriods: 14 } } as never),
  ],
  new Map(),
)

const card = (language: string, over: Partial<RankCardData> = {}): string =>
  renderToStaticMarkup(
    <RankShareCard
      language={language}
      data={{
        handle: 'guap',
        avatarUrl: null,
        scopeLabel: rankShareCardMessages[language as 'en']?.scopeGlobal ?? '',
        rank: { rank: 2, of: 19 },
        boardLabel: rankCardBoard('titles', language).label,
        metricLabel: rankCardBoard('titles', language).metric,
        metric: '3 (+1.4)',
        score: 61.3,
        components: rankCardParts(score, language),
        filtersLabel: rankCardFilters({ ...DEFAULT_FILTERS, format: 'half' }, null, language),
        sample: (language === 'es' ? { ...rankShareCardMessages.en, ...rankShareCardMessages.es } : rankShareCardMessages.en).sample(42, 1234),
        confidence: 'high',
        level: 12,
        levelName: 'Proven Starter',
        tier: 'Starter',
        computedAt: '2026-12-27T05:00:00.000Z',
        newestImport: '2026-12-01T17:00:00.000Z',
        ...over,
      }}
    />,
  )
const words = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|').replace(/&#x27;/g, "'")

describe('Rankings share image', () => {
  it('has a Spanish line for every English one', () => {
    expect(missingMessages(rankShareCardMessages, 'es')).toEqual([])
  })

  it('keeps English equal to what the rankings engine says', () => {
    for (const key of BOARD_KEYS) expect(rankCardBoard(key, 'en')).toEqual({ label: BOARD_META[key].label, metric: BOARD_META[key].metricLabel })
    expect(score.components.map((c) => c.key)).toEqual(['winRate', 'scoring', 'titles', 'playoffs', 'survival'])
    expect(rankCardParts(score, 'en')).toEqual(
      score.components.map((c) => ({ label: c.label, points: c.points, value: c.short, credit: c.credit, available: c.available })),
    )
    for (const type of Object.keys(TYPE_LABEL) as LeagueTypeFilter[])
      for (const format of Object.keys(FORMAT_LABEL) as FormatFilter[]) {
        const f = { ...DEFAULT_FILTERS, sport: 'NFL', platform: 'espn', season: 2024, type, format }
        expect(rankCardFilters(f, null, 'en')).toBe(describeFilters(f))
      }
    expect(rankCardFilters(DEFAULT_FILTERS, null, 'en')).toBe(describeFilters(DEFAULT_FILTERS))
  })

  it('never changes a figure between languages', () => {
    const figures = (s: string) => s.match(/\d+(?:\.\d+)?/g)
    const en = rankCardParts(score, 'en')
    rankCardParts(score, 'es').forEach((part, i) => {
      expect(figures(part.value)).toEqual(figures(en[i]!.value))
      expect([part.points, part.credit, part.available]).toEqual([en[i]!.points, en[i]!.credit, en[i]!.available])
    })
  })

  it('names the picked league, and only translates the stand-in for a missing name', () => {
    const f = { ...DEFAULT_FILTERS, league: 'sleeper:1', type: 'guillotine' as const }
    expect(rankCardFilters(f, 'Best Ball Bros · Sleeper', 'es')).toBe('Best Ball Bros · Sleeper · Guillotina')
    expect(rankCardFilters(f, 'Unnamed league · Sleeper', 'es')).toBe('Liga sin nombre · Sleeper · Guillotina')
    expect(rankCardFilters(f, 'Unnamed league · Sleeper', 'en')).toBe('Unnamed league · Sleeper · Guillotine')
  })

  it('reads in Spanish from top to bottom', () => {
    const text = words(card('es'))
    for (const line of [
      'CLASIFICACIÓN DE ALLFANTASY · COMUNIDAD DE ALLFANTASY',
      'Nivel 12 Proven Starter · rango Starter',
      'de 19 mánagers clasificados · Títulos',
      'TÍTULOS',
      'Puntuación AF: 61.3 / 100',
      '42 temporadas de liga · 1,234\u00a0partidos',
      'Confianza alta · Medio PPR',
      'DE DÓNDE SALE LA PUNTUACIÓN',
      'Títulos frente a lo esperado',
      'Supervivencia',
      'Última importación: 1 dic 2026 · calculado: 27 dic 2026',
      'un producto de Brown Pig LLC',
    ])
      expect(text).toContain(line)
    expect(text).not.toMatch(/\b(of|ranked|managers|score|tier|Level|league|games|confidence|expected|adjusted|index|vs|Newest|calculated|Win|Titles|Scoring|Survival|the|from)\b/)
  })

  it('says one manager in the singular, and says when a date or score is missing', () => {
    expect(words(card('es', { rank: { rank: 1, of: 1 } }))).toContain('de 1 mánager clasificado ·')
    const bare = words(card('es', { newestImport: null, score: null, rank: null }))
    expect(bare).toContain('Última importación: sin fecha')
    expect(bare).toContain('Puntuación sin medir')
    expect(bare).toContain('Títulos por encima de lo esperado')
  })

  it('leaves the English card as it was', () => {
    const text = words(card('en'))
    for (const line of [
      'ALLFANTASY RANKING · ALLFANTASY COMMUNITY',
      'Level 12 Proven Starter · Starter tier',
      'of 19 ranked managers · Titles',
      'AF manager score 61.3 / 100',
      '42 league-seasons · 1,234 games',
      'high confidence · Half PPR',
      'WHERE THE SCORE COMES FROM',
      'Newest import Dec 1, 2026 · calculated Dec 27, 2026 · titles and berths judged against each league’s field size and playoff cut',
      'AllFantasy.ai · a Brown Pig LLC product',
    ])
      expect(text).toContain(line)
  })
})
