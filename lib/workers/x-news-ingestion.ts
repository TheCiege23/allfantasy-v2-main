/**
 * X (Twitter) API News Ingestion Engine
 *
 * Fetches real-time player news from X/Twitter via the Grok search API.
 * Categories: injuries, suspensions, trades, signings, team news, player news.
 * Results are persisted to PlayerNewsRecord and InjuryReportRecord tables.
 * Cached until new updates arrive for each player.
 *
 * Flow:
 * 1. Cron runs every 5-15 minutes (configurable)
 * 2. Searches X for sport-specific keywords
 * 3. Deduplicates against existing records
 * 4. Classifies by category (injury, trade, signing, suspension, etc.)
 * 5. Persists to DB
 * 6. Triggers notifications for affected rostered players
 */

import { prisma } from '@/lib/prisma'
import { redactAndCap } from '@/lib/security/redactSecrets'
import { rotateForFairness, remainingFor, type RunBudget } from '@/lib/cron/runBudget'
import { buildNewsPlayerIndex, type NewsPlayerIndex } from '@/lib/player-identity/resolveNewsPlayer'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import {
  classifyPlayerNewsCategory,
  type PlayerNewsCategory,
} from '@/lib/news/player-news-category'
// Aliased: this file already has a private `searchXForNews` that predates the
// real one and passes `web_search` rather than `x_search`.
import {
  searchXForNews as searchSubjectOnX,
  type XNewsKind,
  type XNewsResult,
} from '@/lib/ai/xNewsSearch'

export type { PlayerNewsCategory as NewsCategory } from '@/lib/news/player-news-category'

export type XNewsItem = {
  headline: string
  body: string
  playerName: string | null
  team: string | null
  sport: string
  category: PlayerNewsCategory
  impact: 'high' | 'medium' | 'low'
  source: string
  sourceUrl: string | null
  publishedAt: Date
}

// Sport-specific search queries for X API
const SPORT_SEARCH_QUERIES: Record<string, string[]> = {
  nfl: [
    '(injury OR injured OR ruled out OR questionable OR doubtful OR IR OR concussion) (NFL) -fantasy -DFS -bet',
    '(traded OR trade OR signs OR signed OR released OR waived OR cut) (NFL) -fantasy -mock',
    '(suspended OR suspension) (NFL)',
    '(placed on IR OR injured reserve OR out for season) (NFL)',
  ],
  nba: [
    '(injury OR injured OR out tonight OR GTD OR game-time decision OR ruled out) (NBA)',
    '(traded OR trade OR signs OR signed OR released OR waived) (NBA)',
    '(suspended OR suspension) (NBA)',
    '(load management OR rest OR sitting out) (NBA)',
  ],
  mlb: [
    '(injured list OR IL OR day-to-day OR TJS OR Tommy John) (MLB)',
    '(traded OR trade OR signs OR signed OR DFA OR designated for assignment) (MLB)',
    '(suspended OR suspension) (MLB)',
  ],
  nhl: [
    '(injury OR injured OR day-to-day OR LTIR OR IR) (NHL)',
    '(traded OR trade OR signs OR signed OR waived) (NHL)',
    '(suspended OR suspension) (NHL)',
  ],
  ncaaf: [
    '(injury OR injured OR out for season OR transfer portal) (college football OR CFB)',
    '(transfer portal OR commits OR decommits) (college football)',
  ],
  ncaab: [
    '(injury OR injured OR out OR transfer portal) (college basketball OR CBB)',
    '(transfer portal OR commits) (college basketball)',
  ],
  soccer: [
    '(injury OR injured OR ruled out OR doubtful) (Premier League OR La Liga OR Serie A OR Bundesliga)',
    '(transfer OR signs OR signed OR loan) (Premier League OR La Liga)',
  ],
}

// Impact classification
//
// ⚠ EVERY ENTRY MUST BE LOWERCASE. `classifyImpact` lowercases the haystack and
// matches with `.includes()`, so an entry carrying a capital can never fire.
// Until 2026-08-27 four did — 'placed on IR', 'ACL', 'TJS' and 'DNP' — and were
// dead for the life of this file. 'ACL' never once matched; a torn-ACL report
// only ever scored high because 'torn' happened to be listed separately. There
// is a test that fails if a capital reappears here.
//
// The vocabulary is written for how REPORTERS write, not how injury designations
// read. A live run on 2026-08-27 scored "on the mend" and "status is up in the
// air" as low, because the original list only knew official statuses like
// "questionable" — words that rarely appear in a Schefter post.
const HIGH_IMPACT_KEYWORDS = [
  'ruled out', 'out for the season', 'out for season', 'season-ending', 'season ending',
  'placed on ir', 'injured reserve', 'pup list', 'carted off', 'stretchered',
  'will miss', 'expected to miss', 'tommy john', 'achilles',
  'traded', 'suspended', 'released', 'waived',
  'surgery', 'torn', 'ruptured', 'fracture', 'broken',
]
const MEDIUM_IMPACT_KEYWORDS = [
  'questionable', 'doubtful', 'day-to-day', 'day to day', 'week-to-week', 'week to week',
  'game-time decision', 'game time decision', 'did not practice', 'limited',
  'on the mend', 'up in the air', 'in doubt', 'uncertain', 'no timetable',
  'expected to return', 'returned to practice', 'cleared', 'activated',
  'signed', 'extension',
]

// Acronyms need word boundaries: a bare 'ir' as a substring matches "first",
// "third" and "retire", which would score most of the feed as high impact.
const HIGH_IMPACT_ACRONYMS = /\b(acl|mcl|pcl|tjs|ir)\b/
const MEDIUM_IMPACT_ACRONYMS = /\b(gtd|dnp)\b/

/**
 * How long the cron holding this leads each query, for `rotateForFairness`.
 *
 * ⚠ MUST MATCH THE CRON'S OWN INTERVAL — six hours, per this route's entry in
 * cron-schedule.json — or the same query leads every fire and rotation buys nothing, which is the
 * exact starvation the helper's own header describes. Rotation only bites when a run is
 * truncated, which is the case this all exists for.
 */
const XNEWS_ROTATION_PERIOD_MS = 6 * 60 * 60 * 1000

/**
 * Cap on ONE provider search, before the remaining budget is taken into account.
 *
 * The budget is checked BETWEEN queries, so without a per-call clamp a single hung retrieval
 * spends the whole run inside one unit, where the budget cannot see it. `remainingFor` in
 * `lib/cron/runBudget.ts` is exactly that clamp, and it is used below rather than a local
 * `Math.min`, on that helper's own instruction: a second copy of the rule is the
 * duplicate-implementation failure CLAUDE.md records for `normalizePlayerName`, and copies drift.
 *
 * ⚠ AN UNBUDGETED CALLER GETS THIS CAP, NOT "NO TIMEOUT" — `remainingFor(undefined, cap)` returns
 * the cap. That is a deliberate behaviour change: the call had no timeout at all before, which is
 * how one search could consume a whole run. There is no caller for whom an unbounded search is
 * the right answer.
 */
const XNEWS_SEARCH_TIMEOUT_MS = 60_000

/**
 * Run the X API news ingestion for all sports.
 *
 * 🛑 BOUNDED PER RUN, AND IT HAS TO BE. Every unit here is unbounded on its own: a provider
 * search, then one dedupe read plus an insert per returned item, plus an injury upsert. The job
 * sat at a stable ~50s for the whole offseason ONLY because nothing was new — measured across 40
 * scheduled runs, every sub-70s run reported `newRecords: 0` and every 200s+ run reported 32-38.
 * When the NFL season started on 2026-09-04 the same code went from ~50s to 130-280s in a day and
 * began hitting the platform's 300s edge ceiling, which answers 502 itself.
 *
 * So the shape is the one `lib/cron/runBudget.ts` was written for: stop before the ceiling, say
 * what was not reached, let the next fire continue. Queries are rotated so a truncated run does
 * not drop the same query forever.
 */
export async function runXNewsIngestion(sports?: string[], budget?: RunBudget): Promise<{
  fetched: number
  newRecords: number
  duplicatesSkipped: number
  injuryRecords: number
  /** Queries not attempted because the budget ran out or the provider refused access. Zero means the run was complete. */
  deferredQueries: number
  errors: string[]
}> {
  const targetSports = sports ?? Object.keys(SPORT_SEARCH_QUERIES)
  /*
   * An absolute instant, captured once — that is the shape `remainingFor` takes, and the shape
   * `rollingInsightsTeamsPlayers` and `sleeperIdentitySync` already pass it. Deriving it from the
   * budget keeps ONE source of truth for when this run must stop; a separately-configured deadline
   * could disagree with `exhausted()` and each would be right about a different thing.
   */
  const deadlineAt = budget ? Date.now() + budget.remainingMs() : undefined
  let fetched = 0
  let newRecords = 0
  let duplicatesSkipped = 0
  let injuryRecords = 0
  let deferredQueries = 0
  const errors: string[] = []
  let accessDenied = false

  for (const sport of targetSports) {
    const queries = SPORT_SEARCH_QUERIES[sport]
    if (!queries) continue

    /*
     * Rotated BEFORE the budget check, so the count of deferred queries is correct even when the
     * budget is already spent and this sport contributes nothing but a deferral.
     */
    const ordered = rotateForFairness(queries, XNEWS_ROTATION_PERIOD_MS)

    if (accessDenied || budget?.exhausted()) {
      deferredQueries += ordered.length
      continue
    }

    const playerIndex = await buildNewsPlayerIndex(sport)

    for (let i = 0; i < ordered.length; i += 1) {
      const query = ordered[i]
      // Checked BETWEEN units, never during one — the contract runBudget documents.
      if (budget?.exhausted()) {
        deferredQueries += ordered.length - i
        break
      }

      /*
       * ⚠ `null` MEANS DO NOT START THE CALL, not "no timeout". `remainingFor` returns null
       * inside its 1s floor precisely so a request that cannot finish is never issued — a
       * zero-timeout call would surface as a provider error, which is a different and more
       * misleading claim than "we ran out of time".
       */
      const searchMs = remainingFor(deadlineAt, XNEWS_SEARCH_TIMEOUT_MS)
      if (searchMs == null) {
        deferredQueries += ordered.length - i
        break
      }

      try {
        const items = await searchXForNews(query, sport, searchMs)
        fetched += items.length

        for (const item of items) {
          /*
           * A second, finer boundary. One query can return 20 items and each costs a dedupe read
           * plus an insert plus a possible upsert, which on a contended single-core worker is the
           * phase that actually grew when the season started. Dropping the tail of a query is
           * safe: nothing is half-written, and the next fire searches afresh.
           */
          if (budget?.exhausted()) break

          const persisted = await persistNewsItem(item, playerIndex)
          if (persisted === 'new') {
            newRecords++
            // If it's an injury, also create/update injury record
            if (item.category === 'injury' && item.playerName) {
              await persistInjuryFromNews(item)
              injuryRecords++
            }
          } else if (persisted === 'duplicate') {
            duplicatesSkipped++
          }
        }
      } catch (e) {
        errors.push(`${sport}: ${e instanceof Error ? e.message : String(e)}`)
        // Every query in this pass uses the same credential. Keep the failed receipt
        // and try again on the next scheduled run, without hammering a blocked account.
        if (e instanceof SearchAccessDenied) {
          accessDenied = true
          deferredQueries += ordered.length - i - 1
          break
        }
      }
    }
  }

  return { fetched, newRecords, duplicatesSkipped, injuryRecords, deferredQueries, errors }
}

class SearchAccessDenied extends Error {}

/**
 * Search X/Twitter for news using Grok's search capabilities.
 *
 * ⚠ `timeoutMs` IS REQUIRED. It was optional for one revision, which left an
 * "unbounded search" branch that the sole caller could no longer reach — an untestable path that
 * reads as a supported mode. There is one call site and `remainingFor` always hands it a number.
 */
async function searchXForNews(query: string, sport: string, timeoutMs: number): Promise<XNewsItem[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const { xaiResponsesJson, parseTextFromXaiResponse } = await import('@/lib/xai-client')

    const result = await xaiResponsesJson({
      model: 'grok-3-mini',
      messages: [
        {
          role: 'user',
          content: `Search X/Twitter for the latest fantasy sports news. Extract player names, teams, and categorize each result.\n\nSearch query: ${query}\n\nFor each result, return JSON array with objects containing: headline, playerName, team, category (injury/trade/signing/suspension/release/roster_move), impact (high/medium/low), body (brief summary).`,
        },
      ],
      tools: [{ type: 'web_search' as const }],
      signal: controller.signal,
    })

    /*
     * 🛑 A FAILED CALL MUST NOT READ AS "NO NEWS". This returned [] on any non-OK answer, and the catch below did
     * the same for a throw, so the job recorded success with 0 rows and no error from 2026-09-16 (the last
     * x_grok_search row in player_news) to at least 2026-12-12. Both now reach the caller, which records the
     * error on the run (work order 2026-12-12 §2e).
     */
    if (!result.ok) {
      if (result.status === 401 || result.status === 403) {
        throw new SearchAccessDenied(`xAI search failed (HTTP ${result.status}): provider access denied`)
      }
      throw new Error(`xAI search failed (HTTP ${result.status}): ${redactAndCap(result.details, 160)}`)
    }

    // Responses API returns structured output on result.json.output — pull the
    // text payload via the shared helper and hand it to the parser.
    const outputText = parseTextFromXaiResponse(result.json)
    if (!outputText) throw new Error('xAI search answered with no text output')

    return parseXNewsResponse(outputText, sport)
  } catch (e) {
    console.warn(`[x-news] Search failed for ${sport}:`, e instanceof Error ? e.message : String(e))
    throw e
  } finally {
    // The abort must not outlive the call: a live timer holds the event loop open, and on this
    // worker that is a leak per query per run.
    clearTimeout(timer)
  }
}

/**
 * Parse Grok's response into structured news items.
 */
function parseXNewsResponse(output: unknown, sport: string): XNewsItem[] {
  const items: XNewsItem[] = []

  // Extract text from response
  let text = ''
  if (typeof output === 'string') {
    text = output
  } else if (Array.isArray(output)) {
    text = output.map((o) => {
      if (typeof o === 'string') return o
      if (typeof o === 'object' && o !== null && 'text' in o) return String((o as { text: unknown }).text)
      return JSON.stringify(o)
    }).join('\n')
  } else if (typeof output === 'object' && output !== null) {
    text = JSON.stringify(output)
  }

  // Try to extract JSON array from response
  const jsonMatch = text.match(/\[[\s\S]*?\]/g)
  if (jsonMatch) {
    for (const match of jsonMatch) {
      try {
        const arr = JSON.parse(match) as Array<Record<string, unknown>>
        for (const obj of arr) {
          if (!obj.headline && !obj.playerName) continue
          items.push({
            headline: String(obj.headline ?? obj.title ?? ''),
            body: String(obj.body ?? obj.summary ?? obj.description ?? ''),
            playerName: obj.playerName ? String(obj.playerName) : null,
            team: obj.team ? String(obj.team) : null,
            sport: normalizeToSupportedSport(sport),
            category: classifyPlayerNewsCategory(String(obj.headline ?? ''), String(obj.body ?? '')),
            impact: classifyImpact(String(obj.headline ?? '') + ' ' + String(obj.body ?? '')),
            source: 'x_grok_search',
            sourceUrl: obj.url ? String(obj.url) : null,
            publishedAt: new Date(),
          })
        }
      } catch { /* not valid JSON array, skip */ }
    }
  }

  // If no JSON found, try to extract from plain text
  if (items.length === 0 && text.length > 20) {
    const lines = text.split('\n').filter((l) => l.trim().length > 10)
    for (const line of lines.slice(0, 10)) {
      const playerMatch = line.match(/([A-Z][a-z]+ [A-Z][a-z]+)/)
      if (playerMatch) {
        items.push({
          headline: line.trim().slice(0, 200),
          body: line.trim(),
          playerName: playerMatch[1],
          team: null,
          sport: normalizeToSupportedSport(sport),
          category: classifyPlayerNewsCategory(line, ''),
          impact: classifyImpact(line),
          source: 'x_grok_search',
          sourceUrl: null,
          publishedAt: new Date(),
        })
      }
    }
  }

  return items.slice(0, 20) // Max 20 items per query
}

/**
 * Exported for tests. Keyword matching cannot read negation — "avoided a torn
 * ACL" scores high — so treat the result as a coarse sort key, never as a claim
 * about severity.
 */
export function classifyImpact(text: string): 'high' | 'medium' | 'low' {
  const lower = text.toLowerCase()
  if (HIGH_IMPACT_KEYWORDS.some((kw) => lower.includes(kw)) || HIGH_IMPACT_ACRONYMS.test(lower)) {
    return 'high'
  }
  if (MEDIUM_IMPACT_KEYWORDS.some((kw) => lower.includes(kw)) || MEDIUM_IMPACT_ACRONYMS.test(lower)) {
    return 'medium'
  }
  return 'low'
}

const DEDUPE_WINDOW_MS = 4 * 60 * 60 * 1000

/**
 * How much two headlines must overlap to count as the same story.
 *
 * 0.7 separates the two cases that matter, measured on real output:
 *   "… Schefter reports … is on the mend"   vs
 *   "… Schefter reported that … is on the mend"   -> 0.79, same story
 *   "Jeanty limited in practice Wednesday"  vs
 *   "Jeanty limited in practice Thursday"         -> 0.60, different days
 * Raising it re-admits phrasing drift; lowering it starts collapsing a week of
 * practice reports into one row.
 */
const DEDUPE_SIMILARITY = 0.7

/**
 * Words of 3+ characters, lowercased, punctuation and smart quotes stripped.
 *
 * URLs are removed WHOLE before tokenising. Left in, one link contributes
 * "https", "com", the handle and a 19-digit status id — four to five tokens of
 * pure noise that dilute the overlap. Measured on real stored rows: two
 * recordings of the same Schefter story scored 0.579 and were judged distinct
 * purely because one predated the citation strip and still carried its URL.
 *
 * That coupling is the point of doing this: without it, dedupe silently depends
 * on stripInlineCitations having run first, and any future path that stores a
 * headline with a link in it gets duplicate rows with no failing test.
 */
function headlineTokens(headline: string): Set<string> {
  return new Set(
    headline
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      // Long digit runs are ids, not content. Short ones stay: a year or a week
      // number can be the only thing separating two stories.
      .filter((w) => w.length > 2 && !/^\d{5,}$/.test(w)),
  )
}

/**
 * Jaccard overlap of two headlines, 0..1.
 *
 * Exported for tests. Deliberately not stemming: "reports"/"reported" differ by
 * one token out of a dozen, so set overlap already absorbs it, and a stemmer
 * would be a dependency plus a new class of surprise.
 */
export function headlineSimilarity(a: string, b: string): number {
  const ta = headlineTokens(a)
  const tb = headlineTokens(b)
  if (ta.size === 0 || tb.size === 0) return 0
  let shared = 0
  for (const t of ta) if (tb.has(t)) shared++
  return shared / (ta.size + tb.size - shared)
}

/**
 * Persist a news item, deduplicating by player + similar headline + time.
 *
 * ⚠ Exact headline equality is not enough. Grok rephrases the same story between
 * runs even at temperature 0 — an observed pair differed only by "reports" vs
 * "reported that" — so an equality check let the same news land twice each time
 * the cache expired. That is harmless on a button press and corrosive on a
 * schedule, which is why this compares similarity instead.
 */
async function persistNewsItem(
  item: XNewsItem,
  /**
   * Optional canonical-player index. Passed in rather than built here because this function runs
   * once per news item and the registry read is per SPORT — building it inside would turn one
   * indexed read into hundreds. Omitted, the row is written unattributed exactly as before.
   */
  index?: NewsPlayerIndex,
): Promise<'new' | 'duplicate' | 'error'> {
  if (!item.headline.trim()) return 'error'

  // An unattributed item has no player to scope the comparison to, and matching
  // on headline alone would dedupe across different players. Previously the
  // `?? undefined` here silently dropped the playerName filter entirely.
  const playerName = item.playerName?.trim()

  if (playerName) {
    const since = new Date(Date.now() - DEDUPE_WINDOW_MS)
    const recent = await prisma.playerNewsRecord
      .findMany({
        where: { sport: item.sport, playerName, publishedAt: { gte: since } },
        select: { headline: true },
        // Bounded: a player with more than this in four hours is already an
        // anomaly, and the comparison is in-memory.
        take: 50,
      })
      .catch(() => [] as { headline: string }[])

    const duplicate = recent.some(
      (r) =>
        r.headline === item.headline ||
        headlineSimilarity(r.headline, item.headline) >= DEDUPE_SIMILARITY,
    )
    if (duplicate) return 'duplicate'
  }

  const inserted = await prisma.playerNewsRecord.create({
    data: {
      sport: item.sport,
      // Resolved against the canonical registry. Null stays null: an unresolved name is kept as
      // GENERAL NEWS with its headline intact rather than dropped, and `playerId IS NOT NULL`
      // becomes the marker for "attributed to a player" without needing a schema change.
      playerId: index?.resolve(item.playerName, item.team).playerId ?? null,
      // PlayerNewsRecord.playerName is a non-nullable String column; coerce
      // null items (unattributed headlines) to an empty string. Downstream
      // notification dispatch filters these out via a trim check.
      playerName: item.playerName ?? '',
      team: item.team,
      headline: item.headline,
      body: item.body.slice(0, 2000),
      impact: item.impact,
      fantasyRelevant: true,
      source: item.source,
      publishedAt: item.publishedAt,
    },
  }).then(
    () => 'ok' as const,
    (e: unknown) => {
      // Was: swallow and return 'new' regardless, logged as "likely duplicate".
      // That overstated newRecords and disguised real write errors — a headline
      // over the VarChar(256) limit looked like successful deduplication.
      console.warn('[x-news] Insert failed:', e instanceof Error ? e.message : String(e))
      return 'failed' as const
    },
  )

  return inserted === 'ok' ? 'new' : 'error'
}

/**
 * Create/update an injury record from a news item.
 *
 * Returns the unique key of the row it touched, or null if it skipped or failed.
 * The caller needs this because the write is an UPSERT: two news items about one
 * player that derive the same status on the same day land on the SAME row, so
 * counting calls overstates rows. Measured 2026-08-27 — two bullets reported as
 * "2 injury records" produced exactly one row.
 */
async function persistInjuryFromNews(item: XNewsItem): Promise<string | null> {
  if (!item.playerName) return null

  const lower = item.headline.toLowerCase() + ' ' + item.body.toLowerCase()

  // Determine injury status
  let status = 'Unknown'
  if (lower.includes('ruled out') || lower.includes('out for')) status = 'Out'
  else if (lower.includes('doubtful')) status = 'Doubtful'
  else if (lower.includes('questionable')) status = 'Questionable'
  else if (lower.includes('day-to-day')) status = 'Day-to-Day'
  else if (lower.includes('placed on ir') || lower.includes('injured reserve')) status = 'IR'
  else if (lower.includes('concussion')) status = 'Concussion Protocol'
  else if (lower.includes('limited')) status = 'Limited'

  // Determine body part
  let bodyPart = 'Undisclosed'
  const bodyParts = ['hamstring', 'knee', 'ankle', 'shoulder', 'back', 'groin', 'calf', 'hip', 'wrist', 'elbow', 'foot', 'neck', 'ribs', 'quad', 'achilles', 'thumb', 'finger', 'toe', 'hand', 'arm', 'leg']
  for (const part of bodyParts) {
    if (lower.includes(part)) { bodyPart = part.charAt(0).toUpperCase() + part.slice(1); break }
  }

  const today = new Date()
  today.setHours(0, 0, 0, 0)

  return await prisma.injuryReportRecord.upsert({
    where: {
      uniq_injury_reports_player_report_status: {
        sport: item.sport,
        playerId: item.playerName, // Use name as ID fallback
        reportDate: today,
        status,
      },
    },
    create: {
      sport: item.sport,
      playerId: item.playerName,
      playerName: item.playerName,
      team: item.team ?? 'UNKNOWN',
      status,
      bodyPart,
      notes: item.headline,
      reportDate: today,
    },
    update: {
      status,
      bodyPart,
      notes: item.headline,
      team: item.team ?? 'UNKNOWN',
    },
  }).then(
    () => `${item.sport}|${item.playerName}|${today.toISOString().slice(0, 10)}|${status}`,
    () => null,
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Player-scoped ingestion, via first-party X search
// ─────────────────────────────────────────────────────────────────────────────

/** PlayerNewsRecord.headline is VarChar(256); persistNewsItem does not truncate it. */
const HEADLINE_MAX = 256

/**
 * Strip the inline markdown citation links Grok embeds mid-sentence.
 *
 * Observed on a live run 2026-08-27: bullets come back as
 *   Adam Schefter reports … is "on the mend."[[2]](https://x.com/AdamSchefter/status/209…)
 * Stored verbatim that lands raw markdown in a VarChar(256) headline, truncated
 * mid-URL, and renders as literal "[[2]](https://…" in the panel. The URLs are
 * not lost — they are already in `citations`, which is where links belong.
 */
export function stripInlineCitations(text: string): string {
  return text
    // [[2]](url) and [2](url) — the numeric footnote form Grok actually emits.
    .replace(/\[+\s*\d+\s*\]+\(\s*https?:\/\/[^)\s]*\s*\)/g, '')
    // Any remaining [label](url), which the same prompt can produce.
    .replace(/\[([^\]]*)\]\(\s*https?:\/\/[^)\s]*\s*\)/g, '$1')
    // A bare trailing url left behind by a malformed link.
    .replace(/\s*https?:\/\/\S+$/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/**
 * Deliberately small. Each subject spends — see the cost note on
 * ingestXNewsForPlayers before raising it.
 */
const DEFAULT_MAX_SUBJECTS = 25

/**
 * Convert one search result into PlayerNewsRecord-shaped items.
 *
 * One bullet is one attributed statement, so one bullet is one record. When the
 * model returned prose instead of the requested JSON (parseModelJson's fallback
 * path) there is still a single item worth keeping.
 *
 * Exported for tests: the mapping choices here (what becomes a headline, what
 * `publishedAt` actually means, where citations go now that there is no URL
 * column) are the kind that rot silently.
 */
export function toNewsItems(
  result: Extract<XNewsResult, { ok: true }>,
  ctx: { sport: string; name: string; team: string | null },
): XNewsItem[] {
  // Citations are search-level, not claim-level: every annotation comes back
  // with start_index and end_index 0, so nothing maps a post to the bullet it
  // supports. Attaching the whole list to each row is therefore the only honest
  // representation — and PlayerNewsRecord has no URL column, so they ride in
  // `body` rather than being dropped the way sourceUrl is.
  const sources = result.citations.length
    ? `\n\nSources consulted:\n${result.citations.map((c) => c.url).join('\n')}`
    : ''

  const summary = stripInlineCitations(result.summary)
  const bullets = result.bullets.map(stripInlineCitations).filter((b) => b !== '')
  const lines = bullets.length > 0 ? bullets : summary ? [summary] : []

  return lines.map((line) => {
    const headline = line.slice(0, HEADLINE_MAX)
    const body = `${summary || line}${sources}`
    return {
      headline,
      body,
      // Exact by construction — this is the name we searched for, not one the
      // model extracted. That is the whole point: see the note on the caller.
      playerName: ctx.name,
      team: ctx.team,
      sport: ctx.sport,
      // Both classifiers are deterministic keyword rules. The model never gets
      // to decide category or impact, per the boundary in lib/ai/xNewsSearch.ts.
      category: classifyPlayerNewsCategory(headline, body),
      impact: classifyImpact(`${headline} ${body}`),
      source: 'x_search',
      sourceUrl: result.citations[0]?.url ?? null,
      // NOT when the reporter posted. x_search annotations carry no timestamp,
      // so this is when WE searched. Never render it as "reported at".
      publishedAt: new Date(result.searchedAt),
    }
  })
}

/**
 * Search X for a KNOWN list of players and write the results to PlayerNewsRecord.
 *
 * WHY THIS EXISTS ALONGSIDE runXNewsIngestion. That function sweeps sport-wide
 * keyword queries and asks the model to extract player names from whatever comes
 * back. Decision OS cannot consume most of that: its reader in
 * lib/decision-os/world/port.ts matches `playerName` against roster names with an
 * exact case-insensitive `in` list and no fuzzy fallback, so an extracted name
 * spelled even slightly differently is invisible to it. Here the name is an
 * INPUT, so it matches by construction. That is the difference between rows that
 * reach lineup signals and rows that just sit in the table.
 *
 * It also genuinely searches X. runXNewsIngestion passes `web_search`, not
 * `x_search`, so despite this file's name it has never had first-party X access.
 *
 * COST — READ THIS BEFORE ADDING A CALLER. One subject is not one API call. Grok
 * picks its own retrieval budget and was observed issuing 8-15 server-side
 * x_search calls for a single subject (2026-08-27), each billed. Sweeping one
 * 12-team league's rosters would be thousands of billed searches per run. That is
 * why `players` is an explicit list with a hard cap and there is no "all rostered
 * players" mode: this is an on-demand, narrow-scope tool, not a cron over
 * everyone.
 *
 * Never throws. A disabled spend switch, a provider error and a genuine "no news"
 * are all reported in the return value, because a news lookup failing should
 * degrade a surface, not break the request that asked for it.
 */
export async function ingestXNewsForPlayers(input: {
  sport: string
  players: Array<{ name: string; team?: string | null }>
  kind?: XNewsKind
  lookbackHours?: number
  /** Hard ceiling on subjects searched in one call. Each one spends. */
  maxPlayers?: number
}): Promise<{
  searched: number
  /** Subjects dropped because they exceeded maxPlayers. */
  skipped: number
  newRecords: number
  duplicatesSkipped: number
  /**
   * Distinct InjuryReportRecord rows touched — NOT the number of injury bullets.
   * That write is an upsert keyed on (sport, playerId, reportDate, status), so
   * two bullets about one player deriving the same status on one day land on a
   * single row. Counting calls reported 2 for a row count of 1.
   */
  injuryRecords: number
  /** Searched successfully and there was genuinely nothing to report. Not errors. */
  noNews: string[]
  errors: string[]
}> {
  // Same normalisation the sweep path writes with, so both produce rows that
  // port.ts's `where: { sport }` finds. It is non-nullable and falls back to a
  // default sport rather than returning null.
  const sport = normalizeToSupportedSport(input.sport)

  const seen = new Set<string>()
  const subjects = input.players.filter((p) => {
    const name = p.name?.trim()
    if (!name) return false
    const key = name.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  const cap = Math.max(0, input.maxPlayers ?? DEFAULT_MAX_SUBJECTS)
  const targets = subjects.slice(0, cap)

  let newRecords = 0
  let duplicatesSkipped = 0
  const injuryRowKeys = new Set<string>()
  const noNews: string[] = []
  const errors: string[] = []

  const playerIndex = await buildNewsPlayerIndex(sport)

  for (const player of targets) {
    const name = player.name.trim()
    const result = await searchSubjectOnX({
      sport: input.sport,
      subject: name,
      teamName: player.team ?? null,
      // Injury is the kind whose value decays fastest, and the one Decision OS
      // lineup signals actually consume.
      kind: input.kind ?? 'injury',
      lookbackHours: input.lookbackHours,
    })

    if (!result.ok) {
      errors.push(`${name}: ${result.error}`)
      continue
    }
    // A well-formed empty result is a real answer, and writing a row for it
    // would manufacture news that nobody reported.
    if (result.empty) {
      noNews.push(name)
      continue
    }

    for (const item of toNewsItems(result, { sport, name, team: player.team ?? null })) {
      const persisted = await persistNewsItem(item, playerIndex)
      if (persisted === 'new') {
        newRecords++
        if (item.category === 'injury') {
          // Distinct keys, not calls: the injury write is an upsert, so two
          // bullets about one player with the same derived status on the same
          // day touch ONE row. Counting calls reported 2 for a single row.
          const key = await persistInjuryFromNews(item)
          if (key) injuryRowKeys.add(key)
        }
      } else if (persisted === 'duplicate') {
        duplicatesSkipped++
      }
    }
  }

  return {
    searched: targets.length,
    skipped: subjects.length - targets.length,
    newRecords,
    duplicatesSkipped,
    injuryRecords: injuryRowKeys.size,
    noNews,
    errors,
  }
}
