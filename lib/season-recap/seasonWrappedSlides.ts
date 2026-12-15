/**
 * Season Wrapped (2026-12-15): the finished season's recap, told one slide at a time.
 *
 * Nothing new is computed here. Every slide is one award from the stored `SeasonRecap`, worded by the
 * same function that words its share card (`seasonRecapCardView`), so a slide and the image shared
 * from it can never disagree. The order builds to the title: the season's numbers first, the
 * runner-up and the champion last.
 *
 * Pure: no React, no fetch. `components/league/SeasonWrappedDeck.tsx` draws it.
 */
import type { SeasonRecap } from './computeSeasonRecap'
import { SEASON_RECAP_CARD_AWARDS, seasonRecapCardView, type SeasonRecapCardAward } from '@/lib/share/seasonRecapCard'

export type WrappedSlide = {
  id: string
  /** The award this slide shows, and so the share card it has. Null for the cover. */
  award: SeasonRecapCardAward | null
  /** The small line across the top, e.g. "2026 CHAMPION". */
  kicker: string
  /** The team, manager or player the slide is about. */
  title: string
  /** The big number or record, when the award has one. */
  value: string | null
  detail: string | null
  champion: boolean
}

/** The telling order. An award missing from this list still gets a slide, after these and before the final two. */
const ORDER: readonly SeasonRecapCardAward[] = [
  'topSeed',
  'mostPointsFor',
  'highestWeek',
  'biggestBlowout',
  'closestGame',
  'highestScoringPlayer',
  'playerOfTheYear',
  'bestPickup',
  'bestTrade',
  'worstTrade',
  'mostImproved',
  'worstToFirst',
  'managerOfTheYear',
  'lowerBracket',
]
const FINALE: readonly SeasonRecapCardAward[] = ['runnerUp', 'champion']

export function seasonWrappedAwardOrder(): SeasonRecapCardAward[] {
  const rest = SEASON_RECAP_CARD_AWARDS.filter((a) => !ORDER.includes(a) && !FINALE.includes(a))
  return [...ORDER, ...rest, ...FINALE]
}

/**
 * The slides for a recap: a cover, then one per award the recap actually has. Empty when the recap
 * has no award at all, so there is never a deck that is only a cover.
 */
export function buildSeasonWrappedSlides(recap: SeasonRecap, language?: string | null): WrappedSlide[] {
  const es = language === 'es'
  const awards: WrappedSlide[] = []
  for (const award of seasonWrappedAwardOrder()) {
    const view = seasonRecapCardView(recap, award, language)
    if (!view) continue
    awards.push({ id: award, award, kicker: view.kicker, title: view.title, value: view.value, detail: view.detail, champion: view.champion })
  }
  if (awards.length === 0) return []

  const teams = recap.teamLines.length
  const facts: string[] = []
  if (teams > 0) facts.push(es ? `${teams} equipos` : `${teams} ${teams === 1 ? 'team' : 'teams'}`)
  if (recap.tradeCount > 0) facts.push(es ? `${recap.tradeCount} ${recap.tradeCount === 1 ? 'intercambio' : 'intercambios'}` : `${recap.tradeCount} ${recap.tradeCount === 1 ? 'trade' : 'trades'}`)
  const cover: WrappedSlide = {
    id: 'cover',
    award: null,
    kicker: es ? `TEMPORADA ${recap.season}` : `${recap.season} SEASON WRAPPED`,
    title: es ? 'Así fue la temporada' : 'The season, one slide at a time',
    value: null,
    detail: facts.length > 0 ? facts.join(' · ') : null,
    champion: false,
  }
  return [cover, ...awards]
}
