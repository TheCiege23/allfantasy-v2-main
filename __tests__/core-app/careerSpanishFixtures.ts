import { buildCareerCompare } from '@/lib/core-app/careerCompare'
import { computeCareerAwards } from '@/lib/core-app/careerAwards'
import { buildCareerData, NO_CAREER_FILTER, type CareerFilter, type CareerRow } from '@/lib/core-app/careerModel'
import type { CareerPeers } from '@/lib/core-app/careerPeers'
import {
  draftRecords,
  seasonRecords,
  tradeRecords,
  weeklyRecords,
  weeklyRecordsIn,
  type CareerGame,
  type CareerRecordsData,
} from '@/lib/core-app/careerRecordBook'
import type { CareerScreenData } from '@/lib/core-app/careerScreen'
import { buildCareerTimeline, type TimelineKind } from '@/lib/core-app/careerTimeline'
import type { CareerTradeEvent } from '@/lib/core-app/careerTrades'
import { decorateChanges, buildPlatformHealth, type CareerWireData, type WireLeague } from '@/lib/core-app/careerWireModel'
import { awardLabelText } from '@/lib/core-app/dashboard3aCopy'
import { buildDecisionRecord, type DecisionRecord } from '@/lib/core-app/decisionRecordModel'
import type { LeagueCareerResult } from '@/lib/core-app/leagueCareer'
import { toShareCard } from '@/lib/core-app/shareCard'
import { buildWeeklyStory, type WeeklyStory } from '@/lib/core-app/weeklyStoryModel'
import { leagueCareerFactMessages } from '@/lib/core-app/messages/leagueCareerFacts'
import { messagesFor } from '@/lib/i18n/messages'
import { row } from './careerFixtures'

/**
 * One busy, made-up career that reaches every sentence the Career screens can say.
 * Every name a person could type starts with "Zz" so a leftover-English scan can strip names
 * without knowing them.
 */
export const NOW = new Date('2026-10-20T15:00:00.000Z')

export const ROWS: CareerRow[] = [
  row({ season: 2017, leagueName: 'Zz Uno', wins: 5, losses: 9, platform: 'espn', leagueType: 'redraft', settingsLabel: 'REDRAFT · STANDARD · 10 TEAM' }),
  row({ season: 2018, leagueName: 'Zz Uno', wins: 9, losses: 5, platform: 'espn', madePlayoffs: true, leagueType: 'redraft', settingsLabel: 'REDRAFT · STANDARD · 10 TEAM' }),
  row({ season: 2019, leagueName: 'Zz Dos', wins: 12, losses: 2, madePlayoffs: true, isChampion: true, finalResult: 'won' as never }),
  row({ season: 2020, leagueName: 'Zz Dos', wins: 11, losses: 3, madePlayoffs: true, isChampion: true, finalResult: 'won' as never }),
  row({ season: 2021, leagueName: 'Zz Dos', wins: 14, losses: 0, madePlayoffs: true, isChampion: true, finalResult: 'won' as never }),
  row({ season: 2021, leagueName: 'Zz Tres', wins: 9, losses: 5, ties: 1, madePlayoffs: true, finalResult: 'lost' as never }),
  row({ season: 2022, leagueName: 'Zz Dos', wins: 7, losses: 7, pointsFor: null, pointsAgainst: null }),
  row({ season: 2022, leagueName: 'Zz Tres', wins: 10, losses: 4, madePlayoffs: true }),
  row({ season: 2023, leagueName: 'Zz Tres', wins: 6, losses: 8, playoffKnown: false }),
  row({ season: 2023, leagueName: 'Zz Aro', sport: 'NBA', wins: 40, losses: 22, madePlayoffs: true, leagueType: 'redraft', settingsLabel: 'NBA · POINTS · 12 TEAM' }),
  row({ season: 2024, leagueName: 'Zz Aro', sport: 'NBA', wins: 30, losses: 32, leagueType: 'redraft', settingsLabel: 'NBA · POINTS · 12 TEAM' }),
  row({ season: 2024, leagueName: 'Zz Tres', wins: 11, losses: 3, madePlayoffs: true, isChampion: true }),
  row({ season: 2025, leagueName: 'Zz Tres', wins: 8, losses: 6, madePlayoffs: true }),
  row({ season: 2025, leagueName: 'Zz Corte', wins: 0, losses: 0, leagueType: 'guillotine', survivalFormat: 'guillotine', survival: { periods: 9, totalPeriods: 17 }, playoffKnown: false }),
  row({ season: 2025, leagueName: 'Zz Isla', wins: 0, losses: 0, leagueType: 'survivor', survivalFormat: 'survivor', survival: { periods: 13, totalPeriods: 13 }, playoffKnown: false }),
  row({ season: 2026, leagueName: 'Zz Tres', wins: 4, losses: 2, status: 'in_season', counted: false }),
  row({ season: 2026, leagueName: 'Zz Dos', wins: 3, losses: 3, status: 'in_season', counted: false }),
  row({ season: 2026, leagueName: 'Zz Nueva', wins: 0, losses: 0, status: 'pre_draft', counted: false }),
]

const SOURCE = {
  identity: { handle: 'ZzGuap', avatarUrl: null, xpTotal: 6_956 },
  rows: ROWS,
  platforms: ['sleeper', 'espn'],
  rosterless: 3,
}
const TRADE_COUNTS = [
  { season: 2019, leagueKey: 'zz dos', count: 9, maxAssets: 6 },
  { season: 2021, leagueKey: 'zz dos', count: 14, maxAssets: 4 },
  { season: 2024, leagueKey: null, count: 25, maxAssets: 8 },
]
const TRADES: CareerTradeEvent[] = Array.from({ length: 6 }, (_, i) => ({
  id: `t${i}`,
  season: 2024,
  week: i + 1,
  date: `2024-10-0${i + 1}T12:00:00.000Z`,
  leagueName: i === 5 ? null : 'Zz Tres',
  leagueKey: 'zz tres',
  gave: i === 0 ? [] : [`Zz Dado${i}`],
  got: i === 1 ? [] : [`Zz Recibido${i}`],
  assets: 2 + i,
  partner: i < 3 ? 'Zz Socio' : null,
  net: i === 0 ? 44.2 : i === 1 ? -20.6 : i === 2 ? 0 : null,
  grade: i < 3 ? 'A' : null,
}))
const GAMES: CareerGame[] = Array.from({ length: 24 }, (_, i) => ({
  leagueId: i < 14 ? 'l1' : 'l2',
  leagueName: i < 14 ? 'Zz Tres' : 'Zz Dos',
  season: i < 14 ? 2025 : 2024,
  week: (i % 14) + 1,
  myScore: 90 + ((i * 17) % 60),
  oppScore: 88 + ((i * 31) % 62),
  result: 90 + ((i * 17) % 60) > 88 + ((i * 31) % 62) ? 'W' : 'L',
  oppKey: `o${i % 3}`,
  oppName: i % 3 === 2 ? null : `Zz Rival${i % 3}`,
}))

/** The stored weekly half of the record book: saved in English, whatever the reader speaks. */
export function weeklyData(empty = false): CareerRecordsData {
  const { records, rivals } = weeklyRecords(empty ? [] : GAMES)
  return {
    records,
    rivals,
    weeksCounted: empty ? 0 : GAMES.length,
    leaguesCounted: empty ? 0 : 2,
    weeklySeasons: empty ? [] : [{ season: 2025, weeks: 14, leagues: 1 }, { season: 2024, weeks: 10, leagues: 1 }],
    missing: [
      {
        label: 'Most waiver adds in a season',
        section: 'seasons',
        reason:
          'waiver claims are stored per league as settings and pending claims, not as a per-manager transaction ledger we can count across seasons',
      },
      {
        label: 'Most leagues rostering one player at once',
        section: 'seasons',
        reason:
          'roster snapshots are current-state only — there is no historical roster table to ask "in week 9 of 2024, how many of my teams held him"',
      },
      {
        label: 'Draft grades',
        section: 'drafts',
        reason:
          'draft report cards exist only for Sleeper leagues whose draft report has been built — none of yours has one yet',
      },
    ],
  }
}

function peers(ranked: boolean): CareerPeers {
  const metric = (key: string, label: string, ahead: boolean | null) => ({
    key, label, you: 1, median: 1, youLabel: '61.2', medianLabel: '50.0', ahead,
  })
  const metrics = [
    metric('overall', 'AF score', true),
    metric('winRate', 'Win rate (adjusted)', false),
    metric('titles', 'Titles vs expected', true),
    metric('playoffs', 'Playoffs vs cut', null),
    metric('scoring', 'Scoring index', true),
  ]
  return {
    ranked,
    population: ranked ? 7 : 1,
    computedAt: '2026-10-19T10:00:00.000Z',
    you: {
      score: ranked ? 61.2 : null,
      sample: { leagueSeasons: 15, resultSeasons: 13, completedSeasons: 13, games: 226, seasons: 9 },
      totals: { wins: 172, losses: 110, ties: 1, titles: 4, expectedTitles: 1.2, playoffs: 9, expectedPlayoffs: 6.4, winRate: 0.61, adjWinRate: 0.58, scoringIndex: ranked ? 104.2 : null, pricedGames: 120, titleRatio: 3.3, playoffRatio: 1.4 },
      field: { avgSize: 12, avgPlayoffShare: 0.5 },
      confidence: 'high',
      components: [],
      prestige: 60,
      newestUpdate: null,
      oldestUpdate: null,
    } as CareerPeers['you'],
    vsLeagues: {
      winRate: 0.61,
      titles: { won: 4, expected: 1.2, completed: 13 },
      playoffs: { made: 9, expected: 6.4, judged: 12 },
      scoringIndex: ranked ? 104.2 : null,
      pricedGames: 120,
      points: { yourPoints: 2500, yourGames: 24, leaguePoints: 28000, leagueTeamGames: 288, leagueSeasons: 2 } as unknown as CareerPeers['vsLeagues']['points'],
    },
    cohorts: ranked
      ? ([
          { key: 'type:dynasty', label: 'Dynasty leagues', yourSample: 9, peers: 5, rank: 2, of: 6, metrics },
          { key: 'format:ppr', label: 'PPR leagues', yourSample: 11, peers: 1, rank: null, of: 2, metrics },
          { key: 'both:dynasty:ppr', label: 'Dynasty PPR leagues', yourSample: 9, peers: 4, rank: 1, of: 5, metrics },
        ] as unknown as CareerPeers['cohorts'])
      : [],
    rankBySeason: ranked
      ? [2023, 2024, 2025].map((season, i) => ({ season, rank: i === 0 ? null : 3 - i, of: 7, score: 50 + i }))
      : [],
  }
}

export type Variant = 'full' | 'filtered' | 'one-season' | 'nothing' | 'thin'

export function screenFor(
  view: CareerScreenData['view'],
  language = 'en',
  { variant = 'full', kind = null as TimelineKind | null, hallLayout = null as 'wall' | 'list' | null } = {},
): CareerScreenData {
  const source = variant === 'nothing' ? { ...SOURCE, identity: { ...SOURCE.identity, xpTotal: null }, rows: [], rosterless: 0 } : SOURCE
  const filter: CareerFilter =
    variant === 'filtered' ? { ...NO_CAREER_FILTER, platform: 'sleeper', sport: 'NFL', fromSeason: 2019, toSeason: 2024 }
      : variant === 'one-season' ? { ...NO_CAREER_FILTER, fromSeason: 2024, toSeason: 2024 }
      : variant === 'thin' ? { ...NO_CAREER_FILTER, league: 'zz no existe' }
        : NO_CAREER_FILTER
  const data = buildCareerData(source as never, filter)
  const rows = variant === 'nothing' || variant === 'thin' ? [] : ROWS
  const bare = variant === 'nothing' || variant === 'thin'
  const computeAwards = computeCareerAwards as (i: unknown, l?: string) => CareerScreenData['awards']
  const awards = computeAwards({ rows, trades: bare ? [] : TRADE_COUNTS }, language)
  // Stored in English; `careerScreen.ts` rebuilds them for the reader the same way.
  const weekly = weeklyRecordsIn(weeklyData(bare), language)
  const l = language as never
  const timeline = (buildCareerTimeline as (i: unknown, l?: string) => CareerScreenData['timeline'])(
    {
      rows,
      awards,
      trades: bare ? [] : TRADES,
      tradesOmitted: bare ? 0 : 12,
      drafts: bare
        ? []
        : [
            { season: 2024, leagueName: 'Zz Tres', firstPick: { round: 1, pickNumber: 4, player: 'Zz Novato' }, picks: 15, grade: 'B+' },
            { season: 2024, leagueName: 'Zz Dos', firstPick: null, picks: 4, grade: null },
          ],
      rivals: weekly.rivals,
      kind,
    },
    language,
  )
  const s = seasonRecords as (r: unknown, l?: string) => ReturnType<typeof seasonRecords>
  const t = tradeRecords as (a: unknown, b: unknown, l?: string) => ReturnType<typeof tradeRecords>
  const d = draftRecords as (a: unknown, b: unknown, c: number, l?: string) => ReturnType<typeof draftRecords>
  const graded = (net: number, id: string) => ({
    id, date: '2024-10-01', season: 2024, leagueName: 'Zz Tres', net, initialGrade: 'B', currentGrade: net > 0 ? 'A' : 'D',
    received: net > 0 ? ['Zz Recibido1', 'Zz Recibido2'] : [], sent: net > 0 ? [] : [], partner: 'Zz Socio',
  })
  void l
  return {
    view,
    data,
    awards,
    trades: bare ? [] : TRADE_COUNTS,
    profile: { builtAt: '2026-10-20T06:17:00.000Z', origin: 'built' },
    timeline: view === 'timeline' ? timeline : null,
    records:
      view === 'records'
        ? {
            weekly: bare ? null : weekly,
            seasons: s(rows, language),
            trades: bare ? [] : t(TRADE_COUNTS, [graded(44, 'g1'), graded(-31, 'g2')], language),
            drafts: bare
              ? []
              : d(
                  [
                    { season: 2024, leagueName: 'Zz Tres', grade: 'A-', score: 91, picks: 15, scoringNote: null },
                    { season: 2023, leagueName: 'Zz Dos', grade: 'C', score: 60, picks: 4, scoringNote: null },
                  ],
                  [{ season: 2024, leagueName: 'Zz Tres', playerName: 'Zz Robo', round: 9, pickNo: 101, valueOver: 41.7 }],
                  1234,
                  language,
                ),
            missing: weekly.missing,
            ungradedLeagues: bare ? 0 : 2,
          }
        : null,
    peers: view === 'peers' || view === 'progress' ? peers(!bare) : null,
    coverage:
      view === 'coverage'
        ? {
            weeklySeasons: weekly.weeklySeasons,
            draftSeasons: bare ? [] : [2024],
            tradeSeasons: bare ? [] : [2019, 2021, 2024],
            gradedTrades: bare ? 0 : 3,
            ungradedLeagues: bare ? 0 : 2,
            picksOnFile: bare ? 0 : 1234,
          }
        : null,
    compare: view === 'compare' ? buildCareerCompare(source as never, null, null) : null,
    rivals: view === 'overview' ? weekly.rivals : null,
    hallLayout,
  } as CareerScreenData
}

export const shareFor = (language = 'en') =>
  (toShareCard as (d: unknown, l?: string) => ReturnType<typeof toShareCard>)(screenFor('share').data, language)

const WIRE_LEAGUES: WireLeague[] = [
  { leagueId: 'w1', leagueName: 'Zz Tres', platform: 'sleeper', status: 'ok', lastReadAt: '2026-10-20T14:48:00.000Z', record: '4-2', rank: 3 },
  { leagueId: 'w2', leagueName: 'Zz Dos', platform: 'sleeper', status: 'attention', lastReadAt: '2026-10-17T14:48:00.000Z', record: '3-3', rank: 8 },
  { leagueId: 'w3', leagueName: 'Zz Uno', platform: 'espn', status: 'gone', lastReadAt: null, record: null, rank: null },
  { leagueId: 'w4', leagueName: 'Zz Siete', platform: 'yahoo', status: 'never', lastReadAt: null, record: null, rank: null },
  { leagueId: 'w5', leagueName: 'Zz Pausa', platform: 'mfl', status: 'paused', lastReadAt: '2026-10-10T14:48:00.000Z', record: '1-5', rank: 12 },
  { leagueId: 'w6', leagueName: 'Zz Casa', platform: 'allfantasy', status: 'native', lastReadAt: null, record: '5-1', rank: 1 },
  { leagueId: 'w7', leagueName: 'Zz Lenta', platform: 'fantrax', status: 'delayed', lastReadAt: '2026-10-20T09:00:00.000Z', record: '2-4', rank: 9 },
]
const change = (leagueId: string, leagueName: string, over: Record<string, unknown>) => ({
  leagueId, leagueName, wins: 4, losses: 2, ties: 0, won: 0, lost: 0, tied: 0, rank: 3, previousRank: 3, ...over,
})

export function wireFor(language = 'en', over: Partial<CareerWireData> = {}): CareerWireData {
  const changes = (decorateChanges as (c: unknown, l: unknown, lang?: string) => CareerWireData['changes'])(
    [
      change('w1', 'Zz Tres', { won: 1, rank: 3, previousRank: 6 }),
      change('w2', 'Zz Dos', { lost: 1, rank: 8, previousRank: 5 }),
      change('w5', 'Zz Pausa', { won: 1, rank: null, previousRank: null }),
      change('w6', 'Zz Casa', { lost: 1, tied: 1, ties: 1, rank: 1, previousRank: 1 }),
      change('w7', 'Zz Lenta', { won: 1, lost: 1, rank: 9, previousRank: 9 }),
      change('w4', 'Zz Siete', { rank: 2, previousRank: 4 }),
    ],
    WIRE_LEAGUES,
    language,
  )
  return {
    platforms: buildPlatformHealth(WIRE_LEAGUES),
    leagues: WIRE_LEAGUES,
    changes,
    sinceAt: '2026-10-18T09:00:00.000Z',
    firstVisit: false,
    windowCapped: true,
    comparisonPending: false,
    ...over,
  }
}

export function storyFor(language = 'en', over: { wins?: number; losses?: number; ties?: number } = {}): WeeklyStory {
  const { wins = 5, losses = 3, ties = 1 } = over
  const rows = [
    ...Array.from({ length: wins }, (_, i) => ({ leagueId: `sw${i}`, leagueName: `Zz Gana${i}`, platform: 'sleeper', pointsFor: 120.4 + i, pointsAgainst: 100, completed: true })),
    ...Array.from({ length: losses }, (_, i) => ({ leagueId: `sl${i}`, leagueName: `Zz Pierde${i}`, platform: 'espn', pointsFor: 100, pointsAgainst: 101.5 + i, completed: true })),
    ...Array.from({ length: ties }, (_, i) => ({ leagueId: `st${i}`, leagueName: `Zz Empata${i}`, platform: null, pointsFor: 99, pointsAgainst: 99, completed: true })),
    { leagueId: 'sp', leagueName: 'Zz Falta', platform: 'sleeper', pointsFor: 0, pointsAgainst: 0, completed: false },
  ]
  return (buildWeeklyStory as (i: unknown, l?: string) => WeeklyStory | null)(
    {
      lastWeek: { rows, season: 2026, week: 6, withoutHistory: 0, unscored: 1, record: { wins, losses } },
      topScorer: { name: 'Zz Figura', points: 41.3, leagueName: 'Zz Gana0' },
      awards: [
        { leagueId: 'sw0', leagueName: 'Zz Gana0', label: awardLabelText({ kind: 'topScore', label: 'Top score' }, language), value: 150.2, unit: 'pts' },
        { leagueId: 'sw1', leagueName: 'Zz Gana1', label: awardLabelText({ kind: 'biggestBlowout', label: 'Biggest blowout' }, language), value: 40.1, unit: 'margin' },
      ],
      upsets: [{ leagueId: 'sw2', leagueName: 'Zz Gana2', winChance: '22%', pointsFor: 122.4, pointsAgainst: 100 }],
    },
    language,
  )!
}

const call = (id: string, over: Record<string, unknown> = {}) => ({
  id, leagueId: 'l1', leagueName: 'Zz Tres', season: 2026, week: 5, slot: 'FLEX',
  recommended: { name: 'Zz Titular', points: 21.4 }, instead: { name: 'Zz Banca', points: 9.1 },
  followed: 'yes', call: 'right', href: '/core/my-team?league=l1', ...over,
})
export function decisionFor(): DecisionRecord {
  return buildDecisionRecord({
    chimmy: [
      ...Array.from({ length: 9 }, (_, i) => call(`c${i}`)),
      call('c9', { followed: 'no', call: 'wrong', recommended: { name: 'Zz A', points: 4 }, instead: { name: 'Zz B', points: 12 } }),
      call('c10', { followed: 'unclear', call: 'same', recommended: { name: 'Zz A', points: 9 }, instead: { name: 'Zz B', points: 9.5 } }),
      call('c11', { followed: 'no', call: 'wrong', recommended: { name: 'Zz A', points: 4 }, instead: { name: 'Zz B', points: 5.5 } }),
    ],
    autocoach: [call('a1', { week: 4 })],
    adds: [
      { id: 'x1', leagueId: 'l1', leagueName: 'Zz Tres', added: { points: 31.2 } },
      { id: 'x2', leagueId: 'l1', leagueName: 'Zz Tres', added: null },
    ],
    trades: {
      receipts: [
        { id: 't1', leagueId: 'l1', leagueName: 'Zz Tres', season: '2026', week: 2, createdIso: '2026-09-20T00:00:00Z', counterparty: 'Zz Socio', got: ['Zz Recibido'], gave: ['Zz Dado'], gotPoints: 60, gavePoints: 41, netPoints: 19, outcome: 'ahead', ongoing: true, unsettledPicks: 0, href: '/core/trades' },
        { id: 't2', leagueId: 'l1', leagueName: 'Zz Tres', season: '2026', week: 3, createdIso: '2026-09-25T00:00:00Z', counterparty: null, got: ['Zz R'], gave: ['Zz D'], gotPoints: 10, gavePoints: 22, netPoints: -12, outcome: 'behind', ongoing: true, unsettledPicks: 1, href: '/core/trades' },
        { id: 't3', leagueId: 'l1', leagueName: 'Zz Tres', season: '2026', week: 3, createdIso: '2026-09-25T00:00:00Z', counterparty: null, got: ['Zz R'], gave: ['Zz D'], gotPoints: 10, gavePoints: 10, netPoints: 0, outcome: 'even', ongoing: true, unsettledPicks: 0, href: '/core/trades' },
      ],
      tooEarly: 2,
    },
    waivers: {
      receipts: [
        { id: 'w1', leagueId: 'l1', leagueName: 'Zz Tres', season: 2026, week: 2, playerId: 'p', playerName: 'Zz Reclamo', position: 'RB', via: 'waiver', faab: 12, points: 55.5, starts: 3, weeksScored: 4, leftWeek: null, href: '/core/waivers' },
      ],
      tooEarly: 1,
      unscored: 1,
    },
  } as never)!
}

const moment = (id: string, net: number) => ({
  id, date: '2024-10-01T00:00:00.000Z', season: '2024', week: 5, partner: 'Zz Socio', net,
  initialGrade: 'B', currentGrade: net > 0 ? 'A' : 'D', received: ['Zz Recibido'], sent: net > 0 ? ['Zz Dado'] : [],
})
export type LeagueWords = {
  sample: string
  awards: Array<{ key: string; title: string; subtitle: string; winner: string; countLabel: string }>
  tradeReason: string
  waiverReason: string
  storyReason: string
}
/** What `lib/core-app/leagueCareer.ts` writes in English today. */
export const LEAGUE_WORDS_EN: LeagueWords = {
  sample: '6 trades across 3 seasons',
  awards: [
    { key: 'partners', title: 'Favorite trade partners', subtitle: 'Most deals together', winner: 'Zz Uno & Zz Dos', countLabel: '4 trades' },
    { key: 'active', title: 'The active desk', subtitle: 'Most trades completed', winner: 'Zz Uno', countLabel: '9 trades' },
    { key: 'quiet', title: 'The quiet desk', subtitle: 'Fewest trades completed', winner: 'Zz Dos', countLabel: '1 trades' },
    { key: 'frenemies', title: 'Frenemies', subtitle: 'Still waiting on their first deal', winner: 'Zz Uno & Zz Tres', countLabel: '0 trades' },
  ],
  tradeReason:
    'you have not made a trade in this league. There is nothing to grade, which is not the same as grading badly.',
  waiverReason:
    'winning FAAB bid amounts are not stored when waiver activity is ingested, so there is no bidding history to price your claims against. The scale is defined and waiting on the amounts.',
  storyReason: 'No completed trade involving your team is in this league history.',
}

export function leagueFor(which: 'h2h' | 'h2h-thin' | 'chop' | 'scores' | 'none', w: LeagueWords = LEAGUE_WORDS_EN): LeagueCareerResult {
  if (which === 'none') return { available: false, leagueName: 'Zz Tres', reason: w.tradeReason }
  const full = which !== 'h2h-thin'
  const grades = {
    tradeGrade: full ? { available: true, data: { letter: 'B', sample: w.sample, value: 21.5 } } : { available: false, reason: w.tradeReason },
    waiverGrade: { available: false, reason: w.waiverReason },
    tradeStory: full
      ? {
          available: true,
          data: {
            trades: [moment('a', 44), moment('b', -31)],
            best: moment('a', 44),
            worst: moment('b', -31),
            journey: [{ date: '2023-10-01T00:00:00Z', value: 10 }, { date: '2024-10-01T00:00:00Z', value: 13 }],
            finalValue: 13,
            awards: w.awards,
          },
        }
      : { available: false, reason: w.storyReason },
  }
  const league = { id: 'l1', name: 'Zz Tres', platform: 'sleeper' }
  if (which === 'chop' || which === 'scores') {
    const season = (s: number, chopped: number | null) => ({
      season: s, weeks: chopped ?? 14, pointsFor: 1400.5, topScores: chopped ? 1 : 3, bottomScores: 1, averageFinish: 5.4, bestFinish: 1, fieldSize: 17, choppedAfterWeek: chopped,
    })
    return {
      available: true, mode: 'weekly', league, ...grades,
      weekly: {
        format: which === 'chop' ? 'elimination' : 'scores',
        seasons: [season(2024, which === 'chop' ? 9 : null), season(2025, null)],
        totals: { weeks: 23, pointsFor: 2801, topScores: 4, averageFinish: 5.4 },
        firstSeason: 2024, lastSeason: 2025,
      },
    } as never
  }
  const line = (season: number, wins: number, losses: number) => ({ season, wins, losses, pointsFor: 1500.4, pointsAgainst: 1400, games: wins + losses })
  const seasons = full ? [line(2022, 10, 4), line(2023, 6, 8), line(2024, 11, 3), line(2025, 8, 6)] : [line(2025, 6, 8)]
  const wins = seasons.reduce((n, s) => n + s.wins, 0)
  const losses = seasons.reduce((n, s) => n + s.losses, 0)
  return {
    available: true, mode: 'h2h', league, ...grades, seasons,
    totals: { wins, losses, pointsFor: 6001.6, games: wins + losses, winPct: wins / (wins + losses) },
    firstSeason: seasons[0].season, lastSeason: 2025,
    toughestRival: full ? { name: 'Zz Rival0', wins: 2, losses: 5, meetings: 7, averageMargin: -8.4 } : null,
  } as never
}

/** The same sentences in the reader's language, from the catalog `leagueCareer.ts` writes with. */
export function leagueWords(language: string): LeagueWords {
  const m = messagesFor(leagueCareerFactMessages, language)
  return {
    sample: m.gradeSample(6, 3),
    awards: [
      { key: 'partners', title: m.partners, subtitle: m.partnersNote, winner: 'Zz Uno & Zz Dos', countLabel: m.tradeCount(4) },
      { key: 'active', title: m.active, subtitle: m.activeNote, winner: 'Zz Uno', countLabel: m.tradeCount(9) },
      { key: 'quiet', title: m.quiet, subtitle: m.quietNote, winner: 'Zz Dos', countLabel: m.tradeCount(1) },
      { key: 'frenemies', title: m.frenemies, subtitle: m.frenemiesNote, winner: 'Zz Uno & Zz Tres', countLabel: m.tradeCount(0) },
    ],
    tradeReason: m.gradeNoTrades,
    waiverReason: m.waiverNoBids,
    storyReason: m.storyNoTrades,
  }
}
