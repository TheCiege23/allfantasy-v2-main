import 'server-only'

import type { UserLeague } from '@/app/dashboard/types'
import { describeAge } from '@/lib/sports-data/freshnessPolicy'
import { handoffFor } from './platformLinks'

/**
 * The "outstanding issues" feed behind the AF Core home screen.
 *
 * The handoff's screen shows ten issues — empty FLEX slots, a player stuck on IR,
 * a trade offer, unconfirmed waiver claims, a bye-week hole. Those come from
 * per-league roster and transaction state that this codebase does NOT yet compute
 * for imported leagues; there is no engine producing them today.
 *
 * So this derives only what is genuinely knowable right now, and returns an empty
 * list otherwise. A dashboard that invents "FLEX is empty" for a league we have
 * not read a lineup from would be worse than an honest empty state — it sends the
 * user to Sleeper to fix a problem that may not exist, and the one thing this
 * product sells is that its reads are trustworthy.
 *
 * `detectorsAvailable` reports which categories can currently fire, so the screen
 * can say what it is and is not watching rather than implying it watches
 * everything and found nothing.
 */

export type IssueSeverity = 'bad' | 'warn' | 'info'

export type CoreIssue = {
  id: string
  severity: IssueSeverity
  /** Short glyph shown in the severity chip. */
  glyph: string
  title: string
  /** "Sleeper › Lineup · locks in 1h 04m" — platform, area, then the specifics. */
  meta: string
  /*
   * Nullable because not every issue belongs to one league. The collapsed
   * stale-sync row stands for all of them at once, and pinning it to an
   * arbitrary member would make the row lie about what it describes.
   */
  leagueId: string | null
  leagueName: string | null
  platform: string | null
  /** Absolute deadline, when one is known. Drives sort and the urgent styling. */
  deadline: Date | null
  action: { label: string; href: string; external: boolean } | null
  /**
   * What `title`, `meta` and the action label were built from (2026-10-04), so the decision queue can
   * say them in the reader's language. Every producer runs on the SERVER, which does not know it, so
   * the English fields stay exactly as they were and `lib/core-app/decisionQueueCopy.ts` rebuilds the
   * Spanish at render. An issue without parts renders its English — never half a sentence.
   */
  priority?: import('./managerPriorities').Priority
  parts?: CoreIssueParts
}

/** Platform names (`titleCasePlatform`) and league names are proper nouns and stay as they are. */
export type CoreIssueParts =
  | { kind: 'draft-upcoming'; today: boolean; leagueName: string; platform: string; at: string; actionPlatform: string | null }
  | { kind: 'stale'; leagueName: string; platform: string; lastReadAgo: string | null; actionPlatform: string | null }
  | { kind: 'stale-aggregate'; count: number; neverRead: boolean; platforms: string[] }
  | { kind: 'empty-slot'; count: number; leagueName: string; platform: string; checkedAt: string | null }
  | { kind: 'best-ball'; leagueName: string; missing: string[]; runKnown?: boolean }
  | { kind: 'incoming' | 'claims' | 'check-starters'; leagueName: string; count: number; timed: boolean }
  | {
      kind: 'starter-out'
      leagueName: string
      platform: string
      flaggedCount: number
      flagged: { name: string; slot: string; status: string } | null
      week: number | null
      /** The soonest flagged starter's kickoff, ISO — the clock is built at render with `kickoffClock`. */
      kickoffAt: string | null
      checkedAt: string | null
    }
  | { kind: 'drafting'; leagueName: string; platform: string }
  /** The home's one row standing for every `starter-out` row while the injury report is shown (homeGuide.ts). */
  | { kind: 'injury-summary'; starters: number; leagues: number }

type IssueDetector =
  | 'stale_sync'
  | 'disconnected_platform'
  | 'draft_upcoming'
  | 'empty_lineup_slot'
  | 'ir_blocked_player'
  | 'trade_offer'
  | 'waiver_claim'
  | 'bye_week_hole'
  | 'commissioner_vote'

type OutstandingIssuesResult = {
  issues: CoreIssue[]
  /** Detectors that can actually fire today, and why the rest cannot. */
  detectorsAvailable: IssueDetector[]
  detectorsUnavailable: Array<{ detector: IssueDetector; reason: string }>
}

/**
 * The provider's league page for an issue — a VERIFIED destination, or nothing.
 * Never a write action; always "open the platform".
 *
 * 🛑 THIS USED TO BUILD URLS BY HAND, AND ALL THREE WERE WRONG IN DIFFERENT WAYS:
 *   - ESPN and Yahoo went to the provider HOMEPAGE — no league id in the URL at all;
 *   - Sleeper fell back to `league.id`, AllFantasy's OWN row id, whenever
 *     `sleeperLeagueId` was absent: a sleeper.com URL for a league that does not exist;
 *   - and `/leagues/{id}` is not the verified league-page format (`/leagues/{id}/league`).
 * It now goes through the one verified resolver (`handoffFor`, user decision
 * 2026-09-14), which needs the PROVIDER's league id and returns null rather than guess.
 * The league-list rows carry `platformLeagueId` (see get-dashboard-league-list.ts);
 * `UserLeague` just does not declare it.
 */
function platformHome(league: UserLeague): { label: string; href: string; platformLabel: string } | null {
  const row = league as UserLeague & { platformLeagueId?: string | null }
  const link = handoffFor(
    {
      id: league.id,
      platform: league.platform,
      sport: league.sport,
      platformLeagueId: row.platformLeagueId ?? league.sleeperLeagueId ?? null,
      season: league.season ?? null,
      name: league.name,
    },
    'league',
  )
  return link ? { label: link.label, href: link.href, platformLabel: link.platformLabel } : null
}

/**
 * Leagues that live only in AllFantasy. `computeUserRole` in
 * lib/dashboard/get-dashboard-league-list.ts treats exactly these four values as
 * native, and the production league list emits `manual` for them.
 */
const NON_SYNCING_PLATFORMS = new Set(['allfantasy', 'af', 'manual', 'native'])

/**
 * Has this league's data gone stale? The ONE rule — the issues queue and the Sync
 * tab's urgency badge both call it, so a badge can never count a league the queue
 * does not list, or the reverse.
 */
function isStaleLeague(
  league: { platform?: string | null },
  lastSync: Date | null,
  now: Date,
): boolean {
  const platform = String(league.platform ?? '').toLowerCase()
  if (NON_SYNCING_PLATFORMS.has(platform)) return false
  return describeAge('fantasy_league', lastSync, now).stale
}

export function staleLeagueIds(
  leagues: Array<{ id: string; platform?: string | null }>,
  lastSyncByLeague: Record<string, Date | null>,
  now: Date,
): string[] {
  return leagues.filter((l) => isStaleLeague(l, lastSyncByLeague[l.id] ?? null, now)).map((l) => l.id)
}

/**
 * `lastSyncByLeague` from the league-list payload.
 *
 * ⚠ BOTH CALLERS USED TO OMIT THE ARGUMENT ENTIRELY, WHICH MADE THE DETECTOR
 * REPORT "NEVER READ" FOR EVERY LEAGUE, ALWAYS. Measured on production
 * 2026-08-20: /dashboard rendered "63 leagues have never been read" in the issue
 * queue while its own topbar chip, built from the same rows, read "34m ago" —
 * 54 of the 63 carried a `lastSyncedAt`. An optional parameter defaulting to
 * `null` per league does not fail loudly; it just makes the screen wrong. This
 * exists so the map is built the same way in both places.
 */
export function lastSyncByLeagueFrom(
  leagues: Array<{ id: string; lastSyncedAt?: Date | string | null }>,
): Record<string, Date | null> {
  const map: Record<string, Date | null> = {}
  for (const l of leagues) {
    const raw = l.lastSyncedAt
    if (!raw) {
      map[l.id] = null
      continue
    }
    const d = raw instanceof Date ? raw : new Date(raw)
    map[l.id] = Number.isNaN(d.getTime()) ? null : d
  }
  return map
}

function titleCasePlatform(platform: string): string {
  const p = platform.toLowerCase()
  if (p === 'espn') return 'ESPN'
  if (p === 'mfl') return 'MFL'
  return p.charAt(0).toUpperCase() + p.slice(1)
}

export function deriveOutstandingIssues(input: {
  leagues: UserLeague[]
  /** When each league last synced, keyed by league id. */
  lastSyncByLeague?: Record<string, Date | null>
  pausedSyncLeagueIds?: ReadonlySet<string>
  now?: Date
}): OutstandingIssuesResult {
  const now = input.now ?? new Date()
  const issues: CoreIssue[] = []
  /** Held back so they can be collapsed when there are too many to act on. */
  const staleIssues: CoreIssue[] = []

  for (const league of input.leagues) {
    const platform = String(league.platform ?? '').toLowerCase()
    const action = platformHome(league)

    // ── Detector: a draft with a known date that has not happened yet ──
    if (league.draftDate) {
      const when = new Date(league.draftDate)
      if (!Number.isNaN(when.getTime()) && when > now) {
        const hoursOut = (when.getTime() - now.getTime()) / 3_600_000
        issues.push({
          id: `${league.id}:draft`,
          // A draft inside a day is the most time-critical thing on this screen.
          severity: hoursOut <= 24 ? 'bad' : 'info',
          glyph: '▤',
          title: `Draft ${hoursOut <= 24 ? 'today' : 'coming up'} — ${league.name}`,
          meta: `${titleCasePlatform(platform)} › Draft · ${when.toUTCString().slice(0, 22)}`,
          leagueId: league.id,
          leagueName: league.name,
          platform,
          deadline: when,
          action: action ? { label: action.label, href: action.href, external: true } : null,
          parts: {
            kind: 'draft-upcoming',
            today: hoursOut <= 24,
            leagueName: league.name,
            platform: titleCasePlatform(platform),
            at: when.toISOString(),
            actionPlatform: action?.platformLabel ?? null,
          },
        })
      }
    }

    /*
     * ── Detector: this league's data has gone stale ──
     *
     * ⚠ A LEAGUE WITH NO EXTERNAL PLATFORM CANNOT BE "READ", SO IT CANNOT BE
     * STALE. Native / manual AllFantasy leagues have no upstream to sync from —
     * `lastSyncedAt` is null on all of them forever — and firing the detector on
     * them tells the reader to go re-sync a league that has nothing to sync.
     *
     * Listed explicitly rather than reusing `platformHome`'s null: that returns
     * null for CBS / MFL / Fantrax too, and those DO have an upstream that can go
     * stale — they just have no deep link yet.
     */
    if (NON_SYNCING_PLATFORMS.has(platform) || input.pausedSyncLeagueIds?.has(league.id)) continue

    const lastSync = input.lastSyncByLeague?.[league.id] ?? null
    const age = describeAge('roster', lastSync, now)
    /* The same predicate the Sync tab's urgency badge counts — see isStaleLeague. */
    if (isStaleLeague(league, lastSync, now)) {
      staleIssues.push({
        id: `${league.id}:stale`,
        severity: 'warn',
        glyph: '◷',
        title: `League data is stale — ${league.name}`,
        // Naming the age is the point: "we last read this 3d ago" is actionable,
        // "something is wrong" is not. describeAge returns "never synced" for a
        // null timestamp, which reads wrong after "last read" — so phrase the
        // two cases separately rather than concatenating into "last read never
        // synced".
        meta: lastSync
          ? `${titleCasePlatform(platform)} › Sync · last read ${age.label}`
          : `${titleCasePlatform(platform)} › Sync · never read`,
        leagueId: league.id,
        leagueName: league.name,
        platform,
        deadline: null,
        action: action ? { label: action.label, href: action.href, external: true } : null,
        parts: {
          kind: 'stale',
          leagueName: league.name,
          platform: titleCasePlatform(platform),
          lastReadAgo: lastSync ? age.label : null,
          actionPlatform: action?.platformLabel ?? null,
        },
      })
    }
  }

  /*
   * ⚠ COLLAPSE THE STALE-SYNC ROWS ABOVE A HANDFUL. Measured on production: one
   * account produced 604 of them, every row reading "League data is stale —
   * <name> · never read", and they buried the queue completely — the screen that
   * is supposed to answer "what needs me now" answered it 604 times with the
   * same sentence.
   *
   * The per-league rows are only useful while you can act on them one at a time.
   * Past that they are one fact about the account, not N facts about N leagues,
   * and the honest presentation is to say it once with the count. The individual
   * rows are not dropped silently — the aggregate states how many it stands for,
   * and it carries the same action as the rows it replaces.
   */
  const STALE_ROW_LIMIT = 3
  if (staleIssues.length > STALE_ROW_LIMIT) {
    const neverRead = staleIssues.filter((i) => i.meta?.includes('never read')).length
    // Every stale row is per-league so it always carries a platform; the filter
    // is for the type, which cannot know that.
    const platforms = [...new Set(staleIssues.map((i) => i.platform).filter((p): p is string => p != null))]
    issues.push({
      id: 'stale:aggregate',
      severity: 'warn',
      glyph: '◷',
      title:
        neverRead === staleIssues.length
          ? `${staleIssues.length} leagues have never been read`
          : `${staleIssues.length} leagues have stale data`,
      meta:
        platforms.length === 1
          ? `${titleCasePlatform(platforms[0])} › Sync · nothing has been read for these leagues yet`
          : `${platforms.length} platforms › Sync · nothing has been read for these leagues yet`,
      // Deliberately not scoped to one league — it is about all of them, and
      // pinning it to an arbitrary member would make the row lie about itself.
      leagueId: null,
      leagueName: null,
      platform: platforms.length === 1 ? platforms[0] : null,
      deadline: null,
      action: null,
      parts: {
        kind: 'stale-aggregate',
        count: staleIssues.length,
        neverRead: neverRead === staleIssues.length,
        platforms: platforms.map(titleCasePlatform),
      },
    })
  } else {
    issues.push(...staleIssues)
  }

  // Soonest deadline first, exactly as the handoff sorts it. Issues without a
  // deadline sink below the timed ones rather than being dropped.
  issues.sort((a, b) => {
    if (a.deadline && b.deadline) return a.deadline.getTime() - b.deadline.getTime()
    if (a.deadline) return -1
    if (b.deadline) return 1
    const rank = { bad: 0, warn: 1, info: 2 } as const
    return rank[a.severity] - rank[b.severity]
  })

  return {
    issues,
    detectorsAvailable: ['stale_sync', 'draft_upcoming'],
    /*
     * ⚠ "UNAVAILABLE" MEANS THIS FUNCTION CANNOT FIRE IT — NOT THAT THE FACT IS UNKNOWN.
     * Two of these reasons were written when that was the same thing and are no longer true of
     * the product, only of this function, so they now say which module does hold the fact:
     *   - empty slots reach the home through `mergeDash34Issues` from `getDash34Data`'s
     *     `emptyStarters`, which reads the stored lineup;
     *   - pending provider offers are read by `lib/provider-trades/scanPendingSleeperTrades.ts`
     *     (and its Yahoo sibling), which `lib/core-app/recentTrades.ts` already runs on the home.
     * Correcting the words rather than the classification on purpose: a reader who believes
     * "pending offers are not ingested" goes and builds the ingestion a second time.
     *
     * ⚠ AND NOTHING READS EITHER LIST. `detectorsAvailable` / `detectorsUnavailable` have no
     * consumer in `app/`, `components/` or `lib/` — they are documentation that happens to be
     * typed. Worth knowing before trusting them as a coverage report anywhere.
     */
    detectorsUnavailable: [
      { detector: 'empty_lineup_slot', reason: 'not here — merged in from getDash34Data emptyStarters' },
      { detector: 'ir_blocked_player', reason: 'roster slot state is not ingested' },
      { detector: 'trade_offer', reason: 'not here — scanned by lib/provider-trades, surfaced on the Trades screen' },
      { detector: 'waiver_claim', reason: 'claim state is not ingested' },
      { detector: 'bye_week_hole', reason: 'requires per-slot projections' },
      { detector: 'commissioner_vote', reason: 'votes are not ingested for imported leagues' },
      { detector: 'disconnected_platform', reason: 'token expiry is not surfaced per league' },
    ],
  }
}
