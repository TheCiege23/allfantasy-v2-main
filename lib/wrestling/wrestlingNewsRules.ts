/**
 * Which NewsAPI headlines become wrestling alerts, and which of them may reach a phone.
 *
 * Pure: no I/O, so every rule here is tested directly (__tests__/wrestling/wrestlingNewsRules.test.ts).
 * The sender is lib/wrestling/wrestlingNewsAlerts.ts.
 *
 * Owner's choices (2026-12-21): WWE and AEW only; opt-in; and SPOILER-FREE on the phone. A push lands
 * on a lock screen whether or not the person has watched the show yet, so a headline that reads like
 * a result ("Cody Rhodes retains at WrestleMania") goes to the bell only, where it is read by choice.
 * When unsure, a headline is treated as a result: a missed push costs less than a spoiled show.
 */

import { isClickbait } from '@/lib/news/newsroomFilter'

export type WrestlingPromotion = 'WWE' | 'AEW'

/** The query sent to NewsAPI. Matching is redone below on the headline itself. */
export const WRESTLING_NEWS_QUERY = 'WWE OR AEW OR "All Elite Wrestling" OR WrestleMania OR SmackDown'

/**
 * Outlets we take wrestling news from. Sports desks plus the established wrestling sites; the content
 * farms that rewrite every rumour as a headline are left out on purpose.
 */
export const WRESTLING_NEWS_DOMAINS = [
  'espn.com',
  'cbssports.com',
  'si.com',
  'bleacherreport.com',
  'usatoday.com',
  'foxsports.com',
  'yahoo.com',
  'wrestlinginc.com',
  'fightful.com',
  'cagesideseats.com',
] as const

/** Only fresh stories alert; an hour-old fetch of a day-old story is not news. */
export const WRESTLING_FRESH_WINDOW_MS = 3 * 60 * 60 * 1000

const WWE = /\b(?:WWE|SmackDown|WrestleMania|Royal Rumble|SummerSlam|Survivor Series|NXT|Monday Night Raw|Saturday Night's Main Event)\b/i
const AEW = /\b(?:AEW|All Elite Wrestling)\b/i

/** The promotion a headline is about, or null when it names neither. WWE wins a tie (a crossover story). */
export function detectPromotion(title: string): WrestlingPromotion | null {
  if (WWE.test(title)) return 'WWE'
  if (AEW.test(title)) return 'AEW'
  return null
}

/*
 * Words that give away who won. Deliberately broad: "results", "recap", "grades" and "highlights" are
 * how outlets title a show write-up, and the write-up names every winner in its first line.
 */
const RESULT_WORDS =
  /\b(?:wins?|won|winning|winners?|retains?|retained|retaining|defeats?|defeated|beats?|beaten|def\.|crowned|captures?|captured|dethron\w*|loses?|lost|losing|victor(?:y|ious)|pins?|pinned|submits|submitted|cash(?:es|ed)? in|title change|new (?:\w+ )?champions?|results?|recap|grades|highlights|match ratings|takeaways|winners and losers)\b/i

/** True when a headline or its summary would give away a result. Checked on both: summaries spoil too. */
export function isResultSpoiler(title: string, description?: string | null): boolean {
  return RESULT_WORDS.test(title) || (description ? RESULT_WORDS.test(description) : false)
}

/** Lowercase letters and digits only, so the same headline from two outlets is one story. */
export function normalizeWrestlingHeadline(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** The ledger key a story is claimed under; one per headline, never per day, so a re-post does not repeat. */
export function wrestlingStoryKey(title: string): string {
  return `wrestling:news:${normalizeWrestlingHeadline(title).slice(0, 180)}`
}

export function hostOfUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

/** The trusted outlet a link points at, or null. */
export function wrestlingOutlet(url: string): string | null {
  const host = hostOfUrl(url)
  if (!host) return null
  return WRESTLING_NEWS_DOMAINS.find((d) => host === d || host.endsWith(`.${d}`)) ?? null
}

export type WrestlingArticleInput = {
  title: string
  description: string | null
  url: string
  source: string | null
  publishedAt: string | null
}

export type WrestlingStory = {
  title: string
  url: string
  outlet: string
  sourceName: string
  promotion: WrestlingPromotion
  publishedAt: Date
  /** A result-style headline: bell only, never a push. */
  spoiler: boolean
  storyKey: string
}

/**
 * The fresh WWE/AEW stories worth an alert, newest first, one per headline. A story with no publish
 * time is dropped rather than guessed at: "fresh" is the whole reason to send it.
 */
export function selectWrestlingStories(articles: WrestlingArticleInput[], now: Date): WrestlingStory[] {
  const out: WrestlingStory[] = []
  const seen = new Set<string>()
  for (const a of articles) {
    if (!a.publishedAt) continue
    const at = new Date(a.publishedAt)
    if (Number.isNaN(at.getTime())) continue
    if (at.getTime() < now.getTime() - WRESTLING_FRESH_WINDOW_MS) continue
    // A future-dated story is a provider clock error, not news from the future.
    if (at.getTime() > now.getTime() + 10 * 60 * 1000) continue
    const promotion = detectPromotion(a.title)
    if (!promotion) continue
    if (isClickbait(a.title)) continue
    const outlet = wrestlingOutlet(a.url)
    if (!outlet) continue
    const storyKey = wrestlingStoryKey(a.title)
    if (seen.has(storyKey)) continue
    seen.add(storyKey)
    out.push({
      title: a.title,
      url: a.url,
      outlet,
      sourceName: a.source?.trim() || outlet,
      promotion,
      publishedAt: at,
      spoiler: isResultSpoiler(a.title, a.description),
      storyKey,
    })
  }
  return out.sort((x, y) => y.publishedAt.getTime() - x.publishedAt.getTime())
}
