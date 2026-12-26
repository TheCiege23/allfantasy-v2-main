import { platformLabel } from './rankingsEngine'
import { messagesFor } from '@/lib/i18n/messages'
import type { CareerRow } from './careerModel'
import type { CareerTradeCount } from './careerProfile'
import { careerAwardMessages } from './messages/careerAwards'

/**
 * Career awards — the shareable achievements (career brief item 8).
 *
 * ⚠ EVERY AWARD IS A THRESHOLD ON SOMETHING THE PROFILE RECORDED. Nothing is
 * awarded for a figure we had to estimate, and nothing is shown as "0 of 10" for
 * a manager whose history simply lacks the input — an award with no qualifying
 * rows is absent, the same rule the record book follows.
 *
 * ⚠ PURE AND TYPE-ONLY IMPORTS, so the share-image route, the page and the tests
 * all score the same way from the same stored rows.
 *
 * ⚠ THE SEASON AN AWARD WAS EARNED IS WHEN THE THRESHOLD WAS CROSSED, not when
 * the page was opened — walked season by season over the same rows, so the
 * timeline can place it and the card can date it.
 */

export type AwardTier = 'bronze' | 'silver' | 'gold' | 'platinum'

/** English tier names, for the chat model's prompt and notifications. A screen uses `tierLabel`. */
export const TIER_LABEL: Record<AwardTier, string> = {
  bronze: careerAwardMessages.en.bronze,
  silver: careerAwardMessages.en.silver,
  gold: careerAwardMessages.en.gold,
  platinum: careerAwardMessages.en.platinum,
}

export function tierLabel(tier: AwardTier, language = 'en'): string {
  return messagesFor(careerAwardMessages, language)[tier]
}

/** The medal's two letters: "Ring Collector" → RC, "Club de los cien" → CC (short linking words are skipped). */
export function awardInitials(name: string): string {
  return name
    .split(' ')
    .filter((w) => w.length > 3)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
}

const TIER_ORDER: AwardTier[] = ['bronze', 'silver', 'gold', 'platinum']

export type CareerAward = {
  key: string
  name: string
  /** What the award is for, in a sentence. */
  blurb: string
  tier: AwardTier
  /** The measured value behind the tier. */
  metric: number
  /** "12 titles across 9 leagues" — the evidence, never a restated threshold. */
  evidence: string
  /** The season the CURRENT tier was reached. */
  earnedSeason: number
  /** Distance to the next tier, or null at the top. */
  next: { tier: AwardTier; threshold: number; remaining: number } | null
  /** Unit for the metric in sentences: "titles", "trades"… */
  unit: string
  /** The same unit for a count of one. */
  unitOne: string
}

type AwardInput = {
  rows: CareerRow[]
  trades: CareerTradeCount[]
}

type AwardWords = typeof careerAwardMessages.en
type AwardId =
  | 'ringCollector'
  | 'dynastyBuilder'
  | 'backToBack'
  | 'playoffRegular'
  | 'dynastyDealMaker'
  | 'dealMaker'
  | 'ironManager'
  | 'centuryClub'
  | 'juggernaut'
  | 'portfolioManager'
  | 'multiSport'
  | 'crossPlatform'

/**
 * One award: a metric computed from rows up to a season, and four thresholds.
 * `explain` turns the final metric (and the rows) into the evidence line.
 */
type AwardSpec = {
  key: string
  /** Where its name, blurb and units are in messages/careerAwards.ts. */
  id: AwardId
  thresholds: [number, number, number, number]
  metric: (input: AwardInput, throughSeason: number) => number
  explain: (input: AwardInput, metric: number, w: AwardWords) => string
}

const games = (r: CareerRow) => r.wins + r.losses + r.ties
const played = (rows: CareerRow[], through: number) => rows.filter((r) => r.counted && r.season <= through)

function maxTitlesInOneLeague(rows: CareerRow[]): { n: number; name: string | null } {
  const by = new Map<string, { n: number; name: string }>()
  for (const r of rows) {
    if (!r.isChampion) continue
    const held = by.get(r.leagueKey) ?? { n: 0, name: r.leagueName }
    held.n += 1
    by.set(r.leagueKey, held)
  }
  let best: { n: number; name: string | null } = { n: 0, name: null }
  for (const v of by.values()) if (v.n > best.n) best = v
  return best
}

function longestTitleRun(rows: CareerRow[]): { n: number; name: string | null } {
  const by = new Map<string, number[]>()
  for (const r of rows) {
    if (!r.isChampion) continue
    const list = by.get(r.leagueKey) ?? []
    list.push(r.season)
    by.set(r.leagueKey, list)
  }
  let best: { n: number; name: string | null } = { n: 0, name: null }
  for (const [key, seasons] of by) {
    const sorted = [...new Set(seasons)].sort((a, b) => a - b)
    let run = 0
    let prev: number | null = null
    for (const s of sorted) {
      run = prev != null && s === prev + 1 ? run + 1 : 1
      prev = s
      if (run > best.n) best = { n: run, name: rows.find((r) => r.leagueKey === key)?.leagueName ?? null }
    }
  }
  return best
}

function dynastyKeys(rows: CareerRow[]): Set<string> {
  return new Set(
    rows.filter((r) => /dynasty|devy|c2c/i.test(r.leagueType ?? '')).map((r) => r.leagueKey),
  )
}

export const AWARD_SPECS: AwardSpec[] = [
  {
    key: 'ring-collector',
    id: 'ringCollector',
    thresholds: [1, 3, 5, 10],
    metric: ({ rows }, t) => played(rows, t).filter((r) => r.isChampion).length,
    explain: ({ rows }, m, w) => {
      const leagues = new Set(rows.filter((r) => r.counted && r.isChampion).map((r) => r.leagueKey)).size
      return w.ringCollectorEvidence(m, leagues)
    },
  },
  {
    key: 'dynasty-builder',
    id: 'dynastyBuilder',
    thresholds: [2, 3, 4, 6],
    metric: ({ rows }, t) => maxTitlesInOneLeague(played(rows, t)).n,
    explain: ({ rows }, m, w) => w.dynastyBuilderEvidence(m, maxTitlesInOneLeague(played(rows, 9999)).name ?? w.oneLeague),
  },
  {
    key: 'back-to-back',
    id: 'backToBack',
    thresholds: [2, 3, 4, 5],
    metric: ({ rows }, t) => longestTitleRun(played(rows, t)).n,
    explain: ({ rows }, m, w) => w.backToBackEvidence(m, longestTitleRun(played(rows, 9999)).name ?? w.oneLeague),
  },
  {
    key: 'playoff-regular',
    id: 'playoffRegular',
    thresholds: [5, 15, 40, 100],
    metric: ({ rows }, t) => played(rows, t).filter((r) => r.playoffKnown && r.madePlayoffs).length,
    explain: ({ rows }, m, w) => {
      const known = rows.filter((r) => r.counted && r.playoffKnown).length
      return w.playoffRegularEvidence(m, known)
    },
  },
  {
    key: 'dynasty-deal-maker',
    id: 'dynastyDealMaker',
    thresholds: [10, 25, 50, 100],
    metric: ({ rows, trades }, t) => {
      const keys = dynastyKeys(rows)
      return trades.filter((x) => x.season <= t && x.leagueKey && keys.has(x.leagueKey)).reduce((s, x) => s + x.count, 0)
    },
    explain: ({ rows, trades }, m, w) => {
      const keys = dynastyKeys(rows)
      const leagues = new Set(trades.filter((x) => x.leagueKey && keys.has(x.leagueKey)).map((x) => x.leagueKey)).size
      return w.dynastyDealMakerEvidence(m, leagues)
    },
  },
  {
    key: 'deal-maker',
    id: 'dealMaker',
    thresholds: [10, 50, 150, 400],
    metric: ({ trades }, t) => trades.filter((x) => x.season <= t).reduce((s, x) => s + x.count, 0),
    explain: ({ trades }, m, w) => {
      const seasons = new Set(trades.map((x) => x.season))
      return w.dealMakerEvidence(m, seasons.size)
    },
  },
  {
    key: 'iron-manager',
    id: 'ironManager',
    thresholds: [3, 5, 7, 10],
    metric: ({ rows }, t) => new Set(played(rows, t).map((r) => r.season)).size,
    explain: ({ rows }, m, w) => {
      const seasons = [...new Set(rows.filter((r) => r.counted).map((r) => r.season))].sort((a, b) => a - b)
      return w.ironManagerEvidence(m, seasons.length ? `${seasons[0]}–${seasons[seasons.length - 1]}` : null)
    },
  },
  {
    key: 'century-club',
    id: 'centuryClub',
    thresholds: [100, 250, 500, 1000],
    metric: ({ rows }, t) => played(rows, t).reduce((s, r) => s + r.wins, 0),
    explain: ({ rows }, m, w) => {
      const g = rows.filter((r) => r.counted).reduce((s, r) => s + games(r), 0)
      return w.centuryClubEvidence(m, g)
    },
  },
  {
    key: 'juggernaut',
    id: 'juggernaut',
    thresholds: [1, 3, 6, 12],
    metric: ({ rows }, t) =>
      played(rows, t).filter((r) => games(r) >= 10 && (r.wins + r.ties / 2) / games(r) >= 0.8).length,
    explain: ({ rows }, m, w) => {
      const unbeaten = rows.filter((r) => r.counted && games(r) >= 10 && r.losses === 0).length
      return w.juggernautEvidence(m, unbeaten)
    },
  },
  {
    key: 'portfolio-manager',
    id: 'portfolioManager',
    thresholds: [10, 25, 50, 100],
    metric: ({ rows }, t) => {
      const by = new Map<number, number>()
      for (const r of played(rows, t)) by.set(r.season, (by.get(r.season) ?? 0) + 1)
      return Math.max(0, ...by.values())
    },
    explain: ({ rows }, m, w) => {
      const by = new Map<number, number>()
      for (const r of rows.filter((x) => x.counted)) by.set(r.season, (by.get(r.season) ?? 0) + 1)
      const year = [...by.entries()].find(([, n]) => n === m)?.[0]
      return w.portfolioManagerEvidence(m, year ?? null)
    },
  },
  {
    key: 'multi-sport',
    id: 'multiSport',
    thresholds: [2, 3, 4, 5],
    metric: ({ rows }, t) => new Set(played(rows, t).map((r) => r.sport).filter(Boolean)).size,
    explain: ({ rows }) => [...new Set(rows.filter((r) => r.counted).map((r) => r.sport).filter(Boolean))].sort().join(' · '),
  },
  {
    key: 'cross-platform',
    id: 'crossPlatform',
    thresholds: [2, 3, 4, 5],
    metric: ({ rows }, t) => new Set(played(rows, t).map((r) => r.platform)).size,
    explain: ({ rows }) =>
      [...new Set(rows.filter((r) => r.counted).map((r) => r.platform))]
        .sort()
        .map(platformLabel)
        .join(' · '),
  },
]

function tierFor(value: number, thresholds: AwardSpec['thresholds']): AwardTier | null {
  let tier: AwardTier | null = null
  thresholds.forEach((t, i) => {
    if (value >= t) tier = TIER_ORDER[i]
  })
  return tier
}

/** `language` is the reader's; English unless a screen (or an image it opens) says otherwise. */
export function computeCareerAwards(input: AwardInput, language = 'en'): CareerAward[] {
  const w = messagesFor(careerAwardMessages, language)
  const seasons = [
    ...new Set([...input.rows.filter((r) => r.counted).map((r) => r.season), ...input.trades.map((t) => t.season)]),
  ].sort((a, b) => a - b)
  if (seasons.length === 0) return []
  const last = seasons[seasons.length - 1]

  const out: CareerAward[] = []
  for (const spec of AWARD_SPECS) {
    const metric = spec.metric(input, last)
    const tier = tierFor(metric, spec.thresholds)
    if (!tier) continue
    const tierIndex = TIER_ORDER.indexOf(tier)
    const needed = spec.thresholds[tierIndex]
    const earnedSeason = seasons.find((s) => spec.metric(input, s) >= needed) ?? last
    const nextIndex = tierIndex + 1
    out.push({
      key: spec.key,
      name: w[spec.id],
      blurb: w[`${spec.id}Blurb`],
      tier,
      metric,
      evidence: spec.explain(input, metric, w),
      earnedSeason,
      next:
        nextIndex < TIER_ORDER.length
          ? {
              tier: TIER_ORDER[nextIndex],
              threshold: spec.thresholds[nextIndex],
              remaining: spec.thresholds[nextIndex] - metric,
            }
          : null,
      unit: w[`${spec.id}Many`],
      unitOne: w[`${spec.id}One`],
    })
  }
  return out.sort(
    (a, b) => TIER_ORDER.indexOf(b.tier) - TIER_ORDER.indexOf(a.tier) || b.earnedSeason - a.earnedSeason || a.name.localeCompare(b.name),
  )
}

export function findAward(awards: CareerAward[], key: string | null | undefined): CareerAward | null {
  if (!key) return null
  return awards.find((a) => a.key === key) ?? null
}
